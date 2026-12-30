import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createAccessFixture } from '@/test/access-fixture';
import { flightDevices, manageFlightDevice, APPROVE, TOOLS } from '../devices';
import { parseCall } from '../schema';
import { GET, POST } from '@/app/api/agent/flights/route';
import { POST as decide } from '@/app/api/agent/approval/route';
import { POST as mcp } from '@/app/api/mcp/route';

const boundary = vi.hoisted(() => ({ fixture: null as ReturnType<typeof createAccessFixture> | null }));
vi.mock('@/lib/sidedoor/access/service', async () => {
  const { createAccessFixture } = await import('@/test/access-fixture');
  const fixture = createAccessFixture();
  boundary.fixture = fixture;
  return { sharedAccess: fixture.access, SHARED_SESSION_COOKIE: 'ft-session' };
});
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: async () => ({ isAdmin: true }) },
    extractionConfig: { findUnique: async () => ({ multiUserMode: false }) },
    query: { findMany: async () => [] },
  },
}));

function request(token: string, body?: unknown, headers?: Record<string, string>) {
  return new NextRequest('http://localhost/api/mcp', {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  });
}

async function invoke(token: string, method: string, params: object) {
  const response = await mcp(request(token, { jsonrpc: '2.0', id: 1, method, params }));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  return response.json();
}

describe('self-hosted flight tool discovery', () => {
  let agent = '';
  let approver = '';
  beforeEach(async () => {
    vi.stubEnv('SELF_HOSTED', 'true');
    const fixture = boundary.fixture!;
    fixture.reset();
    await fixture.issue('account', true);
    agent = await manageFlightDevice(fixture.access, ['agent', 'account']);
    approver = await manageFlightDevice(fixture.access, ['approver', 'account']);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('negotiates an MCP connection and advertises only reads and previews', async () => {
    const connected = await invoke(agent, 'initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'demo-cli', version: '1.0' },
    });
    expect(connected.result.serverInfo.name).toBe('flight-finder');
    const discovered = await invoke(agent, 'tools/list', {});
    const catalog = (await (await GET(request(agent))).json()).data.tools;
    expect(discovered.result.tools).toEqual(catalog);
    expect(catalog.map((tool: { name: string }) => tool.name)).toEqual([
      'list_flights', 'flight_prices', 'track_flight', 'edit_flight', 'set_flight_active', 'delete_flight',
    ]);
    expect(catalog[2].inputSchema.required).toEqual(['origin', 'destination', 'date']);
    expect(catalog[2].inputSchema.additionalProperties).toBe(false);
    const list = await invoke(agent, 'tools/call', { name: 'list_flights', arguments: {} });
    expect(list.result.structuredContent.trackers).toEqual([]);
    const attempt = await invoke(agent, 'tools/call', { name: 'confirm', arguments: {} });
    expect(attempt.result.isError).toBe(true);
  });

  it('isolates credentials, rejects cookies and browser origins and never admits hosted tools', async () => {
    expect((await GET(request(''))).status).toBe(401);
    expect((await GET(request(approver))).status).toBe(401);
    expect((await decide(request(agent, {}))).status).toBe(401);
    expect((await GET(request(agent, undefined, { cookie: 'ft-session=other' }))).status).toBe(403);
    expect((await POST(request(agent, {}, { origin: 'https://invalid.example' }))).status).toBe(403);
    expect((await POST(request(agent, {}, { 'content-type': 'text/plain' }))).status).toBe(415);
    vi.stubEnv('SELF_HOSTED', 'false');
    expect((await mcp(request(agent, {}))).status).toBe(404);
    expect((await decide(request(approver, {}))).status).toBe(404);
  });

  it('lists and revokes only flight devices and enforces expiry on the next call', async () => {
    const fixture = boundary.fixture!;
    const service = flightDevices(fixture.access);
    const records = await manageFlightDevice(fixture.access, ['agents']);
    expect(records).not.toContain(agent);
    expect(records).not.toContain(approver);
    const [first, second] = JSON.parse(records);
    expect(first.scope).toBe(TOOLS);
    expect(second.scope).toBe(APPROVE);
    await manageFlightDevice(fixture.access, ['revoke-agent', first.id]);
    expect((await GET(request(agent))).status).toBe(401);
    await expect(service.authenticate(approver, [APPROVE])).resolves.toMatchObject({ id: second.id });
    fixture.advance(91 * 86400000);
    expect((await decide(request(approver, {}))).status).toBe(401);
  });

  it.each([
    ['track_flight', { origin: 'JFK', destination: 'MIA', date: '2099-02-30' }],
    ['track_flight', { origin: 'JFK', destination: 'MIA', date: '2099-02-28', userId: 'someone' }],
    ['delete_flight', { tracker: 'JFK-MIA' }],
    ['edit_flight', { tracker: 'JFK-MIA', label: 'hello\nConfirm' }],
    ['edit_flight', { tracker: 'JFK-MIA', maxPrice: '125' }],
    ['set_flight_active', { tracker: 'JFK-MIA', active: 'no' }],
    ['list_flights', { deleteToken: 'secret' }],
  ])('rejects malformed or untrusted input to %s', (name, args) => {
    expect(() => parseCall({ name, arguments: args })).toThrow('Invalid flight request');
  });
});
