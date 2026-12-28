import { UAParser } from 'ua-parser-js';
import { getRawDb } from './db';
import { generateVisitorId, generateSessionId } from './visitor-id';
import { lookupCountry } from '../country-lookup';

interface PageRequest {
  path: string;
  ip: string;
  userAgent: string;
  /** The website's own host, which is never a source of visits. */
  host: string;
  referrer?: string;
}

interface ShownPage extends PageRequest {
  viewId: string;
  duration: number;
  scrollDepth: number;
}

const MAX_PATH = 2048;
const MAX_REFERRER = 2048;
const MAX_USER_AGENT = 512;

function parseDevice(type: string | undefined): string {
  if (!type) return 'desktop';
  if (type === 'mobile') return 'mobile';
  if (type === 'tablet') return 'tablet';
  return 'desktop';
}

function externalReferrer({ referrer, host }: PageRequest): string | null {
  if (!referrer || !URL.canParse(referrer)) return null;
  const url = new URL(referrer);
  return /^https?:$/.test(url.protocol) && url.host !== host ? url.href.slice(0, MAX_REFERRER) : null;
}

let countriesMissing = false;

/** Pages count without a country as well. The log says once why it is missing. */
function countryOf(ip: string): string | null {
  try {
    return lookupCountry(ip);
  } catch (err) {
    if (!countriesMissing) console.error('[analytics] Countries are missing:', err);
    countriesMissing = true;
    return null;
  }
}

function insertEvent(request: PageRequest, botScore: number, viewId: string | null): void {
  const { path, ip } = request;
  const userAgent = request.userAgent.slice(0, MAX_USER_AGENT);
  const parser = new UAParser(userAgent);
  const browser = parser.getBrowser().name || 'Unknown';
  const os = parser.getOS().name || 'Unknown';
  const device = parseDevice(parser.getDevice().type);

  getRawDb().prepare(
    `INSERT INTO page_events (timestamp, type, path, referrer, visitor_id, session_id, user_agent, browser, os, device, country, is_bot, bot_score, view_id)
     VALUES (?, 'pageview', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    Date.now(),
    path.slice(0, MAX_PATH),
    externalReferrer(request),
    generateVisitorId(ip, userAgent),
    generateSessionId(ip, userAgent),
    userAgent,
    browser,
    os,
    device,
    countryOf(ip),
    botScore >= 2 ? 1 : 0,
    botScore,
    viewId,
  );
}

/** Count a robot from its request, because most robots never run the page's scripts. */
export function trackRobot(request: PageRequest, botScore: number): void {
  try {
    insertEvent(request, botScore, null);
  } catch (err) {
    console.error('[analytics] Failed to count a robot:', err);
  }
}

export function isCounted(viewId: string): boolean {
  return getRawDb().prepare('SELECT 1 FROM page_events WHERE view_id = ?').get(viewId) !== undefined;
}

/** Count a page once its browser shows it. Later reports extend its time and scroll depth. */
export function trackShownPage({ viewId, duration, scrollDepth, ...request }: ShownPage): void {
  const db = getRawDb();
  db.transaction(() => {
    if (!isCounted(viewId)) insertEvent(request, 0, viewId);
    const row = db
      .prepare<[string], { timestamp: number; visitor_id: string }>(
        'SELECT timestamp, visitor_id FROM page_events WHERE view_id = ?',
      )
      .get(viewId);
    const visitorId = generateVisitorId(
      request.ip, request.userAgent.slice(0, MAX_USER_AGENT), row && new Date(row.timestamp),
    );
    db.prepare(
      `UPDATE page_events
       SET duration_ms = MAX(COALESCE(duration_ms, 0), ?), scroll_depth = MAX(COALESCE(scroll_depth, 0), ?)
       WHERE view_id = ? AND visitor_id = ? AND path = ?`,
    ).run(Math.round(duration), scrollDepth, viewId, visitorId, request.path);
  }).immediate();
}
