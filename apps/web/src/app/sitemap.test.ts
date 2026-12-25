import { beforeEach, describe, expect, it, vi } from 'vitest';
import sitemap from './sitemap';

interface Row { id: string; active: boolean; isSeed: boolean; firstViewedAt: Date | null; dateFrom: Date; updatedAt: Date }
interface Filter { active?: boolean; isSeed?: boolean; firstViewedAt?: { not: null }; dateFrom?: { gte: Date }; OR?: Filter[] }

const database = vi.hoisted(() => ({ rows: [] as Row[] }));
const matches = (row: Row, where: Filter): boolean =>
  (where.active === undefined || row.active === where.active) &&
  (where.isSeed === undefined || row.isSeed === where.isSeed) &&
  (where.firstViewedAt === undefined || row.firstViewedAt !== null) &&
  (where.dateFrom === undefined || row.dateFrom >= where.dateFrom.gte) &&
  (where.OR === undefined || where.OR.some((part) => matches(row, part)));
vi.mock('@/lib/prisma', () => ({
  prisma: { query: { findMany: async ({ where }: { where: Filter }) => database.rows.filter((row) => matches(row, where)) } },
}));

const viewed = new Date('2026-12-01');
const tracker = (row: Partial<Row> & { id: string }): Row =>
  ({ active: true, isSeed: false, firstViewedAt: viewed, dateFrom: new Date('2099-05-01'), updatedAt: viewed, ...row });
const listed = async () => (await sitemap()).map((entry) => entry.url.replace('https://flight-finder.org', ''));

beforeEach(() => { database.rows = []; });

describe('sitemap.xml', () => {
  it('lists the home page, the explore page and the routes the operator publishes', async () => {
    database.rows = [tracker({ id: 'published', isSeed: true })];
    expect(await listed()).toEqual(['', '/explore', '/q/published']);
  });

  it('leaves out trackers that visitors create for their own trips', async () => {
    database.rows = [tracker({ id: 'visitor' }), tracker({ id: 'departed', dateFrom: new Date('2020-01-01') })];
    expect(await listed()).toEqual(['', '/explore']);
  });

  it('leaves out published routes that are switched off', async () => {
    database.rows = [tracker({ id: 'paused', isSeed: true, active: false })];
    expect(await listed()).toEqual(['', '/explore']);
  });
});
