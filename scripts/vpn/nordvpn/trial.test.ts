import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Containers, prepare, type Docker } from './containers.ts';
import { NordVpnLab } from './provider.ts';
import { Trial, exercise } from './trial.ts';

const control = 'http://127.0.0.1:8000';
const address = 'https://api.ipify.org';
const signal = () => AbortSignal.timeout(5000);
const ok = (output = '') => ({ status: 0, output });
const timeout = () => ({ status: 28, output: '\n000:000:28:0.000041' });
const key = randomBytes(32).toString('hex');
const user = randomBytes(12).toString('hex');
const pass = randomBytes(12).toString('hex');

// Only Docker is simulated. No sockets, account or external DNS requests.
function simulation() {
  const state = {
    running: true, country: 'United States', allowAnonymous: false, mismatched: false,
    dns: 'nameserver 127.0.0.1', stopped: timeout(), requireStart: false,
    transitions: [] as string[], probes: [] as string[], startup: [] as string[],
  };
  const docker: Docker = async (args, deadline, input) => {
    deadline.throwIfAborted();
    assert.ok(!args.some(arg => arg.includes(key)));
    assert.equal(args[0], 'exec');
    if (args.includes('/etc/resolv.conf')) return ok(state.dns);
    assert.ok(args.includes('curl'));
    assert.ok(!args.some(arg => ['--insecure', '--location', '-k', '-L'].includes(arg)));
    const url = args.at(-1);
    const ip = state.country === 'United States' ? '8.8.8.8' : '193.99.144.80';
    if (url === address) {
      assert.equal(input, undefined);
      assert.equal(args[args.indexOf('--proxy') + 1], 'http://127.0.0.1:8888');
      assert.equal(args[args.indexOf('--noproxy') + 1], '');
      assert.equal(args[args.indexOf('--proto') + 1], '=https');
      state.probes.push(state.running ? state.country : 'blocked');
      if (!state.running) return state.stopped;
      return ok((state.mismatched ? '1.1.1.1' : ip) + '\n200:200:0:0.002');
    }
    if (url === 'http://127.0.0.1:9999/') {
      assert.equal(input, undefined);
      return ok('200');
    }
    assert.ok(url?.startsWith(control + '/v1/'));
    if (!input) return ok(state.allowAnonymous ? '200' : '401');
    assert.equal(input, 'X-API-Key: ' + key + '\n');
    const data = args[args.indexOf('--json') + 1];
    if (!args.includes('--json')) {
      if (url === control + '/v1/publicip/ip') return ok(JSON.stringify({ public_ip: ip }) + '\n200');
      assert.equal(url, control + '/v1/vpn/status');
      const status = state.startup.shift() ?? (state.running ? 'running' : 'stopped');
      return ok(JSON.stringify({ status }) + '\n200');
    }
    assert.ok(args.includes('PUT'));
    if (url === control + '/v1/vpn/settings') {
      assert.equal(data, JSON.stringify({ provider: { server_selection: { countries: ['Germany'] } } }));
      if (state.country === 'Germany') {
        state.requireStart = true;
        return ok('settings left unchanged\n200');
      }
      state.country = 'Germany';
      state.transitions.push('switch');
      return ok('running\n200');
    }
    assert.equal(url, control + '/v1/vpn/status');
    assert.equal(data, JSON.stringify({ status: state.requireStart ? 'running' : 'stopped' }));
    state.running = state.requireStart;
    state.requireStart = false;
    state.transitions.push(state.running ? 'restart' : 'stop');
    return ok(JSON.stringify({ outcome: state.running ? 'running' : 'stopped' }) + '\n200');
  };
  const lines: string[] = [];
  const trial = new Trial(new Containers(docker), key);
  return { state, lines, trial, run: () => exercise(trial, signal(), line => lines.push(line)) };
}

test('a trial verifies both countries, two stops and a reconnect, with no identifiers in the report', async () => {
  const { state, lines, run } = simulation();
  await run();
  assert.deepEqual(state.transitions, ['switch', 'stop', 'restart', 'stop']);
  assert.deepEqual(state.probes, ['United States', 'Germany', 'blocked', 'Germany', 'blocked']);
  assert.match(lines.join(' '), /United States.*Germany.*reconnect/);
  assert.ok(!lines.join(' ').includes(key));
  assert.match(lines.join(' '), /request timed out/);
  assert.doesNotMatch(lines.join(' '), /\b\d+\.\d+\.\d+\.\d+\b/);
});

