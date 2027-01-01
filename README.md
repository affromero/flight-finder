<div align="center">

# Flight Finder

**Flight, hotel, and car rental prices, tracked on your terms.**

Track flights, hotels, and car rentals independently in one self-hosted app.
Open source. Use your own AI provider for natural-language requests, or search
hotels and cars with structured forms.

[![GitHub Release](https://img.shields.io/github/v/release/affromero/flight-finder)](https://github.com/affromero/flight-finder/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/affromero/flight-finder/ci.yml?label=CI)](https://github.com/affromero/flight-finder/actions/workflows/ci.yml)
[![Gitleaks](https://img.shields.io/github/actions/workflow/status/affromero/flight-finder/gitleaks.yml?branch=main&label=gitleaks&logo=github)](https://github.com/affromero/flight-finder/actions/workflows/gitleaks.yml)
[![Docker](https://img.shields.io/badge/Docker-deployed-2496ED?logo=docker&logoColor=white)](https://github.com/affromero/flight-finder/pkgs/container/flight-finder)
[![License: MIT](https://img.shields.io/github/license/affromero/flight-finder)](https://github.com/affromero/flight-finder/blob/main/LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org)
[![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma)](https://prisma.io)
[![Socket](https://img.shields.io/badge/Socket-protected-blueviolet?logo=socket.dev)](https://socket.dev)
[![min-release-age](https://img.shields.io/badge/min--release--age-7%20days-brightgreen)](https://docs.npmjs.com/cli/v10/using-npm/config#min-release-age)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/affromero/flight-finder/pulls)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/afromero)
[![self-hostable: yes](https://img.shields.io/badge/self--hostable-yes-3fa463)](#quick-start)
[![BYOK: bring your own keys](https://img.shields.io/badge/BYOK-bring%20your%20own%20keys-c2772e)](#quick-start)
[![agent: Claude Code / Codex](https://img.shields.io/badge/agent-Claude%20Code%20%2F%20Codex-4b5fc7)](#quick-start)
[![AGENTS.md](https://img.shields.io/badge/AGENTS.md-7c3aed)](https://github.com/affromero/flight-finder/blob/main/AGENTS.md)
[![LLM: 100% local capable](https://img.shields.io/badge/LLM-100%25%20local%20capable-3fa463)](#quick-start)

<br>

<img src="assets/demo.gif" alt="Flight Finder -- price evolution charts cycling through JFK->CDG, LAX->NRT, ORD->FCO" width="100%">

<details>
<summary>CLI Demo -- headless mode with Claude Code & Codex</summary>
<br>
<img src="packages/cli/demo/flight-finder-demo.gif" alt="Flight Finder CLI -- search with Claude Code and Codex side by side, then live price charts" width="100%">
</details>

<details>
<summary>Screenshots</summary>
<br>
<img src="assets/home.png" alt="Landing page (dark)" width="100%">
<br><br>
<img src="assets/chart-jfk-cdg.png" alt="JFK -> CDG price chart" width="100%">
</details>

</div>

---

## Quick Start

```bash
curl -fsSL https://flight-finder.org/install.sh | bash
```

The installer asks you to create the first Admin profile and shared password in
your terminal. An unattended or desktop installation keeps sign-in disabled until
you run `flight-finder access setup` locally, then reload the browser. Configure an AI
provider in browser setup, or use the CLI subscription detected by the installer.

Once it finishes:

1. Open the address printed by the installer, enter the shared password, and select your Admin profile. Complete setup, then choose **Flights**, **Hotels**, or **Cars**.
2. Search for a route, stay, or rental, review the details, and select what to track.
3. Follow price history and configure alerts. Hotels and cars do not require a flight.

From the terminal, use `flight-finder search "NYC to Tokyo in July under $800"`
for flights or the [hotel commands](#hotel-tracking) for stays.

### Choose what you track

The public website explains the product and provides installation instructions.
Searches and trackers run on your own installation. The desktop launcher and
mobile browser connect to that same instance.

- **Flights:** follow routes and airlines, compare flexible dates, and share flight price charts.
- **Hotels:** search Google Hotels or Booking.com by dates, rooms, and guests;
  track the cheapest qualifying offer or a particular room/rate; set a target-price
  alert and inspect the recorded history. The structured hotel form does not use AI.
- **Cars:** search DiscoverCars and Auto Europe independently of flights or hotels;
  compare verified rental totals and track the cheapest qualifying offer or a
  specific rental contract. See [Car rental tracking](#car-rental-tracking).
- **Households:** each person can use any combination of travel trackers. Ordinary
  members see their own trackers; administrators can manage and reassign them.

Flight, hotel, and car trackers are independent. This does not combine them into a
package, shared itinerary, or combined budget. Bookings are completed with the
airline, hotel seller, or rental provider. Hotel and car histories require access
to your instance and, when multi-user mode is enabled, the owning account or an
administrator.

Google Hotels supports one room; Booking.com supports multiple rooms with child
ages assigned to each room. Discovery checks up to eight properties per source
and stay, with at most 24 date/source combinations. Unverified prices, fees,
occupancy, or requested policies are not guessed. Results can include usable
offers alongside explicit provider errors. Configure a notification channel to
receive alerts outside the app; approximate matches require explicit opt-in.

### Flight price observations

Each flight tracker runs through its outbound day and expires at the following
midnight UTC. Return dates do not extend tracking. Trackers in a group expire
individually according to their outbound dates.

Pausing Scraping in Extraction Config holds background price checks and pending
flight, hotel, and car price alerts. Resuming allows valid pending alerts to
continue delivery. Channels that already accepted an alert are not sent it again.

Flight tracker booking cards and date calendars use the latest observed fare for
each flight, travel date and VPN location. The card shows when the price was
observed. A failed or unsampled check can leave an older observation visible;
the booking provider confirms current availability. Historical lows remain
separate dated information. Price comparisons use one currency, without currency
conversion, and current tracker filters apply after the latest observation is
selected.

### Flight trackers in Hermes

Connect Hermes or another MCP client to `/api/mcp` on a self-hosted instance.
Ask for upcoming trips or check the latest recorded fare. Changes start with a
preview. A separate approval from the owner starts tracking, edits settings,
pauses, resumes or deletes the selected trackers.

See [Connect a flight agent](API.md#flight-agents) for the two credentials,
the Hermes configuration and an example confirmation. Agents can also start
at `/llms.txt`. A chat integration can use the same tools with its existing
private listener. The Telegram notification channel continues to send alerts.

### Pushover alerts

In **Admin → Notifications**, add a **Pushover** channel with your application's
API token and your user or group key. Both keys are stored encrypted and remain
hidden when editing. Leave their fields blank to keep saved keys.

The optional device field accepts comma-separated device names. An empty field
sends to all devices. Pushover also sends to all active devices if a named device
is no longer valid; ordinary delivery groups ignore device targeting. See the
[Pushover API](https://pushover.net/api#users) for these provider rules.

Priority defaults to `0`. Emergency priority `2` requires retry seconds (at
least `30`) and expiry seconds (at most `10800`). Titles and messages are
shortened to the provider's character limits; supplementary links longer than
512 characters are omitted. Configure a public base URL to use short tracker
links. A successful test confirms provider acceptance, which does not confirm
that a device has received or acknowledged the alert.

### Car rental tracking

Open **Cars** on your self-hosted instance. Select pickup and return locations
from the airport and city catalog, enter local dates and times, and provide the
driver's age, residence country, and years holding a licence. Choose either
provider or both. Account settings save each user's preferred car providers
separately from flight and hotel preferences.

From the CLI, `flight-finder cars preferences` shows the saved provider order,
effective defaults and preference revision. Use
`flight-finder cars preferences --providers autoeurope,discovercars --revision 0`
with the revision you just read, or `--reset --revision 0` to inherit both
providers. These settings affect new car searches, not existing trackers.
CLI search files may omit `sources` to use these preferences; an explicit
`sources` list takes precedence and is retained unchanged in the search receipt.
Single-user installations keep both defaults; each search can select its own
sources. Saving preferences requires a personal account.

DiscoverCars groups ages 30 through 65 into one search value. Its adapter accepts
35 as that provider value and rejects other ages in this range, as well as ages
above 80, rather than changing the requested age. Select Auto Europe for an
exact-age search in those cases. Each supplier's age and licence requirements
still apply; a provider selection does not guarantee an eligible offer.

Preference changes retain a recovery receipt before sending the request. After
a lost acknowledgement, use `cars retry <receipt>` with that receipt. A stale
revision displays current preferences without claiming the original request
succeeded. Review them before making a new change; never replace the revision
inside an old receipt.

The structured form works without AI. An optional natural-language request
produces a draft for review. Location suggestions still require a catalog
selection, and missing driver details remain empty until you supply them.
Reviewing a draft starts neither a provider search nor a tracker.

Providers run in headless Chromium. Results show how many visible offers were
checked, whether a limit was reached, and any provider failures. A search checks
up to eight offers per provider; it does not claim to find every available car.
An advertised price remains unverified when the provider does not supply enough
evidence to establish the requested rental and its charges. Such candidates
remain visible for inspection but cannot trigger price alerts.

For verified offers, inspect the rental total, payment timing, deposit, excess,
fuel and mileage policies, and driver requirements before tracking. Requested
extras must have supported pricing evidence; an unknown charge is not treated
as free. Deposits and excess are shown separately from the rental total.
Always confirm availability and final terms with the provider before booking.

DiscoverCars can select the requested seat categories and quantities and
additional drivers when the supplier exposes those controls. Its local-extra
controls may appear on the rental details page or on a separate step after
coverage. Both sequences retain the requested selections and reject unexpected
charges; the scraper stops before driver details or booking. Local-extra
prices and availability are supplier estimates. Results retain each selected
charge and show a combined estimate, which may exclude additional-driver
surcharges. You can review an available protection option and request a fresh
quote with the same extras. Adding protection does not make estimated extras
eligible for tracking or alerts.

AutoEurope's observed checkout does not expose selectable local extras. When
you request seats or additional drivers, its result identifies the unselected
extras and shows supplied supplier terms separately. Any advertised amount
excludes those extras and cannot qualify as the requested combined total.
Missing terms remain unknown. Base rentals and available protection products
are checked independently of this limitation.

Choose **best** mode to follow the cheapest qualifying offer across the selected
providers, or **contract** mode to follow the selected rental contract. Set a
target price, new-low alerts, and a check interval. The tracker records check
history and provider errors. Pause stops future checks and pending alerts;
messages already sent cannot be recalled.

**Refresh status** reads the current state. **Check saved rental prices** requests
a provider check. If its acknowledgement is lost, recover the saved request
instead of starting another one. Recovery uses the original request identity,
including after a page reload. Browser session storage must be available to save
mutation recovery identities safely.

Car search and tracking APIs require a self-hosted instance and its configured
authentication. The public website does not expose private rental histories.
See [API.md](API.md) for request formats, retry headers, and ownership rules.
The catalog's source attribution and downloadable data are available at
`/cars/location-data` on your instance.

### Prefer not to touch the terminal?

There is a **desktop app** (macOS, Windows, Linux) at [flight-finder.org/download](https://flight-finder.org/download). Open it and pick one of two modes:

- **Run it on this computer** -- it brings up the same Docker stack with one click (Docker required) and opens the app.
- **Connect to an instance** -- point it at a Flight Finder running on your VPS and it opens in its own window.

It is a thin launcher over the same installer described above; the source lives in `apps/desktop`.

### Reach it from a phone

Phones connect through the browser: open your instance URL and **Add to Home Screen** to install it as an app (it is a PWA). Visit **`/connect`** on your instance for a QR code and step-by-step iOS/Android instructions.

Admins also get an interactive reach guide in **Instance settings -> Reach it from other devices**: pick a method (Wi-Fi, Tailscale, Cloudflare, your own domain) and it walks the OS-specific steps, then takes the resulting URL.

Every option below is a terminal command, so a headless VPS can both run **and** expose Flight Finder over SSH with no GUI. Opening the URL on a phone needs an **https** one (service workers require a secure context); the LAN option is http and can be opened in the browser but not installed as an app. Pick one:

- **Same network** (http, quickest): find the machine's IP (`hostname -I | awk '{print $1}'` on Linux, `ipconfig getifaddr en0` on macOS) and open `http://<that-ip>:3003` on a phone on the same Wi-Fi.
- **Tailscale** (private https, no domain): install Tailscale on the VPS and your phone, then `tailscale serve 3003` for private https on your tailnet (or `tailscale funnel 3003` to expose it publicly).
- **Cloudflare tunnel** (public https): a throwaway URL with no account is `cloudflared tunnel --url http://localhost:3003` (prints a temporary `https://…trycloudflare.com`). For a **permanent** URL on a domain you've added to Cloudflare:
  ```bash
  cloudflared tunnel login
  cloudflared tunnel create flight-finder
  cloudflared tunnel route dns flight-finder flights.yourdomain.com
  cloudflared tunnel run --url http://localhost:3003 flight-finder
  ```
- **Domain + auto HTTPS** (permanent): point a domain at the server and put [Caddy](https://caddyfile.com) in front. A ready Caddyfile lives at the repo root; it reverse-proxies `localhost:3003` and provisions Let's Encrypt TLS automatically. Replace the site address with your domain.

The installer offers to start the Cloudflare quick tunnel for you at the end, and these same methods are walked step by step in **Instance settings -> Reach it from other devices** inside the app.

#### Portainer and Docker Compose behind a reverse proxy

Before signing in through a custom hostname or tunnel, configure its public
origin. An origin includes the scheme, hostname, and optional port, without a
path. Use the address in the browser, such as `https://flights.example.com`,
rather than the proxy's internal address, such as `http://web:3003`.

For a Portainer stack or a manually managed Compose installation, add `APP_URL`
to the existing web service's container environment:

```yaml
services:
  web:
    environment:
      APP_URL: https://flights.example.com
```

Merge this setting into your existing stack and preserve its other environment
variables and volumes. Defining a Portainer stack variable alone does not pass
it into the container; the service must reference it under `environment`.
Redeploy the web service so the new environment takes effect. With Compose:

```bash
docker compose up -d --no-deps --force-recreate web
```

This repairs the `This address is not configured for login` error when the
instance is still using the default `http://localhost:3003` origin. If the public
address uses a nonstandard port, include it, for example
`https://flights.example.com:8443`. Proxy headers alone do not authorize a login
origin.

A URL already saved in Instance settings or with `access origin` takes
precedence over `APP_URL`. Update that saved URL if setting `APP_URL` does not
change the permitted address. On an installation with the Flight Finder CLI,
run this from a terminal on the server:

```bash
flight-finder access origin https://flights.example.com
```

For a manually managed stack without the host CLI, run the same command in the
web container:

```bash
docker compose exec web node /app/packages/cli/dist/index.js access origin https://flights.example.com
```

The login origin is the saved URL, then `APP_URL`, then `http://localhost:3003`.
The saved URL or `APP_URL` also supplies QR codes and notification links. Alerts
omit links when neither is configured. Temporary tunnel URLs need reconfiguration
when they change. Changing the hostname changes the passkey relying party;
register passkeys again at the new hostname.

The installer configures local aliases and the detected LAN IPv4 address for its
selected port. A localhost-only desktop binding excludes LAN access. To restrict
or extend the aliases, set `SIDEDOOR_PASSWORD_ORIGINS` to a JSON array of exact
origins in the installed configuration and recreate the web container. An explicit
list replaces the detected aliases; `[]` permits only the canonical origin.
Rerunning the installer preserves saved ports and explicit origin settings.

Multiple people connect to one instance with multi user mode (see the Multi user mode section below). Everyone enters with the same app password or a saved passkey, then chooses a profile. Trackers, avatars, and light or dark theme remain personal to each profile.

## Why Flight Finder?

Airlines change flight prices hundreds of times a day. They use dynamic pricing to maximize what you pay. **No one shows you the price trend because the companies with the data profit from hiding it.**

<details>
<summary>The longer version</summary>

1. **Aggregators want you inside their app.** Google Flights and Hopper track price history internally but lock it behind your account.
2. **"Buy or Wait" is more profitable than transparency.** A black-box prediction keeps you dependent on their platform.
3. **Airlines don't want price transparency.** If you can see that a route dips 3 weeks before departure, that undermines dynamic pricing.

Flight Finder exists because the data is useful to *you* -- just not to the companies that have it.
</details>

### What you get

- **Natural language search** -- `"NYC to Paris around June 15 +/- 3 days"`
- **Price evolution charts** -- see how fares move over days and weeks
- **Shareable links** -- send `/q/abc123` to anyone, no login required, kept out of search results
- **Direct booking links** -- click any data point to go straight to the airline
- **Airline comparison** -- see which carriers are cheapening vs. getting expensive
- **VPN price comparison** -- test the myth: do prices change when you browse from different countries?
- **Self-hosted** -- your searches stay private, your data stays on your machine
- **Agent-friendly API** -- hook Claude Code, Codex, or any agent into your instance

## VPN Price Comparison

Flight Finder can compare the same search across countries. Choose a provider in **Settings**.

- **ExpressVPN** uses your activation code and the ExpressVPN container. It works independently of Tailscale.
- **Mullvad** uses the [Mullvad add-on for Tailscale](https://tailscale.com/docs/features/exit-nodes/mullvad-exit-nodes). Start the [Mullvad services](docker-compose.mullvad.yml), enroll the dedicated device in your own Tailscale network and grant it access to the add-on.

NordVPN is unavailable. There is no release date yet.

### How it works

1. The selected provider runs alongside Flight Finder
2. For each scrape run, Flight Finder routes Playwright through the VPN's SOCKS5 proxy
3. All browser signals align to the target country (see full list below)
4. Your local (no VPN) price is always captured as a baseline
5. The chart shows a per-country comparison view

### Anti-detection: what Flight Finder does beyond switching your IP

Changing your IP is not enough. Websites detect mismatches between your IP and browser signals. Flight Finder aligns everything to match the target country:

| Signal | What Flight Finder does |
|--------|-------------------|
| **IP address** | Routed through VPN exit node via SOCKS5 proxy |
| **Timezone** | `timezoneId` set to match the country (e.g. `Europe/Berlin` for DE) |
| **Language** | `Accept-Language` header and `navigator.languages` aligned to locale |
| **Geolocation** | Geolocation API returns capital city coordinates |
| **Google hint** | `gl=` country parameter set on Google Flights URL |
| **WebRTC** | ICE candidates blocked -- real IP never exposed via `RTCPeerConnection` |
| **DNS** | Queries forced through the SOCKS5 proxy (`--host-resolver-rules`) |
| **Canvas fingerprint** | Subtle pixel noise injected per session to randomize `toDataURL` hash |
| **WebGL fingerprint** | Unmasked renderer/vendor strings spoofed via `WEBGL_debug_renderer_info` |
| **AudioContext** | Micro-noise added to `getFloatFrequencyData` output |
| **Screen dimensions** | `screen.width/height`, `outerWidth/Height`, `availWidth/Height` matched to viewport |
| **Exit verification** | After connecting, exit IP is geolocated to verify the country matches |

### ExpressVPN setup

1. Run the [installer](https://flight-finder.org/install.sh) in a terminal and choose **Set up ExpressVPN**. Paste your [activation code](https://www.expressvpn.com/setup) at the hidden prompt. Unattended installations skip this step.
2. In **Settings**, select **ExpressVPN**, choose countries and save your VPN preferences. **VPN ready** means the controller and proxy responded. **Connected** means the controller also reported an active tunnel. A comparison verifies the exit country separately.
3. Enable **Compare prices from different countries** on a tracker. The chart lets you compare each country with your local baseline.

Use one VPN provider at a time. ExpressVPN needs a subscription. Tailscale is only needed for Mullvad.

<details>
<summary>Container, upgrades and activation codes</summary>

The installer pins the [community image](https://github.com/Misioslav/expressvpn#readme) for the container engine. AMD64 is supported. ARM64 is experimental and requires a separate confirmation. Only the VPN container receives the activation code and extra permissions. It uses `NET_ADMIN` and `/dev/net/tun` for the tunnel and `SYS_PTRACE` to inspect its own processes. Keep its [process namespace](https://docs.docker.com/reference/cli/docker/container/run/#pid) separate from the host and other containers.

The web app reaches the control API and SOCKS5 proxy on a private Docker network. Neither port is published. Only comparison browsers use the proxy.

For an original installer setup, run the current installer interactively and approve moving the code. It checks the old overlay before replacing it. Custom overlays require manual review. The web updater stops before changing an incompatible setup. The [standalone Compose overlay](docker-compose.vpn.yml) targets AMD64.

The installer keeps the code in `~/.flight-finder/.env.expressvpn` as a single `CODE` entry with mode `0600`. To replace it, edit that file on the host and run `flight-finder start`. This also briefly restarts the web app. Keep this file and the control key private. Never post resolved Compose settings.

Existing encrypted codes stay in the database. **Change** and **Cancel** are available on older installations that still manage a saved code in Settings. Updating that copy does not reconfigure a running container.

</details>

<details>
<summary>Supported countries</summary>

US, GB, DE, FR, ES, IT, NL, IE, JP, KR, IN, AU, CA, MX, BR, AR, CO, TH, SG, HK

Each country profile aligns: locale, timezone, Accept-Language header, and geolocation to match the VPN exit point. Currency stays user-controlled (independent from VPN country).
</details>

## Requirements

- [Node.js](https://nodejs.org/) >= 22 (for local development; not needed for the Docker install path)
- [Docker Desktop](https://docs.docker.com/get-docker/)
- One of:
  - [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (free with Claude Pro/Max)
  - [Codex](https://github.com/openai/codex) (free with ChatGPT Pro)
  - An API key from Anthropic, OpenAI, or Google
  - [Ollama](https://ollama.com), [llama.cpp](https://github.com/ggml-org/llama.cpp), or [vLLM](https://docs.vllm.ai)

<details>
<summary>LLM Providers</summary>

Flight Finder needs an LLM for two things: parsing natural language queries and extracting price data from Google Flights pages.

| Provider | Auth | Cost | Notes |
|----------|------|------|-------|
| **Claude Code** | Auto-detected (host `~/.claude`) | Free (Pro/Max plan) | Subscription CLI |
| **Codex CLI** | Auto-detected (host `~/.codex`) | Free (ChatGPT Pro) | Subscription CLI |
| **Anthropic** | Saved encrypted in setup or Settings | Pay-per-token | Claude Haiku 4.5 (default) |
| **OpenAI** | Saved encrypted in setup or Settings | Pay-per-token | GPT-4.1 Mini |
| **Google** | Saved encrypted in setup or Settings | Pay-per-token | Gemini 2.5 Flash |
| **Ollama** | None (local) | Free | Select in admin UI |
| **llama.cpp** | None (local) | Free | Select in admin UI |
| **vLLM** | None (local) | Free | GPU-accelerated (port 8000) |
| **OpenAI + custom URL** | Endpoint and credential saved in Settings | Varies | OpenRouter or any OpenAI-compatible endpoint |

**Three ways to use Flight Finder:**

- **Subscription users** (Claude Pro/Max, ChatGPT Pro, Antigravity): run `claude`, `codex`, or `agy` on the host through Sidedoor's Host CLI Bridge (`SIDEDOOR_CLI_BRIDGE_SOCKET` / `SIDEDOOR_CLI_BRIDGE_URL` + `SIDEDOOR_CLI_BRIDGE_TOKEN`), or directly when running outside Docker.
- **API key users**: paste a key in setup or Settings. Sidedoor stores it encrypted.
- **Local model users**: select Ollama, llama.cpp, or vLLM in the admin UI and save the endpoint and model.

**Managing subscription CLIs:** Setup, Settings, and Admin show the host CLI
version and let you recheck availability without replacing saved choices. Codex
and Antigravity (`agy`) model catalogs come live from the signed-in host account.
"Use CLI configuration" preserves host settings; "Model default" uses the selected
model's reported effort. Testing a selection uses the account allowance without
saving settings or creating trackers. Ready CLIs appear first in the provider list;
project defaults are unchanged.

CLI binaries and OAuth sessions stay on the host behind Sidedoor's Host CLI Bridge
rather than being pinned or installed inside Docker containers. Update `claude`,
`codex`, or `agy` directly on the host whenever you want, then click Recheck CLI.

**Picking a local model (Ollama, llama.cpp, vLLM):**

The parse step needs a model that follows strict JSON instructions. Tiny models tend to ramble or refuse. Stick with current generation families that have reliable structured output. Qwen3 / Qwen3.5 currently have the most stable tool calling and JSON behaviour in the small model class; Gemma 3n / Gemma 4 are strong alternatives with native function calling on the laptop tier.

* **CPU only, tight RAM**: `qwen3:0.6b` (523MB) or `qwen3.5:0.8b` (1.0GB). JSON mode is forced server side, so even these can produce parseable output.
* **CPU only, typical desktop**: `qwen3:1.7b` (1.4GB) or `qwen3:4b` (2.5GB, sweet spot if you have the RAM).
* **CPU or GPU edge (5 to 8GB)**: `gemma3n:e2b` (5.6GB, 32K context) or `gemma4:e2b` (7.2GB, 128K context, newer).
* **GPU (8GB+ VRAM)**: `qwen3.5:9b` (6.6GB, best JSON quality and speed balance), `qwen3:8b` (5.2GB), or `gemma4:e4b` (9.6GB, native function calling).

Avoid models under 1B (TinyLlama, etc.) and older generations (Llama 3.x, Qwen 2.5). They tend to ramble even with JSON mode forcing valid syntax, because the field values still need to be semantically correct. For slow CPUs, bump `EXTRACT_TIMEOUT_MS` in `.env` if larger models keep timing out (default 90000).
</details>

## How It Works

```mermaid
flowchart TD
    U["You type:<br/>SFO to Tokyo sometime in July, +/- 5 days"]
    U --> P["LLM parser<br/>(Claude / GPT / local)"]
    P -->|"origin, destination, date range, flexibility"| N["Playwright<br/>(headless Chromium)"]
    N -->|"navigates Google Flights, captures the page"| X["LLM extractor<br/>(configurable provider)"]
    X -->|"structured prices + booking links"| DB[("PostgreSQL + Prisma<br/>price snapshots over time")]
    DB --> C["Plotly.js chart at /q/id<br/>a shareable public URL"]
    CRON["Cron, every 3h"] -.->|"re-scrapes every active query"| N
```

The built-in cron runs on a configurable interval (default: every 3h). Each run captures prices across all active queries and the chart pages update automatically.

## Scraping Constraints

Flight Finder walks an ordered chain of price sources per query. The chain is admin allowlisted and per user orderable. Each source has different reliability:

| Source           | Default | Reliability     | Notes |
|------------------|---------|-----------------|-------|
| Google Flights   | on      | High            | Three URL rotation + stealth context. Rate limit kicks in around 30 sustained requests per IP. |
| Airline direct   | on      | High when supported | URL templates in `airline-urls.ts`. Falls through to the next source when an airline returns a stub page. |
| Skyscanner       | off     | **Experimental** (40 to 70 percent in burst, drops under sustained load) | Cloudflare interstitials + bot detection. v1 is best effort. |
| Kayak            | off     | **Experimental** (similar to Skyscanner) | PerimeterX bot detection. v1 is best effort. |

Skyscanner and Kayak are off by default. Admin enables them in `/admin/config`; users then order them in `/account/settings`. When a source returns no flights the next source in the chain runs; an `all_filtered_out` result (real flights existed but query filters excluded them) short circuits the chain because changing sources cannot help.

If one airline check succeeds while another fails, the scrape retains the
successful fares and reports a partial result with the affected date, airline
and failure category. It does not infer unavailable flights for that partially
checked date. Fully checked dates keep the existing disappearance detection.
Failed and unsampled dates retain their earlier observations. Check the booking
provider to confirm live availability.

For Skyscanner and Kayak to be production grade you would need residential proxies or paid CAPTCHA solving, neither of which Flight Finder ships. If those sources fail consistently for your route, leave them off.

## Managing Flight Finder

### Updating an installed instance

Run `flight-finder update` on the machine hosting the installation. The updater
requires Python 3 and a Compose provider that supports JSON configuration output
and `--no-env-resolution`. Unsupported providers stop before changing services.

For installations using the historical updater, run the command twice for this
upgrade. The first invocation downloads the new CLI but continues executing its
old shell function. The second invocation runs the configuration migration.
Subsequent updates refresh and execute the updater within one invocation.

When no origin policy exists, the migration adds local login addresses using
the actual published port. All-interface installations also include the detected
LAN IPv4 address. Loopback-only desktop installations exclude LAN addresses.
Explicit `APP_URL`, `SIDEDOOR_PASSWORD_ORIGINS` (including `[]`), and a canonical
URL saved with `access origin` remain unchanged. Custom hostnames and tunnel URLs
still need an explicit public origin. Use `APP_URL` in the container environment
for Docker/Portainer, or `flight-finder access origin https://your-hostname` to
update the saved URL. The saved URL takes precedence over `APP_URL`.

The updater preserves existing configuration bytes and keeps a private
`.env.before-update-*` backup when it adds origins. It checks health and the
configured backend login policy before reporting success. External DNS, TLS,
and proxy routing need separate verification. Missing owner setup is reported
as an error with the local setup command.

Failed pulls leave the running web service alone. Failures during database
preparation or web recreation can interrupt service. Inspect `flight-finder logs`,
fix the reported failure, then retry the update. Configuration backups do not
roll back database migrations; check schema compatibility before reverting an image.
An interrupted or timed-out updater retains its lock because a container operation
may still be running. Inspect the runtime and stop that operation before removing
the empty lock directory identified in the error and retrying.

```
Usage: flight-finder [command]

Commands:
  (none)       Start Flight Finder (Ctrl+C to stop)
  search ".."  Search and track a flight from the terminal
  start        Start in background
  stop         Stop -- pauses all price tracking until you start again
  logs         View live logs
  status       Check if running
  update       Pull latest version and restart
  version      Show version and commit
  uninstall    Remove Flight Finder and all data
  help         Show this help

Shared access (self hosted):
  access setup                           Create the first Admin and shared password
  access reset                           Replace the shared password locally
  access list                            List Sidedoor principals
  access device <principalId> [name]     Create a scoped API device token
  access agent <principalId> [name]      Issue a flight reader and preview credential
  access approver <principalId> [name]   Issue a credential to confirm or cancel previews
  access agents                          List flight device IDs and expiry dates
  access revoke-agent <deviceId>         Revoke one flight device
```

<details>
<summary id="headless-cli">Headless CLI</summary>

Run Flight Finder entirely in the terminal:

```bash
flight-finder --headless                              # Interactive search wizard
flight-finder --headless --backend claude-code        # Use Claude Code as AI backend
flight-finder --headless --backend codex              # Use Codex as AI backend
flight-finder --headless --list                       # Show all tracked queries
flight-finder --headless --view <id>                  # Live price chart (auto-refreshes every 30s)
flight-finder --headless --view <id> --tmux           # Split grouped routes into tmux panes
```

Without `--headless`, `--view` opens the chart in your browser and `--list` opens the admin dashboard.

Flight parsing is synchronous by default. Background mode is opt-in:

```bash
flight-finder --headless --parse-mode async
flight-finder parse "JFK to LAX Friday" --mode async --json
flight-finder parse "JFK to LAX Friday" --mode async --server https://flights.example.com --json
```

`parse` returns the existing parsed route and clarification fields. It does not
create a tracker. Local background mode needs the database, initialized access
and an owner; it can run without the web process. The local operator uses the
canonical owner profile, or the authenticated profile selected by
`FLIGHT_FINDER_SESSION`. Its worker claims only its own job and stops when the
command finishes. Other workers can claim the same job first; the command then
polls its private status.

Server mode uses the existing `FLIGHT_FINDER_SESSION` cookie or
`FLIGHT_FINDER_TOKEN` device credential, sends the server's exact origin and
rejects redirects. A device credential admits the request without selecting a
profile; those jobs use the returned anonymous capability. Server parsing
requires no local database or provider configuration. Ctrl+C cancels an
acknowledged job and waits for local execution to settle. An uncertain
cancellation is reported explicitly. No worker survives a normal command exit.
The interactive wizard's later preview and tracking still run locally.

The installed `parse` command launches the packaged CLI in a one-off Compose
container, with no web-health prerequisite or automatic service start. The
existing `search` command retains its synchronous parsing behavior. See the
[background API contract](API.md#optional-background-parsing) for retention,
capacity and interrupted-worker recovery.

### Hotel tracking

Hotel tracking is available on self-hosted servers, independently of flights.
The terminal client uses the same account-scoped hotel API as the web app:

```bash
flight-finder hotels search --query "London, October 15–18 2027, two adults, refundable, GBP" --wait --json
flight-finder hotels track <searchId> <offerId> --mode best --target 800
flight-finder hotels browse
flight-finder hotels history <id> --json
flight-finder hotels alerts <id> --target 750 --no-approximate
flight-finder hotels pause <id>
```

Use `--server <url>` or `FLIGHT_FINDER_URL` to select your server. For an
authenticated instance, supply your `ft-session` cookie value through
`FLIGHT_FINDER_SESSION` in the process environment. Private instances also
accept a Sidedoor device token through `FLIGHT_FINDER_TOKEN`. Create one locally
with `flight-finder access device <principalId> [name]`. Credentials go only to
the selected server; redirects are rejected. Hotel commands never change the flight
backend or model configuration. `hotels --help` lists search polling,
cancellation, resume, refresh, delete, and other commands. Structured searches
use `hotels search --file search.json --wait`; see [API.md](API.md) for the full
search format, including multiple rooms, children, flexible dates, and filters.
Hotel searches with `--wait` allow up to 120 minutes by default. Use
`--timeout <minutes>` to change this hotel-only limit; expiration or Ctrl-C
cancels the server search. Flexible dates can take longer because each stay
requires separate provider visits.

#### Hotel results map

Open the map beside your web search results to compare hotel locations. Pins
show complete-stay prices for the selected dates, currency and room allocation.
Select a pin or its keyboard-accessible hotel button to compare room offers.
Hotels at identical coordinates share a counted pin with a hotel chooser;
their offers and tracking actions remain separate.
Moving the map does not start another search. Hotels without verified property
coordinates stay in the list; the app does not geocode addresses or infer
neighborhood boundaries.

Maps load only when opened. OpenFreeMap is the default tile provider. Your
browser sends the provider its IP address and requested map area, without
account details, stay dates, prices, cookies or referrers. Map failures leave
the offer list and tracking controls available.

Save a preferred map style or disable maps from the map preferences panel.
Signed-in users can also change these preferences in Account Settings. Solo
instances store personal preferences in the current browser, separately from
account preferences. Saving a preference does not activate the map.

Administrators can choose a custom provider in Settings → Hotel map provider.
Supply a public HTTPS MapLibre style JSON URL, every resource origin used by
its tiles, sprites and fonts, and the provider's privacy and attribution links.
Same-origin self-hosted resources must live under `/maps/`, for example behind
a reverse proxy. The browser must be able to fetch them without authentication.
Do not enter secret API keys. Map requests reject redirects and origins outside
the allowlist. Custom styles use vector or raster tile sources; imported styles
and embedded GeoJSON, image or video sources are rejected. Saving configuration
does not contact the provider. A stricter deployment CSP must allow the chosen
resource origins in `connect-src`; map workers remain same-origin.

Run `npm run db:push` during deployment to add the separate map configuration
table and account preference fields. Existing flight configuration and hotel
tracker matching stay unchanged.

For local verification, run `npm run ci`. Against a disposable localhost
`hotel_map_test` database with the schema applied, run
`HOTEL_MAP_INTEGRATION_TESTS=1 npm exec --workspace=@flight-finder/web -- vitest run src/lib/hotels/map.integration.test.ts`.
This checks real authorization, stale saves, account isolation and preservation
of flight configuration. Supply the test database connection through your secret
manager; do not point these tests at an instance with real users.

For the browser check, finish setup with a test owner on a fresh local instance.
Use the same `DATABASE_URL` for `hotel_map_test` and the same `APP_URL` in the
server and test shells. Both URLs need explicit ports. Set `CRON_ENABLED=false`
in both. In the test shell, set `TEST_ACCESS_NAME` and `TEST_ACCESS_PASSWORD`
to the disposable owner’s name and household password, then run
`HOTEL_MAP_BROWSER_URL="$APP_URL" node scripts/hotel-map-browser-test.mjs`.
The browser suite uses fixed offers and real OpenFreeMap and VersaTiles tiles, applies the
production CSP, and writes desktop/mobile screenshots to
`/tmp/flight-finder-hotel-map-browser`. It also checks unavailable maps, missing
coordinates, custom providers, forbidden resources and redirects. Custom-provider
checks temporarily change the local map configuration and restore it afterward.

### Car commands

Car commands use the account-scoped HTTP API and leave flight configuration
unchanged. They accept the same server and credential environment variables as
hotel commands. Start with catalog locations and a reviewed search file:

```bash
flight-finder cars locations "London Heathrow" --json
flight-finder cars parse "A London rental for next weekend" --json
flight-finder cars search --file rental.json --wait --json
flight-finder cars protection <searchId> <offerId> --json
flight-finder cars protect <searchId> <offerId> <choiceId> --review <choiceReview> --wait
flight-finder cars track <searchId> <offerId> --mode best --target 300 --currency GBP
flight-finder cars browse
flight-finder cars view <id> --json
flight-finder cars alerts <id> --revision 7 --target 280 --currency GBP
flight-finder cars refresh <id> --revision 8
flight-finder cars retry /app/data/car-receipts/<requestId>.json --json
```

`parse` produces a draft for review. It does not select a catalog location or
start a search. Use the public search shape in [API.md](API.md), with catalog
`id` and `version` values from `locations`. Input files and stdin (`--file -`)
are limited to 64 KiB. Amounts use decimal major units with an explicit currency;
the client converts them to exact integer minor units.

`protection` prints the selected rental's full price evidence and observed
protection options, including terms, policy links, observation time and extra
price. Review a choice before passing its `review` value to `protect`. That
command checks the same base rental with the chosen product and a fresh total;
it does not reserve a car or purchase coverage. The observed extra is never
presented as a verified combined price.

After the protected search finishes, run `protection` with its new search ID
and an offer ID. Review the fresh terms, full total, payment timing, deposit
and requirements. Pass its `trackingReview` value to
`cars track <searchId> <offerId> --review-protection <trackingReview>`.
Reviews apply to the exact server, account and displayed content. Changed
terms or prices require another review. Base rentals need no protection flag.
Closed or ineligible results remain inspectable but cannot start new tracking.
After a lost acknowledgement, use the saved receipt with `retry`; recovery
does not require a new review or an unexpired original quote.

`browse` opens a keyboard-driven tracker list with paged results and price
evidence. Enter opens history; arrow keys scroll, and `r` reloads server state.
Press `l` in a tracker to review pickup and return search locations, local dates,
and timezones. Arrow keys scroll the location view; Escape returns to history.
In a tracker, `p` pauses or resumes, `c` checks prices, and `x` deletes it.
Each change shows the account, target, and saved revision and requires typing
`yes`. Escape dismisses the confirmation without sending anything.

Press `t` to select a recovery receipt by path or by its displayed number.
Review the saved request, then confirm to replay it unchanged. An uncertain
refresh still allows pause or delete, while another refresh requires recovery
first. Uncertain edits block conflicting changes until their receipts are
recovered. If recovery reports a stale revision, reload and review the current
settings before confirming a new change. The earlier outcome remains unproven.
Account changes hide private data. Exiting stops local requests and prints the
retained receipt paths; server work continues. Use `list` and `view` with
`--json` when an interactive terminal is unavailable.

Before changing tracking state, the CLI prints a private recovery receipt path.
After a timeout or lost response, use `cars retry <receipt>` with the
original server and account. Repeating `search`, `protect`, `track`, or `refresh` starts a
new request. Receipts contain request data, never cookies or access tokens.
The installed CLI stores them under `/app/data/car-receipts` and refuses
mutations if that persistent volume is missing. Direct Node CLI use defaults
to `~/.flight-finder-car-receipts`; `--receipt-dir` selects another private
directory whose parent already exists.

Use the revision returned by `view` for changes to existing trackers. A stale
revision reports the current state when it can be read, without claiming that
an earlier request succeeded. A 404 means access is unavailable; it does not
prove deletion. A 410 means the original resource was removed and its receipt
cannot create a replacement. Receipts remain available after successful replay.

`--wait` polls for up to 120 minutes. Ctrl-C or timeout stops local polling and
leaves the server search running. Use `cars results <searchId>` to return to it,
or `cars cancel <searchId>` to cancel it explicitly. `cars --help` lists paging,
pause/resume, deletion, renaming, and administrator reassignment commands.

**Features:**
- Natural language search, same as the web
- Braille chart with per-airline colored trend lines
- Live refresh with countdown bar
- Multi-destination ("Frankfurt to Bogota or Medellin")
- tmux integration for grouped routes
- Backend selection: `--backend claude-code|codex|anthropic|openai|google|ollama|llamacpp|vllm`

<img src="packages/cli/demo/flight-finder-demo.gif" alt="Flight Finder CLI" width="100%">
</details>

<details>
<summary>Configuration</summary>

Deployment settings are in `~/.flight-finder/.env` (generated by the installer). AI settings live in Sidedoor and are managed in the browser:

| Variable | Default | Description |
|----------|---------|-------------|
| `POSTGRES_PASSWORD` | `postgres` | Database password |
| `CRON_ENABLED` | `true` | Enable built-in scrape scheduler |
| `CRON_INTERVAL_HOURS` | `3` | Hours between scrape runs |
| `HOST_PORT` | `3003` | Host port for Flight Finder |
| `EXPRESSVPN_CODE` | -- | Installer file reference for older launchers. The activation code stays with the container. |
| `EXPRESSVPN_CONTROL_KEY` | -- | Random 32-byte hex key shared by the web app and the ExpressVPN control API |
</details>

<details>
<summary>One password, separate profiles</summary>

Sidedoor owns app admission, the shared password, passkeys,
sessions, and API device tokens. Flight Finder's
`User` rows contain product preferences only.

Run `flight-finder access setup` locally to create the first Admin profile and
shared password before opening the app. After
entering it, a visitor can save a passkey with Apple Passwords or another
WebAuthn manager before choosing a profile. A saved passkey opens the picker
on later visits. The entry screen shows only Password and Continue. Admin can
revoke passkeys in App access at `/access/security`.

Anyone admitted to the app can select the first Admin profile and manage
settings. Selecting another profile removes Admin access. Admin manages member
profiles at `/admin/users`. Members have separate trackers and preferences and
need no second password. `/account` and `/account/settings` use the selected
profile.

If the shared password is lost, reset it locally on the server:

```bash
flight-finder access reset
```

The command asks for a new password without echoing it. Reset revokes existing
sessions and passkeys. Enroll a new passkey after entering the app.

</details>

<details>
<summary>Why self-host instead of using flight-finder.org?</summary>

- **It can't work any other way.** A centralized service scraping Google Flights gets IP-banned within days. Thousands of self-hosted instances, each making a few quiet requests from different IPs, is the only architecture that survives.
- **Your searches stay private.** No one sees what routes you're watching.
- **You control the scrape frequency.** Default is every 3 hours. Want every hour? Change one setting.
- **Free with Claude Code, Codex, or a local model.**
- **Your data, your database.** Price history lives in your own Postgres.
</details>

<details>
<summary>Community Data</summary>

Flight Finder is fully decentralized. You run everything on your own machine.

**Why share?** The price trail gets richer the more instances pool their history. When you opt in, your anonymized data points join a shared fare dataset everyone can explore, and you get community prices back on routes you have not scraped yourself. It is genuinely opt-in, reversible any time, and never touches anything personal.

**flight-finder.org** aggregates anonymized price data that self-hosted instances **opt in** to share.

**What gets shared (opt-in only):** route, travel date, price, currency, airline, stops, cabin class, scrape timestamp.

**What is never shared:** your queries, search history, preferences, API keys, IP address, or identity.

Turn on **Community Data Sharing** in Settings (or during setup) to contribute. If you run a shared hub that other instances contribute to, enable **Accept community registrations** in the same panel (off by default; rate limited and globally capped). Explore community data at [flight-finder.org/explore](https://flight-finder.org/explore).
</details>

<details>
<summary>Agent & CLI Integration</summary>

Your local instance exposes a REST API. See [`API.md`](API.md) for the full reference.

```bash
# Parse a natural language query
curl -s -X POST http://localhost:3003/api/parse \
  -H "Content-Type: application/json" \
  -d '{"query": "NYC to Paris around June 15 +/- 3 days"}' | jq .

# Create a tracked query
curl -s -X POST http://localhost:3003/api/queries \
  -H "Content-Type: application/json" \
  -d '{ ... }' | jq .

# Trigger an immediate scrape
curl -s http://localhost:3003/api/cron/scrape \
  -H "Authorization: Bearer $CRON_SECRET" | jq .

# Get price data
curl -s http://localhost:3003/api/queries/{id}/prices | jq .
```
</details>

<details>
<summary>Settings</summary>

Owner access is required at `/admin`:

- **Manage queries** -- pause, resume, delete, adjust scrape frequency
- **Configure LLM** -- choose extraction provider and model
- **Monitor costs** -- see LLM API usage per scrape run
- **View fetch history** -- success/failure status, errors, snapshot counts
- **VPN setup** lets you select ExpressVPN or Mullvad via Tailscale and choose default countries.
</details>

## Development

Requires Node.js >= 22.

Shared scripts read configuration from the caller's environment. Supply
`DATABASE_URL`, optional `REDIS_URL`, and any credentials needed for the command
through your shell, container, or secret manager. No Infisical or Doppler account
is required. If you use a secret manager, wrap the npm command externally with
your own project configuration. Do not commit credentials.

```bash
npm install
docker compose up -d db redis
npm run db:push
npm run db:generate
npm run cli -- access initialize
npm run cli -- access setup
npm run dev
```

### Shared backend initialization

Flight Finder uses Sidedoor for access and provider credentials. Initialize it
before the first start, with every process that writes to the database stopped.

For a Compose installation, after stopping external writers:

```bash
docker compose stop web
docker compose up -d --no-recreate db redis
docker compose run --rm --no-deps -e SIDEDOOR_PREPARE_ONLY=true web
docker compose up -d
```

Preparation applies the schema and creates Sidedoor access and provider state. On
a fresh install run `npm run cli -- access setup` locally before starting the web
app. Repeating initialization preserves stored passwords, passkeys,
sessions, provider credentials, and policy.

<details>
<summary>Tech Stack</summary>

| Layer | Technology |
|-------|------------|
| Frontend | Next.js 15 (App Router), TypeScript, CSS Modules |
| Database | PostgreSQL 16 + Prisma ORM |
| Cache | Redis 7 (optional) |
| Browser | Playwright (headless Chromium) |
| LLM | Anthropic, OpenAI, Google, Claude Code, Codex, Ollama, llama.cpp, or vLLM |
| Charts | Plotly.js (interactive) |
| Cron | Built-in (node-cron) or external trigger |
| VPN | ExpressVPN or Mullvad via Tailscale |
</details>

### Image verification and staging

CI builds and stages images on disposable GitHub-hosted runners. The integration
job verifies the exact image ID and commit, then runs API and browser checks.
Installer smoke tests run separately on a disposable runner. CI does not SSH to
the production host or prune its Docker caches.

The Docker workflow resolves one full commit SHA before building both CPU
architectures. Deploy by registry digest, not by `latest` or a mutable SHA tag:

```bash
# After CI and the Docker publication workflow succeed for the selected SHA:
docker buildx imagetools inspect ghcr.io/affromero/flight-finder:<full-SHA>
docker pull ghcr.io/affromero/flight-finder@sha256:<manifest-digest>
```

Images carry an `org.opencontainers.image.revision` label. Verify that label
against the intended full commit SHA and verify `/api/version` after starting
the image. A registry digest identifies the exact published artifact; a local
image ID identifies the exact artifact used by staging. Deployment credentials,
host configuration and personal deployment tooling are not part of this workflow.

For local staging, explicitly opt into a disposable Docker daemon:

```bash
FLIGHT_FINDER_DISPOSABLE_DOCKER=1 bash scripts/staging-test.sh \
  sha256:<local-image-id> <full-SHA>
python3 -m unittest discover -s scripts -p 'test_deploy*.py' -v
```

## Contributing

Pull requests welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

<details>
<summary>Why Playwright + LLM Instead of Google's Internal API?</summary>

Google Flights has an undocumented internal API that returns structured JSON without a browser. The [`fli`](https://github.com/punitarani/fli) project reverse-engineers it. We investigated and decided against it.

**What the direct API gives you:** sub-second searches, no browser, no LLM cost.

**What it costs you:**

|  | Flight Finder | [fli](https://github.com/punitarani/fli) |
|---|---|---|
| Approach | Playwright + LLM extraction | Reverse-engineered internal API |
| Speed | 3-10s per search | Sub-second |
| Booking links | Yes | No |
| Currency control | Yes (`&curr=`, `&gl=` params) | No |
| Fare class / cabin | Yes | No |
| Seats remaining | Yes | No |
| VPN comparison | Yes (Docker sidecar) | No |
| Price tracking | Built-in (cron + Postgres) | Manual |
| Shareable charts | Yes (`/q/[id]`) | No |

Both approaches share the same risk: Google can break either one at any time. We'd rather depend on the stable, public-facing UI than on undocumented internal array positions.

**Use Flight Finder if** you want to track prices over time, see trends, get booking links, and share charts.

**Use [fli](https://github.com/punitarani/fli) if** you want instant programmatic lookups from scripts.
</details>

## Related Projects

| Project | Description |
|---------|-------------|
| [**fli**](https://github.com/punitarani/fli) | Google Flights API reverse-engineering (Python) |
| [**jetlog**](https://github.com/pbogre/jetlog) | Self-hosted personal flight journal with world map and stats |
| [**PriceToken**](https://github.com/affromero/pricetoken) | Real-time LLM pricing API, npm/PyPI packages, and live dashboard |
| [**gitpane**](https://github.com/affromero/gitpane) | Multi-repo Git workspace dashboard for the terminal |
| [**kin3o**](https://github.com/affromero/kin3o) | AI-powered Lottie animation generator CLI |

<details>
<summary>Disclaimer & Legal</summary>

**Flight Finder is an informational tool only.** Flight prices shown are scraped from third-party sources and may be inaccurate, outdated, or incomplete. Airlines change prices based on demand, search history, seat availability, and other factors. **Do not make purchasing decisions based solely on Flight Finder data.** Always verify prices directly with the airline before buying.

Flight Finder is a personal tool that scrapes publicly available flight pricing data. In the US, scraping publicly accessible websites does not violate the [Computer Fraud and Abuse Act](https://en.wikipedia.org/wiki/Computer_Fraud_and_Abuse_Act) ([*hiQ Labs v. LinkedIn*, 9th Cir. 2022](https://en.wikipedia.org/wiki/HiQ_Labs_v._LinkedIn)). Flight Finder does not circumvent any login, paywall, or technical access control.

**Users are solely responsible for complying with the terms of service of any website they interact with through Flight Finder.** This project is not affiliated with Google, any airline, or any travel booking platform.

This software is provided as-is for personal and educational use.
</details>

## License

MIT

## Dead-code checks

The `Dead code` workflow runs on pull requests, main-branch pushes, and weekly.
It uses the pinned [shared maintenance action](https://github.com/affromero/repo-maintenance)
to reject new findings, stale reviewed exceptions, and scanner failures. Reports
are attached to each workflow run. Dependabot updates the shared action and Knip.

Keep runtime entry points in `knip.json`. Any retained finding in
`.maintenance-exceptions.json` needs an exact identity and a review reason.
