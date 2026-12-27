import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { createAccessFixture } from '@/test/access-fixture';

const boundary = vi.hoisted(() => ({ fixture: null as ReturnType<typeof createAccessFixture> | null }));
vi.mock('@/lib/prisma', () => ({ prisma: {
  sidedoorState: { findUnique: async () => ({ state: await boundary.fixture!.access.store.read() }) },
} }));
vi.mock('@/lib/sidedoor/access/service', async () => {
  const { createAccessFixture } = await import('@/test/access-fixture');
  const { FlightFinderAccessStore } = await import('@/lib/sidedoor/access/access-store');
  const fixture = createAccessFixture();
  boundary.fixture = fixture;
  return { sharedAccess: fixture.access, sharedAccessStore: new FlightFinderAccessStore(), SHARED_SESSION_COOKIE: 'ft-session' };
});

const folder = mkdtempSync(join(tmpdir(), 'flight-finder-robots-'));
process.env.ANALYTICS_DB_PATH = join(folder, 'analytics.db');
const { getRawDb } = await import('@/lib/analytics/db');
const { middleware } = await import('./middleware');

const ROBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const BROWSER = {
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
  accept: 'text/html',
  'accept-language': 'en',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
};

// The proxy in front ends https, so the server itself never answers https.
function open(path: string, headers: Record<string, string>) {
  return middleware(new NextRequest(`https://finder.example${path}`, {
    headers: { host: 'finder.example', 'x-forwarded-proto': 'https', 'x-forwarded-for': '192.0.2.1', ...headers },
  }));
}

function rows() {
  return getRawDb().prepare('SELECT path, referrer, bot_score, is_bot FROM page_events ORDER BY id').all();
}

// The hosted instance: no password and open to everybody.
beforeEach(async () => {
  getRawDb().exec('DELETE FROM page_events');
  boundary.fixture!.reset();
  await boundary.fixture!.access.store.transact(state => { state.initializations.push('flight-finder-platform-v1'); });
});
afterAll(() => {
  getRawDb().close();
  rmSync(folder, { recursive: true });
});

it('counts a robot behind a proxy that ends https', async () => {
  const response = await open('/explore', { 'user-agent': ROBOT, referer: 'https://search.example/' });
  expect(response.status).toBe(200);
  expect(rows()).toEqual([{ path: '/explore', referrer: 'https://search.example/', bot_score: 3, is_bot: 1 }]);
});

it('suspects a client that sends no browser headers', async () => {
  await open('/', { 'user-agent': BROWSER['user-agent'] });
  expect(rows()).toEqual([{ path: '/', referrer: null, bot_score: 2, is_bot: 1 }]);
});

it('leaves people to their browser, which knows whether a page was shown', async () => {
  await open('/', BROWSER);
  await open('/explore', { ...BROWSER, rsc: '1', 'next-router-prefetch': '1' });
  expect(rows()).toEqual([]);
});

it('does not take its own pages for the source of a robot', async () => {
  await open('/explore', { 'user-agent': ROBOT, referer: 'https://finder.example/' });
  expect(rows()).toMatchObject([{ path: '/explore', referrer: null }]);
});

it('counts no robots on admin pages and in the API', async () => {
  await open('/admin', { 'user-agent': ROBOT });
  await open('/api/health', { 'user-agent': ROBOT });
  expect(rows()).toEqual([]);
});
