import type { Prisma } from '@/generated/prisma/client';
import { flightDayStart } from '@/lib/criteria/flight-expiry';
import { ACTUAL_FLIGHT_FARE_WHERE, flightComparisonCurrency, latestFlightObservations, lowestFlightFare } from '@/lib/flight-pricing';
import { prisma } from '@/lib/prisma';
import { filterSnapshotsByTrackerFilters } from '@/lib/snapshot-filters';
import { owns, type FlightActor } from './actor';
import { FlightError } from './errors';

const fields = {
  id: true, origin: true, destination: true, dateFrom: true, dateTo: true, tripType: true,
  userId: true, isSeed: true, updatedAt: true, groupId: true, active: true, label: true,
  cabinClass: true, currency: true, maxPrice: true, maxStops: true, maxDurationHours: true,
  preferredAirlines: true, timePreference: true, strictDepartureTime: true, scrapeInterval: true,
} satisfies Prisma.QuerySelect;
export type Tracker = Prisma.QueryGetPayload<{ select: typeof fields }>;

function visible(actor: FlightActor): Prisma.QueryWhereInput {
  return {
    isSeed: false, dateFrom: { gte: flightDayStart() },
    OR: [{ userId: actor.userId }, { userId: actor.principalId }],
  };
}

export function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function reference(id: string): string {
  return id.slice(-8);
}

function plain(text: string): string {
  return text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 60);
}

export function trip(row: Tracker): string {
  const back = row.tripType === 'one_way' ? '' : ` return ${dateOnly(row.dateTo)}`;
  return `${reference(row.id)}  ${row.origin} to ${row.destination}  ${dateOnly(row.dateFrom)}${back}`;
}

export async function listTrackers(actor: FlightActor, offset = 0) {
  const rows = await prisma.query.findMany({
    where: visible(actor), select: fields, orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }], take: 11, skip: offset,
  });
  const trackers = rows.slice(0, 10).map(row => ({
    reference: reference(row.id), origin: row.origin, destination: row.destination, date: dateOnly(row.dateFrom),
    returnDate: row.tripType === 'one_way' ? null : dateOnly(row.dateTo),
    label: row.label && plain(row.label), active: row.active, maxPrice: row.maxPrice, currency: row.currency,
  }));
  const lines = rows.slice(0, 10).map(row => {
    const limit = row.maxPrice === null ? '' : ` · max ${row.maxPrice} ${row.currency ?? '(auto currency)'}`;
    return `${trip(row)} · ${row.active ? 'active' : 'paused'}${limit}${row.label ? ' · ' + plain(row.label) : ''}`;
  });
  const nextOffset = rows.length > 10 ? offset + 10 : null;
  if (nextOffset !== null) lines.push(`More trackers available at offset ${nextOffset}.`);
  return { text: lines.join('\n') || 'No upcoming flight trackers on this page.', trackers, nextOffset };
}

export async function findTracker(actor: FlightActor, target: { tracker: string; date?: string }) {
  const [origin, destination] = target.tracker.split('-');
  const rows = await prisma.query.findMany({
    where: {
      ...visible(actor),
      ...(destination ? { origin, destination } : { id: { endsWith: target.tracker, mode: 'insensitive' } }),
      ...(target.date ? { dateFrom: { equals: new Date(target.date), gte: flightDayStart() } } : {}),
    },
    take: 2, select: fields,
  });
  if (!rows[0]) throw new FlightError('No matching upcoming tracker. Check your flight list.', 404);
  if (rows.length > 1) throw new FlightError('Several trackers match. Use the eight-character reference from your flight list.', 409);
  return rows[0];
}

export async function targets(actor: FlightActor, row: Tracker, cascade: boolean): Promise<Tracker[]> {
  if (!cascade || !row.groupId) return [row];
  const rows = await prisma.query.findMany({
    where: { groupId: row.groupId }, select: fields, orderBy: { id: 'asc' }, take: 21,
  });
  if (rows.length > 20 || !rows.some(r => r.id === row.id && r.updatedAt.getTime() === row.updatedAt.getTime())
      || !rows.every(item => item.userId === row.userId && owns(actor, item))) {
    throw new FlightError('This group cannot be changed here. Check it in Flight Finder.', 409);
  }
  return rows;
}

export async function pricesFor(actor: FlightActor, target: { tracker: string; date?: string }) {
  const row = await findTracker(actor, target);
  const prices = await prisma.priceSnapshot.findMany({
    where: { queryId: row.id, query: visible(actor), ...ACTUAL_FLIGHT_FARE_WHERE },
    orderBy: { scrapedAt: 'desc' }, take: 5000,
    select: {
      price: true, currency: true, airline: true, flightNumber: true, flightId: true, departureTime: true,
      stops: true, duration: true, vpnCountry: true, status: true, scrapedAt: true, travelDate: true,
    },
  });
  const observations = latestFlightObservations(prices.map(p => ({
    ...p, travelDate: dateOnly(p.travelDate), scrapedAt: p.scrapedAt.toISOString(),
  })), row);
  const matches = filterSnapshotsByTrackerFilters(observations, row);
  const best = lowestFlightFare(matches, flightComparisonCurrency(matches, row.currency));
  const details = { reference: reference(row.id), active: row.active };
  const title = trip(row) + (row.active ? '' : ' · paused');
  if (!best) return { ...details, text: title + '\nNo matching fare recorded.', fare: null };
  const fare = {
    price: best.price, currency: best.currency, airline: plain(best.airline),
    stops: best.stops, observedAt: best.scrapedAt, travelDate: best.travelDate, vpnCountry: best.vpnCountry,
  };
  const via = fare.vpnCountry ? ' via ' + plain(fare.vpnCountry) : '';
  const stops = fare.stops === 0 ? 'nonstop' : `${fare.stops} ${fare.stops === 1 ? 'stop' : 'stops'}`;
  return {
    ...details,
    text: `${title}\n${fare.price} ${fare.currency} · ${fare.airline} · ${stops}${via}\nSeen ${fare.observedAt}`,
    fare,
  };
}
