/**
 * QG server (lab fork, ADR-016 decision 10): the office of the lab's agents, online for the
 * lab's admins, read-only.
 *
 * It serves the office page and ONE WebSocket, nothing else: no hook endpoint, no terminal,
 * no usage route, no layout saving. Every client is "unprivileged" in the upstream sense:
 * the office hides its controls and every message but `webviewReady` is refused
 * (clientMessageHandler). Its only data source is the lab broadcaster's stream, read with a
 * consumer token of its own. Authentication (admins, two factors) and the tailnet-only
 * entry are the reverse proxy's job; this process listens on an internal network only.
 *
 * Environment:
 *   LAB_QG_FLUX_URL         stream URL (http:// allowed: internal Docker network)
 *   LAB_QG_FLUX_TOKEN       the consumer token (from the lab's SOPS secrets at deploy time),
 *   LAB_QG_FLUX_TOKEN_FILE  ...or a file holding it
 *   LAB_QG_PORT             listen port (default 8080)
 *   LAB_QG_HOST             listen address (default 0.0.0.0)
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';

import { agentCreatedMessage } from '../../agentMessages.js';
import { AgentStateStore } from '../../agentStateStore.js';
import { buildAssetCache } from '../../assetReload.js';
import { handleClientMessage } from '../../clientMessageHandler.js';
import { FileStateAdapter } from '../../fileStateAdapter.js';
import type { AgentState } from '../../types.js';
import { PRIVILEGED_BROADCAST_TYPES } from '../../usageLimits.js';
import { isAllowedWebSocketOrigin } from '../../wsAuth.js';
import { FluxClient } from '../fluxClient.js';
import { LabBridge } from '../labBridge.js';

const MIN_TOKEN_LENGTH = 32;
/** Above this, a client is dropped rather than buffered for (slow or gone). */
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
/** Messages a client may send per minute (only webviewReady does anything). */
const MAX_CLIENT_MESSAGES_PER_MIN = 30;
/** Largest client message read, in bytes. */
const MAX_CLIENT_MESSAGE_BYTES = 4096;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} manquant`);
  return value;
}

export function readToken(env: NodeJS.ProcessEnv): string {
  const file = env.LAB_QG_FLUX_TOKEN_FILE?.trim();
  const token = (file ? fs.readFileSync(file, 'utf8') : (env.LAB_QG_FLUX_TOKEN ?? '')).trim();
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`jeton du flux absent ou trop court (${MIN_TOKEN_LENGTH} caractères au moins)`);
  }
  return token;
}

interface Socket {
  readyState: number;
  bufferedAmount: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', cb: (data: Buffer | string) => void): void;
  on(event: 'close', cb: () => void): void;
}

const OPEN = 1;

function safeSend(socket: Socket, message: unknown): void {
  if (socket.readyState !== OPEN) return;
  if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
    socket.close(1013, 'trop lent');
    return;
  }
  socket.send(JSON.stringify(message));
}

async function main(): Promise<void> {
  const distRoot = __dirname;
  const staticDir = path.join(distRoot, 'webview');
  const url = required('LAB_QG_FLUX_URL');
  const token = readToken(process.env);
  const port = Number(process.env.LAB_QG_PORT ?? 8080);
  const host = process.env.LAB_QG_HOST ?? '0.0.0.0';

  // Bundled assets only: no external asset directory on a server.
  const cache = await buildAssetCache(distRoot, []);
  const store = new AgentStateStore();
  store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));

  const bridge = new LabBridge(store);
  const client = new FluxClient(url, token, {
    snapshot: (data) => bridge.snapshot(data),
    event: (data) => bridge.event(data),
    online: (isOnline) => bridge.setOnline(isOnline),
    log: (message) => console.log(message),
  });

  const app = Fastify({ logger: false, bodyLimit: MAX_CLIENT_MESSAGE_BYTES });
  await app.register(fastifyWebsocket, { options: { maxPayload: MAX_CLIENT_MESSAGE_BYTES } });
  await app.register(fastifyStatic, { root: staticDir, prefix: '/', index: ['index.html'] });

  app.get('/healthz', async () => ({ ok: true }));

  app.get('/ws', { websocket: true }, (raw, request) => {
    const socket = raw as unknown as Socket;
    if (!isAllowedWebSocketOrigin(request.headers.origin, request.headers.host)) {
      socket.close(4003, 'origine refusée');
      return;
    }
    const onAdded = (id: number, agent: AgentState) =>
      safeSend(socket, agentCreatedMessage(id, agent));
    const onRemoved = (id: number) => safeSend(socket, { type: 'agentClosed', id });
    const onBroadcast = (message: Record<string, unknown>) => {
      if (PRIVILEGED_BROADCAST_TYPES.has(String(message.type))) return;
      safeSend(socket, message);
    };
    store.on('agentAdded', onAdded);
    store.on('agentRemoved', onRemoved);
    store.on('broadcast', onBroadcast);

    let windowStart = Date.now();
    let count = 0;
    socket.on('message', (data) => {
      const now = Date.now();
      if (now - windowStart > 60_000) {
        windowStart = now;
        count = 0;
      }
      if (++count > MAX_CLIENT_MESSAGES_PER_MIN) {
        socket.close(1008, 'trop de messages');
        return;
      }
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      if (typeof msg !== 'object' || msg === null) return;
      // Read-only, always: privileged is never granted here.
      handleClientMessage(msg, (m) => safeSend(socket, m), { store, cache, privileged: false });
    });
    socket.on('close', () => {
      store.off('agentAdded', onAdded);
      store.off('agentRemoved', onRemoved);
      store.off('broadcast', onBroadcast);
    });
  });

  const stop = async () => {
    client.stop();
    bridge.dispose();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop());
  process.on('SIGINT', () => void stop());

  await app.listen({ port, host });
  console.log(`[QG] en écoute sur ${host}:${port}, flux ${new URL(url).host}`);
  void client.start();
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(`[QG] arrêt : ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
