import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'tsup';
import { afterEach, expect, it } from 'vitest';

const cli = resolve(import.meta.dirname, '../../..');
const root = resolve(cli, '../..');
const run = promisify(execFile);
let folder = '';

afterEach(() => rm(folder, { recursive: true, force: true }));

async function bundle() {
  await build({
    config: false,
    entry: { lookup: join(root, 'apps/web/src/lib/country-lookup.ts') },
    format: ['esm'],
    outDir: folder,
    outExtension: () => ({ js: '.mjs' }),
    silent: true,
  });
}

async function countries() {
  const { stdout } = await run(process.execPath, ['--input-type=module', '--eval', `
    const { lookupCountry } = await import(${JSON.stringify(pathToFileURL(join(folder, 'lookup.mjs')).href)});
    console.log(lookupCountry('8.8.8.8'), lookupCountry('2001:4860:4860::8888'));
  `]);
  return stdout.trim();
}

it('finds the country database from the bundled tool', async () => {
  // Inside the package, so the bundle finds its dependencies like the shipped one does.
  folder = await mkdtemp(join(cli, '.bundle-test-'));
  await bundle();
  expect(await countries()).toBe('US US');
});

it('finds the country database where the image has only the file of it', async () => {
  folder = await mkdtemp(join(tmpdir(), 'country-lookup-'));
  // Node also looks in the folders above, so none of them may have the package.
  const { resolve: find } = createRequire(join(folder, 'lookup.mjs'));
  expect(() => find('@ip-location-db/geolite2-country-mmdb/package.json')).toThrow('Cannot find module');
  await bundle();
  const database = 'node_modules/@ip-location-db/geolite2-country-mmdb';
  await mkdir(join(folder, database), { recursive: true });
  await copyFile(join(root, database, 'geolite2-country.mmdb'), join(folder, database, 'geolite2-country.mmdb'));
  expect(await countries()).toBe('US US');
});
