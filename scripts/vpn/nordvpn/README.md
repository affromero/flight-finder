# Try NordVPN with Flight Finder

Use your NordVPN subscription to check a US connection, a switch to Germany and a reconnect. The trial runs in two temporary containers. Your NAS and other apps keep their normal routes.

## Unraid

Leave Docker running. You can try this without installing Flight Finder. The [Unraid terminal](https://docs.unraid.net/unraid-os/system-administration/advanced-tools/command-line-interface/) runs as root. Review the [launcher](unraid/run.sh) before running it. No Git, Node.js or Tailscale setup is needed.

### 1. Find your NordVPN service credentials

Sign in to [Nord Account](https://my.nordaccount.com/) in a separate tab. Select **NordVPN → Advanced settings → Set up NordVPN manually**. Complete any email verification there. Keep the **Service credentials** tab open. [NordVPN’s illustrated guide](https://support.nordvpn.com/hc/en-us/articles/47830508425745-How-to-set-up-an-OpenVPN-manual-connection-to-NordVPN-with-Gluetun) shows where to look.

### 2. Run one block on the NAS

Open the Unraid web interface in another tab. Click **`>_`** at the top right or select **Tools → Open Terminal**. Use the NAS terminal, outside any container.

Copy the entire block below, including both parentheses. Paste it once and press Enter. It downloads and checks a fixed version of the test before running it. It checks Docker and VPN support before asking for credentials. The first download can take a few minutes.

```bash
(
  set -e
  rev=914e8892ae11c080c6ece5abe9f04277e6bfe652
  url="https://raw.githubusercontent.com/affromero/flight-finder/$rev/scripts/vpn/nordvpn/unraid/run.sh"
  trial=$(mktemp /tmp/nord-check.XXXXXXXX)
  trap 'rm -f "$trial"' EXIT
  curl -qfsS --max-time 60 "$url" -o "$trial"
  echo "86280d17346b940ff362779dd5a72ad5770f0547e772a5fcd6c2c633f9a6a5dc  $trial" | sha256sum -c -
  bash "$trial" --live "$rev"
)
```

### 3. Paste each value at its prompt

| Wait until you see | What to do |
| --- | --- |
| `Service username:` | Copy **Username** from Service credentials. Paste once and press Enter. |
| `Service password:` | Copy **Password** from the same tab. Paste once and press Enter. |
| `4/4` | Keep the terminal open for up to six minutes. Press Ctrl+C to cancel. |

**Both fields stay blank as you paste.** Never paste either value at a normal shell prompt like `root@tower:~#`. If the trial stops early, stop there. Keep your regular Nord Account email and password out of the terminal.

### 4. Tell me the result

Wait for the trial to remove its containers. Reply in [#393](https://github.com/affromero/flight-finder/issues/393) with just the line starting with **NordVPN trial passed** or **Check failed**. If neither appears, tell me which step you reached. Keep credentials, IP addresses, screenshots and logs private.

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
