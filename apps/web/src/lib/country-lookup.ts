import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { Reader, type CountryResponse } from 'mmdb-lib';

const require = createRequire(import.meta.url);

let database: Reader<CountryResponse> | undefined;

function countryDatabase(): Reader<CountryResponse> {
  if (database) return database;
  // Resolved while running. A bundler would put a module number in place of the path.
  // The image contains this file of the package and not its package.json.
  const path = require.resolve(
    /* turbopackIgnore: true */ '@ip-location-db/geolite2-country-mmdb/geolite2-country.mmdb',
  );
  database = new Reader<CountryResponse>(readFileSync(path));
  return database;
}

export function lookupCountry(ip: string): string | null {
  if (!isIP(ip)) return null;
  const result: unknown = countryDatabase().get(ip);
  if (!result || typeof result !== 'object' || !('country_code' in result))
    return null;
  const country = result.country_code;
  return typeof country === 'string' && /^[A-Z]{2}$/.test(country)
    ? country
    : null;
}