test('a ready control API can precede the initial tunnel', async () => {
  const { state, run } = simulation();
  state.startup.push('stopped', 'starting', 'starting');
  await run();
  assert.equal(state.probes[0], 'United States');
  assert.deepEqual(state.transitions, ['switch', 'stop', 'restart', 'stop']);
});

test('boot requires a verified US exit before switching countries', async () => {
  const { state, trial } = simulation();
  const vpn = new NordVpnLab(trial);
  await assert.rejects(vpn.connect('DE'), /initial/i);
  assert.deepEqual(state.transitions, []);
  assert.deepEqual(state.probes, []);
});

test('cancelling startup skips further probes and country changes', async () => {
  const { state, trial } = simulation();
  state.startup.push('starting');
  await assert.rejects(exercise(trial, AbortSignal.timeout(40), () => {}), { name: 'TimeoutError' });
  assert.deepEqual(state.transitions, []);
  assert.deepEqual(state.probes, []);
});

test('a failed start or an unexpected state stops verification', async () => {
  for (const sequence of [['starting', 'stopped'], ['unknown']]) {
    const { state, run } = simulation();
    state.startup.push(...sequence);
    await assert.rejects(run(), /initial/i);
    assert.deepEqual(state.transitions, []);
    assert.deepEqual(state.probes, []);
  }
});

test('an open control endpoint, foreign DNS or a mismatched address stops the trial before switching', async () => {
  const open = simulation();
  open.state.allowAnonymous = true;
  await assert.rejects(open.run(), /anonymous/);
  assert.deepEqual(open.state.probes, []);
  const dns = simulation();
  dns.state.dns += '\nnameserver 192.0.2.1';
  await assert.rejects(dns.run(), /DNS/);
  assert.deepEqual(dns.state.probes, []);
  const wrong = simulation();
  wrong.state.mismatched = true;
  await assert.rejects(wrong.run(), /does not match/);
  assert.deepEqual(wrong.state.transitions, []);
});

test('a working exit after stop aborts before reconnection', async () => {
  const { run, state } = simulation();
  state.stopped = ok('193.99.144.80\n200:200:0:0.0003');
  await assert.rejects(run(), /succeeded after disconnect/);
  assert.deepEqual(state.transitions, ['switch', 'stop']);
});

test('broken probes and an open CONNECT tunnel do not count as a safe stop', async () => {
  const { trial, state } = simulation();
  state.running = false;
  for (const stopped of [
    { status: 125, output: '' },
    { status: 7, output: '\n000:000:7:0.000000' },
    { status: 22, output: '\n000:000:22:0.000120' },
    { status: 22, output: '\n502:200:22:0.000120' },
    { status: 56, output: '\n000:000:56:0.000120' },
    { status: 28, output: '\n000:000:28:0.000000' },
    { status: 28, output: '\n000:200:28:0.000500' },
    { status: 60, output: '\n000:200:60:0.000120' },
    ok('error page\n200:200:0:0.000120'),
  ]) {
    state.stopped = stopped;
    await assert.rejects(trial.confirmStopped(signal()));
  }
  for (const status of [22, 56]) {
    state.stopped = { status, output: '\n000:502:' + status + ':0.000500' };
    assert.equal(await trial.confirmStopped(signal()), 'was refused');
  }
});

