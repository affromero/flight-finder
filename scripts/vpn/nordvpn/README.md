# Try NordVPN on Unraid

In Unraid, open **Tools → Open Terminal**. Use the copy button below, paste once and press Enter. The [launcher](unraid/run.sh) runs as root.

```bash
(
  set -e
  rev=b5078058aa49313405f7ca552700ca119eb3ad92
  url="https://raw.githubusercontent.com/affromero/flight-finder/$rev/scripts/vpn/nordvpn/unraid/run.sh"
  trial=$(mktemp /tmp/nord-check.XXXXXXXX)
  trap 'rm -f "$trial"' EXIT
  curl -qfsS --max-time 60 "$url" -o "$trial"
  echo "c9b6b79bfd2139351c07f08feb4503c697ea9ce83bed890edc987989e0275b7e  $trial" | sha256sum -c -
  bash "$trial" --live "$rev"
)
```

At the two prompts, paste your [NordVPN service username and password](https://support.nordvpn.com/hc/en-us/articles/19685514639633-How-to-find-your-service-credentials-for-manual-NordVPN-setup) one at a time. Press Enter after each. Both stay hidden. Never paste credentials at a shell prompt.

The trial connects in the US, switches to Germany, reconnects and removes its containers. Flight Finder can stay running.

Reply in [#393](https://github.com/affromero/flight-finder/issues/393) with **passed** or the step that failed. Keep credentials, screenshots and logs private.

<details>
<summary>Where do I find the terminal and service credentials?</summary>

- **Unraid**. Leave Docker running. Open the [NAS terminal](https://docs.unraid.net/unraid-os/system-administration/advanced-tools/command-line-interface/) with the **`>_`** button at the top right. Stay outside the containers. You can try this without installing Flight Finder, Git, Node.js or Tailscale.
- **Nord Account**. In a separate tab, sign in to [Nord Account](https://my.nordaccount.com/). Choose **NordVPN → Advanced settings → Set up NordVPN manually → Service credentials**. Complete any email verification there. Keep your regular account email and password out of the terminal.
- **Hidden prompts**. Copy **Username** at `Service username:` and **Password** at `Service password:`. The terminal stays blank as you paste. The initial download can take a few minutes. Allow up to six minutes for the connection checks. Press Ctrl+C to cancel.

</details>

<details>
<summary>What runs on the NAS and what the checks cover</summary>

Docker downloads pinned images and builds a small test image locally. Only temporary [Gluetun](https://github.com/passteque/gluetun/releases/tag/v3.41.4) containers get VPN access. The preflight checks `/dev/net/tun` and the firewall with `NET_ADMIN` and `NET_RAW` in an isolated network. The live gateway uses `NET_ADMIN` and `/dev/net/tun`. No ports are published. Neither test container can use the Docker socket.

The launcher sends the service credentials to Gluetun over standard input. Credential files and a temporary control key live in [memory-backed storage](https://docs.docker.com/engine/storage/tmpfs/). The host may swap memory to disk. A Docker administrator can inspect a running container.

A second container [shares Gluetun’s network](https://docs.docker.com/engine/network/#container-networks). The check compares the exit address reported through Cloudflare with the one [ipify](https://www.ipify.org/) sees through the proxy. It looks up the country locally. Both services can see the address reaching them. A failed VPN firewall could expose your normal address during the disconnect check.

After each disconnect, a new HTTPS request through the proxy must fail. The test distinguishes a refusal from a timeout. A timeout can also mean the destination stopped responding. This check covers only the test proxy’s HTTPS traffic.

The launcher removes the trial containers, temporary files and local test image. Docker keeps downloaded images and build cache. If the terminal disappears, both containers have time limits of about eight minutes.

</details>

<details>
<summary>If a step fails</summary>

- **Downloads or probe build**. Check free Docker storage and access to GitHub, npm and Docker Hub. Stop if a checksum fails.
- **Docker preflight or container startup**. Confirm Docker is running. It needs `--init`, `/dev/net/tun` and firewall support. Leave existing container permissions alone.
- **Service credentials or US exit**. Recheck the values in the Service credentials tab. OpenVPN also needs outbound UDP.
- **Control API, German exit or reconnect**. The controller, VPN or country check didn’t finish. Share only the failure line.
- **Disconnect or cleanup**. Stop the test. If prompted, remove only the two named `ff-nord-` containers in the Docker tab.

</details>

<details>
<summary>Other computers with Node.js and Docker</summary>

With Git, Node.js 22 or later and a local Docker engine running Linux containers on x86-64 or ARM64, you can use the [Node launcher](run.ts). Open a terminal in a new directory and run the following commands.

```sh
git clone --single-branch --branch test/nordvpn --depth 1 https://github.com/affromero/flight-finder.git flight-finder-trial
cd flight-finder-trial
npm ci --ignore-scripts
node --import tsx scripts/vpn/nordvpn/run.ts --live
```

Use the same hidden prompts and share only the result line. Use a local Docker context with `DOCKER_HOST` unset.

</details>

<details>
<summary>Offline checks for contributors</summary>

These checks use simulated exits and a local browser. They need no credentials. From the checkout with dependencies installed, run the following commands.

```sh
npx playwright install --only-shell chromium
node --import tsx --test --test-timeout 15000 scripts/vpn/nordvpn/*.test.ts scripts/vpn/nordvpn/unraid/*.test.ts
./node_modules/.bin/tsc --noEmit --target ES2022 --module esnext --moduleResolution bundler --types node --strict --noUncheckedIndexedAccess --skipLibCheck --allowImportingTsExtensions --ignoreConfig scripts/vpn/nordvpn/*.ts scripts/vpn/nordvpn/unraid/*.ts
shellcheck scripts/vpn/nordvpn/gateway/entry.sh scripts/vpn/nordvpn/unraid/run.sh
```

</details>
