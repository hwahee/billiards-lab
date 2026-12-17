/**
 * WebSocket integration tests for the billiards live feed: the real app plus
 * the pub/sub → /ws bridge. A socket follows one room on request; it must get
 * that room's snapshots — and no other room's, and nothing before it asks.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { BilliardsRoomSnapshot } from '@shared/billiards/room';

import { createMemoryPubSub } from '../pubsub/memory';
import { createMemoryRoomStore } from '../services/billiards/room-store-memory';
import { api, openFeed, startInstance, waitFor, type TestInstance } from './billiards-test-kit';

let app: TestInstance;
let alice: string;

beforeAll(async () => {
  app = await startInstance();
  alice = app.member('alice');
});

afterAll(async () => {
  await app.stop();
});

const GENTLE = { speed: 0.05, directionRad: 0.25, topspin: 0, sidespin: 0 };

async function newLab(cookie = alice): Promise<string> {
  const { body } = await api<BilliardsRoomSnapshot>(app, 'POST', '/api/billiards/rooms', {
    body: { kind: 'lab' },
    cookie,
  });
  return body.room.id;
}

async function strike(id: string, cookie = alice, instance = app): Promise<void> {
  const { status } = await api(instance, 'POST', `/api/billiards/rooms/${id}`, {
    body: { type: 'strike', shot: GENTLE },
    cookie,
  });
  expect(status).toBe(200);
}

const subscribe = (roomId: string) => ({ type: 'subscribe', channel: 'billiards', roomId });
const aimMessage = (roomId: string, directionDeg: number) => ({
  type: 'aim',
  channel: 'billiards',
  roomId,
  playerId: 'player-one',
  aim: { directionDeg, speed: 2, topspin: 10, sidespin: -5 },
});

describe('billiards live feed', () => {
  test('a whole shot produces exactly two frames: the strike echo and the at-rest state', async () => {
    const id = await newLab();
    const feed = await openFeed(app, alice);
    feed.send(subscribe(id));
    await Bun.sleep(50); // let the subscription land before the strike

    await strike(id); // gentle: rests in well under a second
    await waitFor(() => feed.frames.length >= 2);
    await Bun.sleep(200); // room for any extra (unwanted) frames to arrive
    feed.close();

    // No mid-roll streaming: clients replay the deterministic trajectory
    // locally, so the server sends only the start and the authoritative end.
    expect(feed.frames.map((f) => f.snapshot.phase)).toEqual(['running', 'idle']);
    expect(feed.frames.every((f) => f.roomId === id)).toBe(true);
    expect(feed.frames[0]!.snapshot.table.game.simTime).toBe(0);
    expect(feed.frames[1]!.snapshot.table.game.simTime).toBeGreaterThan(0);
  });

  test('a socket gets nothing it did not ask for, nor other rooms', async () => {
    const watched = await newLab();
    const other = await newLab();
    const idle = await openFeed(app, alice);
    const feed = await openFeed(app, alice);
    feed.send(subscribe(watched));
    await Bun.sleep(50);
    await strike(other);
    await Bun.sleep(200);
    expect(feed.frames).toHaveLength(0);
    expect(idle.frames).toHaveLength(0);
    idle.close();
    feed.close();
  });

  test('subscribing to another room replaces the first; unsubscribe stops the feed', async () => {
    const first = await newLab();
    const second = await newLab();
    const feed = await openFeed(app, alice);
    feed.send(subscribe(first));
    await Bun.sleep(50);
    feed.send(subscribe(second));
    await Bun.sleep(50);
    await strike(first);
    await strike(second);
    await waitFor(() => feed.frames.length >= 2);
    expect(new Set(feed.frames.map((f) => f.roomId))).toEqual(new Set([second]));

    feed.send({ type: 'unsubscribe', channel: 'billiards', roomId: second });
    await Bun.sleep(400); // the second shot's at-rest frame must not arrive either
    const seen = feed.frames.length;
    await api(app, 'POST', `/api/billiards/rooms/${second}`, {
      body: { type: 'reset' },
      cookie: alice,
    });
    await Bun.sleep(150);
    feed.close();
    expect(feed.frames.length).toBe(seen);
  });

  test('someone else’s lab cannot be followed', async () => {
    const id = await newLab();
    const bobFeed = await openFeed(app, app.member('bob'));
    const guestFeed = await openFeed(app);
    bobFeed.send(subscribe(id));
    guestFeed.send(subscribe(id));
    await Bun.sleep(50);
    await strike(id);
    await Bun.sleep(150);
    bobFeed.close();
    guestFeed.close();
    expect(bobFeed.frames).toHaveLength(0);
    expect(guestFeed.frames).toHaveLength(0);
  });

  test('guests can follow a game', async () => {
    const { body } = await api<BilliardsRoomSnapshot>(app, 'POST', '/api/billiards/rooms', {
      body: { kind: 'game', variant: 'carom' },
    });
    const feed = await openFeed(app);
    feed.send(subscribe(body.room.id));
    await Bun.sleep(50);
    await api(app, 'POST', `/api/billiards/rooms/${body.room.id}`, {
      body: { type: 'join', playerId: 'player-one', seat: 1 },
    });
    await waitFor(() => feed.frames.length >= 1);
    feed.close();
    expect(feed.frames[0]!.snapshot.match!.players).toEqual([{ playerId: 'player-one', seat: 1 }]);
  });

  test("the shooter's aim reaches everyone following the room, and only them", async () => {
    const { body } = await api<BilliardsRoomSnapshot>(app, 'POST', '/api/billiards/rooms', {
      body: { kind: 'game', variant: 'carom' },
    });
    const id = body.room.id;
    const shooter = await openFeed(app);
    const watcher = await openFeed(app);
    const elsewhere = await openFeed(app);
    shooter.send(subscribe(id));
    watcher.send(subscribe(id));
    elsewhere.send(subscribe(await newLab()));
    await Bun.sleep(50);

    shooter.send(aimMessage(id, 30));
    await waitFor(() => watcher.aims.length >= 1);
    // Faster than the server lets through: dropped.
    shooter.send(aimMessage(id, 31));
    await Bun.sleep(150);
    shooter.send(aimMessage(id, 45));
    await waitFor(() => watcher.aims.length >= 2);
    await Bun.sleep(100);

    expect(watcher.aims.map((frame) => frame.aim.directionDeg)).toEqual([30, 45]);
    expect(watcher.aims[0]).toEqual({
      channel: 'billiards',
      roomId: id,
      aim: { playerId: 'player-one', directionDeg: 30, speed: 2, topspin: 10, sidespin: -5 },
    });
    expect(watcher.frames).toHaveLength(0); // an aim is not a room update
    expect(elsewhere.aims).toHaveLength(0);
    shooter.close();
    watcher.close();
    elsewhere.close();
  });

  test('an aim for a room the socket does not follow is dropped', async () => {
    const { body } = await api<BilliardsRoomSnapshot>(app, 'POST', '/api/billiards/rooms', {
      body: { kind: 'game', variant: 'carom' },
    });
    const id = body.room.id;
    const outsider = await openFeed(app);
    const watcher = await openFeed(app);
    watcher.send(subscribe(id));
    await Bun.sleep(50);
    outsider.send(aimMessage(id, 30));
    await Bun.sleep(150);
    outsider.close();
    watcher.close();
    expect(watcher.aims).toHaveLength(0);
  });

  test('malformed inbound messages are ignored without killing the socket', async () => {
    const id = await newLab();
    const feed = await openFeed(app, alice);
    feed.sendRaw('not json at all');
    feed.send({ type: 'subscribe', channel: 'nuclear-launch', roomId: id });
    feed.send({ type: 'subscribe', channel: 'billiards' });
    feed.send(subscribe(id));
    await Bun.sleep(50);
    await strike(id);
    await waitFor(() => feed.frames.length > 0);
    feed.close();
    expect(feed.frames.length).toBeGreaterThan(0);
  });
});

describe('across instances', () => {
  test('a shot struck through one instance reaches a socket on another', async () => {
    const roomStore = createMemoryRoomStore();
    const pubsub = createMemoryPubSub();
    const a = await startInstance({ roomStore, pubsub });
    const b = await startInstance({ roomStore, pubsub });
    try {
      const { body } = await api<BilliardsRoomSnapshot>(a, 'POST', '/api/billiards/rooms', {
        body: { kind: 'lab' },
        cookie: a.member('alice'),
      });
      const id = body.room.id;
      const feed = await openFeed(b, b.member('alice'));
      feed.send(subscribe(id));
      await Bun.sleep(50);
      await strike(id, a.member('alice'), a);
      await waitFor(() => feed.frames.length >= 2);
      feed.close();
      expect(feed.frames.map((f) => f.snapshot.phase)).toEqual(['running', 'idle']);

      // An aim sent to one instance reaches a follower on the other.
      const shooter = await openFeed(a, a.member('alice'));
      const watcher = await openFeed(b, b.member('alice'));
      shooter.send(subscribe(id));
      watcher.send(subscribe(id));
      await Bun.sleep(50);
      shooter.send(aimMessage(id, 90));
      await waitFor(() => watcher.aims.length >= 1);
      shooter.close();
      watcher.close();
      expect(watcher.aims[0]!.aim.directionDeg).toBe(90);
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});
