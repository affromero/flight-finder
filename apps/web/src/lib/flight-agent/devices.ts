import { DeviceService, type AccessService, type AccessState } from 'thesidedoor-core/access';

export const TOOLS = 'flights:propose';
export const APPROVE = 'flights:approve';

// A device receives exactly one of these scopes. Neither grants the normal API scope.
export function flightDevices(access: AccessService) {
  return new DeviceService({
    access,
    scopesFor: principal => principal ? [TOOLS, APPROVE] : [],
    tokenPrefix: 'ff_flight_',
  });
}

function isFlightDevice(record: AccessState['deviceTokens'][number]) {
  return record.scopes.length === 1 && record.scopes.some(scope => scope === TOOLS || scope === APPROVE);
}

export const flightCommands = ['agent', 'approver', 'agents', 'revoke-agent'];

export async function manageFlightDevice(access: AccessService, args: string[]): Promise<string> {
  const [operation, id, name] = args;
  const devices = flightDevices(access);
  if (operation === 'agents' && args.length === 1) {
    const state = await access.store.read();
    return JSON.stringify(state.deviceTokens.filter(isFlightDevice).map(record => ({
      id: record.id, principalId: record.principalId, name: record.name, scope: record.scopes[0],
      expiresAt: record.expiresAt === null ? null : new Date(record.expiresAt).toISOString(),
      status: devices.statusFromState(state, record.id),
    })));
  }
  if (operation === 'revoke-agent' && id && args.length === 2) {
    await access.store.transact(state => {
      const index = state.deviceTokens.findIndex(record => record.id === id && isFlightDevice(record));
      if (index < 0) throw new Error('Flight device not found.');
      state.deviceTokens.splice(index, 1);
    });
    return 'Flight device revoked.';
  }
  if (id && (operation === 'agent' || operation === 'approver') && args.length <= 3) {
    return devices.issueForOperator(id, [operation === 'agent' ? TOOLS : APPROVE], name ?? `Flight ${operation}`);
  }
  throw new Error('Use access agent or approver <principalId> [name], agents, or revoke-agent <deviceId>.');
}
