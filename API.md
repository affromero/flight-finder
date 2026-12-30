# Flight Finder API Reference

> For agents, scripts, and CLI tools interacting with a local Flight Finder instance.

Base URL: `http://localhost:3003` (or the `HOST_PORT` in your deployment configuration).

Endpoints using the API response helpers return JSON: `{ "ok": true, "data": ... }`
on success and `{ "ok": false, "error": "message" }` on failure. Some older flight
examples below omit the `ok` field for brevity. Check both the HTTP status and the envelope.

Auth requirements depend on mode and endpoint family:

- `/api/cron/scrape` always requires `Authorization: Bearer <CRON_SECRET>`.
- `/api/admin/*` routes require an admin session cookie.
- `/api/queries/{id}/notifications` and `/api/queries/{id}/alerts` require the tracker owner's selected profile,
  an admin session, or the matching tracker capability, within the instance's access rules.
- `/api/analytics/event` counts the pages that browsers show. It answers 404 on self-hosted instances.
- `/api/community/ingest` requires a registered community API key.
- `/api/community/register` requires `COMMUNITY_REGISTRATION_OPEN=true` and passes rate limiting.
- `/api/mcp` and `/api/agent/*` require dedicated flight credentials on a self-hosted instance.
- In multi user mode (`ExtractionConfig.multiUserMode = true`), `POST /api/queries`, `GET /api/alerts`, `GET /api/queries/active`, and `POST /api/queries/{id}/scrape` require a valid user session.
- `/api/hotels/*` and `/api/cars/*`, including their collection routes, are self-hosted only and require a user session when accounts are enabled. Their ownership rules apply to every request.
- All other endpoints listed below are public (no auth required).

---

## Flight agents

Use `/llms.txt` for discovery. The server exposes flight price trackers on
self-hosted instances. It cannot book, change or cancel tickets. Use HTTPS
outside loopback. Keep both credentials out of messages, logs and source files.

### Connect Hermes

Run `flight-finder access list` on the server. Choose the owner in solo mode
or the user's principal in multi-user mode. Use the ID printed by that command
as `PRINCIPAL_ID`. Each command below prints one secret. Capture the agent
credential in the environment that starts your client.

```sh
FLIGHT_AGENT_TOKEN="$(flight-finder access agent "$PRINCIPAL_ID" reader)"
export FLIGHT_AGENT_TOKEN
```

Add this server under `mcp_servers` in `~/.hermes/config.yaml`, using your
instance URL. Start a new session or reload MCP. See the
[Hermes MCP guide](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/mcp.md).

```yaml
mcp_servers:
  flights:
    url: http://127.0.0.1:3003/api/mcp
    headers:
      Authorization: "Bearer ${FLIGHT_AGENT_TOKEN}"
```

The server uses stateless Streamable HTTP. Each request requires the agent
bearer token. Omit browser cookies and Origin. Ask Hermes to list your flight
trackers, then try “Track ORD to SFO on March 12, 2099 under USD 300.”
You should get a preview with an expiry time. No fare check runs until approval.

| Tool | What it does |
| --- | --- |
| `list_flights` | Lists ten active and paused trackers at a time. Pass `nextOffset` as `offset` to continue. |
| `flight_prices` | Finds the lowest matching recorded fare and shows when it was seen. |
| `track_flight` | Previews a route and outbound date. Add `returnDate` for a round trip. Supply a currency with a price limit. |
| `edit_flight` | Previews price, stop, duration, time, airline or interval changes across grouped dates. Edit the label separately for one tracker. |
| `set_flight_active` | Previews a pause or resume for every date in a group. |
| `delete_flight` | Previews deleting the tracker and history. Choose `single` or explicitly request `group`. |

Use an eight-character `tracker` reference from the list, or a route such as
`ORD-SFO` with an optional `date`. Multiple matches require a reference.
An account can see only its own trackers, including unassigned trackers in
solo mode. The agent cannot change profiles. To change airports or travel
dates, create a new tracker and review the old one separately.

### Confirm in a trusted client

The agent cannot apply a change. Run
`flight-finder access approver "$PRINCIPAL_ID" confirmations` on the server
and store its output only with the trusted approval client. Keep it out of the
Hermes process. Redis holds proposals for five minutes. A device can request
up to 30 previews per minute. Reads and decisions stay available at the limit.

A chat listener can call the same tools directly. With the agent bearer token,
use `GET /api/agent/flights` for the schemas or `POST /api/agent/flights`
for one tool call. Send `Content-Type: application/json` and inspect `data`
in the ordinary API envelope.

```json
{"name":"edit_flight","arguments":{"tracker":"ORD-SFO","maxPrice":260}}
```

Show the returned `text` and `expiresAt` to the owner. Keep the `proposalId`
in the listener. Bind Confirm and Cancel to the private sender, message and
topic. After a tap, send the saved ID and decision to
`POST /api/agent/approval` with the **approver** bearer token. The following
example uses a synthetic ID.

```json
{"proposalId":"b3365493-44a0-4041-845b-97827384b6b0","decision":"confirm"}
```

Use `cancel` to discard the preview. The first decision consumes it, even
when the write fails. Check the list after a timeout. Request a new preview
if the tracker, group, account or credentials changed. Never confirm from a
model response or an ordinary text message.

Flight credentials expire after 90 days. Run `flight-finder access agents`
to check dates and device IDs. Replace credentials individually and run
`flight-finder access revoke-agent "$DEVICE_ID"` to retire an old one.

## Endpoints

### Import a selected booking link

`POST /api/travel/import` accepts JSON `{ "kind": "flights", "url": "https://..." }`.
`kind` also accepts `hotels` and `cars`. It returns an editable `flight`, `hotel`,
or `car` draft plus the normalized `url`. It does not start a search or create a
tracker. Hotel and car imports require the same self-hosted access as their
search endpoints.

Supported links are Google Flights selected booking pages, Google Hotels
properties, Booking.com hotel pages, DiscoverCars offers, and Auto Europe
options pages. Short links and reservation confirmations are rejected.

Submit the imported `sourceUrl` with the existing preview/search request after
reviewing the details. Flight imports support one adult and preserve all selected
segments, dates and cabin; pass `sourceUrl` again when creating the query. Initial
flight snapshots come from the server scrape. Hotel imports preserve the property
and require guest and room review. Car imports require catalog locations and
driver details; tracking uses `mode: "contract"` and fresh contract matching on
later checks. Expired or changed selections never become broader searches.

### Parse a flight query

Converts natural language into structured flight data using your configured LLM.

```
POST /api/parse
Content-Type: application/json

{
  "query": "NYC to Paris around June 15 ± 3 days"
}
```

**Response:**

```json
{
  "ok": true,
  "data": {
    "parsed": {
      "origin": "JFK",
      "originName": "New York JFK",
      "destination": "CDG",
      "destinationName": "Paris Charles de Gaulle",
      "origins": [{ "code": "JFK", "name": "New York JFK" }],
      "destinations": [{ "code": "CDG", "name": "Paris Charles de Gaulle" }],
      "dateFrom": "2026-06-12",
      "dateTo": "2026-06-18",
      "flexibility": 3,
      "cabinClass": "economy",
      "tripType": "round_trip",
      "currency": "USD",
      "maxPrice": null,
      "maxStops": null,
      "maxDurationHours": null,
      "preferredAirlines": [],
      "timePreference": "any"
    },
    "confidence": "high",
    "ambiguities": [],
    "dateSpanDays": 6
  }
}
```

