/**
 * Server-Sent Events client for the lab event broadcaster (ADR-014).
 *
 * Read-only: it sends nothing but the bearer token. Reconnects with a growing
 * delay, and treats a silent connection (no heartbeat) as lost.
 */

export interface FluxHandlers {
  snapshot(data: unknown): void;
  event(data: unknown): void;
  /** Connection state as the office should show it. */
  online(isOnline: boolean): void;
  log?(message: string): void;
}

export interface FluxOptions {
  fetchImpl?: typeof fetch;
  minDelayMs?: number;
  maxDelayMs?: number;
  /** Abort a connection that stays silent this long (the broadcaster beats every 15 s). */
  idleTimeoutMs?: number;
}

export interface SseMessage {
  event: string;
  data: string;
}

/** Split a buffer into complete SSE messages; returns them and the unparsed tail. */
export function parseSse(buffer: string): { messages: SseMessage[]; rest: string } {
  const messages: SseMessage[] = [];
  const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line === '' || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (data.length > 0) messages.push({ event, data: data.join('\n') });
  }
  return { messages, rest };
}

export class FluxClient {
  private stopped = true;
  private controller: AbortController | null = null;
  private wake: (() => void) | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly minDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly idleTimeoutMs: number;

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly handlers: FluxHandlers,
    options: FluxOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.minDelayMs = options.minDelayMs ?? 1_000;
    this.maxDelayMs = options.maxDelayMs ?? 30_000;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 45_000;
  }

  start(): Promise<void> {
    this.stopped = false;
    return this.loop();
  }

  stop(): void {
    this.stopped = true;
    this.controller?.abort();
    this.wake?.();
  }

  private async loop(): Promise<void> {
    let delay = this.minDelayMs;
    while (!this.stopped) {
      const gotSnapshot = await this.connectOnce();
      this.handlers.online(false);
      if (this.stopped) break;
      delay = gotSnapshot ? this.minDelayMs : Math.min(delay * 2, this.maxDelayMs);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  /** One connection; resolves when it ends. True when a snapshot was received. */
  private async connectOnce(): Promise<boolean> {
    const controller = new AbortController();
    this.controller = controller;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const armIdle = () => {
      if (idle) clearTimeout(idle);
      idle = setTimeout(() => controller.abort(), this.idleTimeoutMs);
    };
    let gotSnapshot = false;
    try {
      armIdle();
      const response = await this.fetchImpl(this.url, {
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        this.handlers.log?.(`[Pixel Agents] Lab flux: HTTP ${response.status}`);
        return false;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        armIdle();
        buffer += decoder.decode(value, { stream: true });
        const { messages, rest } = parseSse(buffer);
        buffer = rest;
        for (const message of messages) {
          let data: unknown;
          try {
            data = JSON.parse(message.data);
          } catch {
            continue;
          }
          if (message.event === 'instantane') {
            gotSnapshot = true;
            this.handlers.snapshot(data);
            this.handlers.online(true);
          } else if (message.event === 'evenement' && gotSnapshot) {
            this.handlers.event(data);
          }
        }
      }
    } catch (error) {
      if (!this.stopped) {
        const reason = error instanceof Error ? error.message : String(error);
        this.handlers.log?.(`[Pixel Agents] Lab flux: connection lost (${reason})`);
      }
    } finally {
      if (idle) clearTimeout(idle);
      this.controller = null;
    }
    return gotSnapshot;
  }
}