test('only the dedicated gateway receives TUN, NET_ADMIN and service credentials', async () => {
  const running = new Set<string>();
  const docker: Docker = async (args, deadline, input) => {
    deadline.throwIfAborted();
    for (const value of [user, pass, key]) assert.ok(!args.join(' ').includes(value));
    if (args[0] === 'exec') {
      assert.equal(input, [user, pass, key, ''].join('\n'));
      assert.equal(args[2], [...running][0]);
      return ok();
    }
    assert.equal(input, undefined);
    if (args[0] === 'run') {
      const name = args[args.indexOf('--name') + 1];
      assert.ok(name?.startsWith('ff-nord-') && name);
      assert.ok(args.includes('--rm') && args.includes('--log-driver=none'));
      assert.ok(args.includes('--security-opt=no-new-privileges'));
      assert.ok(args.some(arg => /@sha256:[a-f0-9]{64}$/.test(arg)));
      assert.ok(!args.some(arg => /^(-p|--publish|--privileged|--mount|--volume|--network=host)/.test(arg)));
      if (!running.size) {
        assert.ok(args.includes('--device=/dev/net/tun'));
        assert.ok(args.includes('--cap-add=NET_ADMIN'));
        assert.ok(args.includes('--network=bridge'));
        assert.ok(args.includes('--env=HTTP_CONTROL_SERVER_ADDRESS=127.0.0.1:8000'));
        assert.ok(args.includes('--env=HTTPPROXY_LISTENING_ADDRESS=127.0.0.1:8888'));
        for (const dir of ['/run/secrets:', '/etc/openvpn:', '/tmp:'])
          assert.ok(args.some(arg => arg.startsWith(dir)));
      } else {
        assert.ok(args.includes('--network=container:' + [...running][0]));
        assert.ok(args.includes('--read-only') && args.includes('--cap-drop=ALL'));
        assert.ok(!args.some(arg => /^(--device|--cap-add)/.test(arg)));
      }
      running.add(name);
      return ok();
    }
    if (args[0] === 'rm') {
      assert.equal(args.at(-1), [...running].at(-1));
      running.delete(args.at(-1) ?? '');
      return ok();
    }
    assert.equal(args[0], 'ps');
    return ok();
  };
  const pair = new Containers(docker);
  const stop = new AbortController();
  await pair.start(user, pass, key, stop.signal);
  assert.equal(running.size, 2);
  stop.abort();
  await pair.remove();
  assert.equal(running.size, 0);
});

test('a missing init helper or denied tunnel stops the offline check before credentials', async () => {
  for (const failure of ['init', 'tun']) {
    const unavailable: Docker = async (args, deadline, input) => {
      deadline.throwIfAborted();
      assert.equal(input, undefined);
      if (args[0] === 'version') return ok('linux/amd64');
      if (args[0] === 'image') return ok('cached');
      assert.equal(args[0], 'run');
      assert.ok(args.includes('--network=none') && args.includes('--rm'));
      const needs = failure === 'init' ? '--init' : '--device=/dev/net/tun';
      return args.includes(needs) ? { status: 125, output: 'Unavailable' } : ok();
    };
    await assert.rejects(prepare(unavailable, signal()), /Docker command failed/);
  }
});

test('a bad input or incompatible engine stops before any container starts', async () => {
  const docker: Docker = async args => {
    assert.equal(args[0], 'version');
    return ok('windows/amd64');
  };
  const pair = new Containers(docker);
  await assert.rejects(pair.start('someone@example.test', pass, key, signal()), /service credentials/);
  await assert.rejects(pair.start(user, pass + '\nextra', key, signal()), /service credentials/);
  await assert.rejects(pair.start(user, pass, '', signal()), /service credentials/);
  await assert.rejects(prepare(docker, signal()), /Unsupported Docker platform/);
});

test('cleanup attempts both removals and reports a remaining container', async () => {
  const remaining = new Set<string>();
  const docker: Docker = async args => {
    if (args[0] === 'run') remaining.add(args[args.indexOf('--name') + 1] ?? '');
    if (args[0] === 'exec') return { status: 1, output: pass };
    if (args[0] === 'rm' && !args.at(-1)?.endsWith('-probe')) remaining.delete(args.at(-1) ?? '');
    if (args[0] === 'ps' && args.at(-1)?.endsWith('-probe$')) return ok('container');
    return ok();
  };
  const pair = new Containers(docker);
  await assert.rejects(pair.start(user, pass, key, signal()), { message: 'Docker command failed' });
  await assert.rejects(pair.remove(), /ff-nord-[a-f0-9]+-probe$/);
  assert.equal(remaining.size, 1);
});

test('an explicit flag and interactive terminal are required before accessing Docker', () => {
  const cli = fileURLToPath(new URL('./run.ts', import.meta.url));
  for (const args of [[], ['--live'], ['--live', '--other']]) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], {
      encoding: 'utf8', timeout: 5000,
    });
    assert.equal(result.status, 2);
    assert.match(result.stdout, /No trial started/);
    assert.doesNotMatch(result.stdout, /Docker ready|username/);
  }
});
