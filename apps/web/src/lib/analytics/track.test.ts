import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (load) => {
  const files = await load<typeof import('node:fs')>();
  const readFileSync = (...values: Parameters<typeof files.readFileSync>) => {
    if (String(values[0]).endsWith('.mmdb')) throw new Error('no such file');
    return files.readFileSync(...values);
  };
  return { ...files, readFileSync };
});

const folder = mkdtempSync(join(tmpdir(), 'flight-finder-track-'));
process.env.ANALYTICS_DB_PATH = join(folder, 'analytics.db');
const { getRawDb } = await import('./db');
const { trackRobot } = await import('./track');

afterAll(() => {
  getRawDb().close();
  rmSync(folder, { recursive: true });
});

it('counts without the country database and says once that countries are missing', () => {
  const said: unknown[] = [];
  vi.spyOn(console, 'error').mockImplementation((line) => { said.push(line); });
  const request = { path: '/', ip: '8.8.8.8', userAgent: 'DemoBot/1.0', host: 'finder.example' };
  trackRobot(request, 3);
  trackRobot(request, 3);
  expect(getRawDb().prepare('SELECT country FROM page_events').pluck().all()).toEqual([null, null]);
  expect(said).toEqual(['[analytics] Countries are missing:']);
});
