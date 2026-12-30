import type { NextRequest } from 'next/server';
import { apiSuccess } from '@/lib/api-response';
import { readBody, withTools } from '@/lib/flight-agent/http';
import { runTool } from '@/lib/flight-agent/orders';
import { catalog } from '@/lib/flight-agent/schema';

export function GET(request: NextRequest) {
  return withTools(request, async () => apiSuccess({ tools: catalog, mcp: '/api/mcp' }));
}

export function POST(request: NextRequest) {
  return withTools(request, async actor => apiSuccess(await runTool(actor, await readBody(request))));
}
