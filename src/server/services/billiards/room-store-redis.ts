import { RedisClient } from 'bun';

import { newestFirst, ownerKeyOf, ROOM_TTL_MS, type BilliardsRoomStore } from './room-store';
import type { BilliardsRoomRecord } from './room-timeline';

/**
 * Compare-and-set: replace the room only while its stored version is the
 * expected one. Runs atomically inside Redis, so concurrent writers from
 * different instances are serialized. KEYS[1] = room key;
 * ARGV = new JSON, expected version, ttl ms. Returns 1 when written.
 */
const REPLACE_IF_VERSION = `
local current = redis.call('GET', KEYS[1])
if not current then return 0 end
if cjson.decode(current).version ~= tonumber(ARGV[2]) then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[3])
return 1
`;

/**
 * Rooms in Redis via Bun's built-in client:
 *   - `<prefix>:room:<id>`        the room record (JSON), expiring after the TTL
 *   - `<prefix>:games`            sorted set of game ids by creation time (lobby)
 *   - `<prefix>:labs:<ownerKey>`  set of one owner's lab ids
 * The indexes can outlive the rooms they name (a room just expires), so
 * listings drop and prune ids whose room key is gone.
 */
export function createRedisRoomStore(
  redisUrl: string,
  { ttlMs = ROOM_TTL_MS, prefix = 'billiards' }: { ttlMs?: number; prefix?: string } = {},
): BilliardsRoomStore {
  const client = new RedisClient(redisUrl);
  const roomKey = (id: string) => `${prefix}:room:${id}`;
  const gamesKey = `${prefix}:games`;
  const labsKey = (ownerKey: string) => `${prefix}:labs:${ownerKey}`;

  function parse(json: string | null): BilliardsRoomRecord | null {
    if (json === null) return null;
    try {
      return JSON.parse(json) as BilliardsRoomRecord;
    } catch {
      return null;
    }
  }

  /** The live rooms among `ids` (in order), plus the ids whose room is gone. */
  async function load(ids: readonly string[]) {
    if (ids.length === 0) return { rooms: [], gone: [] };
    const values = await client.mget(...ids.map(roomKey));
    const rooms: BilliardsRoomRecord[] = [];
    const gone: string[] = [];
    ids.forEach((id, index) => {
      const record = parse(values[index] ?? null);
      if (record) rooms.push(record);
      else gone.push(id);
    });
    return { rooms, gone };
  }

  return {
    async create(record) {
      const stored = await client.set(
        roomKey(record.id),
        JSON.stringify(record),
        'PX',
        String(ttlMs),
        'NX',
      );
      if (stored !== 'OK') return false;
      if (record.kind === 'game') {
        await client.zadd(gamesKey, record.createdAt, record.id);
      } else {
        const key = labsKey(ownerKeyOf(record.ownerId));
        await client.sadd(key, record.id);
        await client.pexpire(key, ttlMs);
      }
      return true;
    },

    async get(id) {
      return parse(await client.get(roomKey(id)));
    },

    async replace(record, expectedVersion) {
      const written: unknown = await client.send('EVAL', [
        REPLACE_IF_VERSION,
        '1',
        roomKey(record.id),
        JSON.stringify(record),
        String(expectedVersion),
        String(ttlMs),
      ]);
      return written === 1;
    },

    async touch(ids) {
      await Promise.all(ids.map((id) => client.pexpire(roomKey(id), ttlMs)));
    },

    async listGames(limit) {
      const ids = await client.zrevrange(gamesKey, 0, -1);
      const { rooms, gone } = await load(ids);
      if (gone.length > 0) await client.zrem(gamesKey, gone[0]!, ...gone.slice(1));
      return rooms.slice(0, limit);
    },

    async listLabs(ownerKey) {
      const key = labsKey(ownerKey);
      const { rooms, gone } = await load(await client.smembers(key));
      if (gone.length > 0) await client.srem(key, ...gone);
      if (rooms.length > 0) await client.pexpire(key, ttlMs);
      return rooms.sort(newestFirst);
    },

    close() {
      client.close();
      return Promise.resolve();
    },
  };
}
