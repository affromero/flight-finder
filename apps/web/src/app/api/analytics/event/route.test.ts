import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

const boundary = vi.hoisted(() => ({ counts: new Map<string, number>(), down: false }));

vi.mock('@/lib/redis', () => ({
  redis: {
    incr: async (key: string) => {
      if (boundary.down) throw new Error('Redis is down');
      const count = (boundary.counts.get(key) ?? 0) + 1;
      boundary.counts.set(key, count);
      return count;
    },
    expire: async () => 1,
  },
}));

const folder = mkdtempSync(join(tmpdir(), 'flight-finder-views-'));
process.env.ANALYTICS_DB_PATH = join(folder, 'analytics.db');
const { getRawDb } = await import('@/lib/analytics/db');
const { POST } = await import('./route');

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

const view = () => ({ viewId: randomUUID(), path: '/explore', duration: 0, scrollDepth: 0 });

function send(body: unknown, { ip = '192.0.2.1', userAgent = FIREFOX } = {}) {
  return POST(new NextRequest('http://web:3003/api/analytics/event', {
    method: 'POST',
    headers: { host: 'finder.example', 'x-forwarded-for': ip, 'user-agent': userAgent },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
}

function rows() {
  return getRawDb()
    .prepare('SELECT path, referrer, duration_ms, scroll_depth, bot_score, device FROM page_events ORDER BY id')
    .all();
}

beforeEach(() => {
  getRawDb().exec('DELETE FROM page_events; DELETE FROM daily_salts;');
  boundary.counts.clear();
  boundary.down = false;
  vi.stubEnv('TRUSTED_FORWARDED_FOR', 'true');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(() => {
  getRawDb().close();
  rmSync(folder, { recursive: true });
});

it('counts a shown page once and keeps its longest time and deepest scroll', async () => {
  const page = view();
  expect((await send(page)).status).toBe(200);
  await send({ ...page, duration: 42_000, scrollDepth: 0.8 });
  await send({ ...page, duration: 900, scrollDepth: 0.1 });
  expect(rows()).toEqual([
    { path: '/explore', referrer: null, duration_ms: 42_000, scroll_depth: 0.8, bot_score: 0, device: 'desktop' },
  ]);
});

it('stores the country of a visitor, and none for an address without one', async () => {
  await send(view(), { ip: '8.8.8.8' });
  await send(view(), { ip: '2001:4860:4860::8888' });
  await send(view(), { ip: '192.0.2.1' });
  const countries = getRawDb().prepare('SELECT country FROM page_events ORDER BY id').pluck().all();
  expect(countries).toEqual(['US', 'US', null]);
});

it('counts the same page again when it is opened again', async () => {
  await send(view());
  await send(view());
  expect(rows()).toHaveLength(2);
});

it('keeps adding to a page that stays open over midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-01T23:55:00Z'));
  const page = view();
  await send(page);
  vi.setSystemTime(new Date('2026-03-02T00:05:00Z'));
  await send({ ...page, duration: 600_000 });
  expect(rows()).toMatchObject([{ duration_ms: 600_000 }]);
});

it('lets nobody else change a counted page', async () => {
  const page = view();
  await send(page);
  await send({ ...page, duration: 1000 }, { ip: '192.0.2.2' });
  await send({ ...page, duration: 1000, path: '/' });
  expect(rows()).toMatchObject([{ path: '/explore', duration_ms: 0 }]);
});

it.each([
  ['a robot that names itself', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ['a robot known only by its address', 'Mozilla/5.0 Chrome/140.0 Safari/537.36 (+https://robots.example/about)'],
  ['a browser without a screen', 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/140.0 Safari/537.36'],
])('does not count %s as a person', async (_, userAgent) => {
  expect((await send(view(), { userAgent })).status).toBe(200);
  expect(rows()).toEqual([]);
});

it('names other websites as the source, never its own pages', async () => {
  await send({ ...view(), referrer: 'https://search.example/results' });
  await send({ ...view(), referrer: 'https://finder.example/explore' });
  await send({ ...view(), referrer: 'not an address' });
  expect(rows()).toMatchObject([{ referrer: 'https://search.example/results' }, { referrer: null }, { referrer: null }]);
});

it('stops counting new pages from an address that opens too many', async () => {
  const first = view();
  await send(first);
  for (let page = 1; page < 60; page++) await send(view());
  expect((await send(view())).status).toBe(429);
  expect(rows()).toHaveLength(60);
  expect((await send({ ...first, duration: 5000 })).status).toBe(200);
  expect((await send(view(), { ip: '192.0.2.2' })).status).toBe(200);
});

it('keeps counting while the limiter is out of order', async () => {
  boundary.down = true;
  expect((await send(view())).status).toBe(200);
  expect(rows()).toHaveLength(1);
});

it('counts nothing on a self-hosted instance', async () => {
  vi.stubEnv('SELF_HOSTED', 'true');
  expect((await send(view())).status).toBe(404);
  expect(rows()).toEqual([]);
});

it.each([
  ['a negative time', { duration: -1 }],
  ['a time beyond half an hour', { duration: 1_800_001 }],
  ['a missing time', { duration: null }],
  ['a scroll depth beyond the page', { scrollDepth: 1.1 }],
  ['another website', { path: 'https://other.example/' }],
  ['a path that leads to another website', { path: '//other.example' }],
  ['a path with a query', { path: '/explore?token=secret' }],
  ['an admin page', { path: '/admin/analytics' }],
  ['a made-up id', { viewId: 'invalid' }],
  ['an overlong source', { referrer: `https://search.example/${'a'.repeat(1024)}` }],
])('refuses %s', async (_, change) => {
  expect((await send({ ...view(), ...change })).status).toBe(400);
  expect(rows()).toEqual([]);
});

it('refuses bodies that are no JSON or too long', async () => {
  expect((await send('{')).status).toBe(400);
  expect((await send('null')).status).toBe(400);
  expect((await send('x'.repeat(5000))).status).toBe(413);
  expect(rows()).toEqual([]);
});
