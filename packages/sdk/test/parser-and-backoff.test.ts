import { describe, expect, it } from 'vitest';
import { defaultTiming, retryDelay, wait } from '../src/backoff.js';
import { SseParser } from '../src/sse-parser.js';

describe('SseParser', () => {
  const text = 'event: a\ndata: {"n":1}\n\n: ping\n\nevent: b\r\ndata: one\r\ndata: two\r\n\r\ndata: x\n\n';
  const expected = [
    { event: 'a', data: '{"n":1}' },
    { event: 'b', data: 'one\ntwo' },
    { event: 'message', data: 'x' },
  ];

  it('gives the same events wherever the network splits the text', () => {
    for (let cut = 0; cut <= text.length; cut++) {
      const parser = new SseParser();
      const events = [...parser.push(text.slice(0, cut)), ...parser.push(text.slice(cut))];
      expect(events, `cut at ${String(cut)}`).toEqual(expected);
    }
  });

  it('works one character at a time and holds back an unfinished event', () => {
    const parser = new SseParser();
    expect(Array.from(text).flatMap((character) => parser.push(character))).toEqual(expected);
    expect(parser.push('event: late\ndata: 1\n')).toEqual([]);
  });
});

describe('retryDelay', () => {
  const longest = (failures: number) => retryDelay(failures, defaultTiming, () => 1);

  it('doubles up to 30 seconds', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 1000].map(longest)).toEqual([
      1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000,
    ]);
  });

  it('is shortened by up to half, so clients spread out', () => {
    expect(retryDelay(2, defaultTiming, () => 0)).toBe(2000);
    expect(retryDelay(2, defaultTiming, () => 0.5)).toBe(3000);
  });
});

describe('wait', () => {
  it('ends early when cancelled, including before it starts', async () => {
    const started = Date.now();
    const controller = new AbortController();
    const waiting = wait(60_000, controller.signal);
    controller.abort();
    await waiting;
    await wait(60_000, controller.signal);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
