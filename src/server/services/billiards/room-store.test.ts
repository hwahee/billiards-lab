/**
 * The room store contract, run against every driver: memory always, Redis
 * only when REDIS_URL points at a server (e.g. `docker compose --profile redis up -d`).
 */
import { afterEach, describe, expect, test } from 'bun:test';

import { ownerKeyOf, type BilliardsRoomStore } from './room-store';
import { createMemoryRoomStore } from './room-store-memory';
import { createRedisRoomStore } from './room-store-redis';
import { createRoomRecord, type BilliardsRoomRecord } from './room-timeline';

const redisUrl = process.env.REDIS_URL;

type Open = (options: { ttlMs?: number }) => BilliardsRoomStore;

const drivers: [string, Open | undefined][] = [
  ['memory', (options) => createMemoryRoomStore(options)],
  [
    'redis',
    redisUrl
      ? // A fresh prefix per store keeps runs against a shared Redis apart.
        (options) =>
          createRedisRoomStore(redisUrl, { ...options, prefix: `test.${crypto.randomUUID()}` })
      : undefined,
  ],
];

const opened: BilliardsRoomStore[] = [];

afterEach(async () => {
  for (const store of opened.splice(0)) await store.close();
});

let counter = 0;
function room(
  kind: 'lab' | 'game',
  { ownerId = null as string | null, createdAt = Date.now() } = {},
): BilliardsRoomRecord {
  counter += 1;
  const id = counter.toString(16).padStart(10, '0');
  return createRoomRecord({ id, kind, variant: 'carom', ownerId, nowMs: createdAt });
}

for (const [name, open] of drivers) {
  describe.skipIf(!open)(`billiards room store (${name})`, () => {
    const store = (options: { ttlMs?: number } = {}) => {
      const created = open!(options);
      opened.push(created);
      return created;
    };

    test('creates a room once per id and reads it back', async () => {
      const rooms = store();
      const record = room('game');
      expect(await rooms.create(record)).toBe(true);
      expect(await rooms.create({ ...record, version: 99 })).toBe(false);
      expect(await rooms.get(record.id)).toEqual(record);
      expect(await rooms.get('ffffffffff')).toBeNull();
    });

    test('replace is compare-and-set on the version', async () => {
      const rooms = store();
      const record = room('lab');
      await rooms.create(record);
      const next = { ...record, version: 2, generation: 5 };
      expect(await rooms.replace(next, 1)).toBe(true);
      expect(await rooms.replace({ ...record, version: 2, generation: 7 }, 1)).toBe(false);
      expect((await rooms.get(record.id))!.generation).toBe(5);
      expect(await rooms.replace({ ...room('lab'), version: 2 }, 1)).toBe(false); // never created
    });

    test('the store hands out copies, never its own data', async () => {
      const rooms = store();
      const record = room('game');
      await rooms.create(record);
      const read = (await rooms.get(record.id))!;
      read.generation = 42;
      expect((await rooms.get(record.id))!.generation).toBe(0);
    });

    test('lists live games newest first, and each owner only their labs', async () => {
      const rooms = store();
      const older = room('game', { createdAt: Date.now() - 1000 });
      const newer = room('game');
      const aliceLab = room('lab', { ownerId: 'alice' });
      const openLab = room('lab');
      for (const record of [older, newer, aliceLab, openLab]) await rooms.create(record);

      expect((await rooms.listGames(10)).map((r) => r.id)).toEqual([newer.id, older.id]);
      expect((await rooms.listGames(1)).map((r) => r.id)).toEqual([newer.id]);
      expect((await rooms.listLabs(ownerKeyOf('alice'))).map((r) => r.id)).toEqual([aliceLab.id]);
      expect((await rooms.listLabs(ownerKeyOf(null))).map((r) => r.id)).toEqual([openLab.id]);
      expect(await rooms.listLabs(ownerKeyOf('bob'))).toEqual([]);
    });

    test('rooms expire unless written or touched', async () => {
      const rooms = store({ ttlMs: 150 });
      const kept = room('game');
      const dropped = room('game');
      await rooms.create(kept);
      await rooms.create(dropped);
      for (let i = 0; i < 3; i += 1) {
        await Bun.sleep(80);
        await rooms.touch([kept.id, 'gone-gone0']);
      }
      expect(await rooms.get(kept.id)).not.toBeNull();
      expect(await rooms.get(dropped.id)).toBeNull();
      expect((await rooms.listGames(10)).map((r) => r.id)).toEqual([kept.id]);
      expect(await rooms.replace({ ...dropped, version: 2 }, 1)).toBe(false);
    });
  });
}
