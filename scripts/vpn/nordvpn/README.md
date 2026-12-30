# Local NordVPN experiment

This exercise runs against two loopback services. It leaves the web app, CLI and provider list unchanged. It needs no VPN account or Tailscale setup. Use only the generated test key.

Run from the repository root after `npm ci`.

```sh
npx playwright install --only-shell chromium
node --import tsx --test --test-timeout 15000 scripts/vpn/nordvpn/provider.test.ts
./node_modules/.bin/tsc --noEmit --target ES2022 --module esnext --moduleResolution bundler --types node --strict --noUncheckedIndexedAccess --skipLibCheck --allowImportingTsExtensions --ignoreConfig scripts/vpn/nordvpn/*.ts
```

`NordVpnLab` follows the provider interface with an experimental type that stays outside the app. The caller gets a stable HTTP proxy address before connecting. It may select the United States or Germany on a dedicated, initially stopped fixture. Country names and IP lookups come from the app.

The [Gluetun control API](https://github.com/qdm12/gluetun/blob/v3.41.4/internal/server/vpn.go) restarts the VPN when a settings change takes effect. Selecting the same country after a stop needs a separate start. The lab verifies the controller address against the local country database and an independent request through the proxy. Requests target loopback only. The numeric addresses are inputs to the local database.

A failed switch or an uncertain exit requires an explicit disconnect. The test proxy responds only to the sample address page. It never forwards traffic. The browser test checks both routes and confirms the page is unavailable after a stop.

## What remains

An account holder would need to test an actual connection using [NordVPN’s Gluetun setup](https://support.nordvpn.com/hc/en-us/articles/47830508425745-How-to-set-up-an-OpenVPN-manual-connection-to-NordVPN-with-Gluetun). A future trial needs real exit verification through HTTPS, DNS checks, interrupted switches, reconnection and safe shutdown. Keep credentials on the tester’s machine. This experiment stays local.
