import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const launcher = fileURLToPath(new URL('./run.sh', import.meta.url));
const probe = fileURLToPath(new URL('./probe.ts', import.meta.url));

test('the NAS refuses noninteractive use and missing or invalid revisions before setup', () => {
  const secret = randomBytes(12).toString('hex');
  for (const args of [[], ['--live'], ['--live', 'main'], ['--live', 'a'.repeat(40)]]) {
    const result = spawnSync('bash', [launcher, ...args], { input: secret + '\n', encoding: 'utf8', timeout: 3000 });
    assert.equal(result.status, 2);
    assert.match(result.stdout, /No trial started/);
    assert.doesNotMatch(result.stdout + result.stderr, /Docker|username|password/);
    assert.ok(!(result.stdout + result.stderr).includes(secret));
  }
});

test('the download checks accept this checkout and the two locked packages', () => {
  const text = readFileSync(launcher, 'utf8');
  const files = new Set<string>();
  for (const match of text.matchAll(/^([a-f0-9]{64}) {2}(\S+)$/gm)) {
    const [, expected, file] = match;
    assert.ok(file && !file.includes('..'));
    assert.match(file, /^(apps\/web\/src\/lib|scripts\/vpn\/nordvpn)\//);
    assert.equal(createHash('sha256').update(readFileSync(join(root, file))).digest('hex'), expected, file);
    files.add(file);
  }
  assert.ok(files.has('scripts/vpn/nordvpn/unraid/Dockerfile'));
  assert.ok(files.has('scripts/vpn/nordvpn/unraid/probe.ts'));
  const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { resolved: string; integrity: string; dependencies?: object }>;
  };
  for (const name of ['mmdb-lib', '@ip-location-db/geolite2-country-mmdb']) {
    const pkg = packages['node_modules/' + name];
    assert.ok(pkg);
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
    assert.ok(text.includes(pkg.resolved));
    assert.match(pkg.integrity, /^sha512-/);
    assert.ok(text.includes(Buffer.from(pkg.integrity.slice(7), 'base64').toString('hex')));
  }
});

test('the probe checks both countries offline and rejects a controller that allows anonymous access', t => {
  const dir = mkdtempSync(join(tmpdir(), 'trial-curl-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = randomBytes(32).toString('hex');
  writeFileSync(join(dir, 'curl'), [
    '#!/bin/sh', 'case "$*" in', '  *--version*) echo "curl offline" ;;',
    '  *127.0.0.1:8000/v1/vpn/status) echo 200 ;;', '  *) exit 2 ;;', 'esac', '',
  ].join('\n'), { mode: 0o700 });
  function run(flag: string, input: string) {
    return spawnSync(process.execPath, ['--import', 'tsx', probe, flag], {
      cwd: root, env: { ...process.env, PATH: dir }, input, encoding: 'utf8', timeout: 5000,
    });
  }
  assert.equal(run('--check', '').status, 0);
  const invalid = run('--live', 'invalid');
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout.trim(), 'Check failed (probe setup).');
  const open = run('--live', key);
  assert.equal(open.status, 1);
  assert.equal(open.stdout.trim(), 'Check failed (control API).');
  assert.ok(!open.stderr.includes(key));
});
