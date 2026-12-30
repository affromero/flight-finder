# NordVPN connection trial

This branch tests a NordVPN connection on your computer. It leaves the Flight Finder app and your VPN settings alone. You can run it without a Flight Finder account, Tailscale or a database.

You’ll need Node.js 22 or later, a NordVPN subscription and a local Docker engine running Linux containers on x86-64 or ARM64. Docker must allow `/dev/net/tun` and `NET_ADMIN` in the VPN container. Use a computer and Docker engine you trust.

## Run the trial

1. Open [NordVPN’s Gluetun guide](https://support.nordvpn.com/hc/en-us/articles/47830508425745-How-to-set-up-an-OpenVPN-manual-connection-to-NordVPN-with-Gluetun) and find **Service credentials** under Manual setup. Keep your regular account password out of the trial.
2. Open a terminal in a new directory and run the commands below. You can review the [launcher](run.ts) and [container settings](containers.ts) before the last command.

```sh
git clone --single-branch --branch test/nordvpn --depth 1 https://github.com/affromero/flight-finder.git flight-finder-trial
cd flight-finder-trial
npm ci --ignore-scripts
node --import tsx scripts/vpn/nordvpn/run.ts --live
```

3. Enter the service username and password at the two hidden prompts. Press Enter after each one. You can cancel with Ctrl+C.

A pass means the test verified a US exit, switched to Germany, stopped and reconnected to Germany. After each stop it checks that a fresh HTTPS request through the proxy fails. The last line starts with **NordVPN trial passed**.

This check covers HTTPS through the test proxy. A timeout can also mean that the destination stopped responding. The trial reports timeouts separately from proxy refusals. It cannot establish whether other apps, IPv6 or UDP traffic can bypass the VPN.

In [issue #393](https://github.com/affromero/flight-finder/issues/393), you can share your OS, the Docker platform printed at startup and the last status line. Keep credentials, IP addresses, screenshots and Docker logs private.

## What runs

The trial starts two temporary containers from pinned images. [Gluetun](https://github.com/passteque/gluetun/releases/tag/v3.41.4) receives the service credentials over standard input. Its OpenVPN credentials and temporary control key live in [tmpfs](https://docs.docker.com/engine/storage/tmpfs/) until the container stops. The host may swap memory to disk. Anyone with administrative access to Docker can inspect a running container.

The second container runs curl inside [Gluetun’s network namespace](https://docs.docker.com/engine/network/#container-networks). No ports are published. The proxy uses Gluetun’s DNS resolver. Each check compares the address Gluetun reports through Cloudflare with the address [ipify](https://www.ipify.org/) sees through the proxy. Flight Finder looks up the country locally. Both services see the address that reaches them. A failed VPN firewall could expose your regular address during the stop check.

The script removes both containers when it finishes. If the terminal disappears abruptly, the containers have their own time limits of about eight minutes. Docker keeps the downloaded images.

## Troubleshooting

- **Docker preflight**. Check that Docker is running locally and has access to TUN. Use a local Docker context with `DOCKER_HOST` unset.
- **Service credentials or US exit**. Check the manual setup credentials and whether the network allows OpenVPN over UDP.
- **German exit or reconnect**. A slow tunnel, an outdated country lookup or different addresses from the two services can stop the check. A running VPN process alone cannot confirm a country.
- **Disconnect or cleanup**. Stop here and check Docker. Remove only the two trial containers with the matching `ff-nord-` prefix if they remain.

## Offline checks

The test suite uses simulated exits and a local browser. It needs no NordVPN credentials. Run these commands from the checkout after installing dependencies.

```sh
npx playwright install --only-shell chromium
node --import tsx --test --test-timeout 15000 scripts/vpn/nordvpn/*.test.ts
./node_modules/.bin/tsc --noEmit --target ES2022 --module esnext --moduleResolution bundler --types node --strict --noUncheckedIndexedAccess --skipLibCheck --allowImportingTsExtensions --ignoreConfig scripts/vpn/nordvpn/*.ts
```
