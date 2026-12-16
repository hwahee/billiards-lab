/**
 * /api/billiards/rooms integration tests: the real app booted on an
 * ephemeral port (AUTH_DRIVER=oidc, in-memory drivers), driven over HTTP
 * exactly as the client does — as signed-in members and as guests.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type {
  BilliardsLobby,
  BilliardsRoomSnapshot,
  CreateRoomInput,
} from '@shared/billiards/room';

import { createMemoryPubSub } from '../pubsub/memory';
import { createMemoryRoomStore } from '../services/billiards/room-store-memory';
import { api, startInstance, type TestInstance } from './billiards-test-kit';

let app: TestInstance;
let alice: string;
let bob: string;

beforeAll(async () => {
  app = await startInstance();
  alice = app.member('alice');
  bob = app.member('bob');
});

afterAll(async () => {
  await app.stop();
});

const SHOT = { speed: 1.2, directionRad: 0.25, topspin: 0, sidespin: 0 };
const GENTLE = { ...SHOT, speed: 0.05 };

async function create(input: CreateRoomInput, cookie?: string) {
  return api<BilliardsRoomSnapshot>(app, 'POST', '/api/billiards/rooms', { body: input, cookie });
}

async function command(id: string, body: unknown, cookie?: string) {
  return api<BilliardsRoomSnapshot & { error?: { code: string } }>(
    app,
    'POST',
    `/api/billiards/rooms/${id}`,
    { body, cookie },
  );
}

async function newGame(cookie?: string): Promise<string> {
  const { status, body } = await create({ kind: 'game', variant: 'carom' }, cookie);
  expect(status).toBe(201);
  return body.room.id;
}

/** A game with both seats taken: 'player-one' on seat 1, 'player-two' on seat 2. */
async function seatedGame(): Promise<string> {
  const id = await newGame();
  await command(id, { type: 'join', playerId: 'player-one', seat: 1 });
  await command(id, { type: 'join', playerId: 'player-two', seat: 2 });
  return id;
}

async function waitForIdle(id: string, cookie?: string): Promise<BilliardsRoomSnapshot> {
  for (let i = 0; i < 100; i += 1) {
    const { body } = await api<BilliardsRoomSnapshot>(app, 'GET', `/api/billiards/rooms/${id}`, {
      cookie,
    });
    if (body.phase === 'idle') return body;
    await Bun.sleep(50);
  }
  throw new Error('room never came to rest');
}

describe('creating rooms', () => {
  test('anyone, guests included, can open a game with fixed settings', async () => {
    const { status, body } = await create({ kind: 'game', variant: 'pool' });
    expect(status).toBe(201);
    expect(body.room.kind).toBe('game');
    expect(body.room.id).toMatch(/^[0-9a-f]{10}$/);
    expect(body.variant).toBe('pool');
    expect(body.table.table).toBe('pocket');
    expect(body.table.game.balls).toHaveLength(16);
    expect(body.simSpeed).toBe(1);
    expect(body.match).toMatchObject({
      players: [],
      activeSeat: 1,
      ballInHand: false,
      winner: null,
    });
  });

  test('a lab needs a signed-in member', async () => {
    const guest = await create({ kind: 'lab' });
    expect(guest.status).toBe(401);
    const member = await create({ kind: 'lab' }, alice);
    expect(member.status).toBe(201);
    expect(member.body.room.kind).toBe('lab');
    expect(member.body.variant).toBe('carom');
    expect(member.body.match).toBeNull();
  });

  test('a malformed request is a 400', async () => {
    expect((await create({ kind: 'arena' } as unknown as CreateRoomInput)).status).toBe(400);
  });
});

