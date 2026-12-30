import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach } from 'vitest';

export const timing = { firstRetryMs: 10, maxRetryMs: 40, silenceMs: 150 };

const cleanups: (() => void)[] = [];
export const cleanUpLater = (cleanup: () => void): void => {
  cleanups.push(cleanup);
};
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

export const sendEvent = (res: ServerResponse, event: string, data: unknown): void => {
  if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
};

type Handler = (req: IncomingMessage, res: ServerResponse, body: any, count: number) => void;

/** A tiny API whose behaviour each test chooses, to create failures the real one rarely shows. */
export async function fakeApi(handlers: { stream?: Handler; evaluate?: Handler; events?: Handler }) {
  const counts = { stream: 0, evaluate: 0, events: 0 };
  const server = createServer((req, res) => {
    const name = req.url?.split('/').at(-1) as keyof typeof counts;
    let text = '';
    req.on('data', (chunk: Buffer) => (text += chunk.toString()));
    req.on('end', () => {
      counts[name] += 1;
      const handler = handlers[name] ?? ((_req, reply) => reply.end('{}'));
      handler(req, res, text ? JSON.parse(text) : undefined, counts[name]);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  cleanUpLater(() => {
    server.closeAllConnections();
    server.close();
  });
  return { counts, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` };
}