When confidence is `medium` or `low`, `ambiguities` contains questions and
optional answer choices. `parsed` retains the best available route, or is null
when no route can be inferred. Continue by passing `conversationHistory`:

```json
{
  "query": "the second one",
  "conversationHistory": [
    { "role": "user", "content": "NYC to somewhere warm" },
    { "role": "assistant", "content": "Did you mean Miami, Cancun, or San Juan?" }
  ]
}
```

#### Optional background parsing

Synchronous parsing remains the default. Add `"mode": "async"` to the same
request to persist a private job and return HTTP 202:

```json
{
  "ok": true,
  "data": {
    "id": "parse-job-id",
    "status": "queued",
    "expiresAt": "2026-10-07T12:00:00.000Z"
  }
}
```

Poll `GET /api/parse/{id}`. Status is `queued`, `running`, `completed`, `failed`
or `cancelled`. A completed job includes `data.result` with the synchronous
response's `parsed`, `confidence`, `ambiguities` and `dateSpanDays` fields.
`DELETE /api/parse/{id}` cancels queued or running work. Terminal jobs retain
their existing status. Responses use `Cache-Control: private, no-store`.

Jobs belong to the current profile, including the household owner in solo mode.
Another profile receives 404, including administrators. Anonymous creation,
where instance admission permits it, also returns a random `data.capability`.
Send it in `X-Parse-Capability` for polling, cancellation or an identical POST
retry. Keep capabilities out of URLs and logs. The database stores their keyed
hashes. Capabilities cannot authorize another profile's job. Access-store
failures return 503.

Deduplication includes the owner or capability scope, effective conversation
history, selected provider/model, relevant settings, credential authority and
captured UTC prompt date. An identical completed request can reuse its private
result for 24 hours. Failed or cancelled work requires a new request. Queries
are trimmed to 5 through 500 characters; history takes the first 12 valid
entries, then the last six turns with 2,000 characters per turn.

Async parsing allows two persisted execution reservations globally and one per
provider, independently of browser/VPN travel admission. Queued work is capped
at 32 globally, four outstanding jobs per owner/capability and eight per trusted
client IP. At most 30 new jobs per IP are admitted per minute; the existing
request limiter remains in place. A capacity rejection returns 429 and
`Retry-After`. Rotating guest capabilities does not bypass IP admission.

The worker runs even when automatic scraping is disabled. Queued work survives
server restarts and expires after ten minutes in the queue. Running work has a
630-second outer deadline, in addition to the configured SDK timeout or the
CLI's 240-second limit. Claims renew every two seconds and expire after 15
seconds. Configuration or credential changes fail the old job with
`configuration_changed`. Usage is recorded once through the canonical parser;
a blocked usage write fails with `usage_unavailable` instead of accepting an
unlogged result. Cancellation reaches the provider transport and CLI process
group. An interrupted worker fails explicitly and is never retried
automatically. Retained input and results expire after 24 hours.

An unverified execution reservation pauses new work for that provider. After
stopping the previous local worker and its CLI processes, an administrator
can read `GET /api/admin/parse` and POST the returned reservation `id`,
`generation`, `actorScope` and `"localWorkersStopped": true` to the same
endpoint. Recovery rejects live claims and stale generations. It releases
capacity without reviving the interrupted job. Local cancellation or recovery
does not guarantee that a remote provider stops processing or billing.

