import { newestFirst, ownerKeyOf, ROOM_TTL_MS, type BilliardsRoomStore } from './room-store';
import type { BilliardsRoomRecord } from './room-timeline';

interface Entry {
  /** Stored serialized, so no caller ever holds a reference into the store. */
  json: string;
  record: BilliardsRoomRecord;
  expiresAt: number;
}

/** Rooms in this process's memory — for one instance, local dev and tests. */
export function createMemoryRoomStore({
  ttlMs = ROOM_TTL_MS,
  now = Date.now,
}: { ttlMs?: number; now?: () => number } = {}): BilliardsRoomStore {
  const rooms = new Map<string, Entry>();

  function live(id: string): Entry | undefined {
    const entry = rooms.get(id);
    if (entry && entry.expiresAt <= now()) {
      rooms.delete(id);
      return undefined;
    }
    return entry;
  }

  function put(record: BilliardsRoomRecord): void {
    const json = JSON.stringify(record);
    rooms.set(record.id, {
      json,
      record: JSON.parse(json) as BilliardsRoomRecord,
      expiresAt: now() + ttlMs,
    });
  }

  const copy = (entry: Entry) => JSON.parse(entry.json) as BilliardsRoomRecord;

  function list(filter: (record: BilliardsRoomRecord) => boolean): BilliardsRoomRecord[] {
    const found: BilliardsRoomRecord[] = [];
    for (const id of [...rooms.keys()]) {
      const entry = live(id);
      if (entry && filter(entry.record)) found.push(copy(entry));
    }
    return found.sort(newestFirst);
  }

  return {
    create(record) {
      if (live(record.id)) return Promise.resolve(false);
      put(record);
      return Promise.resolve(true);
    },

    get(id) {
      const entry = live(id);
      return Promise.resolve(entry ? copy(entry) : null);
    },

    replace(record, expectedVersion) {
      const entry = live(record.id);
      if (entry?.record.version !== expectedVersion) return Promise.resolve(false);
      put(record);
      return Promise.resolve(true);
    },

    touch(ids) {
      for (const id of ids) {
        const entry = live(id);
        if (entry) entry.expiresAt = now() + ttlMs;
      }
      return Promise.resolve();
    },

    listGames(limit) {
      return Promise.resolve(list((r) => r.kind === 'game').slice(0, limit));
    },

    listLabs(ownerKey) {
      return Promise.resolve(list((r) => r.kind === 'lab' && ownerKeyOf(r.ownerId) === ownerKey));
    },

    close() {
      rooms.clear();
      return Promise.resolve();
    },
  };
}
