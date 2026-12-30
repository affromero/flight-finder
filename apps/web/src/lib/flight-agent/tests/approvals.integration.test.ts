import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as call } from '@/app/api/agent/flights/route';
import { POST as approve } from '@/app/api/agent/approval/route';
import { POST as mcp } from '@/app/api/mcp/route';
import { prisma } from '@/lib/prisma';
import { redis } from '@/lib/redis';
import { sharedAccess, sharedAccessStore } from '@/lib/sidedoor/access/service';
import { manageFlightDevice } from '../devices';

const scrape = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('@/lib/scraper/run-scrape', () => ({ runFullScrapeForQuery: scrape }));

const track = {
  name: 'track_flight',
  arguments: { origin: 'ORD', destination: 'SFO', date: '2099-04-02', maxPrice: 300, currency: 'USD' },
};
const sample = {
  rawInput: 'Demo flight', origin: 'ORD', destination: 'SFO', originName: 'Chicago', destinationName: 'San Francisco',
  dateFrom: new Date('2099-04-02'), dateTo: new Date('2099-04-09'), expiresAt: new Date('2099-04-03'), currency: 'USD',
};

function request(token: string, body: unknown) {
  return new NextRequest('http://localhost/api/agent/flights', {
    method: 'POST', headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
}

describe.skipIf(process.env.FLIGHT_AGENT_INTEGRATION_TESTS !== '1')('flight approvals against PostgreSQL and Redis', () => {
  let agent = '';
  let approver = '';
  let owner = '';

  async function run(name: string, args: object) {
    return call(request(agent, { name, arguments: args }));
  }
  async function propose(name: string, args: object): Promise<string> {
    const response = await run(name, args);
    expect(response.status).toBe(200);
    return (await response.json()).data.proposalId;
  }
  function decide(proposalId: string, decision = 'confirm', token = approver) {
    return approve(request(token, { proposalId, decision }));
  }
  async function pair() {
    agent = await manageFlightDevice(sharedAccess, ['agent', owner]);
    approver = await manageFlightDevice(sharedAccess, ['approver', owner]);
  }
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? 'http://invalid');
    if (url.hostname !== '127.0.0.1' || url.port !== '55442' || url.pathname !== '/security_test' ||
        process.env.REDIS_URL !== 'redis://127.0.0.1:55443/15') throw new Error('Expected the disposable account test services.');
    vi.stubEnv('SELF_HOSTED', 'true');
    await sharedAccessStore.initialize();
    await sharedAccess.claimOwner(await sharedAccess.issueOperatorToken(), 'demo-owner', 'sample-local-password', 'household');
    const state = await sharedAccessStore.read();
    owner = state.principals.find(p => p.role === 'owner')!.id;
    await sharedAccess.store.transact(snapshot => {
      snapshot.principals.push({ id: 'traveler', name: 'traveler', role: 'member', passwordHash: null, epoch: 0, createdAt: Date.now() });
    });
    await pair();
  });
  beforeEach(async () => {
    await prisma.query.deleteMany();
    await prisma.extractionConfig.upsert({
      where: { id: 'singleton' }, create: { id: 'singleton', multiUserMode: false }, update: { multiUserMode: false },
    });
    scrape.mockClear();
  });
  afterAll(async () => {
    redis?.disconnect();
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  it('uses a real MCP preview and accepts one of two simultaneous confirmations with one initial scrape', async () => {
    const response = await mcp(request(agent, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: track }));
    const { result } = await response.json();
    expect(result.structuredContent.text).toContain('ORD to SFO');
    expect(result.structuredContent.status).toBe('awaiting_approval');
    expect(await prisma.query.count()).toBe(0);
    expect(scrape).not.toHaveBeenCalled();
    const id = result.structuredContent.proposalId;
    const both = await Promise.all([decide(id), decide(id)]);
    expect(both.map(r => r.status).sort()).toEqual([200, 409]);
    const saved = await prisma.query.findFirstOrThrow();
    expect(saved).toMatchObject({ origin: 'ORD', destination: 'SFO', maxPrice: 300, tripType: 'one_way', userId: null });
    expect(scrape.mock.calls).toEqual([[saved.id]]);
    const receipt = await both.find(r => r.ok)!.text();
    expect(receipt).not.toContain(saved.deleteToken);
    expect(receipt).toContain(saved.id.slice(-8));
  });

  it('consumes cancellation and refuses expired proposals and client-supplied changes', async () => {
    const id = await propose(track.name, track.arguments);
    expect((await approve(request(approver, { proposalId: id, decision: 'confirm', maxPrice: 100 }))).status).toBe(400);
    expect((await decide(id, 'cancel')).status).toBe(200);
    expect((await decide(id)).status).toBe(409);
    const expired = await propose(track.name, track.arguments);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301000);
    try {
      expect((await decide(expired)).status).toBe(409);
    } finally { now.mockRestore(); }
    expect(await prisma.query.count()).toBe(0);
  });

  it('respects solo and multi-user scope, including for prices, ambiguous routes and other approvers', async () => {
    await prisma.query.createMany({ data: [
      { ...sample, userId: 'traveler' }, { ...sample, userId: owner, isSeed: true },
      { ...sample }, { ...sample, userId: owner, active: false },
    ] });
    const target = { tracker: 'ORD-SFO' };
    expect((await run('flight_prices', target)).status).toBe(409);
    const other = await manageFlightDevice(sharedAccess, ['approver', 'traveler']);
    const solo = await propose(track.name, track.arguments);
    expect((await decide(solo, 'confirm', other)).status).toBe(401);
    await prisma.extractionConfig.update({ where: { id: 'singleton' }, data: { multiUserMode: true } });
    expect((await decide(solo)).status).toBe(409);
    const list = await (await run('list_flights', {})).json();
    expect(list.data.trackers).toMatchObject([{ active: false }]);
    const foreign = await prisma.query.findFirstOrThrow({ where: { userId: 'traveler' } });
    expect((await run('flight_prices', { tracker: foreign.id.slice(-8) })).status).toBe(404);
    const id = await propose('set_flight_active', { ...target, active: true });
    expect((await decide(id, 'confirm', other)).status).toBe(409);
    expect((await decide(id)).status).toBe(200);
    expect(await prisma.query.count({ where: { active: false } })).toBe(0);
  });

  it('uses the current matching fare, omitting booking links, stale sales and nonmatching flights', async () => {
    const row = await prisma.query.create({ data: { ...sample, maxStops: 0 } });
    const data = { queryId: row.id, travelDate: row.dateFrom, airline: 'Example Air', departureTime: '10:00', bookingUrl: 'https://booking.example/secret' };
    await prisma.priceSnapshot.createMany({ data: [
      { ...data, price: 90, flightNumber: 'AA 100', scrapedAt: new Date('2026-01-02') },
      { ...data, price: 90, flightNumber: 'AA 100', status: 'sold_out', scrapedAt: new Date('2026-01-03') },
      { ...data, price: 120, flightNumber: 'AA 120', departureTime: '14:05', stops: 1 },
      { ...data, price: 210, flightNumber: 'AA 210', departureTime: '18:30' },
    ] });
    const result = await (await run('flight_prices', { tracker: 'ORD-SFO' })).json();
    expect(result.data.fare).toMatchObject({ price: 210, currency: 'USD' });
    expect(JSON.stringify(result)).not.toContain('booking.example');
  });

  it('shows all grouped dates for cascades while limiting a label and a single deletion to their chosen tracker', async () => {
    const first = await prisma.query.create({ data: { ...sample, groupId: 'trip' } });
    const second = await prisma.query.create({ data: { ...sample, groupId: 'trip', dateFrom: new Date('2099-04-03') } });
    const target = { tracker: first.id.slice(-8) };
    const edit = await (await run('edit_flight', { ...target, maxPrice: 220 })).json();
    expect(edit.data.text).toContain('2099-04-02');
    expect(edit.data.text).toContain('2099-04-03');
    expect((await decide(edit.data.proposalId)).status).toBe(200);
    expect(await prisma.query.count({ where: { maxPrice: 220 } })).toBe(2);
    expect(await prisma.queryEditEvent.count({ where: { userId: owner } })).toBe(2);
    const label = await propose('edit_flight', { ...target, label: 'Spring' });
    expect((await decide(label)).status).toBe(200);
    expect(await prisma.query.count({ where: { label: 'Spring' } })).toBe(1);
    const pause = await propose('set_flight_active', { ...target, active: false });
    expect((await decide(pause)).status).toBe(200);
    expect(await prisma.query.count({ where: { active: false } })).toBe(2);
    const remove = await propose('delete_flight', { ...target, scope: 'single' });
    expect((await decide(remove)).status).toBe(200);
    expect((await prisma.query.findMany()).map(q => q.id)).toEqual([second.id]);
  });

  it('refuses stale edits, new group members and mixed-owner groups', async () => {
    const row = await prisma.query.create({ data: { ...sample, groupId: 'trip' } });
    const target = { tracker: row.id.slice(-8), scope: 'group' };
    const edit = await propose('edit_flight', { tracker: target.tracker, maxPrice: 300 });
    await prisma.query.update({ where: { id: row.id }, data: { maxPrice: 99 } });
    expect((await decide(edit)).status).toBe(409);
    const initial = await propose('delete_flight', target);
    const extra = await prisma.query.create({ data: { ...sample, groupId: 'trip' } });
    expect((await decide(initial)).status).toBe(409);
    await prisma.query.update({ where: { id: extra.id }, data: { userId: 'traveler' } });
    expect((await run('delete_flight', target)).status).toBe(409);
    expect(await prisma.query.count()).toBe(2);
    await prisma.query.update({ where: { id: extra.id }, data: { userId: null } });
    expect((await decide(await propose('delete_flight', target))).status).toBe(200);
    expect(await prisma.query.count()).toBe(0);
  });

  it('applies a label and a price limit together if the group has only one date', async () => {
    const row = await prisma.query.create({ data: { ...sample, groupId: 'trip' } });
    const id = await propose('edit_flight', { tracker: row.id.slice(-8), maxPrice: 200, label: 'Weekend' });
    expect((await decide(id)).status).toBe(200);
    expect(await prisma.query.findFirstOrThrow()).toMatchObject({ label: 'Weekend', maxPrice: 200 });
  });

  it('limits new previews per device without blocking reads or cancelling existing previews', async () => {
    const device = await manageFlightDevice(sharedAccess, ['agent', owner, 'Extra client']);
    const first = await call(request(device, track));
    const { data } = await first.json();
    for (let i = 1; i < 30; i++) expect((await call(request(device, track))).status).toBe(200);
    expect((await call(request(device, track))).status).toBe(429);
    expect((await call(request(device, { name: 'list_flights', arguments: {} }))).status).toBe(200);
    expect((await run(track.name, track.arguments)).status).toBe(200);
    expect((await decide(data.proposalId, 'cancel')).status).toBe(200);
    expect(await prisma.query.count()).toBe(0);
  });

  it('blocks a pending change after the requesting device is revoked', async () => {
    const id = await propose(track.name, track.arguments);
    const list = JSON.parse(await manageFlightDevice(sharedAccess, ['agents']));
    const record = list.find((item: { name: string }) => item.name === 'Flight agent');
    await manageFlightDevice(sharedAccess, ['revoke-agent', record.id]);
    expect((await decide(id)).status).toBe(401);
    expect(await prisma.query.count()).toBe(0);
    await pair();
  });
});
