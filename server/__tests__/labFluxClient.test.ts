import { describe, expect, it } from 'vitest';

import { FluxClient, parseSse } from '../src/lab/fluxClient.js';

describe('parseSse', () => {
  it('splits complete messages and keeps the tail', () => {
    const { messages, rest } = parseSse(
      'event: instantane\ndata: {"a":1}\n\n: battement\n\nevent: evenement\ndata: {"b"',
    );
    expect(messages).toEqual([{ event: 'instantane', data: '{"a":1}' }]);
    expect(rest).toBe('event: evenement\ndata: {"b"');
  });

  it('joins multi-line data and accepts CRLF', () => {
    const { messages } = parseSse('data: un\r\ndata: deux\r\n\r\n');
    expect(messages).toEqual([{ event: 'message', data: 'un\ndeux' }]);
  });
});

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

describe('FluxClient', () => {
  it('sends the token, delivers snapshot then events, and reports the connection', async () => {
    const seen: string[] = [];
    let auth = '';
    let client: FluxClient | undefined;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      auth = new Headers(init?.headers).get('authorization') ?? '';
      return new Response(
        streamOf([
          'event: evenement\ndata: {"type":"avant"}\n\n',
          'event: instantane\ndata: {"agents":{}}\n\n: battement\n\n',
          'event: evenement\ndata: {"type":"tour.debut"}\n\n',
          'event: evenement\ndata: pas du json\n\n',
        ]),
        { status: 200 },
      );
    }) as typeof fetch;
    client = new FluxClient(
      'https://flux.test/v1/flux',
      'jeton-de-test',
      {
        snapshot: () => seen.push('snapshot'),
        event: (data) => seen.push(`event:${(data as { type: string }).type}`),
        online: (isOnline) => {
          seen.push(isOnline ? 'online' : 'offline');
          if (!isOnline) client?.stop();
        },
      },
      { fetchImpl, minDelayMs: 1 },
    );
    await client.start();
    expect(auth).toBe('Bearer jeton-de-test');
    expect(seen).toEqual(['snapshot', 'online', 'event:tour.debut', 'offline']);
  });

  it('backs off on refusal without throwing', async () => {
    let calls = 0;
    let client: FluxClient | undefined;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 3) client?.stop();
      return new Response('non', { status: 401 });
    }) as typeof fetch;
    const logs: string[] = [];
    client = new FluxClient(
      'https://flux.test/v1/flux',
      'mauvais',
      { snapshot: () => {}, event: () => {}, online: () => {}, log: (m) => logs.push(m) },
      { fetchImpl, minDelayMs: 1, maxDelayMs: 4 },
    );
    await client.start();
    expect(calls).toBe(3);
    expect(logs[0]).toContain('HTTP 401');
    expect(logs.join(' ')).not.toContain('mauvais');
  });
});
