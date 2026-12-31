import { request } from 'node:http';
import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { lookupCountry } from '../../../apps/web/src/lib/country-lookup.ts';
import { getCountryProfile, type CountryProfile } from '../../../apps/web/src/lib/scraper/country-profiles.ts';
import type { VpnProvider, VpnStatus } from '../../../apps/web/src/lib/scraper/vpn/types';

// These two exits belong to the opt-in trial only.
const countries = ['US', 'DE'];
const addressProbe = 'http://address.test/ip';
export type ControlRoute = '/v1/vpn/status' | '/v1/vpn/settings' | '/v1/publicip/ip';
type Route = ControlRoute | typeof addressProbe;
type Session = 'idle' | 'booting' | 'unconfirmed' | CountryProfile;
interface Fixture {
  controlPort: number;
  proxyPort: number;
  fixtureKey: string;
  timeoutMs?: number;
}

function readField(text: string, key: string): string {
  let data: unknown;
  try { data = JSON.parse(text); }
  catch { throw Error('Invalid VPN response'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid VPN response');
  const field: unknown = (data as Record<string, unknown>)[key];
  if (typeof field !== 'string' || !field) throw Error('Missing VPN response field');
  return field;
}

function profile(code: string): CountryProfile {
  const result = getCountryProfile(code);
  if (!result || !countries.includes(result.code)) throw Error('Unrecognized trial country');
  return result;
}

function port(value: number): number {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw Error('Invalid fixture port');
  return value;
}

class Loopback implements TrialTransport {
  readonly #control: number;
  readonly #proxy: number;
  readonly #key: string;

  constructor(options: Fixture) {
    this.#control = port(options.controlPort);
    this.#proxy = port(options.proxyPort);
    if (this.#proxy === this.#control) throw Error('Use separate control and proxy ports');
    if (!/^[a-f0-9]{64}$/.test(options.fixtureKey)) throw Error('Expected a locally generated fixture key');
    this.#key = options.fixtureKey;
  }

  getProxyUrl(): string { return 'http://127.0.0.1:' + this.#proxy; }

  observe(signal: AbortSignal): Promise<string> { return this.request(addressProbe, signal); }

  // No redirects, inherited proxy, pooled sockets or external destinations.
  async request(path: Route, signal: AbortSignal, body?: object): Promise<string> {
    signal.throwIfAborted();
    const probe = path === addressProbe;
    const headers: Record<string, string> = probe
      ? { Host: 'address.test', 'Cache-Control': 'no-store' }
      : { 'X-API-Key': this.#key };
    const data = body ? JSON.stringify(body) : undefined;
    if (data) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(data));
    }
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port: probe ? this.#proxy : this.#control,
        method: data ? 'PUT' : 'GET', agent: false, path, headers, signal,
      }, resolve);
      req.on('error', reject);
      req.end(data);
    });
    if (response.statusCode !== 200) {
      response.destroy();
      throw Error('VPN fixture returned HTTP ' + response.statusCode);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 16_384) throw Error('Oversized VPN response');
      chunks.push(chunk);
    }
    signal.throwIfAborted();
    return Buffer.concat(chunks).toString('utf8').trim();
  }
}

export interface TrialTransport {
  request(path: ControlRoute, signal: AbortSignal, body?: object): Promise<string>;
  observe(signal: AbortSignal): Promise<string>;
  getProxyUrl(): string;
}

/** One instance owns one fixture or a freshly started trial container. */
export class NordVpnLab implements Omit<VpnProvider, 'type'> {
  readonly type = 'nordvpn' as const;
  readonly #transport: TrialTransport;
  readonly #timeout: number;
  #session: Session = 'idle';
  #busy = false;

