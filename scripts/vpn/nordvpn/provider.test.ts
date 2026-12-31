import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { chromium } from 'playwright';
import { NordVpnLab } from './provider.ts';

// Only used as inputs to the app's local country database. No connections to these IPs.
const us = '8.8.8.8';
const de = '193.99.144.80';
const offline = { connected: false, currentCountry: null, currentLocation: null };

async function listen(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
async function fixture(t: TestContext) {
  const key = randomBytes(32).toString('hex');
  const state = {
    running: false,
    country: 'United States',
    ip: us,
    proxyIp: '',
    leaked: false,
    writes: [] as string[],
    failed: false,
    override: undefined as Handler | undefined,
  };
  const controlPort = await listen(t, createServer(async (req, res) => {
    if (req.headers['x-api-key'] !== key) {
      res.writeHead(401).end('sample error must stay private');
      return;
    }
    if (state.override) return state.override(req, res);
    const route = req.method + ' ' + req.url;
    if (route === 'GET /v1/vpn/status') {
      res.end(JSON.stringify({ status: state.running ? 'running' : 'stopped' }));
      return;
    }
    if (route === 'GET /v1/publicip/ip') {
      res.end(JSON.stringify({ public_ip: state.ip }));
      return;
    }
    if (req.method !== 'PUT' || req.headers['content-type'] !== 'application/json') {
      res.writeHead(403).end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += String(chunk);
    state.writes.push(body);
    if (route === 'PUT /v1/vpn/status') {
      const requested = JSON.parse(body).status;
      if (!['running', 'stopped'].includes(requested)) return void res.writeHead(400).end();
      const already = state.running === (requested === 'running');
      if (!state.failed) state.running = requested === 'running';
      res.end(JSON.stringify({ outcome: (already ? 'already ' : '') + requested }));
      return;
    }
    if (route !== 'PUT /v1/vpn/settings') return void res.writeHead(403).end();
    const selected = JSON.parse(body).provider?.server_selection?.countries;
    if (selected?.length !== 1 || !['Germany', 'United States'].includes(selected[0])) {
      res.writeHead(400).end();
      return;
    }
    if (selected[0] === state.country) return void res.end('settings left unchanged');
    state.country = selected[0];
    state.ip = state.country === 'Germany' ? de : us;
    state.running = true;
    res.end('running');
  }));
  const proxyPort = await listen(t, createServer((req, res) => {
    if (req.headers['x-api-key'] || req.headers.authorization) state.leaked = true;
    if (req.method !== 'GET' || req.url !== 'http://address.test/ip' || req.headers.host !== 'address.test') {
      res.writeHead(403).end();
      return;
    }
    if (!state.running) return void res.writeHead(503).end();
    res.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' });
    res.end(state.proxyIp || state.ip);
  }));
  t.after(() => assert.equal(state.leaked, false));
  const options = { controlPort, proxyPort, fixtureKey: key };
  return { vpn: new NordVpnLab(options), options, state };
}

test('an unchanged country starts the stopped fixture, then switches both ways through one proxy', async t => {
  const { vpn, options, state } = await fixture(t);
  assert.equal(vpn.isSystemWide(), false);
  assert.equal(vpn.getProxyUrl(), 'http://127.0.0.1:' + options.proxyPort);
  assert.deepEqual(await vpn.listLocations(), ['US: United States', 'DE: Germany']);
  assert.deepEqual(await vpn.getStatus(), offline);
  for (const code of ['us', 'US', 'DE', 'US']) {
    assert.equal(await vpn.connect(code), true);
    assert.deepEqual(await vpn.getStatus(), {
      connected: true,
      currentCountry: code.toUpperCase(),
      currentLocation: code === 'DE' ? 'Germany' : 'United States',
    });
    assert.equal(vpn.getProxyUrl(), 'http://127.0.0.1:' + options.proxyPort);
  }
  assert.ok(state.writes.every(body => !body.includes(options.fixtureKey)));
  await vpn.disconnect();
  assert.equal(state.running, false);
  assert.deepEqual(await vpn.getStatus(), offline);
  await vpn.disconnect();
});

test('invalid inputs and a cancelled request leave the fixture alone', async t => {
  const { vpn, options, state } = await fixture(t);
  for (const controlPort of [-1, 80, 4.2, 65536, options.proxyPort]) {
    assert.throws(() => new NordVpnLab({ ...options, controlPort }), /port/);
  }
  assert.throws(() => new NordVpnLab({ ...options, fixtureKey: '' }), /fixture key/);
  assert.throws(() => new NordVpnLab({ ...options, timeoutMs: 0 }), /deadline/);
  for (const country of ['FR', 'constructor', 'US/DE', '']) assert.equal(await vpn.connect(country), false);
  const signal = AbortSignal.abort(Error('Caller stopped'));
  await assert.rejects(vpn.connect('DE', signal), /Caller stopped/);
  await assert.rejects(vpn.listLocations(signal), /Caller stopped/);
  assert.deepEqual(state.writes, []);
});

test('an unrecognized running session cannot be read as verified, changed or shut down', async t => {
  const { vpn, state } = await fixture(t);
  state.running = true;
  await assert.rejects(vpn.getStatus(), /Unverified/);
  await assert.rejects(vpn.connect('US'), /unmanaged/);
  await assert.rejects(vpn.disconnect(), /unmanaged/);
  assert.equal(state.running, true);
  assert.deepEqual(state.writes, []);
});

test('authentication failures, redirects and unexpected payloads never become a connection', async t => {
  const { vpn, options, state } = await fixture(t);
  const wrong = new NordVpnLab({ ...options, fixtureKey: randomBytes(32).toString('hex') });
  await assert.rejects(wrong.connect('DE'), { message: 'VPN fixture returned HTTP 401' });
  state.override = (req, res) => {
    res.writeHead(302, { Location: 'http://127.0.0.1:' + options.proxyPort + req.url }).end();
  };
  await assert.rejects(vpn.getStatus(), /HTTP 302/);
  state.override = (req, res) => res.end('x'.repeat(16385));
  await assert.rejects(vpn.getStatus(), /Oversized/);
  state.override = (req, res) => res.end('invalid');
  await assert.rejects(vpn.getStatus(), /Invalid VPN response/);
  state.override = (req, res) => res.end('{"status":0}');
  await assert.rejects(vpn.getStatus(), /Missing/);
  assert.deepEqual(state.writes, []);
});

test('a stale proxy forces explicit recovery before reuse', async t => {
  const { vpn, state } = await fixture(t);
  await vpn.connect('US');
  state.proxyIp = us;
  await assert.rejects(vpn.connect('DE'), /Proxy does not match/);
  await assert.rejects(vpn.getStatus(), /Disconnect to recover/);
  await assert.rejects(vpn.connect('US'), /Disconnect to recover/);
  await vpn.disconnect();
  state.proxyIp = '';
  assert.equal(await vpn.connect('DE'), true);
  state.ip = us;
  await assert.rejects(vpn.getStatus(), /exit country/);
  await vpn.disconnect();
});

test('unknown country and false start and stop acknowledgements fail closed', async t => {
  const { vpn, state } = await fixture(t);
  state.ip = '192.0.2.1';
  await assert.rejects(vpn.connect('US'), /exit country/);
  await vpn.disconnect();
  state.ip = us;
  state.failed = true;
  await assert.rejects(vpn.connect('US'), /did not start/);
  await vpn.disconnect();
  state.failed = false;
  await vpn.connect('DE');
  state.failed = true;
  await assert.rejects(vpn.disconnect(), /did not stop/);
  await assert.rejects(vpn.getStatus(), /Disconnect/);
  state.failed = false;
  await vpn.disconnect();
});

test('cancelling an in-flight switch holds off a second switch and requires recovery', async t => {
  const { vpn, state } = await fixture(t);
  const abort = new AbortController();
  const first = new Promise<void>(resolve => {
    state.override = (req, res) => {
      if (req.method === 'GET') return void res.end('{"status":"stopped"}');
      state.running = true;
      resolve();
    };
  });
  const pending = vpn.connect('DE', abort.signal);
  await first;
  await assert.rejects(vpn.connect('US'), /active/);
  await assert.rejects(vpn.disconnect(), /active/);
  abort.abort(Error('cancelled by client'));
  await assert.rejects(pending, /cancelled by client/);
  state.override = undefined;
  await assert.rejects(vpn.getStatus(), /Disconnect/);
  await vpn.disconnect();
  assert.equal(state.running, false);
});

test('a switch waits for the new tunnel before querying its exit', async t => {
  const { vpn, state } = await fixture(t);
  await vpn.connect('US');
  let switching = false;
  state.override = (req, res) => {
    if (req.method === 'PUT' && req.url === '/v1/vpn/settings') {
      switching = true;
      state.running = false;
      return void res.end('running');
    }
    if (req.url !== '/v1/vpn/status') return void res.writeHead(503).end();
    if (!switching) return void res.end('{"status":"running"}');
    state.override = (next, reply) => {
      if (next.url !== '/v1/vpn/status') return void reply.writeHead(503).end();
      state.override = undefined;
      state.running = true;
      state.country = 'Germany';
      state.ip = de;
      reply.end('{"status":"running"}');
    };
    res.end('{"status":"starting"}');
  };
  assert.equal(await vpn.connect('DE'), true);
  assert.equal((await vpn.getStatus()).currentCountry, 'DE');
  await vpn.disconnect();
  assert.deepEqual(await vpn.getStatus(), offline);
});

test('one deadline bounds a stuck transition', async t => {
  const { options, state } = await fixture(t);
  const vpn = new NordVpnLab({ ...options, timeoutMs: 250 });
  let started = false;
  state.override = (req, res) => {
    if (req.method === 'PUT') {
      started = true;
      return void res.end('running');
    }
    res.end(JSON.stringify({ status: started ? 'starting' : 'stopped' }));
  };
  await assert.rejects(vpn.connect('DE'), { name: 'TimeoutError' });
  assert.ok(started);
  state.override = undefined;
  await vpn.disconnect();
});

test('a browser can cache the proxy URL before connecting and cannot reach the sample after stop', async t => {
  const { vpn } = await fixture(t);
  const proxy = { server: vpn.getProxyUrl() };
  const browser = await chromium.launch({
    headless: true, proxy,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-background-networking'],
  });
  t.after(() => browser.close());
  for (const code of ['US', 'DE', '']) {
    if (code) await vpn.connect(code);
    else await vpn.disconnect();
    const page = await browser.newPage({ proxy, serviceWorkers: 'block' });
    try {
      const response = await page.goto('http://address.test/ip', { timeout: 3000 });
      assert.equal(response?.status(), code ? 200 : 503);
      if (code) assert.equal(await response?.text(), code === 'US' ? us : de);
    } finally {
      await page.close();
    }
  }
});
