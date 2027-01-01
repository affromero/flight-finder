import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const check = join(here, 'check.sh');

test('the launcher and client refuse pipes, extra arguments and accidental starts', () => {
  const secret = randomBytes(16).toString('hex');
  for (const script of [check, join(here, 'run.sh')]) {
    for (const args of [[], ['--live'], ['--live', secret]]) {
      const result = spawnSync('bash', [script, ...args], {
        input: secret + '\n', encoding: 'utf8', timeout: 3000,
      });
      assert.equal(result.status, 2);
      assert.ok(!(result.stdout + result.stderr).includes(secret));
    }
  }
});

// Keep actual sysctl arguments inside a mock of the kernel boundary.
const settings = String.raw`
source "$1"
shift
network_checks=$PWD
ipv6_disabled() { [[ $fault != interface ]]; }
kernel_read() {
  [[ $fault != missing ]] || return 1
  case "$*" in
    net.ipv6.conf.all.disable_ipv6) echo 'net.ipv6.conf.all.disable_ipv6 = 1' ;;
    '-n net.ipv6.conf.all.disable_ipv6'|'-n net.ipv4.conf.all.arp_ignore') echo 1 ;;
    '-n net.ipv4.conf.all.rp_filter')
      case "$fault" in
        mismatch) echo 0 ;;
        duplicate) printf '2\n2\n' ;;
        *) echo 2 ;;
      esac ;;
    *) echo 'unexpected kernel request'; return 1 ;;
  esac
}
daemon_setting "$@"
`;

