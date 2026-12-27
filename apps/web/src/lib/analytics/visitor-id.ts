import { createHash, randomBytes } from 'crypto';
import { getRawDb } from './db';

function getDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getDailySalt(date: string): string {
  const db = getRawDb();
  const read = db.prepare<[string], { salt: string }>('SELECT salt FROM daily_salts WHERE date = ?');

  const row = read.get(date);
  if (row) return row.salt;

  const salt = randomBytes(32).toString('hex');
  db.prepare('INSERT OR IGNORE INTO daily_salts (date, salt) VALUES (?, ?)').run(date, salt);

  // The middleware and the API have their own connections. Whoever came first wins.
  return read.get(date)?.salt ?? salt;
}

function hash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

export function generateVisitorId(ip: string, userAgent: string, day = new Date()): string {
  const salt = getDailySalt(getDateString(day));
  return hash(`${ip}|${userAgent}|${salt}`);
}

export function generateSessionId(ip: string, userAgent: string): string {
  const now = Date.now();
  const bucket = Math.floor(now / (30 * 60 * 1000));
  return hash(`${ip}|${userAgent}|${bucket}`);
}
