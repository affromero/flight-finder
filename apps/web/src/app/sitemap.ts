import type { MetadataRoute } from 'next';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Only routes the operator publishes. A visitor's own tracker shows where and
  // when that person plans to travel, so its page also asks to stay unlisted.
  const queries = await prisma.query.findMany({
    where: {
      active: true,
      firstViewedAt: { not: null },
      isSeed: true,
    },
    select: {
      id: true,
      updatedAt: true,
    },
  });

  const queryEntries: MetadataRoute.Sitemap = queries.map((q) => ({
    url: `https://flight-finder.org/q/${q.id}`,
    lastModified: q.updatedAt,
    changeFrequency: 'daily',
    priority: 0.8,
  }));

  return [
    {
      url: 'https://flight-finder.org',
      changeFrequency: 'weekly',
      priority: 1,
    },
    {
      url: 'https://flight-finder.org/explore',
      changeFrequency: 'daily',
      priority: 0.9,
    },
    ...queryEntries,
  ];
}