  constructor(options: Fixture | TrialTransport) {
    if ('observe' in options) {
      // Gluetun starts the configured tunnel on boot. The trial requires
      // a verified getStatus() before it changes this dedicated connection.
      this.#transport = options;
      this.#timeout = 90_000;
      this.#session = 'booting';
      return;
    }
    this.#transport = new Loopback(options);
    this.#timeout = options.timeoutMs ?? 5000;
    if (!Number.isInteger(this.#timeout) || this.#timeout < 1 || this.#timeout > 60_000) throw Error('Invalid deadline');
  }

  isSystemWide(): boolean { return false; }
  getProxyUrl(): string { return this.#transport.getProxyUrl(); }

  async listLocations(signal?: AbortSignal): Promise<string[]> {
    signal?.throwIfAborted();
    return countries.map(code => code + ': ' + profile(code).name);
  }

  async #exclusive<T>(caller: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    caller?.throwIfAborted();
    if (this.#busy) throw Error('Another VPN operation is active');
    const deadline = AbortSignal.timeout(this.#timeout);
    const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
    this.#busy = true;
    try {
      const result = await operation(signal);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (this.#session !== 'idle') this.#session = 'unconfirmed';
      signal.throwIfAborted();
      throw error;
    } finally {
      this.#busy = false;
    }
  }

  async #status(signal: AbortSignal): Promise<string> {
    return readField(await this.#transport.request('/v1/vpn/status', signal), 'status');
  }

  async #waitForStart(signal: AbortSignal): Promise<string> {
    let state = await this.#status(signal);
    // A fresh control socket can be ready before Gluetun starts OpenVPN.
    // Once startup begins, a stop is final. Never restart it from a status read.
    if (this.#session === 'booting') {
      const until = performance.now() + 10_000;
      while (state === 'stopped' && performance.now() < until) {
        await delay(250, undefined, { signal });
        state = await this.#status(signal);
      }
    }
    while (state === 'starting') {
      await delay(250, undefined, { signal });
      state = await this.#status(signal);
    }
    return state;
  }

  async #setStatus(status: 'running' | 'stopped', signal: AbortSignal): Promise<void> {
    const outcome = readField(await this.#transport.request('/v1/vpn/status', signal, { status }), 'outcome');
    if (outcome !== status && outcome !== 'already ' + status) throw Error('Unconfirmed VPN transition');
  }

  async #verify(target: CountryProfile, signal: AbortSignal): Promise<VpnStatus> {
    const ip = readField(await this.#transport.request('/v1/publicip/ip', signal), 'public_ip');
    if (!isIP(ip) || lookupCountry(ip) !== target.code) throw Error('Unexpected VPN exit country');
    const observed = await this.#transport.observe(signal);
    if (observed !== ip) throw Error('Proxy does not match the VPN exit');
    if (await this.#status(signal) !== 'running') throw Error('VPN stopped during verification');
    return { connected: true, currentLocation: target.name, currentCountry: target.code };
  }

  async getStatus(caller?: AbortSignal): Promise<VpnStatus> {
    return this.#exclusive(caller, async signal => {
      if (this.#session === 'unconfirmed') throw Error('Disconnect to recover the VPN fixture');
      if (this.#session === 'booting') {
        if (await this.#waitForStart(signal) !== 'running') throw Error('Initial tunnel did not start');
        const target = profile('US');
        const result = await this.#verify(target, signal);
        this.#session = target;
        return result;
      }
      const status = await this.#status(signal);
      if (status === 'stopped') {
        this.#session = 'idle';
        return { connected: false, currentLocation: null, currentCountry: null };
      }
      if (status !== 'running' || this.#session === 'idle') throw Error('Unverified VPN session');
      return this.#verify(this.#session, signal);
    });
  }

  async connect(countryCode: string, caller?: AbortSignal): Promise<boolean> {
    caller?.throwIfAborted();
    const code = countryCode.toUpperCase();
    if (!countries.includes(code)) return false;
    const target = profile(code);
    return this.#exclusive(caller, async signal => {
      if (this.#session === 'booting') throw Error('Verify the initial tunnel before switching');
      if (this.#session === 'unconfirmed') throw Error('Disconnect to recover the VPN fixture');
      const initial = await this.#status(signal);
      if (initial !== 'stopped' && (this.#session === 'idle' || initial !== 'running')) {
        throw Error('Refusing to change an unmanaged VPN session');
      }
      this.#session = 'unconfirmed';
      const result = await this.#transport.request('/v1/vpn/settings', signal, {
        provider: { server_selection: { countries: [target.name] } },
      });
      // A changed selection restarts Gluetun. An unchanged selection does not.
      if (result === 'settings left unchanged') await this.#setStatus('running', signal);
      else if (result !== 'running') throw Error('Unconfirmed VPN selection');
      if (await this.#waitForStart(signal) !== 'running') throw Error('VPN did not start');
      await this.#verify(target, signal);
      this.#session = target;
      return true;
    });
  }

  async disconnect(caller?: AbortSignal): Promise<void> {
    return this.#exclusive(caller, async signal => {
      if (this.#session === 'idle') {
        if (await this.#status(signal) !== 'stopped') throw Error('Refusing to stop an unmanaged VPN session');
        return;
      }
      this.#session = 'unconfirmed';
      await this.#setStatus('stopped', signal);
      if (await this.#status(signal) !== 'stopped') throw Error('VPN did not stop');
      this.#session = 'idle';
    });
  }
}
