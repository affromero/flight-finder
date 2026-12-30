import type { NextRequest } from 'next/server';
import { createTracker } from '@/lib/queries/create';

export function POST(request: NextRequest) {
  return createTracker(request);
}
