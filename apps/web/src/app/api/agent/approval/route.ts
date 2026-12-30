import type { NextRequest } from 'next/server';
import { approve } from '@/lib/flight-agent/http';

export function POST(request: NextRequest) {
  return approve(request);
}
