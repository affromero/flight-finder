import { accessStateSchema, isAccessError } from 'thesidedoor-core/access';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { sharedAccess, SHARED_SESSION_COOKIE } from '@/lib/sidedoor/access/service';
import type { NextRequest } from 'next/server';
import { APPROVE, flightDevices, TOOLS } from './devices';
import { FlightError, noAccess, stale } from './errors';

export type FlightActor = {
  deviceId: string;
  principalId: string;
  userId: string | null;
};

const devices = flightDevices(sharedAccess);

export function credential(request: NextRequest): string {
  if (process.env.SELF_HOSTED !== 'true') throw new FlightError('Flight tools are disabled.', 404);
  if (request.cookies.has(SHARED_SESSION_COOKIE) || request.headers.has('origin')
      || request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new FlightError('Use a server client without browser cookies.', 403);
  }
  const token = request.headers.get('authorization')?.match(/^Bearer (ff_flight_[A-Za-z0-9_-]{16,256})$/i)?.[1];
  return token ?? noAccess();
}

async function account(database: Prisma.TransactionClient, principalId: string, owner: boolean): Promise<string | null> {
  const config = await database.extractionConfig.findUnique({ where: { id: 'singleton' }, select: { multiUserMode: true } });
  const user = await database.user.findUnique({ where: { id: principalId }, select: { isAdmin: true } });
  if (!user) return noAccess();
  if (config?.multiUserMode) return principalId;
  if (!owner || !user.isAdmin) return noAccess();
  return null;
}

export async function authenticate(token: string, permission: typeof APPROVE | typeof TOOLS): Promise<FlightActor> {
  try {
    const device = await devices.authenticate(token, [permission]);
    if (!device.principal || device.scopes.length !== 1) return noAccess();
    const { id: principalId, role } = device.principal;
    return { deviceId: device.id, principalId, userId: await account(prisma, principalId, role === 'owner') };
  } catch (error) {
    if (isAccessError(error)) return noAccess();
    throw error;
  }
}

export function owns(actor: FlightActor, row: { userId: string | null; isSeed: boolean }) {
  return !row.isSeed && (row.userId === actor.principalId || (actor.userId === null && row.userId === null));
}

/** Recheck both devices with the account admission lock held, right before writing. */
export async function verifyActor(
  tx: Prisma.TransactionClient, actor: FlightActor, approver: string, requester: string,
): Promise<void> {
  const [row] = await tx.$queryRaw<Array<{ state: unknown }>>`SELECT state FROM "SidedoorState" WHERE id='access' FOR SHARE`;
  if (!row) return noAccess();
  const state = accessStateSchema.parse(row.state);
  const device = devices.authenticateFromState(state, approver, [APPROVE]);
  if (device.id !== actor.deviceId || device.principal?.id !== actor.principalId ||
      devices.statusFromState(state, requester, [TOOLS]) !== 'active' ||
      !state.deviceTokens.some(d => d.id === requester && d.principalId === actor.principalId)) return noAccess();
  const userId = await account(tx, actor.principalId, device.principal.role === 'owner');
  if (userId !== actor.userId) stale();
}
