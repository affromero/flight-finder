import { NextRequest } from 'next/server';
import { classifyBot } from '@/lib/analytics/bots';
import { isCounted, trackShownPage } from '@/lib/analytics/track';
import { apiSuccess, apiError } from '@/lib/api-response';
import { redis } from '@/lib/redis';
import { getClientIp } from '@/lib/trusted-ip';

const MAX_BODY_BYTES = 4096;
const MAX_TEXT = 1024;
const MAX_DURATION_MS = 30 * 60 * 1000;
const NEW_PAGES_PER_MINUTE = 60;

const VIEW_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
// One leading slash. A second one would lead to another website.
const PATH = /^\/(?!\/)[^?#\s\\]*$/;

interface Report {
  viewId: string;
  path: string;
  duration: number;
  scrollDepth: number;
  referrer?: string;
}

/** Returns null as soon as the body is longer than allowed. */
async function readBody(request: NextRequest): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function isWithin(value: unknown, max: number): value is number {
  return typeof value === 'number' && value >= 0 && value <= max;
}

function parseReport(text: string): Report | null {
  let body: Partial<Record<keyof Report, unknown>> | null;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const { viewId, path, duration, scrollDepth, referrer } = body ?? {};
  if (typeof viewId !== 'string' || !VIEW_ID.test(viewId)) return null;
  if (typeof path !== 'string' || path.length > MAX_TEXT || !PATH.test(path) || path.startsWith('/admin')) return null;
  if (!isWithin(duration, MAX_DURATION_MS) || !isWithin(scrollDepth, 1)) return null;
  if (referrer === undefined) return { viewId, path, duration, scrollDepth };
  if (typeof referrer !== 'string' || referrer.length > MAX_TEXT) return null;
  return { viewId, path, duration, scrollDepth, referrer };
}

async function opensTooMany(ip: string): Promise<boolean> {
  if (!redis) return false;
  const key = `analytics:pages:${ip}`;
  try {
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60);
    return count > NEW_PAGES_PER_MINUTE;
  } catch {
    // Redis unavailable: keep counting, a gap in the numbers would go unnoticed.
    return false;
  }
}

/** Browsers report the pages they show. Only the hosted instance counts them. */
export async function POST(request: NextRequest) {
  if (process.env.SELF_HOSTED === 'true') return apiError('Not found', 404);

  const text = await readBody(request);
  if (text === null) return apiError('Request too large', 413);
  const report = parseReport(text);
  if (!report) return apiError('Invalid payload', 400);

  // The middleware has counted this robot already.
  const userAgent = request.headers.get('user-agent') ?? '';
  if (classifyBot(userAgent).isBot) return apiSuccess({ ok: true });

  const ip = getClientIp(request);
  if (!isCounted(report.viewId) && (await opensTooMany(ip))) return apiError('Too many pages', 429);

  trackShownPage({ ...report, ip, userAgent, host: request.headers.get('host') ?? request.nextUrl.host });
  return apiSuccess({ ok: true });
}