describe('the lobby', () => {
  test('lists games for everyone and labs only to their owner', async () => {
    const gameId = await newGame();
    const lab = (await create({ kind: 'lab' }, alice)).body.room.id;

    const asGuest = await api<BilliardsLobby>(app, 'GET', '/api/billiards/rooms');
    expect(asGuest.status).toBe(200);
    expect(asGuest.body.games.map((g) => g.id)).toContain(gameId);
    expect(asGuest.body.labs).toEqual([]);

    const asAlice = await api<BilliardsLobby>(app, 'GET', '/api/billiards/rooms', {
      cookie: alice,
    });
    expect(asAlice.body.labs.map((l) => l.id)).toContain(lab);
    const asBob = await api<BilliardsLobby>(app, 'GET', '/api/billiards/rooms', { cookie: bob });
    expect(asBob.body.labs.map((l) => l.id)).not.toContain(lab);
  });

  test('shows which seats are taken', async () => {
    const id = await newGame();
    await command(id, { type: 'join', playerId: 'player-two', seat: 2 });
    const { body } = await api<BilliardsLobby>(app, 'GET', '/api/billiards/rooms');
    expect(body.games.find((g) => g.id === id)?.takenSeats).toEqual([2]);
  });
});

describe('a lab is its owner’s alone', () => {
  test('the owner sees and drives it; another member gets 403, a guest 401', async () => {
    const id = (await create({ kind: 'lab' }, alice)).body.room.id;
    expect((await api(app, 'GET', `/api/billiards/rooms/${id}`, { cookie: alice })).status).toBe(
      200,
    );
    expect((await api(app, 'GET', `/api/billiards/rooms/${id}`, { cookie: bob })).status).toBe(403);
    expect((await api(app, 'GET', `/api/billiards/rooms/${id}`)).status).toBe(401);
    expect((await command(id, { type: 'reset' }, bob)).status).toBe(403);
    expect((await command(id, { type: 'reset' })).status).toBe(401);
    expect((await command(id, { type: 'reset' }, alice)).body.generation).toBe(1);
  });

  test('settings change, the table follows the variant, pause and step work', async () => {
    const id = (await create({ kind: 'lab' }, alice)).body.room.id;
    const pool = await command(id, { type: 'variant', variant: 'pool' }, alice);
    expect(pool.body.table.table).toBe('pocket');
    const fast = await command(id, { type: 'simSpeed', simSpeed: 2.5 }, alice);
    expect(fast.body.simSpeed).toBe(2.5);

    const struck = await command(id, { type: 'strike', shot: SHOT }, alice);
    expect(struck.body.phase).toBe('running');
    const paused = await command(id, { type: 'togglePause' }, alice);
    expect(paused.body.phase).toBe('paused');
    const stepped = await command(id, { type: 'stepOnce' }, alice);
    expect(stepped.body.table.game.simTime).toBeCloseTo(paused.body.table.game.simTime + 1 / 60, 9);
    expect((await command(id, { type: 'togglePause' }, alice)).body.phase).toBe('running');
    expect((await waitForIdle(id, alice)).table.game.simTime).toBeGreaterThan(0);
  });

  test('game-only commands are not lab commands (400)', async () => {
    const id = (await create({ kind: 'lab' }, alice)).body.room.id;
    const join = await command(id, { type: 'join', playerId: 'player-one', seat: 1 }, alice);
    expect(join.status).toBe(400);
    expect(join.body.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('a game', () => {
  test('rejects every lab-only command (400), whoever sends it', async () => {
    const id = await seatedGame();
    for (const body of [
      { type: 'reset' },
      { type: 'variant', variant: 'pool' },
      { type: 'simSpeed', simSpeed: 2 },
      { type: 'togglePause' },
      { type: 'stepOnce' },
      { type: 'placeBall', ballId: 'white', x: 0, y: 0 },
      { type: 'strike', shot: SHOT }, // no playerId
    ]) {
      expect((await command(id, body, alice)).status).toBe(400);
    }
  });

  test('nobody strikes until both seats are taken', async () => {
    const id = await newGame();
    await command(id, { type: 'join', playerId: 'player-one', seat: 1 });
    const early = await command(id, { type: 'strike', playerId: 'player-one', shot: SHOT });
    expect(early.status).toBe(403);
    expect(early.body.error?.code).toBe('FORBIDDEN');
  });

  test('players take turns; the turn passes when the shot rests', async () => {
    const id = await seatedGame();
    const outOfTurn = await command(id, { type: 'strike', playerId: 'player-two', shot: GENTLE });
    expect(outOfTurn.status).toBe(403);
    const stranger = await command(id, { type: 'strike', playerId: 'stranger-x', shot: GENTLE });
    expect(stranger.status).toBe(403);

    const first = await command(id, { type: 'strike', playerId: 'player-one', shot: GENTLE });
    expect(first.status).toBe(200);
    expect(first.body.phase).toBe('running');
    expect((await waitForIdle(id)).match!.activeSeat).toBe(2);

    expect(
      (await command(id, { type: 'strike', playerId: 'player-one', shot: GENTLE })).status,
    ).toBe(403);
    expect(
      (await command(id, { type: 'strike', playerId: 'player-two', shot: GENTLE })).status,
    ).toBe(200);
  });

  test('a taken seat stays taken; leaving frees it', async () => {
    const id = await seatedGame();
    const grab = await command(id, { type: 'join', playerId: 'player-xxx', seat: 1 });
    expect(grab.body.match!.players.map((p) => p.playerId)).toEqual(['player-one', 'player-two']);
    const left = await command(id, { type: 'leave', playerId: 'player-one' });
    expect(left.body.match!.players.map((p) => p.seat)).toEqual([2]);
    const taken = await command(id, { type: 'join', playerId: 'player-xxx', seat: 1 });
    expect(taken.body.match!.players.map((p) => p.playerId)).toEqual(['player-xxx', 'player-two']);
  });
});

describe('unknown rooms', () => {
  test('a missing or malformed id is a 404', async () => {
    expect((await api(app, 'GET', '/api/billiards/rooms/0000000000')).status).toBe(404);
    expect((await api(app, 'GET', '/api/billiards/rooms/not-a-room')).status).toBe(404);
    expect((await command('0000000000', { type: 'reset' })).status).toBe(404);
  });
});

describe('without sign-in (AUTH_DRIVER=none)', () => {
  test('anyone opens and drives a lab, and the lobby lists it', async () => {
    const open = await startInstance({ auth: 'none' });
    try {
      const created = await api<BilliardsRoomSnapshot>(open, 'POST', '/api/billiards/rooms', {
        body: { kind: 'lab', variant: 'pool' },
      });
      expect(created.status).toBe(201);
      const id = created.body.room.id;
      const reset = await api<BilliardsRoomSnapshot>(open, 'POST', `/api/billiards/rooms/${id}`, {
        body: { type: 'reset' },
      });
      expect(reset.body.generation).toBe(1);
      const lobby = await api<BilliardsLobby>(open, 'GET', '/api/billiards/rooms');
      expect(lobby.body.labs.map((l) => l.id)).toEqual([id]);
    } finally {
      await open.stop();
    }
  });
});

describe('two instances, one shared store', () => {
  test('a room opened and struck on one instance is seen, and played, on the other', async () => {
    const roomStore = createMemoryRoomStore();
    const pubsub = createMemoryPubSub();
    const a = await startInstance({ roomStore, pubsub });
    const b = await startInstance({ roomStore, pubsub });
    try {
      const id = (
        await api<BilliardsRoomSnapshot>(a, 'POST', '/api/billiards/rooms', {
          body: { kind: 'game', variant: 'carom' },
        })
      ).body.room.id;
      const send = (instance: TestInstance, body: unknown) =>
        api<BilliardsRoomSnapshot>(instance, 'POST', `/api/billiards/rooms/${id}`, { body });

      await send(a, { type: 'join', playerId: 'player-one', seat: 1 });
      await send(b, { type: 'join', playerId: 'player-two', seat: 2 });
      const struck = await send(a, { type: 'strike', playerId: 'player-one', shot: GENTLE });
      expect(struck.body.phase).toBe('running');

      const seenOnB = await api<BilliardsRoomSnapshot>(b, 'GET', `/api/billiards/rooms/${id}`);
      expect(seenOnB.body.match!.players).toHaveLength(2);
      expect(seenOnB.body.table.game.simTime).toBeGreaterThanOrEqual(0);

      let rested: BilliardsRoomSnapshot | undefined;
      for (let i = 0; i < 100 && rested?.phase !== 'idle'; i += 1) {
        await Bun.sleep(50);
        rested = (await api<BilliardsRoomSnapshot>(b, 'GET', `/api/billiards/rooms/${id}`)).body;
      }
      expect(rested?.match?.activeSeat).toBe(2);
      // Player two, connected to B, plays the next shot in the same room.
      expect((await send(b, { type: 'strike', playerId: 'player-two', shot: GENTLE })).status).toBe(
        200,
      );
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});
