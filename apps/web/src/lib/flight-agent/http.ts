import type { NextRequest } from 'next/server';
import { readAccessJson } from 'thesidedoor-core/access/http';
import { apiError, apiSuccess } from '@/lib/api-response';
import { credential, authenticate, type FlightActor } from './actor';
import { TOOLS } from './devices';
import { FlightError, rejected } from './errors';
import { decide } from './orders';

async function serve(request: NextRequest, run: (token: string) => Promise<Response>): Promise<Response> {
  try {
    const token = credential(request);
    if (request.method === 'POST' && request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
      throw new FlightError('Send an application/json request.', 415);
    }
    const response = await run(token);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    const safe = rejected(error);
    const response = apiError(safe.message, safe.status);
    response.headers.set('Cache-Control', 'private, no-store');
    if (safe.status === 401) response.headers.set('WWW-Authenticate', 'Bearer realm="Flight Finder"');
    return response;
  }
}

export function withTools(request: NextRequest, run: (actor: FlightActor) => Promise<Response>) {
  return serve(request, async token => run(await authenticate(token, TOOLS)));
}

export function readBody(request: NextRequest) {
  return readAccessJson(request).catch(() => { throw new FlightError('Invalid or oversized JSON request.'); });
}

export function approve(request: NextRequest) {
  return serve(request, async token => apiSuccess(await decide(request, token, await readBody(request))));
}
