import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const gateway = 'docker.io/qmcgaw/gluetun:v3.41.4@sha256:b395fc6795b153dbbbee49e30a44b3684dc111e924d4ccdf0b48d9c42a40a3f6';
const probe = 'docker.io/curlimages/curl:8.24.0@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c';
const configuration = [
  'VPN_SERVICE_PROVIDER=nordvpn',
  'VPN_TYPE=openvpn',
  'SERVER_COUNTRIES=United States',
  'FIREWALL=on',
  'HTTPPROXY=on',
  'HTTPPROXY_LISTENING_ADDRESS=127.0.0.1:8888',
  'HTTP_CONTROL_SERVER_ADDRESS=127.0.0.1:8000',
  'HTTP_CONTROL_SERVER_AUTH_CONFIG_FILEPATH=/run/secrets/config.toml',
  'HTTP_CONTROL_SERVER_LOG=off',
  'VERSION_INFORMATION=off',
  'PUBLICIP_API=cloudflare',
  'DNS_UPSTREAM_IPV6=off',
  'HEALTH_RESTART_VPN=off',
  'DNS_UPSTREAM_RESOLVER_TYPE=DoT',
  'DNS_UPSTREAM_RESOLVERS=cloudflare',
];

// Keep input out of Docker's configuration, shell command line and logs.
// The watchdog also bounds the lifetime of an abandoned trial.
const bootstrap = `set -eu
umask 077
i=0
while [ ! -f /run/secrets/ready ]; do
  test "$i" -lt 30
  sleep 1
  i=$((i + 1))
done
exec timeout -k 5 420 /gluetun-entrypoint`;

const writeSecrets = String.raw`set -eu
umask 077
cd /run/secrets
IFS= read -r user
IFS= read -r pass
IFS= read -r key
printf '%s' "$user" > openvpn_user
printf '%s' "$pass" > openvpn_password
{
  echo '[[roles]]'
  echo 'name = "trial"'
  echo 'auth = "apikey"'
  printf 'apikey = "%s"\n' "$key"
  echo 'routes = ["GET /v1/vpn/status", "PUT /v1/vpn/status", "PUT /v1/vpn/settings", "GET /v1/publicip/ip"]'
} > config.toml
touch ready`;

interface Result { status: number; output: string }
export type Docker = (args: string[], signal: AbortSignal, stdin?: string) => Promise<Result>;

const execute: Docker = (args, signal, stdin = '') => new Promise((resolve, reject) => {
  signal.throwIfAborted();
  const child = spawn('docker', args, {
    stdio: ['pipe', 'pipe', 'ignore'], signal, windowsHide: true,
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    output += chunk;
    if (output.length > 16_384) child.kill();
  });
  child.once('error', () => reject(Error('Docker command interrupted')));
  child.once('close', status => {
    if (status === null || output.length > 16_384) reject(Error('Docker command failed'));
    else resolve({ status, output: output.trimEnd() });
  });
  child.stdin.on('error', () => child.kill());
  child.stdin.end(stdin);
});

async function checked(result: Promise<Result>): Promise<string> {
  const { status, output } = await result;
  if (status !== 0) throw Error('Docker command failed');
  return output;
}

export async function localDocker(signal: AbortSignal): Promise<Docker> {
  if (process.env.DOCKER_HOST) throw Error('Use a local Docker context');
  const endpoint = await checked(execute([
    'context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}',
  ], signal));
  if (!/^unix:\/\/\/[^\r\n]+$/.test(endpoint) && !/^npipe:\/\/\/\/\.\/pipe\/[\w.-]+$/.test(endpoint))
    throw Error('Use a local Docker socket');
  // Pin the endpoint even if the user's current Docker context changes.
  return (args, timeout, input) => execute(['--host', endpoint, ...args], timeout, input);
}

