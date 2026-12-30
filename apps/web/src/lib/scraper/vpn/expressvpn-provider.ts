import { isIP } from 'node:net';
import { lookupCountry } from '../../country-lookup';
import { checkExpressProxy, expressVpnConnection, type ExpressVpnConnection } from './expressvpn/connection';
import type { VpnProvider, VpnStatus } from './types';

const POLL_INTERVAL_MS = 3000;
const CONNECT_TIMEOUT_MS = 45000;

/** Existing country preferences map to the same provider regions. */
const EXPRESSVPN_SERVERS: Record<string, string> = {
  US: 'usny', GB: 'uklo', DE: 'defra1', FR: 'frpa2', ES: 'esma', IT: 'itco',
  NL: 'nlam', IE: 'ie', JP: 'jpto', KR: 'kr2', IN: 'inuk', AU: 'ausy',
  CA: 'cato', MX: 'mx', BR: 'br', AR: 'ar', CO: 'co', TH: 'th', SG: 'sgcb', HK: 'hk2',
};
// Prefer the advertised region corresponding to each legacy location above.
const SIDECAR_REGIONS: Record<string, string[]> = {
  US: ['usa-new-york', 'us-new-york'], GB: ['uk-london'],
  DE: ['germany-frankfurt-1', 'germany-frankfurt'], FR: ['france-paris-2', 'france-paris'],
  ES: ['spain-madrid'], IT: ['italy-cosenza'], NL: ['netherlands-amsterdam'], IE: ['ireland'],
  JP: ['japan-tokyo'], KR: ['south-korea-2', 'south-korea'], IN: ['india-(via-uk)', 'india-via-uk'],
  AU: ['australia-sydney'], CA: ['canada-toronto'], MX: ['mexico'], BR: ['brazil'], AR: ['argentina'],
  CO: ['colombia'], TH: ['thailand'], SG: ['singapore-cbd', 'singapore'], HK: ['hong-kong-2', 'hong-kong'],
};

async function withDeadline<T>(milliseconds: number, caller: AbortSignal | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  caller?.throwIfAborted();
  const controller = new AbortController();
  const signal = caller ? AbortSignal.any([controller.signal, caller]) : controller.signal;
  const timeout = setTimeout(() => controller.abort(new Error('VPN operation timed out; network state is unconfirmed')), milliseconds);
  try {
    const result = await work(signal);
    signal.throwIfAborted();
    return result;
  } finally { clearTimeout(timeout); }
}

async function sidecarApi(connection: ExpressVpnConnection, path: string, signal: AbortSignal, method: 'GET' | 'POST' = 'GET', body?: string): Promise<string> {
  signal.throwIfAborted();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (connection.key) headers['X-API-Key'] = connection.key;
  const res = await fetch(connection.apiUrl + path, {
    method, signal, redirect: 'error', cache: 'no-store', headers, body,
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error('VPN API ' + path + ' returned HTTP ' + res.status);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('VPN API returned an empty response');
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      length += value.byteLength;
      if (length > 65_536) throw new Error('VPN API response is too large');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks).toString('utf8').trim();
}

function objectFrom(text: string): Record<string, unknown> {
  const raw: unknown = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid VPN API response');
  return raw as Record<string, unknown>;
}

async function readStatus(connection: ExpressVpnConnection, signal: AbortSignal): Promise<{ status: VpnStatus; modern: boolean }> {
  const text = await sidecarApi(connection, '/v1/status', signal);
  if (text.startsWith('{')) {
    const raw = objectFrom(text);
    if (typeof raw.connected !== 'boolean' || typeof raw.server !== 'string' || typeof raw.status !== 'string'
      || /not running/i.test(raw.status) || (raw.connected && !raw.server.trim())) throw new Error('Invalid or unavailable VPN status');
    // A failed sidecar connection-state command can also produce connected:false.
    const states = raw.status.split(/\r?\n/).flatMap(line => {
      const match = /^(?:Connection state:\s*)?(Not connected|Disconnected|Connected(?: to .+)?)$/i.exec(line.trim());
      if (!match && /^(?:Connection state:|Connecting\b|Disconnecting\b|Reconnecting\b)/i.test(line.trim())) throw new Error('VPN connection state is not verified');
      return match ? [/^Connected(?: to |$)/i.test(match[1]!)] : [];
    });
    if (!states.length || states.some(state => state !== raw.connected)) throw new Error('VPN connection state is not verified');
    return { modern: true, status: { connected: raw.connected, currentLocation: raw.connected ? raw.server.trim() : null, currentCountry: null } };
  }
  if (connection.key) throw Error('Invalid ExpressVPN container status');
  if (/^(?:Not connected|Disconnected)$/i.test(text)) return { modern: false, status: { connected: false, currentLocation: null, currentCountry: null } };
  const connected = /^Connected to ([^\r\n]+)$/i.exec(text);
  if (!connected?.[1]?.trim()) throw new Error('Invalid or unavailable VPN status');
  return { modern: false, status: { connected: true, currentLocation: connected[1].trim(), currentCountry: null } };
}

function acknowledge(text: string, modern: boolean, expected: string): void {
  if (modern ? objectFrom(text).success !== true : text !== expected) throw new Error('VPN did not acknowledge ' + expected.toLowerCase());
}

async function sidecarRegion(connection: ExpressVpnConnection, country: string, signal: AbortSignal): Promise<string> {
  const raw: unknown = JSON.parse(await sidecarApi(connection, '/v1/servers', signal));
  if (!Array.isArray(raw) || raw.length > 10000 || raw.some(value => typeof value !== 'string' || !value || value.length > 200)) throw new Error('Invalid VPN regions');
  const regions = SIDECAR_REGIONS[country] ?? [];
  const numbered = regions.filter(region => !/-\d+$/.test(region)).map(region => region + '-1');
  const selected = [...regions, ...numbered, EXPRESSVPN_SERVERS[country]].find(value => value && raw.includes(value));
  if (!selected) throw new Error('The configured VPN region is unavailable for ' + country);
  return selected;
}

async function pause(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const finish = () => { signal.removeEventListener('abort', abort); resolve(); };
    const timer = setTimeout(finish, POLL_INTERVAL_MS);
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
  });
}

