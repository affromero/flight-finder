import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

// Monorepo root, so Next traces workspace files into the standalone build
// instead of only inferring the root (which it warns about in 16).
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');

// Keep the ESM worker and its relative shared-module import together. Emitting
// either as an independently hashed URL leaves the worker's import unresolved.
const mapDist = dirname(fileURLToPath(import.meta.resolve('maplibre-gl')));
const mapVersion = JSON.parse(readFileSync(join(mapDist, '../package.json'), 'utf8')).version;
const mapAssets = join(dirname(fileURLToPath(import.meta.url)), 'public/maplibre', mapVersion);
mkdirSync(mapAssets, { recursive: true });
for (const asset of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
  copyFileSync(join(mapDist, asset), join(mapAssets, asset));
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_MAPLIBRE_VERSION: mapVersion },
  output: 'standalone',
  // Next may stream slow metadata into <body>. Google accepts a canonical link
  // only inside <head>, so wait for it.
  htmlLimitedBots: /.*/,
  outputFileTracingRoot: repoRoot,
  outputFileTracingIncludes: {
    '/*': [
      './data/car-locations/**/*',
      '../../node_modules/@ip-location-db/geolite2-country-mmdb/*.mmdb',
    ],
  },
  serverExternalPackages: [
    'playwright',
    'better-sqlite3',
    'mmdb-lib',
    'cron',
    'ioredis',
    'ua-parser-js',
    'thesidedoor-flock',
  ],
};

export default withNextIntl(nextConfig);
