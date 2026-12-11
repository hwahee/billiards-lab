/**
 * /api/billiards/rooms — the billiards rooms (src/server/services/billiards).
 *
 *   GET  /api/billiards/rooms      → BilliardsLobby (live games + the caller's labs)
 *   POST /api/billiards/rooms      CreateRoomInput → 201 BilliardsRoomSnapshot | 400 | 401 (lab, guest)
 *   GET  /api/billiards/rooms/:id  → BilliardsRoomSnapshot | 401 | 403 | 404
 *   POST /api/billiards/rooms/:id  one command of the room's kind → BilliardsRoomSnapshot
 *                                  | 400 | 401 | 403 | 404
 *
 * Games are open to guests (CLAUDE.md); a lab is its owner's alone. Realtime
 * fan-out of room updates is the WebSocket's job (src/server/app.ts); these
 * routes are the request/response half of the protocol.
 */
import { createRoomValidator } from '@shared/billiards/room';

import type { Container } from '../container';
import { apiRoute, json, type HttpDeps } from '../http/respond';

export function billiardsRoomCollectionRoutes(container: Container, deps: HttpDeps) {
  return apiRoute<'/api/billiards/rooms'>(
    {
      GET: async (_req, ctx) => json(await container.billiardsRooms().lobby(ctx.caller)),

      POST: async (req, ctx) => {
        const input = createRoomValidator.parse(await req.json());
        return json(await container.billiardsRooms().create(input, ctx.caller), { status: 201 });
      },
    },
    deps,
  );
}

export function billiardsRoomItemRoutes(container: Container, deps: HttpDeps) {
  return apiRoute<'/api/billiards/rooms/:id'>(
    {
      GET: async (req, ctx) =>
        json(await container.billiardsRooms().snapshot(req.params.id, ctx.caller)),

      POST: async (req, ctx) =>
        json(
          await container
            .billiardsRooms()
            .command(req.params.id, (await req.json()) as unknown, ctx.caller),
        ),
    },
    deps,
  );
}
