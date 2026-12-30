"""Run the shipped installer network logic against OS and Docker boundaries."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / 'apps/web/public/install/network.sh'


class ExpressVpnInstallerTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix='vpn-installer-')
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.config = self.directory / '.env'
        self.config.write_text('HOST_PORT=3050\n# EXPRESSVPN_CODE=off\n')
        self.activation = self.directory / '.env.expressvpn'
        self.overlay = self.directory / 'docker-compose.vpn.yml'

    def install(
        self, arch: str = 'x86_64', code: str = 'test-sample',
        unattended: bool = False, arm: bool = False, fault: str = '',
    ) -> subprocess.CompletedProcess[str]:
        # Substitute the engine, terminal and filesystem boundaries.
        result = subprocess.run(
            ['bash', '-c', '''
set -euo pipefail
source "$1"
CONTAINER_CMD=docker
docker() { test "$1" = info; printf '%s' "$TEST_ARCH"; }
fail() { echo "$1" >&2; exit 1; }
ok() { echo "$1"; }
warn() { echo "$1"; }
confirm_expressvpn() {
  case "$1" in *ARM*) test "$TEST_ARM" = yes;; *) return 0;; esac
}
read_expressvpn_code() { printf '%s' "$TEST_CODE"; }
mv() {
  case "$TEST_FAULT-${1##*/}" in
    restore-config|restore-previous) return 73 ;;
  esac
  case "$TEST_FAULT" in
    "fail-${1##*/}") return 73 ;;
    "stop-${1##*/}") command mv "$@"; exit 143 ;;
    *) command mv "$@" ;;
  esac
}
plan_install_vpn
write_install_vpn
select_install_compose
printf '%s' "$COMPOSE_FILE"
''', 'vpn-test', str(HELPER)],
            cwd=self.directory, env={
                'PATH': os.environ['PATH'], 'FLIGHT_FINDER_DIR': str(self.directory),
                'FLIGHT_FINDER_YES': '1' if unattended else '0',
                'TEST_ARCH': arch, 'TEST_CODE': code, 'TEST_FAULT': fault,
                'TEST_ARM': 'yes' if arm else 'no',
                'COMPOSE_FILE': 'docker-compose.yml',
            }, capture_output=True, text=True, check=False,
        )
        if code:
            self.assertNotIn(code, result.stdout + result.stderr)
        return result

    def test_amd64_matches_manual_overlay_and_keeps_code_private(self) -> None:
        (self.directory / 'docker-compose.override.yml').touch()
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.endswith(
            'docker-compose.yml:docker-compose.override.yml:docker-compose.vpn.yml'
        ))
        self.assertEqual(self.overlay.read_bytes(), (ROOT / self.overlay.name).read_bytes())
        self.assertIn('SYS_PTRACE', result.stdout)
        self.assertIn('own processes', result.stdout)
        vpn, web = self.overlay.read_text().split('\n  web:\n')
        self.assertIn('cap_add: [NET_ADMIN, SYS_PTRACE]', vpn)
        self.assertNotRegex(vpn, r'(?m)^\s*(pid|privileged|ports|network_mode|volumes):')
        self.assertNotRegex(web, r'(?m)^\s*(pid|privileged|cap_add|devices|network_mode):')
        self.assertEqual(self.activation.read_text(), 'CODE=test-sample\n')
        for path in (self.config, self.activation):
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        saved = self.config.read_text()
        self.assertNotIn('test-sample', saved + self.overlay.read_text())
        self.assertIn('HOST_PORT=3050\n# EXPRESSVPN_CODE=off', saved)
        self.assertRegex(saved, r'(?m)^EXPRESSVPN_CONTROL_KEY=[0-9a-f]{64}$')
        self.assertIn('EXPRESSVPN_CODE=file:.env.expressvpn', saved)
        self.assertEqual(self.install(unattended=True).returncode, 0)
        self.assertEqual(self.config.read_text(), saved)

    def test_failed_first_install_rolls_back_all_vpn_files(self) -> None:
        original = self.config.read_bytes()
        for fault in ['fail-secret', 'fail-overlay', 'stop-overlay', 'fail-config']:
            with self.subTest(fault=fault):
                self.assertNotEqual(self.install(fault=fault).returncode, 0)
                self.assertEqual(self.config.read_bytes(), original)
                self.assertFalse(self.activation.exists() or self.overlay.exists())
                self.assertEqual(list(self.directory.glob('.env.vpn.*')), [])
        self.assertEqual(self.install().returncode, 0)

    def test_interrupted_upgrade_preserves_the_old_setup_for_retry(self) -> None:
        original = (Path(__file__).parent / 'fixtures/legacy-vpn-compose.txt').read_bytes()
        self.overlay.write_bytes(original)
        self.config.write_text('EXPRESSVPN_CODE=test-sample\n')
        for fault in ['fail-overlay', 'stop-overlay', 'fail-config']:
            with self.subTest(fault=fault):
                result = self.install(fault=fault)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(self.overlay.read_bytes(), original)
                self.assertEqual(self.config.read_text(), 'EXPRESSVPN_CODE=test-sample\n')
                self.assertFalse(self.activation.exists())
                self.assertEqual(list(self.directory.glob('.env.vpn.*')), [])
        upgrade = self.install()
        self.assertEqual(upgrade.returncode, 0)
        self.assertIn('SYS_PTRACE', upgrade.stdout)
        self.assertIn('own processes', upgrade.stdout)
        self.assertEqual(self.activation.read_text(), 'CODE=test-sample\n')
        self.assertNotIn('test-sample', self.config.read_text())

    def test_failed_restore_keeps_the_backup_and_blocks_reinstallation(self) -> None:
        original = (Path(__file__).parent / 'fixtures/legacy-vpn-compose.txt').read_bytes()
        self.overlay.write_bytes(original)
        self.config.write_text('EXPRESSVPN_CODE=test-sample\n')
        result = self.install(fault='restore')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Restore the previous', result.stderr)
        backup, = self.directory.glob('.env.vpn.*/previous')
        self.assertEqual(backup.read_bytes(), original)
        retry = self.install()
        self.assertNotEqual(retry.returncode, 0)
        self.assertIn('unfinished', retry.stderr)
        self.assertEqual(backup.read_bytes(), original)

    def test_interruption_after_config_commit_keeps_the_new_files(self) -> None:
        self.assertNotEqual(self.install(fault='stop-config').returncode, 0)
        self.assertEqual(self.install(unattended=True).returncode, 0)
        self.assertEqual(self.activation.read_text(), 'CODE=test-sample\n')
        self.assertEqual(self.overlay.read_bytes(), (ROOT / self.overlay.name).read_bytes())

    def test_missing_tunnel_cannot_stop_the_running_web_app(self) -> None:
        self.assertEqual(self.install().returncode, 0)
        commands = self.directory / 'commands'
        for name, source in {
            'docker': '''printf '%s\\n' "$*" >> "$HOME/commands"
case "$*" in
  "info --format "*) echo x86_64 ;;
  info|"compose version"|"compose config") exit 0 ;;
  "compose up -d --no-deps expressvpn") exit 1 ;;
  *) exit 2 ;;
esac''',
            'curl': 'exit 1',
        }.items():
            path = self.directory / name
            path.write_text('#!/bin/sh\n' + source + '\n')
            path.chmod(0o700)
        result = subprocess.run(
            ['bash', str(HELPER.parent.parent / 'install.sh'), '--no-browser'],
            cwd=self.directory, capture_output=True, text=True, check=False,
            env={
                'PATH': f'{self.directory}:{os.environ["PATH"]}',
                'HOME': str(self.directory), 'SHELL': '/bin/bash',
                'FLIGHT_FINDER_DIR': str(self.directory),
                'FLIGHT_FINDER_CLI_SOURCE': str(HELPER.parent.parent / 'flight-finder-cli'),
                'FLIGHT_FINDER_YES': '1', 'FLIGHT_FINDER_SKIP_BUILD': '1',
            },
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Cannot start ExpressVPN', result.stdout + result.stderr)
        self.assertNotIn('test-sample', result.stdout + result.stderr)
        self.assertNotIn('stop web', commands.read_text())

    def test_fresh_unattended_install_leaves_vpn_disabled(self) -> None:
        result = self.install(unattended=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.activation.exists() or self.overlay.exists())
        self.assertNotIn('docker-compose.vpn.yml', result.stdout)

    def test_arm_image_requires_explicit_experimental_opt_in(self) -> None:
        declined = self.install('aarch64')
        self.assertEqual(declined.returncode, 0, declined.stderr)
        self.assertFalse(self.activation.exists() or self.overlay.exists())
        result = self.install('arm64', arm=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        rendered = self.overlay.read_text()
        self.assertIn('platform: linux/arm64', rendered)
        self.assertIn('SYS_PTRACE', result.stdout)
        self.assertIn('cap_add: [NET_ADMIN, SYS_PTRACE]', rendered)
        self.assertRegex(rendered, r'expressvpn:14\.4\.0\.16799-arm64@sha256:[a-f0-9]{64}')
        self.assertNotIn(':latest', rendered)

    def test_invalid_code_and_unknown_architecture_leave_no_secrets(self) -> None:
        before = self.config.read_bytes()
        for arch, code in [('amd64', 'test$value'), ('armv7l', 'sample')]:
            result = self.install(arch, code)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(self.activation.exists() or self.overlay.exists())
            self.assertEqual(self.config.read_bytes(), before)

    def test_custom_overlay_and_saved_code_are_preserved(self) -> None:
        self.config.write_text('EXPRESSVPN_CODE=test-sample\n')
        self.overlay.write_text('services: {custom: {}}\n')
        result = self.install()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('custom', (result.stdout + result.stderr).lower())
        self.assertEqual(self.config.read_text(), 'EXPRESSVPN_CODE=test-sample\n')
        self.assertEqual(self.overlay.read_text(), 'services: {custom: {}}\n')

    def test_conflicting_or_symlinked_configuration_is_never_overwritten(self) -> None:
        self.activation.symlink_to(self.config)
        self.assertNotEqual(self.install().returncode, 0)
        self.assertTrue(self.activation.is_symlink())
        self.activation.unlink()
        self.config.write_text('EXPRESSVPN_CODE=one\nEXPRESSVPN_CODE=two\n')
        self.assertNotEqual(self.install().returncode, 0)
        self.assertFalse(self.activation.exists() or self.overlay.exists())


class InstallerNetworkTests(unittest.TestCase):
    def configure(self, saved='', port='3003', binding='', occupied='', installed=''):
        with tempfile.TemporaryDirectory(prefix='flight-finder-network-') as temporary:
            directory = Path(temporary)
            (directory / '.env').write_text(saved)
            (directory / 'docker-compose.yml').write_text('services: {}\n')
            binaries = directory / 'bin'
            binaries.mkdir()
            for name, body in {
                'lsof': 'case "$*" in *":$TEST_OCCUPIED") [ -n "$TEST_OCCUPIED" ];; *) exit 1;; esac',
                'hostname': 'echo 192.168.50.10',
                'docker': 'case "$*" in *"ps -q web") [ -z "$TEST_INSTALLED" ] || echo own-web;; *inspect*) echo "$TEST_INSTALLED";; esac',
            }.items():
                path = binaries / name
                path.write_text('#!/bin/sh\n' + body + '\n')
                path.chmod(0o755)
            environment = {
                **os.environ, 'PATH': f'{binaries}:{os.environ["PATH"]}',
                'FLIGHT_FINDER_DIR': temporary, 'HOST_PORT': port, 'HOST_BIND_ADDRESS': binding,
                'TEST_OCCUPIED': occupied, 'TEST_INSTALLED': installed,
                'FLIGHT_FINDER_YES': '1',
            }
            result = subprocess.run(['bash', '-c', '''
set -euo pipefail
source "$1"
OS=linux
DC='docker compose'
CONTAINER_CMD=docker
ok() { :; }
warn() { :; }
fail() { echo "$1" >&2; exit 1; }
configure_install_network
printf '%s\n%s\n' "$HOST_PORT" "$INSTALL_PASSWORD_ORIGINS"
''', 'network-test', str(HELPER)], env=environment, capture_output=True, text=True, check=False)
            return result

    def test_fresh_install_enrolls_exact_local_and_lan_addresses(self):
        result = self.configure(port='3098')
        self.assertEqual(result.returncode, 0, result.stderr)
        port, origins = result.stdout.splitlines()
        self.assertEqual(port, '3098')
        self.assertEqual(set(json.loads(origins)), {
            'http://localhost:3098', 'http://127.0.0.1:3098',
            'http://[::1]:3098', 'http://192.168.50.10:3098',
        })

    def test_desktop_binding_does_not_enroll_lan(self):
        for binding, saved in [('127.0.0.1', ''), ('::1', ''), ('', 'HOST_BIND_ADDRESS=127.0.0.1\n')]:
            with self.subTest(binding=binding, saved=saved):
                result = self.configure(binding=binding, saved=saved)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(set(json.loads(result.stdout.splitlines()[1])), {
                    'http://localhost:3003', 'http://127.0.0.1:3003', 'http://[::1]:3003',
                })

    def test_busy_fresh_port_updates_all_generated_addresses(self):
        result = self.configure(occupied='3003')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines()[0], '3004')
        self.assertTrue(all(origin.endswith(':3004') for origin in json.loads(result.stdout.splitlines()[1])))

    def test_reinstall_keeps_saved_port_used_by_its_own_container(self):
        result = self.configure(saved='HOST_PORT=3098\n', occupied='3098', installed='3098')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines()[0], '3098')

    def test_saved_port_owned_by_another_service_stops_installation(self):
        result = self.configure(saved='HOST_PORT=3098\n', occupied='3098')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('occupied by another service', result.stderr)

    def test_invalid_ports_stop_before_configuration_is_generated(self):
        for port in ['0', '65536', '03003', '00008', 'bad', '3003\nAPP_URL=https://evil.example']:
            with self.subTest(port=port):
                result = self.configure(port=port)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, '')

    def test_readiness_requires_both_health_and_an_allowed_login_origin(self):
        for health, origin, expected in [('0', '0', 0), ('0', '1', 1), ('1', '0', 1)]:
            with self.subTest(health=health, origin=origin), tempfile.TemporaryDirectory() as temporary:
                curl = Path(temporary) / 'curl'
                curl.write_text('#!/bin/sh\ncase "$*" in *api/health*) exit "$TEST_HEALTH";; *) exit "$TEST_ORIGIN";; esac\n')
                curl.chmod(0o755)
                result = subprocess.run(['bash', '-c', '''
set -euo pipefail
source "$1"
HOST_PORT=3098
FLIGHT_FINDER_STARTUP_TIMEOUT=1
fail() { echo "$1" >&2; exit 1; }
wait_for_install_access
echo ready
''', 'readiness-test', str(HELPER)], env={
                    **os.environ, 'PATH': f'{temporary}:{os.environ["PATH"]}', 'TEST_HEALTH': health, 'TEST_ORIGIN': origin,
                }, capture_output=True, text=True, timeout=5, check=False)
                self.assertEqual(result.returncode, expected, result.stderr)
                if expected:
                    self.assertNotIn('ready', result.stdout)
                    self.assertIn('diagnose startup' if health == '1' else 'access origin', result.stderr)


if __name__ == '__main__':
    unittest.main()
