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
   Input stays hidden. Never paste a token at the shell prompt. Ctrl+C cancels.

```sh
(
  set -eu
  umask 077
  trial=$(mktemp -d /tmp/nord-check.XXXXXXXX)
  trap 'rm -f "$trial/run.sh" "$trial/check.sh" "$trial/Dockerfile"; rmdir "$trial"' EXIT
  cd "$trial"
  url=https://raw.githubusercontent.com/affromero/flight-finder/17d3b36e3148c6771414176717aef74b16442c33/scripts/vpn/nordvpn/token
  for f in run.sh check.sh Dockerfile; do
    curl -qfsS --max-time 60 "$url/$f" -o "$f"
  done
  printf '%s\n' \
    'a6bfd5647aecde6c0f16d0a1678cbcc360641bc0dfc2d8dd1cead3bf73a36eb4  run.sh' \
    '4449d2e8935225cc325bd16a85eafb5113c41edfe481da807a749581bab692e4  check.sh' \
    '35bb059748b91760a1bcdfdc9f27e36f87ce66e618cb30d3177c927e9a444d1e  Dockerfile' | sha256sum -c -
  bash run.sh --live
)
```

4. In [#393](https://github.com/affromero/flight-finder/issues/393), reply with **only the line starting with `FF-NORD-3`**.
   If it never appears, just say “no result line”.
5. **Revoke the test token** in Nord Account if it is still listed. Closing
   the terminal can interrupt sign-out.

## Reading the result

A successful run ends with `complete passed signed-out` and confirmation that
the trial container was removed. The result line gives the CPU architecture,
where the test stopped, what it found and whether the client signed out.
It contains no addresses or account details.

If you see `setup network-…`, the check stopped before asking for a token.
A result like `US tunnel-routing` means NordVPN checked routing before the
tunnel failed. It tells us how far the client got.

## What runs

The block downloads three files from one commit and checks their SHA-256 values.
With the checkout already on disk, you can run
`bash scripts/vpn/nordvpn/token/run.sh --live` from its root instead.

Linux Docker on x86-64 or ARM64 needs `/dev/net/tun`, nftables and a local
Docker socket. The launcher builds the image from a pinned Debian base and
checks the official NordVPN 6.2.1 package for the selected CPU. Only the
container gets `NET_ADMIN` and the tunnel device. It has a read-only root,
temporary writable directories, no host mounts and no published ports.
Docker sets the network options inside the container before NordVPN starts.
When NordVPN tries to set them again, the check reads back the settings and
accepts only the expected values. The host settings stay untouched.

Use a trusted NAS. Administrators can inspect running containers, and the
host may swap temporary data to disk.

The client connects to the US, switches to Germany, disconnects and reconnects
to Germany. At each stop, it makes two HTTPS requests to [Cloudflare](https://developers.cloudflare.com/fundamentals/reference/cdn-cgi-endpoint/).
One uses NordLynx explicitly. The other uses the route an app would take.
Both must go through the tunnel and match the selected country. The US and
German exits must have different addresses. If the tunnel request times out
or cannot connect, the test reports it and retries once.

After each disconnect, the test checks that the kill switch blocks a new IPv4
TCP connection. A second firewall rule catches any packet that gets through.
The test uses fixed IP addresses and disables IPv6. It cannot verify general
DNS, UDP or IPv6 traffic.