function setting(fault: string, ...args: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'token-setting-'));
  try {
    const result = spawnSync('bash', ['-c', settings, 'trial', check, ...args], {
      cwd, env: { PATH: '/usr/bin:/bin', fault }, encoding: 'utf8', timeout: 3000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.stderr, '');
    return { status: result.status, output: result.stdout, marks: readdirSync(cwd) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

const ipv6 = 'net.ipv6.conf.all.disable_ipv6';
const filter = 'net.ipv4.conf.all.rp_filter';
const arp = 'net.ipv4.conf.all.arp_ignore';

test('the client reads the original kernel value without recording a write', () => {
  assert.deepEqual(setting('none', ipv6), { status: 0, output: ipv6 + ' = 1\n', marks: [] });
});

for (const [name, value, flag] of [
  [ipv6, '1', 'ipv6'], [filter, '2', 'routing'], [arp, '1', 'arp'],
] as const) {
  test('accepts the matching Docker preset for ' + name, () => {
    assert.deepEqual(setting('none', '-w', name + '=' + value), {
      status: 0, output: name + ' = ' + value + '\n', marks: [flag],
    });
  });
}

test('refuses the optional HTTP/3 buffer change without changing a kernel value', () => {
  assert.deepEqual(setting('none', '-w', 'net.core.rmem_max=7500000'), {
    status: 1, output: '', marks: ['buffer-refused'],
  });
});

for (const [label, fault, ...args] of [
  ['a different buffer size is requested', 'none', '-w', 'net.core.rmem_max=7500001'],
  ['the buffer request includes another key', 'none', '-w', 'net.core.rmem_max=7500000', arp + '=1'],
  ['an interface still has IPv6', 'interface', '-w', ipv6 + '=1'],
  ['the kernel reports a different value', 'mismatch', '-w', filter + '=2'],
  ['the kernel read failed', 'missing', '-w', arp + '=1'],
  ['the kernel returned two values', 'duplicate', '-w', filter + '=2'],
  ['a client tries to enable IPv6', 'none', '-w', ipv6 + '=0'],
  ['the key is unrelated', 'none', '-w', 'net.ipv4.ip_forward=1'],
  ['two assignments were supplied', 'none', '-w', arp + '=1', filter + '=2'],
  ['assignment without a flag', 'none', arp + '=1'],
  ['a configuration file was requested', 'none', '-p'],
  ['the call is empty', 'none'],
] as const) {
  test('rejects a kernel request when ' + label, () => {
    assert.deepEqual(setting(fault, ...args), { status: 1, output: '', marks: ['rejected'] });
  });
}

// Exercise the shell used in the container, substituting only the kernel,
// NordVPN and HTTP. Never contact Docker or the provider from a unit test.
const fixture = String.raw`
source "$1"
network_checks=$PWD/settings
mkdir "$network_checks"
touch "$network_checks/arp"
sleep() { SECONDS=$((SECONDS + $1)); }
ip() {
  case "$*" in
    '-o -4 addr show dev nordlynx scope global up')
      if [[ $fault == no_address ]]; then return 1; fi
      if [[ $fault == slow && ! -f address ]]; then touch address; return 1; fi
      echo '2: nordlynx inet 192.0.2.2/24 scope global nordlynx'
      ;;
    '-4 route get 1.1.1.1 oif nordlynx')
      if [[ $fault == wrong_route || ( $fault == slow && ! -f routed ) ]]; then
        touch routed
        echo '1.1.1.1 dev eth0'
      else
        echo '1.1.1.1 dev nordlynx src 192.0.2.2'
      fi
      ;;
    *) return 1 ;;
  esac
}
ipv6_disabled() { [[ $fault != ipv6 ]]; }
nft() {
  case "$*" in
    '-f -') cat >/dev/null ;;
    'delete table ip trial') ;;
    'delete table ip trial_exit') [[ $fault != guard_cleanup ]] ;;
    'list counter ip trial_exit tunnel')
      if [[ $fault == unproven ]]; then echo 'packets 0 bytes 0'; else echo 'packets 3 bytes 600'; fi
      ;;
    'list counter ip trial_exit outside')
      if [[ $fault == lost_counter ]]; then return 1; fi
      if [[ $fault == outside || ( $fault == app_direct && -f ordinary ) ]]; then echo 'packets 1 bytes 60'; else echo 'packets 0 bytes 0'; fi
      ;;
    'list table ip trial')
      count=0
      if [[ ! -e ready || $fault == leak ]]; then count=1; fi
      if [[ $fault == blind ]]; then count=0; fi
      if [[ $fault != no_attempt ]]; then echo 'ip daddr 192.0.2.1 tcp dport 443 counter packets 1 bytes 60'; fi
      echo "ip daddr 192.0.2.1 tcp dport 443 counter packets $count bytes 0 drop"
      ;;
    *) return 1 ;;
  esac
}
timeout() {
  while [[ $# != 0 && $1 != nordvpn ]]; do shift; done
  case "$*" in
    'nordvpn settings')
      echo 'Protocol: NordLynx'
      echo 'Firewall: enabled'
      if [[ $fault == conflicting ]]; then echo 'Firewall: disabled'; fi
      if [[ $fault != no_routing ]]; then echo 'Routing: enabled'; fi
      if [[ $fault == switch_off ]]; then echo 'Kill Switch: disabled'; else echo 'Kill Switch: enabled'; fi
      ;;
    'nordvpn status')
      if [[ ! -f exit ]]; then echo 'Status: Disconnected'; return; fi
      if [[ $fault == slow && ! -f connected ]]; then touch connected; echo 'Status: Connecting'; return; fi
      if [[ $fault == midflight && -f traced ]]; then echo 'Status: Disconnected'; return; fi
      echo 'Status: Connected'
      echo 'IP: 192.0.2.44'
      if [[ $fault == wrong_server ]]; then echo 'Country: Canada'; else echo "Country: $(cat exit)"; fi
      if [[ $fault == wrong_protocol ]]; then echo 'Protocol: OpenVPN'; else echo 'Protocol: NordLynx'; fi
      ;;
    'nordvpn connect us')
      [[ ! -e started ]] || return 2
      touch started
      echo 'unshareable.invalid/192.0.2.1' >&2
      case "$fault" in
        deadline) return 124 ;;
        ignored_write) daemon_setting -w net.ipv4.ip_forward=1 || : ;;
        limited) echo 'Too many connection attempts'; return 1 ;;
        account) echo 'Your current access token has expired or been revoked.'; return 1 ;;
        provider) echo "We're having trouble reaching our servers."; return 1 ;;
        refused|routed|begun|applied)
          touch "$network_checks/ipv6"
          if [[ $fault != begun ]]; then touch "$network_checks/routing"; fi
          if [[ $fault == applied || $fault == refused ]]; then touch "$network_checks/arp"; fi
          if [[ $fault == refused ]]; then touch "$network_checks/rejected"; fi
          echo "We couldn't connect you to the VPN."
          return 1 ;;
        connection) echo "We couldn't connect you to the VPN."; return 1 ;;
        other) return 1 ;;
      esac
      echo 'United States' >exit
      ;;
    'nordvpn connect de')
      if [[ -e exit ]]; then
        [[ $(cat exit) == 'United States' ]] || return 3
        touch switched
      else
        [[ -e switched && $fault != reconnect ]] || return 4
        touch reconnected
      fi
      echo 'Germany' >exit
      ;;
    'nordvpn logout') [[ $fault != logout ]] ;;
    'nordvpn disconnect') if [[ $fault != still_connected ]]; then rm exit; fi ;;
    *) return 5 ;;
  esac
}
curl() {
  case "$*" in
    *https://192.0.2.1/)
      case "$fault" in
        curl_missing) return 127 ;;
        unblocked) return 0 ;;
        *) return 28 ;;
      esac
      ;;
    *https://1.1.1.1/cdn-cgi/trace)
      local ordinary=no
      if [[ $* == *'--interface if!nordlynx'* ]]; then
        rm -f ordinary
      else
        if [[ $* == *--interface* ]]; then return 45; fi
        ordinary=yes
        touch ordinary
        if [[ $fault == app_timeout ]]; then return 28; fi
        if [[ $fault == app_switch_tls && -f switched ]]; then return 60; fi
      fi
      if [[ $fault == temporary && ! -f again ]]; then touch again; return 28; fi
      if [[ $fault == persistent ]]; then return 7; fi
      if [[ $fault == http ]]; then return 22; fi
      if [[ $fault == tls ]]; then return 60; fi
      touch traced
      if [[ $fault == no_device ]]; then return 45; fi
      echo 'fl=abc'
      echo 'h=1.1.1.1'
      echo 'http=http/2'
      echo 'tls=TLSv1.3'
      if [[ $fault == wrong_country || $(cat exit) == Germany ||
        ( $fault == app_country && $ordinary == yes ) ]]; then echo loc=DE; else echo loc=US; fi
      if [[ $fault == ambiguous ]]; then echo loc=US; fi
      if [[ $fault == invalid ]]; then echo ip=400.2.3.4
      elif [[ $fault == app_reconnect_same && $ordinary == yes && -f reconnected ]]; then echo ip=192.0.2.8
      elif [[ $fault == same_ip || $(cat exit) == Germany ]]; then echo ip=203.0.113.8
      else echo ip=192.0.2.8; fi
      while [[ $# -gt 1 && $1 != --write-out ]]; do shift; done
      local status=200
      if [[ $fault == redirect ]]; then status=302; fi
      printf '%b' "$(printf '%s' "$2" | sed "s/%{response_code}/$status/")"
      ;;
    *) return 6 ;;
  esac
}

arch=amd64 leg=setup step=preflight signed_in=no prompted=no
trap finish EXIT
check_block baseline
touch ready
if [[ $fault == startup_write ]]; then
  daemon_setting -w net.ipv4.ip_forward=1 || :
else
  daemon_setting -w net.core.rmem_max=7500000 || :
fi
check_stopped
signed_in=yes prompted=yes
exercise
test ! -e exit
`;

function trial(fault: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'token-fixture-'));
  try {
    const result = spawnSync('bash', ['-c', fixture, 'trial', check], {
      cwd, env: { PATH: '/usr/bin:/bin', fault }, encoding: 'utf8', timeout: 4000,
    });
    assert.equal(result.error, undefined);
    assert.doesNotMatch(result.stdout + result.stderr, /203\.0\.113|192\.0\.2|400\.2|loc=|unshareable|attempts|revoked|couldn.t connect/);
    const reports = result.stdout.split('\n').filter(line => line.startsWith('FF-NORD-3 '));
    assert.equal(reports.length, 1, result.stderr);
    return { ...result, report: reports[0] };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('the switch requires a new exit address, followed by two verified disconnects', () => {
  const result = trial('none');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.report, 'FF-NORD-3 amd64 complete passed signed-out');
  assert.match(result.stdout, /United States verified/);
  assert.match(result.stdout, /Germany verified \(switch\)/);
  assert.match(result.stdout, /Germany verified \(reconnect\)/);
  assert.equal(result.stdout.split('The kill switch blocked').length, 3);
});

test('waits for connecting, an IPv4 address and a tunnel route before reading the exit', () => {
  const slow = trial('slow');
  assert.equal(slow.status, 0, slow.stderr);
  assert.equal(slow.report, 'FF-NORD-3 amd64 complete passed signed-out');
});

test('only an unreachable exit gets one announced retry without another login or connect', () => {
  for (const failure of ['temporary', 'persistent']) {
    const result = trial(failure);
    assert.equal(result.status, failure === 'temporary' ? 0 : 1);
    assert.equal(result.stdout.split('before one retry').length, 2);
    if (failure === 'persistent') assert.equal(result.report, 'FF-NORD-3 amd64 US exit-unreachable signed-out');
  }
});

const stops = {
  wrong_country: 'US exit-country', wrong_server: 'US server-country',
  wrong_protocol: 'US server-protocol', invalid: 'US exit-response',
  ambiguous: 'US exit-response', redirect: 'US exit-response', tls: 'US exit-tls',
  no_device: 'US interface-lost', no_address: 'US interface', wrong_route: 'US route',
  no_routing: 'setup routing', switch_off: 'setup kill-switch', ipv6: 'setup ipv6',
  leak: 'setup disconnect-leak', no_attempt: 'setup guard-counter',
  curl_missing: 'setup guard-probe', unblocked: 'setup guard-probe', blind: 'setup guard-baseline',
  still_connected: 'DE-switch stop-status', same_ip: 'DE-switch exit-unchanged',
  reconnect: 'DE-reconnect connect', deadline: 'US connect-timeout', limited: 'US rate-limit',
  provider: 'US provider-unreachable', account: 'US authorization', other: 'US connect',
  startup_write: 'setup network-rejected', ignored_write: 'US network-rejected',
  connection: 'US tunnel-no-check', refused: 'US tunnel-rejected',
  routed: 'US tunnel-routing', begun: 'US tunnel-ipv6', applied: 'US tunnel-arp',
  conflicting: 'setup firewall', http: 'US exit-http',
  unproven: 'US exit-unproven', outside: 'US outside-attempt', lost_counter: 'US guard-counter',
  midflight: 'US tunnel-state', guard_cleanup: 'US guard-cleanup',
  app_country: 'US-app exit-country', app_timeout: 'US-app exit-unreachable',
  app_direct: 'US-app outside-attempt', app_switch_tls: 'DE-switch-app exit-tls',
  app_reconnect_same: 'DE-reconnect exit-unchanged',
};
for (const [failure, reason] of Object.entries(stops)) {
  test('reports ' + reason + ' on ' + failure.replaceAll('_', ' '), () => {
    const result = trial(failure);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /Germany verified \(reconnect\)|before one retry/);
    const logout = reason.startsWith('setup ') ? 'unused' : 'signed-out';
    assert.equal(result.report, 'FF-NORD-3 amd64 ' + reason + ' ' + logout);
  });
}

test('a failed logout cannot produce a passing result', () => {
  const result = trial('logout');
  assert.notEqual(result.status, 0);
  assert.equal(result.report, 'FF-NORD-3 amd64 complete logout check-logout');
});
