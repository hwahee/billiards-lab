/**
 * Test plumbing for the billiards room integration tests: boots the real
 * app ("an instance") on an ephemeral port, optionally on a room store and
 * pub/sub bus shared with other instances, and talks to it as a browser
 * would — a signed-in member (session cookie) or a guest.
 */
import type {
  BilliardsAimMessage,
  BilliardsLiveMessage,
  BilliardsSnapshotMessage,
} from '@shared/billiards/room';

import { bridgePubSubToWebSocket, buildApp, type SocketData } from '../app';
import { memberCookie, testOidcEnv } from '../auth/fake-issuer';
import { loadServerConfig, type ServerConfig } from '../config';
import { createContainer, type Container } from '../container';
import { silentLogger } from '../lib/log';
import type { PubSub } from '../pubsub';
import type { BilliardsRoomStore } from '../services/billiards/room-store';

export interface TestInstance {
  url: string;
  config: ServerConfig;
  container: Container;
  /** Cookie header of a signed-in member (AUTH_DRIVER=oidc only). */
  member(userId: string): string;
  stop(): Promise<void>;
}

export async function startInstance(
  options: {
    auth?: 'oidc' | 'none';
    roomStore?: BilliardsRoomStore;
    pubsub?: PubSub;
  } = {},
): Promise<TestInstance> {
  const config = loadServerConfig({
    APP_ENV: 'local',
    DB_DRIVER: 'memory',
    PUBSUB_DRIVER: 'memory',
    ...((options.auth ?? 'oidc') === 'oidc' ? testOidcEnv() : { AUTH_DRIVER: 'none' }),
  });
  const container = createContainer(config, {
    log: silentLogger,
    ...(options.roomStore ? { billiardsRoomStore: options.roomStore } : {}),
    ...(options.pubsub ? { pubsub: options.pubsub } : {}),
  });
  const server: Bun.Server<SocketData> = Bun.serve({
    port: 0,
    ...buildApp(container, { shuttingDown: false }),
  });
  const unbridge = await bridgePubSubToWebSocket(server, container);
  return {
    url: String(server.url).replace(/\/$/, ''),
    config,
    container,
    member: (userId) => memberCookie(config, { userId }),
    async stop() {
      await unbridge();
      await server.stop(true);
      await container.dispose();
    },
  };
}

export interface ApiResult<T> {
  status: number;
  body: T;
}

export async function api<T = unknown>(
  instance: TestInstance,
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string } = {},
): Promise<ApiResult<T>> {
  const response = await fetch(instance.url + path, {
    method,
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T };
}

export interface FeedSocket {
  /** Snapshot frames, in order. */
  frames: BilliardsSnapshotMessage[];
  /** Relayed aims, in order. */
  aims: BilliardsAimMessage[];
  send: (message: unknown) => void;
  sendRaw: (text: string) => void;
  close: () => void;
}

/** Opens `/ws` (optionally signed in) and collects every billiards frame it receives, by kind. */
export async function openFeed(instance: TestInstance, cookie?: string): Promise<FeedSocket> {
  const socket = new WebSocket(`${instance.url.replace('http', 'ws')}/ws`, {
    headers: cookie ? { cookie } : {},
  } as unknown as string[]);
  const frames: BilliardsSnapshotMessage[] = [];
  const aims: BilliardsAimMessage[] = [];
  socket.onmessage = (event) => {
    const parsed = JSON.parse(String(event.data)) as { channel?: string };
    if (parsed.channel !== 'billiards') return;
    const message = parsed as BilliardsLiveMessage;
    if ('aim' in message) aims.push(message);
    else frames.push(message);
  };
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error('ws connect failed'));
  });
  return {
    frames,
    aims,
    send: (message) => socket.send(JSON.stringify(message)),
    sendRaw: (text) => socket.send(text),
    close: () => socket.close(),
  };
}

/** Polls until `ready()` or about `ms` have passed. */
export async function waitFor(ready: () => boolean, ms = 4000): Promise<void> {
  for (let waited = 0; waited < ms && !ready(); waited += 25) await Bun.sleep(25);
}
