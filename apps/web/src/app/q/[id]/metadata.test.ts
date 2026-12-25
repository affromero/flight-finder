import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateMetadata } from './page';

const database = vi.hoisted(() => ({ tracker: null as Record<string, unknown> | null }));
vi.mock('@/lib/prisma', () => ({ prisma: { query: { findUnique: async () => database.tracker } } }));

const metadata = () => generateMetadata({ params: Promise.resolve({ id: 'tracker' }) });

beforeEach(() => {
  database.tracker = {
    id: 'tracker', groupId: null, isSeed: false,
    origin: 'LHR', originName: 'London', destination: 'JFK', destinationName: 'New York',
    dateFrom: new Date('2027-05-02'), dateTo: new Date('2027-05-09'),
  };
});

describe('tracker page and search engines', () => {
  it('keeps a tracker that a visitor created out of search results', async () => {
    expect((await metadata()).robots).toEqual({ index: false, follow: false });
  });

  it('still describes that tracker for people who open a shared link', async () => {
    const page = await metadata();
    expect(page.title).toBe('London to New York Flight Prices');
    expect(page.openGraph).toMatchObject({ title: 'London to New York Flight Prices' });
  });

  it('lets search engines list a route the operator publishes', async () => {
    database.tracker!.isSeed = true;
    expect((await metadata()).robots).toBeUndefined();
  });
});
