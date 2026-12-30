import { isIPv4 } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type { Containers } from './containers.ts';
import { NordVpnLab, type ControlRoute, type TrialTransport } from './provider.ts';

const control = 'http://127.0.0.1:8000';
const publicIp = '/v1/publicip/ip';
const proxy = 'http://127.0.0.1:8888';
const endpoint = 'https://api.ipify.org';

type Probe = Pick<Containers, 'curl' | 'checkDns'>;
type Observation = { ip: string } | { blocked: 'timed out' | 'was refused' };

export class Trial implements TrialTransport {
  readonly #probe: Probe;
  readonly #header: string;

  constructor(probe: Probe, key: string) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid control key');
    this.#probe = probe;
    this.#header = 'X-API-Key: ' + key + '\n';
  }

  // This URL belongs to the helper's network namespace.
  getProxyUrl(): string { return proxy; }

  async waitForControl(signal: AbortSignal): Promise<void> {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    while (true) {
      const result = await this.#probe.curl([
        '--max-time', '2', '--noproxy', '*', '--output', '/dev/null',
        '--write-out', '%{response_code}', control + '/v1/vpn/status',
      ], deadline);
      if (result.status === 0 && result.output === '401') return;
      if (result.status !== 7) throw Error('The controller did not reject anonymous access');
      await delay(500, undefined, { signal: deadline });
    }
  }

  async #control(path: ControlRoute, signal: AbortSignal, body?: object): Promise<string> {
    const write = body ? ['--request', 'PUT', '--json', JSON.stringify(body)] : [];
    const { status, output } = await this.#probe.curl([
      '--noproxy', '*', '--max-time', '20', '--header', '@-', '--write-out', '\\n%{response_code}',
      ...write, control + path,
    ], signal, this.#header);
    if (status !== 0 || !output.endsWith('\n200')) throw Error('Controller rejected the request');
    return output.slice(0, -4).trim();
  }

  async request(path: ControlRoute, signal: AbortSignal, body?: object): Promise<string> {
    if (path !== publicIp) return this.#control(path, signal, body);
    // "running" only describes the OpenVPN process. Wait for the tunnel and
    // a fresh public address before starting the independent HTTPS probe.
    while (true) {
      const health = await this.#probe.curl([
        '--noproxy', '*', '--max-time', '3', '--output', '/dev/null', '--write-out',
        '%{response_code}', 'http://127.0.0.1:9999/',
      ], signal);
      if (health.status === 0 && health.output === '200') {
        const data = await this.#control(path, signal);
        const parsed: unknown = JSON.parse(data);
        if (!parsed || typeof parsed !== 'object' || !('public_ip' in parsed) ||
            typeof parsed.public_ip !== 'string') throw Error('Invalid public address response');
        if (parsed.public_ip) return data;
      }
      await delay(1500, undefined, { signal });
    }
  }

  async #exit(signal: AbortSignal): Promise<Observation> {
    const { status, output } = await this.#probe.curl([
      '--fail', '--max-time', '10', '--connect-timeout', '6', '--proto', '=https',
      '--noproxy', '', '--proxy', proxy, '--header', 'Cache-Control: no-store',
      '--write-out', '\\n%{response_code}:%{http_connect}:%{exitcode}:%{time_connect}', endpoint,
    ], signal);
    const split = output.lastIndexOf('\n');
    if (split < 0) throw Error('Missing proxy evidence');
    const ip = output.slice(0, split).trim();
    const [http, tunnel, exit, time] = output.slice(split + 1).split(':');
    if (http === '200' && tunnel === '200' && status === 0 && exit === '0' && isIPv4(ip)) return { ip };
    // Curl must have reached the proxy. A missing helper, bad certificate,
    // HTTP error page or an open CONNECT tunnel cannot prove a safe stop.
    const refused = (tunnel === '502' || tunnel === '503' || tunnel === '504') &&
      (status === 22 || status === 56);
    const timedOut = tunnel === '000' && status === 28;
    if (http === '000' && (refused || timedOut) && exit === String(status) && Number(time) > 0 && !ip)
      return { blocked: refused ? 'was refused' : 'timed out' };
    throw Error('Inconclusive proxy result');
  }

  async observe(signal: AbortSignal): Promise<string> {
    await this.#probe.checkDns(signal);
    const result = await this.#exit(signal);
    if ('blocked' in result) throw Error('The proxy could not reach the address service');
    return result.ip;
  }

  async confirmStopped(signal: AbortSignal): Promise<string> {
    const result = await this.#exit(signal);
    if ('ip' in result) throw Error('Traffic succeeded after disconnect');
    return result.blocked;
  }
}

export async function exercise(trial: Trial, signal: AbortSignal, report: (line: string, nextStep: string) => void): Promise<void> {
  await trial.waitForControl(signal);
  report('Control API requires the temporary key. Checking the US exit.', 'US exit');
  const vpn = new NordVpnLab(trial);
  const boot = await vpn.getStatus(signal);
  if (!boot.connected || boot.currentCountry !== 'US') throw Error('Initial connection failed');
  report('United States verified. Switching to Germany.', 'German exit');
  for (const reconnect of [false, true]) {
    if (!await vpn.connect('DE', signal)) throw Error('Switch failed');
    const success = reconnect ? 'Germany verified after reconnect.' : 'Germany verified.';
    report(success + ' Checking disconnect.', 'disconnect');
    await vpn.disconnect(signal);
    const outcome = await trial.confirmStopped(signal);
    if ((await vpn.getStatus(signal)).connected) throw Error('Unexpected restart');
    report('Stopped. A new HTTPS request ' + outcome + '.', 'reconnect');
  }
}