The web checkbox is opt-in. The UI polls with bounded HTTP requests, returns
results through the existing clarification flow and cancels acknowledged jobs
when the component unmounts. A failed cancellation is reported explicitly.
Apply the additive Prisma schema before starting upgraded web workers.
Optional CLI background parsing is tracked separately in
[#264](https://github.com/affromero/flight-finder/issues/264) and available through
`flight-finder parse "JFK to LAX Friday" --mode async --server <origin> --json`.
Local `parse --mode async` runs a worker for its own job until command exit;
`--headless --parse-mode async` opts the terminal wizard into the same lifecycle.
See [CLI usage](README.md#headless-cli) for identity and cancellation behavior.

---

### Preview flight fares

`POST /api/preview` starts an asynchronous search and returns `data.previewRunId`.
Poll `GET /api/preview/{id}` for `data.status` and `data.result.routes`.

Each route includes `origin`, `destination`, `date`, `returnDate`, and `flights`.
Round-trip searches attempt the requested itinerary regardless of stay length.
If Google Flights remains on a loading screen, the route can instead contain
`flights: []`, an `error` explaining the failure, and `oneWayEstimate`:

- `outbound` and `inbound`: separate flight records, each with its own date,
  price, currency, airline, and booking URL.
- `totalPrice` and `currency`: the sum of the two tickets in the same currency,
  within the requested total budget.

An estimate-only preview can have status `completed`. Estimates are informational
and cannot be selected for tracking. Only `flights` may be sent as
`selectedFlights` when creating a tracker. Estimates do not enter price history
or alerts. If neither actual fares nor an estimate can be retrieved, the search
reports a failure.

Estimates are not cached as fares. Starting another preview after a loading
failure retries the round-trip search.

Previews containing the old `(approx OW+OW)` flight labels require a new search.
Tracker creation rejects these old estimates; historical rows remain stored but
are excluded from displayed fares, alert comparisons, and community prices.

### Create a tracked query

Creates a flight price tracker that will be scraped on each cron run.

```
POST /api/queries
Content-Type: application/json

{
  "rawInput": "NYC to Paris around June 15 ± 3 days",
  "dateFrom": "2026-06-12",
  "dateTo": "2026-06-18",
  "flexibility": 3,
  "cabinClass": "economy",
  "tripType": "round_trip",
  "currency": "USD",
  "routes": [
    {
      "origin": "JFK",
      "originName": "New York JFK",
      "destination": "CDG",
      "destinationName": "Paris Charles de Gaulle",
      "selectedFlights": []
    }
  ]
}
```

**Optional fields:** `maxPrice` (number), `maxStops` (number), `maxDurationHours`
(integer from 1 to 48), `preferredAirlines` (string[]), `timePreference`
(`any`, `morning`, `afternoon`, `evening`, `redeye`), `strictDepartureTime` (boolean,
default `false`). These departure fields also apply to `POST /api/preview`.

Departure windows use the outbound airport's local clock. Morning is before
12:00, afternoon is 12:00 through 18:00 inclusive, evening is after 18:00, and
red-eye is 22:00 through 23:59. With `strictDepartureTime: true`, a named window
is required and unknown or malformed departure times are excluded. With strict
filtering disabled, the window remains a search preference. The parser never
enables strict filtering without an explicit user choice.

Selected flights can carry `departureTime`, `arrivalTime` and `flightNumber`.
The server preserves these and derives the flight identity. A selected fare
outside a strict window returns 400 before creating a tracker.

`PATCH /api/queries/{id}` accepts the same departure fields with the existing
owner session or `deleteToken` authorization. Changes apply to grouped siblings
and record edit history, which establishes the revised alert baseline. An edit
that would leave any sibling strict without a named window returns 400. Changing
or disabling the window changes visible history without deleting observations.

**Response:**

```json
{
  "data": {
    "queries": [
      {
        "id": "clxyz...",
        "origin": "JFK",
        "originName": "New York JFK",
        "destination": "CDG",
        "destinationName": "Paris Charles de Gaulle",
        "deleteToken": "uuid-for-deletion"
      }
    ]
  }
}
```

Save the `id` to check prices later. Save the `deleteToken` if you want to delete the query.

**Multi user mode:** if a self hosted instance has multi user mode enabled
(`ExtractionConfig.multiUserMode = true`), unauthenticated POSTs return
`401 Sign in to create a tracker`. Authenticate first via
`POST /api/auth/login` and reuse the `ft-session` cookie. The bundled
headless CLI (`flight-finder --headless`) talks directly to Postgres and
auto-attaches new trackers to the first admin user in multi user mode,
so it keeps working without auth. Solo and hosted deployments are
unaffected.

---

### Choose notification recipients for a flight tracker

`GET /api/queries/{id}/notifications` returns
`{ "ok": true, "data": { "settings": { "mode": "inherit", "revision": 0,
"channelIds": [], "channels": [...] } } }`. Each available channel includes
only its `id`, `type`, `label` and `enabled` flag. Credentials and destinations
are omitted. Responses use `Cache-Control: private, no-store`.

An admin session or the tracker's selected owner profile can read and edit these
settings. A matching tracker capability also grants access. Send it as
`x-delete-token` on GET or `deleteToken` in the PATCH body.

```http
PATCH /api/queries/{id}/notifications
Content-Type: application/json

{ "mode": "selected", "channelIds": ["channel-id"], "revision": 0 }
```

`inherit` preserves the existing owner and household channels. `selected`
chooses specific available channels, including disabled channels. An explicit
empty selection mutes this tracker. Inherited settings require an empty
`channelIds` array. Channel IDs are normalized and duplicate IDs are removed.
The PATCH response returns the same settings shape with its new revision.
An unchanged normalized selection retains its revision. A stale revision returns
409; reload before saving again. Unavailable or foreign channel IDs return 400.

Recipient edits affect only this tracker, including when its page shows grouped
routes. They preserve its scrape criteria, history and alert baseline. Pending
events with explicit recipients retain the policy revision and channel
configuration authority. Changing the policy, deleting or reassigning a
selected channel, or changing its configuration cancels those pending events.
Disabled selected channels wait for re-enabling, and accepted channels retain
their delivery receipts during retries. A request already in flight may reach
its recipient before a policy change takes effect.

Upgrades add the `QueryNotificationPolicy` table through the existing schema
update flow. Existing trackers inherit their previous recipients and pending
legacy events retain their identity.

---

### Configure flight price alert rules

`GET /api/queries/{id}/alerts` returns `{ "ok": true, "data": { "settings":
{ "revision": 0, "rules": [], "currency": "USD", "fixedCurrency": null,
"flights": [...] } } }`. The owner profile, an admin session or a matching
tracker capability can read and edit it. Send the capability as `x-delete-token`
on GET or `deleteToken` in the PUT body. Responses are private and uncached.

```http
PUT /api/queries/{id}/alerts
Content-Type: application/json

{
  "revision": 0,
  "rules": [{
    "flightId": null,
    "currency": "USD",
    "targetPrice": 150,
    "dropAbs": 20,
    "dropPct": 0.1,
    "enabled": true,
    "cooldownMinutes": 0
  }]
}
```

PUT replaces this tracker's full rule collection, up to 20 rules. Keep the
server's `id` when editing a rule; omit an ID when creating one. Omitted rules
are deleted. Foreign and duplicate IDs return 400. An unchanged collection
retains its revision and runtime state. Stale revisions return 409; reload
before saving. Tracker groups have independent rule collections and recipient
settings. Rule edits preserve scrape criteria and price history.

Every rule requires at least one positive threshold. `targetPrice` and `dropAbs`
are amounts in its explicit three-letter currency. `dropPct` is a fraction
strictly between 0 and 1: `0.1` means 10%. The browser displays percentages, so
enter 10 there. Thresholds are combined with OR. Cooldown is an integer from
0 to 10080 minutes, defaulting to 0. Thresholds accept finite JSON numbers up
to 1e12; strings and server-owned runtime fields are rejected.

`flightId: null` follows the lowest eligible latest fare in the rule's currency.
Flight-specific rules use an identifiable `id` and currency pair from `flights`.
Choices reconcile legacy observations with canonical flight identities and omit
ambiguous or unavailable flights. A previously selected unavailable flight can
still be paused, edited without changing scope, or removed. `currency` suggests
the current comparison currency; it does not convert fares. `fixedCurrency`
is the tracker's explicit currency, if set. Auto-currency trackers can use a
different explicit rule currency, including before any fare is observed.
Changing the scope's currency requires reconsidering amount thresholds.

Drops start from the latest eligible price when a rule is saved. If none exists,
the first eligible observation establishes its drop baseline. A triggered drop
advances that baseline in the same transaction as its durable event. Repeated
prices are suppressed until another decrease or a recovery above the target
and drop baseline. Target-only rules rearm above their target. Cooldown limits
new events without consuming a qualifying decrease during the wait. Changing
rule configuration resets its baseline, deduplication and cooldown. Changing
scrape criteria resets those values against the next eligible observation.
Latest observations win before availability, criteria or currency filtering;
old cheap fares cannot reappear after a newer unavailable observation.

One or more enabled rules replace generic historical-low notifications for this
tracker. With no enabled rules, historical-low notifications remain active.
Existing visual price history and historical lows are unchanged. Custom events
never advance the historical-low notification compatibility marker. Recipients
still use the independent notification policy described above.

Rule state and outbox events share the price transaction. Failed recipients retry
the durable event, and accepted receipts survive other recipients' failures.
Rule collection, rule revision, scrape criteria and recipient authority are
checked when claiming, sending and acknowledging. Configuration edits revoke
queued events. An already accepted or in-flight transport request may still
reach its recipient, and a lost acknowledgment may cause a retry to repeat it.

Upgrades add `QueryAlertSettings` and `QueryAlertRule` through the existing schema
update flow. Existing trackers have no custom rules and keep historical-low
behavior. No environment variables or CLI defaults change. The web controls
and API configure rules; web scraping and delivery evaluate them.

---

### Configure a WhatsApp gateway channel

Create a channel through `POST /api/admin/notifications` under an admin session:

```json
{
  "type": "whatsapp",
  "label": "My phone",
  "config": {
    "gatewayUrl": "https://gateway.example/whatsapp",
    "apiKey": "gateway-api-key",
    "account": "gateway-account",
    "destinationType": "phone",
    "destination": "+573001234567",
    "locale": "en",
    "includeTrackerLink": false
  }
}
```

Each channel has one destination and its own outbox receipt. Phone destinations
use a `+` country code followed by 7 to 15 digits. For a group, set
`destinationType` to `group` and supply the gateway's group ID without whitespace.
The API key, account and destination are encrypted at rest. Channel responses
replace them with `apiKeySet`, `accountSet` and `destinationSet` flags. Blank
secret fields on PATCH retain their current values. Switching between phone
and group requires a new destination in that PATCH.

The gateway URL must use HTTP or HTTPS without embedded credentials, a query
string or fragment. Its path prefix is preserved. The gateway must implement
these POST endpoints with the `X-API-Key` header:

| Destination | Endpoint appended to `gatewayUrl` | JSON body |
| --- | --- | --- |
| Phone | `/api/messages/send` | `{ "account": "...", "phone": "+...", "message": "..." }` |
| Group | `/api/groups/send-message` | `{ "account": "...", "groupId": "...", "message": "..." }` |

HTTP 2xx acknowledges acceptance. The gateway must return a non-2xx status when
it rejects a message; a JSON error inside a 2xx response cannot signal failure.
Requests reject redirects, respect cancellation and have a 15-second deadline.
Errors expose the HTTP status without gateway response bodies. User-owned
channels require public destinations and pin validated DNS addresses. Household
channels configured by an admin can use an internal gateway.

Flight price messages support `en`, `es`, `pt`, `de` and `fr`, with English as
the default. Other alert and test messages keep their original content. HTTP(S)
booking links are included when available. Tracker links are omitted unless
`includeTrackerLink` is true. Recipients can see any tracker link that you share.
Select these channels through the tracker recipient controls described above.

Successful channel receipts survive retries of other recipients. A gateway may
accept a message before a request times out or before its receipt is saved, so
delivery retries can repeat that message. No new schema or environment variables
are required for the channel.

---

### Get price data

Returns all price snapshots for a tracked query. This is the data that powers the chart.

```
GET /api/queries/{id}/prices
```

**Response:**

```json
{
  "data": {
    "query": {
      "id": "clxyz...",
      "origin": "JFK",
      "destination": "CDG",
      "dateFrom": "2026-06-12",
      "dateTo": "2026-06-18",
      "cabinClass": "economy",
      "active": true
    },
    "snapshots": [
      {
        "travelDate": "2026-06-14",
        "price": 487,
        "currency": "USD",
        "airline": "Delta",
        "stops": 1,
        "duration": "7h 30m",
        "layovers": [{ "duration": "1h 35m", "airport": "ORD" }],
        "bookingUrl": "https://...",
        "scrapedAt": "2026-03-08T12:00:00Z"
      }
    ],
    "snapshotCount": 42,
    "lastChecked": "2026-03-08T12:00:00Z",
    "lastStatus": "success"
  }
}
```

---

### Trigger a scrape

Runs the scraper across all active queries immediately. Requires `CRON_SECRET`.

```
GET /api/cron/scrape
Authorization: Bearer <CRON_SECRET>
```

**Response:**

```json
{
  "data": {
    "queriesProcessed": 5,
    "successful": 4,
    "partial": 1,
    "failed": 0,
    "totalSnapshots": 28,
    "totalCost": 0.003
  }
}
```

Configure `CRON_SECRET` through Doppler and pass it to the running instance.

---

### Health check

```
GET /api/health
```

**Response:**

```json
{
  "data": {
    "status": "ok",
    "database": "connected",
    "redis": "connected"
  }
}
```

`redis` may be `"disabled"` if Redis is not configured (app works fine without it).

---

### Delete a query

```
DELETE /api/queries/{id}
Content-Type: application/json

{
  "deleteToken": "uuid-from-creation"
}
```

---

### Admin endpoints

#### ExpressVPN comparisons

The [installer](README.md#expressvpn-setup) passes `CODE` only to the VPN container.
`GET /api/admin/config` returns `expressVpnManaged` and `hasVpnActivationCode`.
Neither the activation code nor the controller key is returned. Save
`vpnProvider: "expressvpn"`, `vpnCountries`, `expectedUpdatedAt` and
`expectedRevision` through `PATCH /api/admin/config`. Sending
`vpnActivationCode` returns HTTP 400 unless an older, unmanaged installation
already has a saved code.

The dedicated service shares a private network with the web app.
`EXPRESSVPN_CONTROL_KEY` authenticates requests to `http://expressvpn:8000`.
The controller permits only status, region listing, public IP lookup, connect
and disconnect. The browser uses `socks5://expressvpn:1080`. An incomplete
managed configuration stops the comparison before any route change.

`GET /api/vpn/status` reads the controller and negotiates SOCKS5 without
switching countries. For ExpressVPN, `ready` can be true while `connected`
is false. A failed check returns `ready: false` and an error. The worker
verifies the exit country against the local IP database before a comparison.

#### Mullvad comparisons through Tailscale

Settings supports `none` (the existing default), `expressvpn` and `mullvad`.
Administrators save `vpnProvider` and `vpnCountries` through
`PATCH /api/admin/config`, with `expectedUpdatedAt` and `expectedRevision` from
the current configuration. Disabling the provider stores `null`. Mullvad does
not use an ExpressVPN activation code. Comparison countries must have a
[supported browser profile](apps/web/src/lib/scraper/country-profiles.ts).
The provider also requires an available exit peer before connecting.

Mullvad requires the [Tailscale Mullvad add-on and device permission](https://tailscale.com/docs/features/exit-nodes/mullvad-exit-nodes).
An ordinary Mullvad subscription does not grant this Tailscale device access.
The optional `docker-compose.mullvad.yml` overlay runs a dedicated daemon in
[userspace networking mode](https://tailscale.com/docs/concepts/userspace-networking)
with its own state and socket volumes. It exposes no host ports and requires
neither a TUN device nor `NET_ADMIN`. The bridge mounts only that dedicated
daemon's socket. Supply `TS_AUTHKEY` through the caller's environment on first
enrollment, grant the device Mullvad access, then select Mullvad in Settings.
The overlay pins the daemon and bridge CLI to Tailscale `v1.102.5`; both use
`TAILSCALE_IMAGE` when the operator supplies another compatible version.

```sh
docker compose -f docker-compose.prod.yml -f docker-compose.mullvad.yml up -d
```

Use one VPN overlay at a time. The standalone web application captures
`TAILSCALE_VPN_API_URL` (default `http://tailscale-vpn:8000`) and
`TAILSCALE_VPN_SOCKS_URL` (default `socks5://tailscale:1055`). The API URL accepts
HTTP or HTTPS with no credentials, query, fragment or path. The browser proxy
accepts SOCKS5 with no credentials, query, fragment or path. The bridge must use
the identical proxy URL. Endpoint and proxy identities are fingerprinted in
persistent travel admission; changing either while a lease is held quarantines
shared execution.

`GET /api/vpn/status` reports `provider`, `configured`, `sidecarRunning`, and
`ready`. Mullvad also reports available `countries` that have supported browser
profiles. A malformed response, proxy mismatch, unavailable peers or a bridge
incident produces `ready: false` and an explicit `error`, without internal
endpoint URLs or daemon output. Reading readiness never changes the exit node.
Readiness does not mean a comparison has connected or that every configured
country is currently available.

Before a comparison, the bridge validates the daemon's userspace and selected
exit state. It changes only exit selection, verifies the selected peer, probes
Mullvad through the same SOCKS proxy with remote DNS, and rechecks selection.
The web provider independently verifies the observed IP's country with the
installed country database. It accepts no unverified or private exit address.
Mullvad uses the existing serialized VPN lease alongside independent browser
work; successful completion verifies disconnect before releasing that lease.

Cancellation reaches HTTP requests and real CLI subprocesses, including the
initial disconnect before work starts. An uncertain mutation leaves the bridge
and shared admission blocked. Stop the old worker, inspect the dedicated
daemon's selected exit, verify network state, then restart the bridge and use
the [administrator recovery flow](#shared-travel-recovery). Neither a readiness
response nor a bridge restart automatically clears persistent quarantine.
Never mount the host Tailscale socket here. The bridge performs no `down`,
`logout` or re-enrollment operation.

#### Shared travel recovery

`GET /api/admin/travel` returns the authenticated `actorScope` and shared worker admission state: `quarantinedAt`,
`reason`, `recoveryGeneration`, `topologyVersion`, `systemWide`, `vpnEnabled`, and
lease resource/state/generation/expiry. It does not expose lease owner tokens or
VPN endpoint credentials. Both methods return `Cache-Control: private, no-store`.
Public deployments require a valid, non-revoked administrator session; multi-user
deployments require an administrator account. Solo self-hosted deployments follow
the existing administrator access model.

An expired lease stops shared execution until cleanup is verified. With VPN
disabled, the original worker can reopen admission after its work and browser
cleanup finish. Every affected worker must acknowledge cleanup, and interrupted
jobs are marked failed so their searches can be retried. Expiry never authorizes
another worker to take over an abandoned browser.

A crashed worker, uncertain cleanup, VPN incident, configuration conflict, or
incident recorded by an older runtime requires administrator recovery. Restarting
the app preserves that incident. Open `/admin` and use the travel recovery panel.
For Docker installations, stop all app and CLI worker instances, ensure their
browser processes have stopped, and verify the configured VPN/network state.
Start the app again to access the panel; queued work remains paused until recovery.
New hotel searches and active hotel/car status requests return 503 with recovery
guidance during a pause. Completed results and cancellation remain available.
After recovery, retry status updates to continue the same queued search.
After stopping old workers and independently verifying the network, an administrator
can submit the actor scope and generation obtained from GET:

```http
POST /api/admin/travel
Content-Type: application/json

{"actorScope":"user:example-admin-id","generation":1,"oldWorkersStopped":true,"networkVerified":true}
```

Recovery marks interrupted shared jobs and their runs failed, retains previous
observations, invalidates old worker generations, and returns the updated state.
A missing or stale incident or changed administrator scope returns 412;
omitted scope or confirmations return 400. Use the exact scope returned by GET,
including `single` or `instance` when applicable.
The admin dashboard provides the same explicit recovery checks. A lost response
requires a fresh status read; the UI does not automatically repeat recovery or
claim that a later open state proves which request reopened it.
Never automatically submit these confirmations based on a VPN status response.
Scheduled and manual flight, hotel, and car checks use shared admission. Flight
country grouping, intervals, and configuration defaults remain unchanged.

These require an admin session cookie (set via `/admin` login). Useful for programmatic management but not typically needed by agents.

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/admin/queries` | GET | List all tracked queries |
| `/api/admin/queries/{id}` | PATCH | Update query (pause/resume) |
| `/api/admin/queries/{id}` | DELETE | Delete query (admin auth) |
| `/api/admin/config` | GET | Get extraction config |
| `/api/admin/config` | PATCH | Update LLM provider/model |
| `/api/admin/providers` | GET | List available LLM providers |

---

## Typical agent workflow

```
1. POST /api/parse        → parse "NYC to Paris in June"
2. POST /api/queries       → create tracker from parsed result
3. GET  /api/cron/scrape   → trigger immediate scrape (optional)
4. GET  /api/queries/{id}/prices → read price data
5. (wait hours/days)
6. GET  /api/queries/{id}/prices → check for price changes
```

The built-in cron (default: every 3 hours) handles step 3 automatically. You only need to trigger a manual scrape if you want data immediately.

---

## Environment variables for agents

| Variable | Default | Purpose |
|----------|---------|---------|
| `FLIGHT_FINDER_URL` | `http://localhost:3003` | Base URL of the Flight Finder instance |
| `CRON_SECRET` | Auto-generated | Required for triggering scrapes |

---

## Rate limits

A household can have up to ten failed password attempts in 15 minutes.
With `TRUSTED_FORWARDED_FOR=true`, up to five can come from one IPv4
address or IPv6 /64. Another network can still sign in while the household
has attempts left. A blocked password request returns `429` with a
`Retry-After` delay in seconds. Existing sessions and passkeys still work.

Enable this only when a trusted proxy handles all traffic and overwrites
`X-Forwarded-For` with one visitor IP. A missing or invalid address, a list
of addresses or a `CF-Worker` header means a failure counts only toward
the household total for this window. Separate per-minute limits still apply.

- Parse: No limit (bounded by LLM cost)
- Query creation: No limit
- Scrape trigger: One at a time (subsequent calls queue)
- Price reads: Cached for 2 minutes

---

## Data model

### Self-hosted hotel tracking

Hotel routes require a self-hosted instance. When accounts are enabled, include
the current account session (`Cookie: ft-session=<value>`). Ownership is enforced by the server.
The public Flight Finder website does not expose these routes.

Structured searches read Google Hotels and Booking.com in a headless browser;
they do not call an AI backend. Natural-language parsing uses the existing
configured provider and model without changing flight settings. Packages and
hotel bookings are not supported; offers link to the seller to complete a booking.

| Method and path | Purpose |
|---|---|
| `POST /api/hotels/parse` | Parse `{ "text": "hotel request" }` into `{ search }` |
| `POST /api/hotels/search` | Start a structured search; returns HTTP 202 with `{ id, status }` |
| `GET /api/hotels/search/:id` | Read status, offers, provider errors, and progress |
| `DELETE /api/hotels/search/:id` | Cancel a search |
| `POST /api/hotels` | Track `{ searchId, offerId, mode, targetPrice, notifyLows, allowApproximateAlerts, scrapeInterval }` |
| `GET /api/hotels` | List the current user's trackers |
| `GET /api/hotels/:id` | Read tracker, snapshots, check runs, and notification readiness |
| `PATCH /api/hotels/:id` | Update `active`, `targetPrice`, `notifyLows`, `allowApproximateAlerts`, or `scrapeInterval` |
| `DELETE /api/hotels/:id` | Delete a tracker and its history |
| `POST /api/hotels/:id/scrape` | Queue a fresh check |

All responses use `{ "ok": true, "data": ... }` or
`{ "ok": false, "error": "..." }`. Search states are `queued`, `running`,
`success`, `partial`, `unavailable`, `failed`, and `cancelled`. A partial result
includes usable offers alongside explicit provider errors; unavailable inventory
is separate from an extraction failure. A result contains `offers`, `errors`,
`completed`, and `total`.

Example structured hotel search (also accepted by the CLI's `--file` option):

```json
{
  "destination": "London",
  "dateMode": "fixed",
  "checkIn": "2027-10-15",
  "checkOut": "2027-10-18",
  "flexibility": 0,
  "minNights": 3,
  "maxNights": 3,
  "rooms": [{ "adults": 2, "children": [8] }, { "adults": 1, "children": [] }],
  "currency": "GBP",
  "sources": ["google_hotels", "booking"],
  "filters": {
    "maxTotal": null,
    "refundable": true,
    "breakfast": false,
    "minStars": 4,
    "minRating": 8,
    "excludedSellers": [],
    "amenities": ["parking"]
  }
}
```

Children are represented by ages within their room. `dateMode` can also be
`nearby` (shift dates by `flexibility` days) or `window` (stays between
`minNights` and `maxNights` within the date window). The server bounds the number
of date/source combinations to 24 and checks up to eight discovered properties
per source and stay. This is bounded discovery, not a complete inventory scan.
Saved trackers revisit their selected property. Google Hotels supports one room;
Booking.com supports up to four, with child ages assigned to each room. A source
that cannot verify the requested allocation reports an error. Amenities are
`parking`, `pool`, `pets`, and `accessible`.
Unknown offer details do not satisfy an active filter. Prices and targets refer
to the total stay for the requested room allocation, including mandatory taxes.

Tracking mode `best` follows the cheapest qualifying offer for a hotel; `room`
follows the selected room/rate. `scrapeInterval` is in hours. Set `targetPrice`
to `null` to remove a target. Target alerts fire on the first valid observation
at or below target and rearm after a complete, valid above-target observation. Approximate
matches require explicit `allowApproximateAlerts: true` to trigger alerts.
Failed channel deliveries retry after five minutes; successful channels are
remembered so a retry does not resend to them. An instance crash between sending
and saving the delivery acknowledgement can still produce a duplicate.

#### Hotel map settings

Offers may include `location: { latitude, longitude, propertyId }`. The location
is bound to the provider property identity. Missing, invalid or conflicting
coordinates do not remove a price offer; the map leaves that property unpinned.
Coordinates do not change offer IDs, tracking selection or price calculations.

`GET /api/hotels/map-settings` returns `{ revision, config, preferences, account }`
under the normal hotel authentication rules. Map configuration is public to
authorized hotel users and must not contain secrets. Responses use `no-store`.

Administrators use `GET /api/admin/hotel-map` to read
`{ revision, config, actorScope }`. To update it, send
`PATCH /api/admin/hotel-map` with `{ revision, config }` and the returned
`X-Hotel-Map-Actor: <actorScope>` header. Stale revisions or changed accounts
return `409`; malformed configuration returns `400`. Writes are separate from
the flight extraction configuration and never fetch a provider URL.

```json
{
  "enabled": true,
  "provider": "custom",
  "styleUrl": "https://maps.example.org/styles/hotels.json",
  "resourceOrigins": ["https://maps.example.org"],
  "providerName": "Example Maps",
  "privacyUrl": "https://maps.example.org/privacy",
  "attribution": "Example Maps and OpenStreetMap contributors",
  "attributionUrl": "https://www.openstreetmap.org/copyright"
}
```

Use `provider: "openfreemap"` to restore the built-in provider configuration.
Custom URLs require HTTPS, no credentials, fragments or query strings. Relative
same-origin style URLs must start with `/maps/`. Up to eight distinct resource
origins are allowed. Runtime tile requests omit credentials and referrers,
reject redirects, stop after 15 seconds and limit each response to 16 MiB.

For personal settings, `PATCH /api/account/settings` accepts
`{ "hotelMapPreferences": { "version": 1, "style": "liberty", "enabled": true }, "hotelMapPreferencesRevision": 0 }`

Use the current `hotelMapPreferencesRevision` from account settings (or
`preferencesRevision` from map settings). Each successful save increments it;
stale saves return `409`, including retries after an uncertain network result.
with `X-Hotel-Map-Actor: user:<current-user-id>`. Styles are `liberty`, `positron`
and `bright`; they apply to OpenFreeMap. Account preferences cannot introduce
provider URLs. Disabling or changing a map never changes hotel searches or
tracking, and saved preferences never activate map network requests.

### Self-hosted car tracking

Car routes require `SELF_HOSTED=true`; public instances return HTTP 404. When
accounts are enabled, authenticate with `POST /api/auth/login` and include the
`ft-session` cookie. Missing or revoked sessions return 401. Ordinary accounts
can read and manage their own trackers and searches. A foreign or missing record
returns 404. Administrators can manage other accounts' records, but their normal
collection list remains personal. In single-user mode, the collection includes
the instance's car trackers.

Every private car response sets `Cache-Control: private, no-store` and uses the `ok`/`data`
or `ok`/`error` envelope described above. JSON writes require
`Content-Type: application/json`; request bodies are limited to 64 KiB and a
five-second read deadline. The browser pages `/cars`, `/cars/:id`, and
`/cars/search/:id` require the same private access and are marked `noindex`.

| Method and path | Successful response data |
|---|---|
| `GET /api/cars?limit=25&cursor=...` | `{ trackers, nextCursor }`; omit `cursor` for the first page |
| `POST /api/cars` | HTTP 201 with `{ tracker, creationKey }` from a selected completed-search quote |
| `GET /api/cars/:id` | `{ tracker, snapshots, runs, deliveries, latestObservation, notificationsConfigured, canReassign }` |
| `PATCH /api/cars/:id` | `{ tracker }` after saving supported settings |
| `DELETE /api/cars/:id` | `{ id, deleted: true }` after deleting the tracker and its history |
| `POST /api/cars/:id/scrape` | HTTP 202 with `{ id, trackerId, status, refreshKey }`; requires `Idempotency-Key` and `X-Car-Revision` |
| `GET /api/cars/locations?q=LHR` | Up to 12 catalog suggestions with `id`, `version`, country, region and timezone; no provider requests |
| `GET /api/cars/session` | Authenticated recovery scope (`single` or `user:<id>`) and current `isAdmin`; private, uncached, no credentials returned |
| `POST /api/cars/parse` | `{ draft }` from `{ text, locale? }`; editable suggestions only, no provider search or tracker creation |
| `POST /api/cars/search` | HTTP 202 with `{ id, status, creationKey }`; requires a UUID v4 `Idempotency-Key` |
| `GET /api/cars/search?cursor=...` | `{ searches, nextCursor }`; 25 caller-scoped standalone search summaries per page |
| `GET /api/cars/search/:id` | `{ id, trackerId, status, createdAt, completedAt, error, search, result, trackingClosed }` |
| `DELETE /api/cars/search/:id` | `{ id, status }`; completed searches retain their terminal status |
| `POST /api/cars/search/:id/close-tracking` | `{ id, trackingClosed: true }`; permanently prevents fresh tracker creation from a completed standalone search |

If a browser creation receipt is unreadable, the results page offers an explicit
permanent closure. Closure and tracker creation are serialized: a creation that
commits first remains intact; closure prevents every later fresh creation key
with HTTP 410. Replaying an existing successful receipt still returns its tracker.
Closure does not identify, pause or delete previously created trackers. Review
the car dashboard before starting another search.

The closure request is idempotent for the search ID. Retry that same endpoint
after a lost response, and require a matching ID with literal `trackingClosed:
true` before discarding corrupt browser recovery data. Results remain readable.
The run response always includes the boolean closure state; clients must not
treat missing or malformed state as open. Closure is available only for owned
standalone searches with `success` or `partial` status. Other lifecycle states
and tracker checks return 409; normal private-instance access rules apply.

Read `/api/cars/session` before creating or replaying a local recovery record.
Bind that record to the exact server origin and returned scope. Fetch the scope
again on replay, especially after credentials change; never infer single-user
mode from a 401 or 404 response. The `single` scope has `isAdmin: true` and is
returned only when self-hosted multi-user mode is disabled. Keep session cookies
and machine access tokens out of recovery files.

Collection pages default to 25 trackers and accept `limit` from 1 to 100. They
sort by creation time, then ID, both descending. Pass `nextCursor` unchanged to
continue; `null` means there is no next page. A cursor remains usable if its last
row is deleted. Newer insertions appear after restarting from the first page.
Do not reuse a cursor for a different account or listing mode. Administrators
request all accounts with `admin=true` on every page; other accounts receive 403.
Malformed cursors and page sizes return 400. Ownership is checked independently
of the cursor.

#### Inspect notification delivery

The tracker detail includes up to 20 recent notification `deliveries`, newest
first. Each has `id`, `trackerId`, `createdAt`, `status`, `acknowledgedChannels`
and nullable `nextAttemptAt`. Status is `waiting`, `claimed`, `retrying`,
`accepted` or `stopped`. A claim is a worker reservation at the last refresh,
not proof of active transport. Acceptance records channel acknowledgements,
not that a person received or read the alert. Retry times are estimates;
lost acknowledgements can cause repeated external deliveries. Stopped events
may retain acknowledgements from earlier attempts.

Responses omit notification payloads, channel identities, raw errors and worker
credentials. Web history displays these outcomes; press `d` in the CLI tracker
browser to switch between prices and delivery history. Refresh status to reload
the recorded state. Viewing delivery history does not trigger another send.

#### Manually refresh a saved rental

Send a bodyless `POST /api/cars/:id/scrape` with a UUID v4 `Idempotency-Key`
and the current `X-Car-Revision` from the tracker response. Missing revision
returns 428; a fresh request for an older revision returns 412. Reusing a key
for different settings or another tracker returns 409.

Persist the key and revision before sending. On a lost response, reuse both.
The receipt returns the original run even after completion, cancellation, or
a later settings change. An already-active check is reused and recorded in
the receipt. Deleted checks retain a receipt and return 410 rather than being
recreated. Current tracker ownership is checked on every replay.

The browser labels this action “Check saved rental prices.” “Refresh status”
only reloads stored history. An uncertain refresh does not prevent pausing or
deleting the tracker. Recovery after a pause reports the original cancelled
run without starting another check.

#### Start an independent rental search

Natural-language input is optional. `POST /api/cars/parse` accepts a rental
description of up to 4,000 characters and an optional `en`, `es`, `fr`, `de`, or
`pt` locale. It uses the configured AI provider without changing its settings.
Missing driver facts remain `null`, including entries for additional drivers.
Location suggestions are text, never trusted catalog or provider identifiers.
Unsupported requests and ambiguities appear in `warnings`.

Only one draft can run per account, with a ten-second request cooldown (HTTP
429 on overlap or rapid retry). Cancellation and timeouts reach the underlying
SDK or CLI process. Draft preparation does not queue a rental search, create a
tracker, change alerts, or book a car. The browser requires users to apply and
review the draft, complete missing details, select changed catalog locations,
and acknowledge its limitations before submitting a search. Manual entries
remain available after a failed or cancelled draft.

Select pickup and return from `/api/cars/locations`. Send only their `id` and
`version`, and local `date`/`time` pairs. Country, timezone, UTC instants and
provider location identifiers are server-managed. A search needs no flight or
hotel tracker. Example body, replacing the catalog version and future dates:

```json
{
  "pickup": { "id": "ourairports:2434", "version": "<version from suggestions>" },
  "dropoff": { "id": "ourairports:2434", "version": "<version from suggestions>" },
  "pickupAt": { "date": "2027-01-15", "time": "11:00" },
  "dropoffAt": { "date": "2027-01-18", "time": "11:00" },
  "driver": { "age": 35, "licenceYears": 5, "residenceCountry": "GB" },
  "currency": "GBP",
  "sources": ["discovercars", "autoeurope"]
}
```

Optional `extras` contain categorized `childSeats` and complete
`additionalDrivers`. Arbitrary protection product identifiers are rejected.
Completed base-search results may include `protection` entries bound to each
`offerId`. A complete entry lists observed options; a complete empty list means
no options were found. A missing entry means discovery was not completed, and
a failed entry includes an error without changing the base quote. Option prices
are observed extras, not confirmed all-in rental totals.

DiscoverCars local extras, when selectable, produce itemized `estimated` charges
and totals with supplier availability and eligibility evidence retained as
`unknown`. Both detail-page controls and the separate coverage-to-extras sequence
are supported. Each observed price breakdown must reconcile in its actual
selection order; unrequested protection and unexpected booking steps are rejected.
AutoEurope local extras that cannot be selected remain candidates;
their requirements identify the requested quantities and retain any supplied
Optional Extras terms. Candidate advertised amounts exclude unselected extras.

To request a fresh protected quote, send `POST /api/cars/search/:id/protection`
with an `Idempotency-Key` UUID and `{ "offerId": "...", "choiceId": "..." }`.
Use the opaque choice ID from that offer's saved result. Only the search owner
can make this request; administrator access does not impersonate an owner.
The response is HTTP 202 with `{ "id", "status", "creationKey" }`; poll the
returned search ID. Retry the same body and key after a lost acknowledgement.
Reusing a key for another operation or choice returns 409. Closed base searches
reject new rechecks, while committed receipts remain replayable. Deleted child
searches return 410 without recreating work.

The recheck retains the original criteria and budget, checks only the chosen
provider, and verifies the original base contract before selecting protection.
A changed supplier, station or rental policy cannot silently replace it. A
bounded miss does not prove that the original rental is unavailable. Review the
fresh result's coverage terms and verified all-in total before creating a
tracker: product terms and prices can change after discovery. Exact-contract
tracking preserves that protected contract; best-match tracking may later choose
another eligible rental with the selected product.

Protection review also accepts a verified base rental with priced, request-only
local extras (or confirmed-included extras with no separate charge). Quantities,
payment timing, currency, itemized sums, and the original budget must still
match. Explicitly unavailable or ineligible extras are rejected. The fresh child
preserves all requested extras and their evidence. This permission only allows
another quote: estimated totals and unknown extra eligibility still reject
tracker creation with HTTP 409 and never qualify for price alerts. Additional
driver surcharges may be excluded from these selected-options estimates.

Optional `filters` contain `transmission`, `minSeats`, `unlimitedMileage`,
`freeCancellation`, and a currency-specific `maxTotal` in integer minor units.
Driver age, licence tenure and residence must be explicit. Ambiguous or missing
local times are rejected; different pickup and return timezones are supported.

Creation commits the search and shared travel job atomically, before contacting
providers. Resolution and price checks share the same admission, cancellation,
deadline and browser cleanup. Airports require an exact code, country and type;
ambiguous city matches fail visibly without choosing a nearby station. One
provider's failure does not discard a verified sibling result. Provider IDs may
appear in status responses as resolution progresses; the catalog intent stays
fixed. Catalog version changes require reselection, never silent timezone changes.

Persist the request body and UUID before sending. Retry the same body and key
after a lost acknowledgement, including after cancellation or completion. Keys
are scoped to the caller; different criteria with the same key return 409.
Receipts survive search deletion and return 410 without creating another job.
They are retained for the account lifetime, or indefinitely in single-user mode.
The browser preserves pending requests in session storage and locks new searches
until the original result is recovered.

The recent-search list provides read-only recovery links and pagination. An
unreadable browser record is never silently replaced. If retrying storage does
not recover it, the user can explicitly confirm discarding that local record.
This does not cancel an earlier in-flight search; starting another may duplicate
provider checks, but cannot create trackers, change alerts or book a rental.

Location searches accept at most 100 characters and perform no live autocomplete
requests. `/cars/location-data` publishes attribution and the public
`/api/cars/location-data` download supplies the licensed, gzip-compressed NDJSON
catalog. Neither endpoint exposes private searches or provider sessions.

#### Create a rental tracker safely

Select an offer returned by a completed search owned by the caller, or accessible
to an administrator. The server reads the stored quote, verifies its eligibility,
and derives its contract identity. Client-supplied prices and contract hashes
cannot establish eligibility. Quotes expire after 15 minutes. A failed,
unfinished, expired, or unverifiable result cannot create a tracker.

Generate a UUID v4 `Idempotency-Key` once and persist it with the exact request
before sending:

```http
POST /api/cars
Content-Type: application/json
Idempotency-Key: 7d8ff006-24e2-4dfe-9965-cb635443239e
Cookie: ft-session=<session>

{
  "searchId": "returned-search-id",
  "offerId": "returned-offer-id",
  "label": "London weekend",
  "mode": "best",
  "target": { "currency": "GBP", "minor": 9000 },
  "notifyLows": true,
  "scrapeInterval": 3
}
```

`mode` is `best` or `contract`. Best-price tracking compares eligible offers from
the saved provider selection while keeping the rental requirements fixed.
Contract tracking follows the selected provider and contract terms. A tracker
does not retain the initial search's budget ceiling; `target` controls its price
alert. Defaults are `best`, no target, low-price notifications enabled, and a
three-hour interval. Set `target` to `null` to remove it. Custom labels are nonempty and
limited to 250 characters; `scrapeInterval` is an integer from 1 to 24 hours.

If the response is lost, retry the same body with the same key. A replay returns
the existing tracker, including any subsequently changed settings. Reusing a key
for different creation inputs returns 409. Replaying a deleted tracker's key
returns 410 and does not recreate it. Ownership still applies to a replay, so
reassignment can make it inaccessible. Do not generate another key to work
around an uncertain result. Creation and its first queued check commit together;
the API permits at most three queued or running searches per owner and returns
429 when this quota prevents a new check.

#### Edit, delete and recover

`PATCH` accepts only `active`, `label`, `target`, `notifyLows`, `scrapeInterval`,
and administrator-only `userId`. Reassignment requires an existing account.
Create a separate tracker to change its rental criteria or matching mode.
Saving settings cancels active checks and pending alerts for the previous
revision. Reassignment also transfers tracker access; existing search runs keep
their original owners. Deleting a tracker removes its stored history and pending
work. Neither operation cancels a rental booking with a provider.

`GET /api/cars/:id` and successful `PATCH` responses include `X-Car-Revision` and
the same numeric value in `tracker.revision`. Send the displayed revision on
every edit or deletion:

```http
PATCH /api/cars/returned-tracker-id
Content-Type: application/json
X-Car-Revision: 4

{ "active": false }
```

The header is optional for API compatibility, but omitting it allows an update
without a revision check. A stale revision returns 412 before changing settings,
cancelling work, or touching alerts. The revision protects settings; it is not
an HTTP ETag for the price history, which can change independently.

After an uncertain edit, read the tracker and compare its revision and requested
settings. If retrying, reuse the original revision. Never apply that retry to a
newer revision automatically. A 404 after an uncertain deletion means the record
is inaccessible; it does not prove that this client deleted it. Only the matching
successful deletion response acknowledges that operation.

Manual refresh returns 202 when work is queued or already active. It does not
mean the provider search has completed. Repeated calls reuse an active check;
this is not durable deduplication after that check finishes. Poll the returned
run ID and do not blindly repeat a lost refresh request. A paused tracker returns
409 until resumed. Cancelling an already-finished run preserves its final status.

#### Prices, evidence and history

Providers are `discovercars` and `autoeurope`. Account settings expose an ordered
`preferredCarProviders` list. An empty saved list selects the default pair;
duplicate or unsupported values are rejected. Existing flight and hotel provider
preferences are separate.

`GET /api/cars/preferences` returns `{ scope, userId, providers,
effectiveProviders, revision, savingAllowed }` for the current account only.
`providers: []` means inheritance; `effectiveProviders` contains the default
pair in order. Single-user mode returns `scope: "single"`, `userId: null`,
`revision: null` and `savingAllowed: false` without creating global preferences.

`PATCH /api/cars/preferences/{userId}` accepts only `{ "providers": [...] }`
and requires `X-Car-Revision` from the preference read. Only the account owner
may update it; administrators cannot change another user's preferences here.
Every accepted update advances the revision, even if the selection is unchanged.
Missing revisions return 428; stale revisions return 412 without writing.
The account-settings endpoint also advances `carPreferencesRevision` when
`preferredCarProviders` is submitted, but unrelated settings leave it unchanged.
An uncertain retry must retain the original revision. A 412 and a subsequent
read do not prove that the original operation succeeded.

Amounts use `{ currency, minor }`, with a safe integer number of the currency's
minor units: `{ "currency": "GBP", "minor": 9000 }` means £90.00. Do not assume
every currency has two decimal places. Missing retained prices are `null`, not
zero. Eligible totals include verified mandatory charges, taxes and selected
extras, with pay-now and pickup charges reconciled to the total. Deposits and
excess are disclosed separately. Mixed-currency charges, unknown required fees,
unconfirmed extras, or mismatched driver details cannot qualify for alerts.

Search states are `queued`, `running`, `success`, `partial`, `unavailable`,
`failed`, and `cancelled`. Waiting work is queued, not yet checking a provider.
A result contains `offers`, `candidates`, `errors`, `providers`, `completed`,
`total`, `successfulProviders`, and `scope: "checked_provider_offers"`. Each
provider reports its status and bounded discovery counts. At most eight offers
per selected provider are inspected. Candidates remain visibly unverified;
successful discovery alone does not make a candidate an eligible quote. An
offer's evidence includes its source URL and observation time, with a status of
`confirmed`, `estimated`, or `unknown`.

Tracker detail includes the latest 100 stored observations and 20 check runs.
`latestObservation` independently identifies eligible evidence for the retained
price and can come from outside that window. `observedAt` is the evidence time.
Validation uses the check's completion time as `evaluatedAt`, or the observation
time if no completion was recorded. `lastCheckedAt`
records an attempt and must not be displayed as fresh price evidence. Failed
checks retain earlier verified prices. Historical observations do not establish
current availability or guarantee a booking price.

The first eligible price establishes the low-price baseline. A lower later price
can trigger a new-low alert. A target alert fires at or below an armed target and
rearms only after a complete qualifying check above it. Partial checks can retain
eligible prices without rearming an above-target alert. `notificationsConfigured`
reports channel readiness; saved alert preferences alone do not establish that
a notification was delivered.

Car target and new-low events are delivered through the existing enabled owner
and global channels. Delivery runs independently of provider searches and hotel
notifications. Pausing, editing, reassigning or deleting a tracker cancels its
pending events; a request already submitted to a channel cannot be recalled.
Each acknowledged channel is saved before another is attempted. Failed channels
and events with no enabled channels retry after five minutes. Deleted or
disabled channels are checked again before sending.

Delivery claims expire after two minutes; each dispatch is limited to one minute
and each channel transport to 15 seconds, including DNS and response bodies.
Database reads and writes also have bounded lock and statement waits. A stale
worker cannot acknowledge or overwrite a replacement claim. Delivery is
**at least once**, not exactly once: a channel may accept a message immediately
before its acknowledgement is lost. The stable `data.eventId` in webhook payloads
lets receivers deduplicate that case. Flight query settings and scrape intervals
are unaffected.

For a read-only live provider check, run this from the repository root:

```bash
node --import tsx scripts/car-search-smoke.mts
```

It uses the production search code, requires an eligible quote from each
provider, and writes private
diagnostic files to a unique temporary directory. It does not create a tracker,
use the application database, or submit a booking. `CAR_SEARCH_SMOKE_CURRENCY`
overrides its GBP test currency; this does not change application defaults.

### Flight records

- **Query**: A tracked flight route with date range, cabin class, and preferences
- **PriceSnapshot**: A single price observation (airline, price, date, stops, booking URL)
- **FetchRun**: Metadata for each scrape run (status, timing, cost)

Each scrape run captures current prices for all active queries. Over time, this builds a price evolution timeline visible at `/q/{id}`.