export class ExpressVpnProvider implements VpnProvider {
  readonly type = 'expressvpn' as const;

  readonly #connection: ExpressVpnConnection;

  constructor(apiUrl?: string, proxyUrl?: string) {
    this.#connection = expressVpnConnection(apiUrl, proxyUrl);
  }

  getProxyUrl(): string | undefined { return this.#connection.proxyUrl; }

  async getStatus(caller?: AbortSignal): Promise<VpnStatus> {
    return withDeadline(10_000, caller, async signal => (await readStatus(this.#connection, signal)).status);
  }

  async checkReadiness(signal: AbortSignal): Promise<VpnStatus> {
    const status = await this.getStatus(signal);
    await checkExpressProxy(this.#connection, signal);
    return status;
  }

  async connect(countryCode: string, caller?: AbortSignal): Promise<boolean> {
    caller?.throwIfAborted();
    const server = EXPRESSVPN_SERVERS[countryCode.toUpperCase()];
    if (!server) return false;
    return withDeadline(CONNECT_TIMEOUT_MS, caller, async signal => {
      const { modern } = await readStatus(this.#connection, signal);
      await checkExpressProxy(this.#connection, signal);
      const acknowledgement = modern
        ? await sidecarApi(this.#connection, '/v1/connect', signal, 'POST', JSON.stringify({ server: await sidecarRegion(this.#connection, countryCode.toUpperCase(), signal) }))
        : await sidecarApi(this.#connection, '/v1/connect/' + server, signal, 'POST');
      acknowledge(acknowledgement, modern, 'Connected');
      while (true) {
        const { status } = await readStatus(this.#connection, signal);
        if (status.connected) {
          const ipText = await sidecarApi(this.#connection, '/v1/publicip/ip', signal);
          const exitIp = modern ? objectFrom(ipText).public_ip : ipText;
          if (typeof exitIp !== 'string' || !isIP(exitIp)) throw new Error('VPN exit IP is not verified');
          const exitCountry = lookupCountry(exitIp);
          signal.throwIfAborted();
          const requestedCountry = countryCode.toUpperCase();
          if (exitCountry !== requestedCountry) throw new Error('VPN exit country is ' + (exitCountry ?? 'unknown') + '; expected ' + requestedCountry);
          return true;
        }
        await pause(signal);
      }
    });
  }

  async disconnect(caller?: AbortSignal): Promise<void> {
    await withDeadline(CONNECT_TIMEOUT_MS, caller, async signal => {
      const { status, modern } = await readStatus(this.#connection, signal);
      if (!status.connected) return;
      acknowledge(await sidecarApi(this.#connection, '/v1/disconnect', signal, 'POST'), modern, 'Disconnected');
      while (true) {
        if (!(await readStatus(this.#connection, signal)).status.connected) return;
        await pause(signal);
      }
    });
  }

  async listLocations(): Promise<string[]> {
    return Object.entries(EXPRESSVPN_SERVERS).map(([code, alias]) => code + ': ' + alias);
  }

  isSystemWide(): boolean { return !this.#connection.proxyUrl; }
}
