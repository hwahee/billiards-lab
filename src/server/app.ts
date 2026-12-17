/**
 * Assembles the HTTP surface (API routes + WebSocket) as plain data, separate
 * from `Bun.serve` so integration tests can boot the exact same app on an
 * ephemeral port. The static client routes are added only by the real
 * entrypoint (src/server/index.ts).
 */
import {
  wsAimValidator,
  wsSubscriptionValidator,
  type BilliardsAimMessage,
  type BilliardsLiveMessage,
  type WsAim,
} from '@shared/billiards/room';

import { readCaller, type Caller } from './auth/session';
import type { Container } from './container';
import type { HttpDeps } from './http/respond';
import { CHANNELS } from './pubsub';
import type { ChatSocketData } from './realtime/chat-gateway';
import { apiFallbackRoutes } from './routes/api-fallback';
import { authRoutes } from './routes/auth';
import { billiardsRoomCollectionRoutes, billiardsRoomItemRoutes } from './routes/billiards';
import { chatMessageRoutes } from './routes/chat';
import { fileCollectionRoutes, fileContentRoute, fileItemRoutes } from './routes/files';
import { livenessRoute, readinessRoute, type AppState } from './routes/health';
import { sitemapRoute } from './routes/sitemap';
import { todoCollectionRoutes, todoItemRoutes } from './routes/todos';
import type { BilliardsRoomUpdate } from './services/billiards/room-service';

/** Server-side WebSocket topic that todo change events are published to. */
const WS_TOPIC_TODOS = 'ws.todos';
/** Server-side WebSocket topic streaming one billiards room's snapshots (opt-in per socket). */
const billiardsTopic = (roomId: string) => `ws.billiards.${roomId}`;
/** A socket's aims closer together than this are dropped (the client sends at most every 100 ms). */
const AIM_MIN_INTERVAL_MS = 50;

/** What crosses the pub/sub bus for a relayed aim. */
type BilliardsAimUpdate = Omit<BilliardsAimMessage, 'channel'>;

/**
 * A `/ws` socket: todo events always, plus the live feed of at most one
 * billiards room it asked for. Who opened it is read once, at the upgrade,
 * because a lab's feed is its owner's alone.
 */
interface TodosSocketData {
  kind: 'todos';
  caller: Caller;
  billiardsRoomId: string | null;
  /** When this socket last had an aim relayed (rate limit). */
  lastAimAtMs: number;
}

/** What each socket carries — which endpoint it was opened on decides the rest. */
export type SocketData = TodosSocketData | ChatSocketData;

function isChatSocket(
  ws: Bun.ServerWebSocket<SocketData>,
): ws is Bun.ServerWebSocket<ChatSocketData> {
  return ws.data.kind === 'chat';
}

