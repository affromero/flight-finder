import { z } from 'zod';
import { CABIN_CLASSES } from '@/lib/cabin-class';
import { TIME_PREFERENCES } from '@/lib/criteria/departure';
import { MAX_PRICE_VALUE } from '@/lib/limits';
import { FlightError } from './errors';

const airport = z.string().regex(/^[A-Z]{3}$/).describe('Three-letter IATA airport code');
const day = z.iso.date();
const printable = z.string().trim().min(1).max(60)
  .refine(value => !/[\p{C}\p{Zl}\p{Zp}]/u.test(value))
  .describe('Printable text on one line');
const target = {
  tracker: z.string().regex(/^(?:[a-zA-Z0-9]{8}|[A-Z]{3}-[A-Z]{3})$/)
    .describe('Eight-character tracker reference or an unambiguous route such as ORD-SFO'),
  date: day.optional().describe('Outbound date to distinguish trackers on the same route'),
};
const criteria = {
  maxPrice: z.number().min(0).max(MAX_PRICE_VALUE).nullable().optional(),
  maxStops: z.int().min(0).max(10).nullable().optional(),
  maxDurationHours: z.int().min(1).max(48).nullable().optional(),
  preferredAirlines: z.array(printable).max(5).optional(),
  timePreference: z.enum(TIME_PREFERENCES).optional(),
  strictDepartureTime: z.boolean().optional(),
  label: printable.nullable().optional(),
};
const list = z.strictObject({ offset: z.int().min(0).max(10000).optional() });
const prices = z.strictObject(target);
const create = z.strictObject({
  origin: airport, destination: airport, date: day,
  returnDate: day.optional().describe('Omit for a one-way flight'),
  currency: z.string().regex(/^[A-Z]{3}$/).optional().describe('Three-letter currency. Required with maxPrice.'),
  cabinClass: z.enum(CABIN_CLASSES).optional(),
  ...criteria,
});
const edit = z.strictObject({
  ...target, ...criteria,
  scrapeInterval: z.literal([1, 3, 6, 12, 24]).nullable().optional().describe('Check every N hours. Null restores the default.'),
});
const state = z.strictObject({ ...target, active: z.boolean() });
const remove = z.strictObject({ ...target, scope: z.enum(['single', 'group']) });

function tool<Name extends string, Schema extends z.ZodObject>(
  name: Name, description: string, args: Schema, readOnly: boolean,
) {
  return {
    input: z.strictObject({ name: z.literal(name), arguments: args }),
    spec: {
      name, description,
      inputSchema: { ...z.toJSONSchema(args, { target: 'draft-7' }), type: 'object' as const },
      annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
    },
  };
}

const tools = [
  tool('list_flights', 'List upcoming active and paused flight trackers, ten at a time.', list, true),
  tool('flight_prices', 'Read the lowest matching fare and the time it was seen. This does not trigger a search.', prices, true),
  tool('track_flight', 'Preview tracking a route. Use calendar dates. Starting a tracker requires separate approval.', create, false),
  tool('edit_flight', 'Preview filter or interval changes for all grouped routes. A label applies only to the selected tracker. Use null to clear a limit.', edit, false),
  tool('set_flight_active', 'Preview resuming (true) or pausing (false) a tracker and its grouped dates.', state, false),
  tool('delete_flight', 'Preview removing a tracker and its price history. Use single unless the user explicitly requested the whole group.', remove, false),
] as const;

export const catalog = tools.map(t => t.spec);
const [first, ...others] = tools;
const call = z.discriminatedUnion('name', [first.input, ...others.map(t => t.input)]);
export type FlightCall = z.infer<typeof call>;
export type Change = Exclude<FlightCall, { name: 'list_flights' | 'flight_prices' }>;
export type ExistingChange = Exclude<Change, { name: 'track_flight' }>;
export const decision = z.strictObject({ proposalId: z.uuid(), decision: z.enum(['confirm', 'cancel']) });

export function parseCall(value: unknown): FlightCall {
  const parsed = call.safeParse(value);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.at(-1);
    const known = typeof path === 'string' && /^[a-zA-Z]{1,32}$/.test(path) ? ` Check ${path}.` : '';
    throw new FlightError('Invalid flight request.' + known + ' Use the flight tool schema.');
  }
  return parsed.data;
}
