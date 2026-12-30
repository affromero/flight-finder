import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { Prisma } from '@/generated/prisma/client';
import { redis } from '@/lib/redis';
import { createTracker } from '@/lib/queries/create';
import { deleteTracker, editTracker } from '@/lib/queries/mutate';
import type { ApprovedOrder } from '@/lib/queries/order';
import { authenticate, verifyActor, type FlightActor } from './actor';
import { APPROVE } from './devices';
import { FlightError, stale } from './errors';
import { preview, type Preview } from './preview';
import { decision, parseCall, type Change } from './schema';
import { listTrackers, pricesFor, reference } from './trackers';

const LIFETIME = 300;
const PREVIEWS_PER_MINUTE = 30;
const savedOrder = z.strictObject({
  requester: z.string(), call: z.unknown(), fingerprint: z.string(), expires: z.number(),
});
const created = z.object({ data: z.object({ queries: z.tuple([z.object({ id: z.string() })]) }) });

function pending() {
  if (!redis) throw new FlightError('A Redis connection is required to prepare a change.', 503);
  return redis;
}

function redisKey(actor: FlightActor, id: string) {
  return `ft:flight-order:v1:${actor.principalId}:${actor.userId === null ? 'solo' : 'profile'}:${id}`;
}

async function limitPreviews(actor: FlightActor) {
  const key = 'ft:flight-preview-rate:' + actor.deviceId;
  const result = await pending().multi().incr(key).expire(key, 60, 'NX').exec();
  const count = result?.[0]?.[1];
  if (typeof count !== 'number' || result?.[1]?.[0]) {
    throw new FlightError('Cannot prepare a preview right now.', 503);
  }
  if (count > PREVIEWS_PER_MINUTE) {
    throw new FlightError('Too many previews. Try again in a minute.', 429);
  }
}

type Revision = Pick<Preview['rows'][number], 'id' | 'groupId' | 'userId' | 'updatedAt' | 'isSeed'>;

function versions(rows: Revision[]) {
  return rows.map(row => [row.id, row.groupId, row.userId, row.updatedAt.toISOString(), row.isSeed]);
}

function fingerprint(plan: Preview) {
  return JSON.stringify([plan.id, plan.group, plan.body, plan.text, versions(plan.rows)]);
}

export async function runTool(actor: FlightActor, input: unknown) {
  const call = parseCall(input);
  if (call.name === 'list_flights') return listTrackers(actor, call.arguments.offset);
  if (call.name === 'flight_prices') return pricesFor(actor, call.arguments);

  await limitPreviews(actor);
  const plan = await preview(actor, call);
  const proposalId = randomUUID();
  const expires = Date.now() + LIFETIME * 1000;
  const value = JSON.stringify({ requester: actor.deviceId, call, fingerprint: fingerprint(plan), expires });
  const stored = await pending().set(redisKey(actor, proposalId), value, 'EX', LIFETIME, 'NX');
  if (!stored) throw new FlightError('Could not save the preview. Please try again.', 503);
  return { text: plan.text, proposalId, expiresAt: new Date(expires).toISOString(), status: 'awaiting_approval' as const };
}

async function verifyRows(tx: Prisma.TransactionClient, plan: Preview, ids: string[]) {
  if (!plan.id) {
    if (ids.length !== 0 || plan.rows.length !== 0) stale();
    return;
  }
  const condition = plan.group ? Prisma.sql`"groupId" = ${plan.group}` : Prisma.sql`id = ${plan.id}`;
  const rows = await tx.$queryRaw<Revision[]>(Prisma.sql`
    SELECT id, "userId", "groupId", "updatedAt", "isSeed" FROM "Query"
    WHERE ${condition} ORDER BY id FOR UPDATE
  `);
  const actual = new Set(ids);
  if (ids.length !== rows.length || rows.some(row => !actual.has(row.id))
      || JSON.stringify(versions(plan.rows)) !== JSON.stringify(versions(rows))) stale();
}

async function applyOrder(request: NextRequest, change: Change, plan: Preview, order: ApprovedOrder) {
  const response = await write(request, change, plan, order);
  if (!response.ok) {
    if (response.status === 429) throw new FlightError('Too many trackers. Wait before trying again.', 429);
    throw new FlightError('Flight Finder rejected the change. Check the tracker and request a new preview.', response.status);
  }
  if (change.name === 'track_flight') {
    const result = created.parse(await response.json());
    const ref = reference(result.data.queries[0].id);
    return { text: `Tracking started. Reference ${ref}.`, reference: ref };
  }
  const subject = plan.rows.length === 1 ? '1 tracker' : `${plan.rows.length} trackers`;
  if (change.name === 'delete_flight') return { text: `Deleted ${subject} and the recorded price history.` };
  if (change.name === 'set_flight_active') {
    return { text: `${change.arguments.active ? 'Resumed' : 'Paused'} ${subject}.` };
  }
  return { text: `Updated ${subject}.` };
}

function write(request: NextRequest, change: Change, plan: Preview, order: ApprovedOrder) {
  if (change.name === 'track_flight') return createTracker(request, order);
  if (!plan.id) return stale();
  if (change.name === 'delete_flight') return deleteTracker(request, plan.id, order);
  return editTracker(request, plan.id, order);
}

export async function decide(request: NextRequest, token: string, input: unknown) {
  const actor = await authenticate(token, APPROVE);
  const parsed = decision.safeParse(input);
  if (!parsed.success) throw new FlightError('Choose confirm or cancel for one pending proposal.');
  const { proposalId, decision: choice } = parsed.data;
  // Consume before writing. A timeout or failed transaction cannot authorize a replay.
  const value = await pending().getdel(redisKey(actor, proposalId));
  if (!value) throw new FlightError('This preview has expired or was already used. Check your flight list.', 409);
  if (choice === 'cancel') return { text: 'Cancelled. No tracker changed.' };
  const saved = savedOrder.parse(JSON.parse(value));
  const call = parseCall(saved.call);
  if (saved.expires <= Date.now() || call.name === 'list_flights' || call.name === 'flight_prices') return stale();
  const plan = await preview(actor, call);
  if (saved.fingerprint !== fingerprint(plan)) stale();
  return applyOrder(request, call, plan, {
    principalId: actor.principalId, userId: actor.userId, body: plan.body,
    async verify(tx, affectedIds) {
      await verifyActor(tx, actor, token, saved.requester);
      await verifyRows(tx, plan, affectedIds);
      if (saved.expires <= Date.now()) stale();
    },
  });
}
