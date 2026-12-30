import { departureCriteriaError } from '@/lib/criteria/departure';
import { flightDayStart } from '@/lib/criteria/flight-expiry';
import type { FlightActor } from './actor';
import { FlightError } from './errors';
import type { Change, ExistingChange } from './schema';
import { dateOnly, findTracker, targets, trip, type Tracker } from './trackers';

type Create = Extract<Change, { name: 'track_flight' }>['arguments'];

export interface Preview {
  text: string;
  id: string | null;
  group: string | null;
  rows: Tracker[];
  body: Record<string, unknown>;
}

const descriptions: Record<string, string> = {
  maxPrice: 'Maximum fare', maxStops: 'Maximum stops', maxDurationHours: 'Maximum travel hours',
  preferredAirlines: 'Preferred airlines', timePreference: 'Departure time',
  strictDepartureTime: 'Strict departure window', label: 'Label', scrapeInterval: 'Check interval in hours',
};

function describe(changes: Record<string, unknown>): string[] {
  return Object.entries(changes).map(([key, value]) => {
    let display = String(value);
    if (Array.isArray(value)) display = value.join(', ') || 'any';
    if (value === null) display = key === 'scrapeInterval' ? 'default' : 'clear';
    if (typeof value === 'boolean') display = value ? 'yes' : 'no';
    return `${descriptions[key]} · ${display}`;
  });
}

function createPreview(args: Create): Preview {
  const { origin, destination, date, returnDate, cabinClass = 'economy', currency, ...filters } = args;
  if (origin === destination) throw new FlightError('Choose different origin and destination airports.');
  if (date < dateOnly(flightDayStart())) throw new FlightError('Choose today or a future outbound date.');
  if (returnDate && returnDate <= date) throw new FlightError('Choose a return after the outbound date.');
  if (filters.maxPrice != null && !currency) throw new FlightError('Specify the currency for the price limit.');
  const error = departureCriteriaError(filters.timePreference, filters.strictDepartureTime);
  if (error) throw new FlightError(error);
  const route = `${origin} to ${destination} on ${date}${returnDate ? ' returning ' + returnDate : ' one way'}`;
  const lines = [
    'Start tracking ' + route, `${cabinClass.replace('_', ' ')} · ${currency ?? 'automatic currency'}`,
    ...describe(filters), 'Flight Finder will check fares immediately and then on schedule.',
  ];
  return {
    id: null, group: null, rows: [], text: lines.join('\n'),
    body: {
      origin, destination, rawInput: route, dateFrom: date, dateTo: returnDate ?? date,
      tripType: returnDate ? 'round_trip' : 'one_way', cabinClass, currency, ...filters,
    },
  };
}

function updates(change: ExistingChange) {
  if (change.name === 'delete_flight') {
    const groupDelete = change.arguments.scope === 'group';
    return { cascade: groupDelete, body: { groupDelete }, lines: ['Delete tracking and recorded price history.'] };
  }
  if (change.name === 'set_flight_active') {
    const { active } = change.arguments;
    return { cascade: true, body: { active }, lines: [active ? 'Resume tracking.' : 'Pause tracking.'] };
  }
  const filters = { ...change.arguments } as Partial<typeof change.arguments>;
  delete filters.tracker;
  delete filters.date;
  const keys = Object.keys(filters);
  if (!keys.length) throw new FlightError('Specify at least one change to preview.');
  const cascade = keys.some(key => key !== 'label');
  return { cascade, body: filters, lines: ['Edit tracker settings.', ...describe(filters)] };
}

export async function preview(actor: FlightActor, change: Change): Promise<Preview> {
  if (change.name === 'track_flight') return createPreview(change.arguments);
  const row = await findTracker(actor, change.arguments);
  const { cascade, body, lines } = updates(change);
  const rows = await targets(actor, row, cascade);
  if (rows.length > 1 && 'label' in body) {
    throw new FlightError('Change the label separately. It applies only to the selected tracker.');
  }
  if (change.name === 'edit_flight') {
    const { timePreference, strictDepartureTime } = change.arguments;
    for (const item of rows) {
      const error = departureCriteriaError(timePreference ?? item.timePreference, strictDepartureTime ?? item.strictDepartureTime);
      if (error) throw new FlightError(error);
    }
  }
  const count = rows.length === 1 ? 'One tracker' : `All ${rows.length} trackers in this group`;
  lines.push(count, ...rows.map(item => `${trip(item)} · ${item.currency ?? 'auto currency'}`));
  const text = lines.join('\n');
  if (text.length > 3200) throw new FlightError('The preview is too long. Review the group in Flight Finder.');
  return { id: row.id, group: cascade ? row.groupId : null, rows, body, text };
}
