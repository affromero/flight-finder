import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'tsup';
import { afterEach, expect, it } from 'vitest';

const cli = resolve(import.meta.dirname, '../../..');
const run = promisify(execFile);
let folder = '';

afterEach(() => rm(folder, { recursive: true, force: true }));

it('finds the country database from the bundled tool', async () => {
  // Inside the package, so the bundle finds its dependencies like the shipped one does.
  folder = await mkdtemp(join(cli, '.bundle-test-'));
  await build({
    config: false,
    entry: { lookup: resolve(cli, '../../apps/web/src/lib/country-lookup.ts') },
    format: ['esm'],
    outDir: folder,
    outExtension: () => ({ js: '.mjs' }),
    silent: true,
  });
  const { stdout } = await run(process.execPath, ['--input-type=module', '--eval', `
    const { lookupCountry } = await import(${JSON.stringify(pathToFileURL(join(folder, 'lookup.mjs')).href)});
    console.log(lookupCountry('8.8.8.8'), lookupCountry('2001:4860:4860::8888'));
  `]);
  expect(stdout.trim()).toBe('US US');
});