export function buildApp(container: Container, state: AppState) {
  const deps: HttpDeps = { config: container.config, log: container.log };

  /** Stops the socket's billiards feed, if it follows a room. */
  const unfollowBilliards = (ws: Bun.ServerWebSocket<TodosSocketData>) => {
    const roomId = ws.data.billiardsRoomId;
    if (roomId === null) return;
    ws.unsubscribe(billiardsTopic(roomId));
    ws.data.billiardsRoomId = null;
    container.billiardsRooms().unwatch(roomId);
  };

  /**
   * Passes a shooter's aim on to everyone following the room (every
   * instance, via pub/sub). Only from a socket that follows that room — the
   * same check that let it see the room — and rate-limited per socket.
   */
  const relayAim = (ws: Bun.ServerWebSocket<TodosSocketData>, message: WsAim) => {
    if (ws.data.billiardsRoomId !== message.roomId) return;
    const nowMs = Date.now();
    if (nowMs - ws.data.lastAimAtMs < AIM_MIN_INTERVAL_MS) return;
    ws.data.lastAimAtMs = nowMs;
    const update: BilliardsAimUpdate = {
      roomId: message.roomId,
      aim: { ...message.aim, playerId: message.playerId },
    };
    void container.pubsub().publish(CHANNELS.billiardsAim, update);
  };

  /** Moves the socket's billiards feed to `roomId` — if the caller may see that room. */
  const followBilliards = async (ws: Bun.ServerWebSocket<TodosSocketData>, roomId: string) => {
    if (ws.data.billiardsRoomId === roomId) return;
    const allowed = await container.billiardsRooms().canWatch(roomId, ws.data.caller);
    if (!allowed || ws.readyState !== WebSocket.OPEN) return; // refused: ignored silently
    unfollowBilliards(ws);
    ws.subscribe(billiardsTopic(roomId));
    ws.data.billiardsRoomId = roomId;
    container.billiardsRooms().watch(roomId);
  };

  return {
    routes: {
      '/api/health/live': livenessRoute(),
      '/api/health/ready': readinessRoute(container, state),
      '/api/todos': todoCollectionRoutes(container, deps),
      '/api/todos/:id': todoItemRoutes(container, deps),
      '/api/billiards/rooms': billiardsRoomCollectionRoutes(container, deps),
      '/api/billiards/rooms/:id': billiardsRoomItemRoutes(container, deps),
      '/api/chat/rooms/:roomId/messages': chatMessageRoutes(container, deps),
      '/api/files': fileCollectionRoutes(container, deps),
      '/api/files/:id': fileItemRoutes(container, deps),
      ...(container.config.authDriver === 'oidc' ? authRoutes(container, deps) : {}),
      /** Unknown API paths/methods → JSON 404, never the SPA's index.html. */
      '/api/*': apiFallbackRoutes(deps),
      /**
       * Public service directory (NOT the crawler's sitemap.xml). Lives
       * outside /api because it is a static, cacheable document rather than
       * part of the application API.
       */
      '/sitemap.json': sitemapRoute(deps),
      /** Uploaded files' bytes — the origin a CDN pulls from (routes/files.ts). */
      '/files/:name': fileContentRoute(container, deps),
      /** WebSocket endpoint: pushes `{action, todoId}` on every todo change. */
      '/ws': (req: Bun.BunRequest<'/ws'>, server: Bun.Server<SocketData>) =>
        server.upgrade(req, {
          data: {
            kind: 'todos',
            caller: readCaller(req, container.config),
            billiardsRoomId: null,
            lastAimAtMs: 0,
          },
        })
          ? undefined
          : new Response('WebSocket upgrade required', { status: 426 }),
      /** Chat WebSocket endpoint — see src/server/realtime/chat-gateway.ts. */
      '/ws/chat': (req: Bun.BunRequest<'/ws/chat'>, server: Bun.Server<SocketData>) => {
        const data = container.chatGateway().handshake(req);
        if (data instanceof Response) return data;
        return server.upgrade(req, { data })
          ? undefined
          : new Response('WebSocket upgrade required', { status: 426 });
      },
    },

    websocket: {
      open(ws: Bun.ServerWebSocket<SocketData>) {
        // Every todos socket joins the todos topic; the pub/sub → server.publish
        // bridge below makes this work across instances (redis driver).
        // A billiards room's feed rides the same socket but only on request
        // (a subscribe message naming the room) — pages that don't render
        // the table must not receive it.
        // Chat sockets join rooms by asking (see the chat gateway).
        if (ws.data.kind === 'todos') ws.subscribe(WS_TOPIC_TODOS);
      },
      message(ws: Bun.ServerWebSocket<SocketData>, raw: string | Buffer) {
        if (isChatSocket(ws)) {
          void container.chatGateway().message(ws, raw);
          return;
        }
        // On a todos socket the only inbound protocol is billiards: the
        // opt-in to a room's feed, and the shooter's aim for that room.
        let payload: unknown;
        try {
          payload = JSON.parse(String(raw));
        } catch {
          return; // not part of the protocol — ignore
        }
        const todosSocket = ws as Bun.ServerWebSocket<TodosSocketData>;
        const aim = wsAimValidator.safeParse(payload);
        if (aim.ok) {
          relayAim(todosSocket, aim.value);
          return;
        }
        const parsed = wsSubscriptionValidator.safeParse(payload);
        if (!parsed.ok) return;
        const { type, roomId } = parsed.value;
        if (type === 'subscribe') void followBilliards(todosSocket, roomId);
        else if (todosSocket.data.billiardsRoomId === roomId) unfollowBilliards(todosSocket);
      },
      close(ws: Bun.ServerWebSocket<SocketData>) {
        if (isChatSocket(ws)) void container.chatGateway().close(ws);
        else unfollowBilliards(ws as Bun.ServerWebSocket<TodosSocketData>);
      },
    },

    /** Fallback for anything no route matched (API-only mode, e.g. tests). */
    fetch: () => new Response('Not Found', { status: 404 }),
  };
}

/**
 * Bridges the pub/sub bus onto this instance's WebSocket topics. With the
 * redis driver the bus crosses instances, so a room update computed anywhere
 * reaches sockets connected everywhere. Returns an unsubscribe-all cleanup.
 */
export async function bridgePubSubToWebSocket(
  server: Bun.Server<SocketData>,
  container: Container,
): Promise<() => Promise<void>> {
  const unsubscribes = [
    await container
      .pubsub()
      .subscribe(CHANNELS.todosChanged, (message) =>
        server.publish(WS_TOPIC_TODOS, JSON.stringify(message)),
      ),
    await container.pubsub().subscribe(CHANNELS.billiardsUpdated, (message) => {
      const { roomId, snapshot } = message as BilliardsRoomUpdate;
      const frame: BilliardsLiveMessage = { channel: 'billiards', roomId, snapshot };
      server.publish(billiardsTopic(roomId), JSON.stringify(frame));
    }),
    await container.pubsub().subscribe(CHANNELS.billiardsAim, (message) => {
      const { roomId, aim } = message as BilliardsAimUpdate;
      const frame: BilliardsLiveMessage = { channel: 'billiards', roomId, aim };
      server.publish(billiardsTopic(roomId), JSON.stringify(frame));
    }),
  ];
  return async () => {
    for (const unsubscribe of unsubscribes) await unsubscribe();
  };
}
