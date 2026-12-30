import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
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

// Exercise the shell used in the container, substituting only the kernel,
// NordVPN and HTTP. Never contact Docker or the provider from a unit test.
const fixture = String.raw`
source "$1"
ipv6_disabled() { [[ $fault != ipv6 ]]; }
nft() {
  case "$*" in
    '-f -') cat >/dev/null ;;
    'delete table ip trial'|'delete table ip trial_exit') ;;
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
      if [[ $fault == switch_off ]]; then echo 'Kill Switch: disabled'; else echo 'Kill Switch: enabled'; fi
      ;;
    'nordvpn status')
      if [[ ! -f exit ]]; then echo 'Status: Disconnected'; return; fi
      echo 'Status: Connected'
      if [[ $fault == wrong_server ]]; then echo 'Country: Canada'; else echo "Country: $(cat exit)"; fi
      if [[ $fault == wrong_protocol ]]; then echo 'Protocol: OpenVPN'; else echo 'Protocol: NordLynx'; fi
      ;;
    'nordvpn connect us')
      [[ ! -e started ]] || return 2
      touch started
      echo 'United States' >exit
      ;;
    'nordvpn connect de')
      if [[ -e exit ]]; then
        [[ $(cat exit) == 'United States' ]] || return 3
        touch switched
      else
        [[ -e switched && $fault != reconnect ]] || return 4
      fi
      echo 'Germany' >exit
      ;;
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
    *'--interface if!nordlynx'*https://1.1.1.1/cdn-cgi/trace)
      if [[ $fault == tls ]]; then return 60; fi
      if [[ $fault == no_device ]]; then return 45; fi
      echo 'fl=abc'
      echo 'h=1.1.1.1'
      echo 'http=http/2'
      echo 'tls=TLSv1.3'
      if [[ $fault == wrong_country || $(cat exit) == Germany ]]; then echo loc=DE; else echo loc=US; fi
      if [[ $fault == ambiguous ]]; then echo loc=US; fi
      if [[ $fault == invalid ]]; then echo ip=400.2.3.4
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

check_block baseline
touch ready
check_stopped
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
    assert.doesNotMatch(result.stdout + result.stderr, /203\.0\.113|192\.0\.2|400\.2|loc=/);
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('the switch requires a new exit address, followed by two verified disconnects', () => {
  const result = trial('none');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /United States verified/);
  assert.match(result.stdout, /Germany verified \(switch\)/);
  assert.match(result.stdout, /Germany verified \(reconnect\)/);
  assert.equal(result.stdout.split('The kill switch blocked').length, 3);
});

for (const failure of [
  'wrong_country', 'wrong_server', 'wrong_protocol', 'invalid', 'ambiguous', 'same_ip',
  'redirect', 'no_device', 'tls', 'switch_off', 'ipv6', 'leak', 'no_attempt',
  'curl_missing', 'unblocked', 'blind', 'still_connected', 'reconnect',
]) {
  test('stops on ' + failure.replaceAll('_', ' '), () => {
    const result = trial(failure);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /Germany verified \(reconnect\)/);
  });
}
