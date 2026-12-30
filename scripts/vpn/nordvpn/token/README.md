# Try NordVPN with one token

This opt-in check runs NordVPN's Linux client in one temporary Docker
container. Leave Flight Finder running. The test changes only the container's
network and can use a NordVPN device slot.

## Try it on Unraid

1. In [Nord Account](https://my.nordaccount.com/), open **NordVPN → Advanced
   settings → Get access token**. [Generate a fresh 30-day token](https://support.nordvpn.com/hc/en-us/articles/20286980309265-How-to-log-in-to-NordVPN-without-a-GUI-using-a-token).
   Leave any token used by another device alone.
2. In Unraid, go to **Tools → Open Terminal**. Copy the entire block below,
   paste it once and press Enter. Give Docker a few minutes to build.
3. Wait for **Enter access token**. Paste the token there and press Enter.
   The input stays hidden. Never paste a token at the shell prompt. Ctrl+C cancels the test.

```sh
(
  set -eu
  umask 077
  trial=$(mktemp -d /tmp/nord-check.XXXXXXXX)
  trap 'rm -f "$trial/run.sh" "$trial/check.sh" "$trial/Dockerfile"; rmdir "$trial"' EXIT
  cd "$trial"
  url=https://raw.githubusercontent.com/affromero/flight-finder/5a39ef28823ffc38d8f919f301d59051f6a4555f/scripts/vpn/nordvpn/token
  for f in run.sh check.sh Dockerfile; do
    curl -qfsS --max-time 60 "$url/$f" -o "$f"
  done
  printf '%s\n' \
    'b617419ec136f0a2b721a85b623b92de1fc1d393c888636e5f0a3500ffde62d6  run.sh' \
    '224356911d9569d57844c8b4c05818a2f0b12c5bb903c13ac79c351f5a46ebc7  check.sh' \
    'b6cc197678a458c09bd5f8465181fa066a63936a9368b5388141c5afa1e80af7  Dockerfile' | sha256sum -c -
  bash run.sh --live
)
```

Expect a US connection, a switch to Germany and a German reconnect. After
both disconnects, the test checks that a new IPv4 TCP connection is blocked.
A passing run ends with **Token trial passed**. Reply in [#393](https://github.com/affromero/flight-finder/issues/393)
with **passed** or the step that stopped. Keep the token, screenshots and logs private.

The client attempts to sign out before Docker removes the container.
A forced stop can interrupt sign-out. **Revoke the test token in Nord Account** if
it is still listed. Use a separate token for any other devices.

## What runs

The block downloads three files from one commit and checks their SHA-256 values.
With the checkout already on disk, you can run
`bash scripts/vpn/nordvpn/token/run.sh --live` from its root instead.

Linux Docker on x86-64 or ARM64 needs `/dev/net/tun`, nftables and a local
Docker socket. The launcher builds the image from a pinned Debian base and
checks the official NordVPN 6.2.1 package for the selected CPU. Only the
container gets `NET_ADMIN` and the tunnel device. It has a read-only root,
temporary writable directories, no host mounts and no published ports.
Use a trusted NAS. Administrators can inspect running containers, and the
host may swap temporary data to disk.

NordVPN reads the token directly. With IPv6 disabled, the test compares the
client's country with Cloudflare's [trace](https://developers.cloudflare.com/fundamentals/reference/cdn-cgi-endpoint/)
over HTTPS through NordLynx. The disconnect probe uses a documentation
address and a second firewall rule to catch any packet that gets through.
This checks one kind of traffic. It leaves DNS, UDP and IPv6 untested.