export async function prepare(docker: Docker, signal: AbortSignal): Promise<string> {
  const platform = await checked(docker(['version', '--format', '{{.Server.Os}}/{{.Server.Arch}}'], signal));
  if (platform !== 'linux/amd64' && platform !== 'linux/arm64') throw Error('Unsupported Docker platform');
  for (const image of [gateway, probe]) {
    const cached = await docker(['image', 'inspect', '--format', '{{.Id}}', image], signal);
    if (cached.status !== 0) await checked(docker(['pull', '--quiet', image], signal));
  }
  await checked(docker([
    'run', '--rm', '--pull=never', '--network=none', '--device=/dev/net/tun', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--read-only', '--entrypoint=/bin/sh', gateway,
    '-ec', 'test -c /dev/net/tun && test -x /gluetun-entrypoint',
  ], signal));
  return platform;
}

const common = ['run', '--detach', '--rm', '--pull=never', '--log-driver=none', '--security-opt=no-new-privileges'];
const privateFiles = ':rw,noexec,nosuid,nodev,mode=0700';

export class Containers {
  readonly #tag = 'ff-nord-' + randomBytes(12).toString('hex');
  readonly #docker: Docker;
  readonly #names: string[] = [];

  constructor(docker: Docker) { this.#docker = docker; }

  async start(user: string, pass: string, key: string, signal: AbortSignal): Promise<void> {
    if (this.#names.length) throw Error('A trial is already running');
    if (!/^[!-~]{8,128}$/.test(user) || user.includes('@') || !/^[!-~]{8,128}$/.test(pass) || !/^[a-f0-9]{64}$/.test(key))
      throw Error('Use NordVPN service credentials');
    this.#names.push(this.#tag);
    await checked(this.#docker([
      ...common, '--name', this.#tag, '--init', '--network=bridge',
      '--cap-add=NET_ADMIN', '--device=/dev/net/tun', '--sysctl=net.ipv6.conf.all.disable_ipv6=1',
      '--tmpfs', '/run/secrets' + privateFiles, '--tmpfs', '/etc/openvpn' + privateFiles,
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,mode=1777',
      ...configuration.map(setting => '--env=' + setting), '--entrypoint=/bin/sh', gateway, '-ec', bootstrap,
    ], signal));
    this.#names.push(this.#tag + '-probe');
    await checked(this.#docker([
      ...common, '--name', this.#tag + '-probe', '--network=container:' + this.#tag,
      '--cap-drop=ALL', '--read-only', '--entrypoint=sleep', probe, '450',
    ], signal));
    await checked(this.#docker([
      'exec', '-i', this.#tag, '/bin/sh', '-ec', writeSecrets,
    ], signal, [user, pass, key, ''].join('\n')));
  }

  curl(args: string[], signal: AbortSignal, input?: string): Promise<Result> {
    return this.#docker(['exec', '-i', this.#tag + '-probe', 'curl', '-q', '--silent',
      '--max-filesize', '4096', ...args], signal, input);
  }

  async checkDns(signal: AbortSignal): Promise<void> {
    const lines = await checked(this.#docker(['exec', this.#tag, 'cat', '/etc/resolv.conf'], signal));
    const resolvers = lines.split('\n').filter(line => /^\s*nameserver\s/.test(line));
    if (resolvers.length !== 1 || !/^\s*nameserver\s+127\.0\.0\.1\s*$/.test(resolvers[0] ?? ''))
      throw Error('Unexpected DNS configuration');
  }

  async remove(): Promise<void> {
    const failed = [];
    for (const name of [...this.#names].reverse()) {
      try {
        const deadline = AbortSignal.timeout(15_000);
        await this.#docker(['rm', '--force', name], deadline);
        const left = await checked(this.#docker(['ps', '--all', '--quiet', '--filter', 'name=^/' + name + '$'], deadline));
        if (left) failed.push(name);
      } catch { failed.push(name); }
    }
    if (failed.length) throw Error('Check Docker and remove these trial containers: ' + failed.join(', '));
    this.#names.length = 0;
  }
}
