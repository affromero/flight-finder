# Try NordVPN with one token

This opt-in check runs NordVPN's Linux client in one temporary Docker
container. Leave Flight Finder running. The test changes only the container's
network and can use a NordVPN device slot.

1. In [Nord Account](https://my.nordaccount.com/), go to **NordVPN → Advanced
   settings → Get access token**. Generate a fresh 30-day token for this test.
2. From the root of this checkout, run the command below in a private terminal.
3. Wait for **Enter access token**. Paste it once and press Enter. The input
   stays hidden. Press Ctrl+C to cancel.

```sh
bash scripts/vpn/nordvpn/token/run.sh --live
```

Expect a US connection, a switch to Germany and a German reconnect. After
both disconnects, the test checks that a new IPv4 TCP connection is blocked.
A passing run ends with **Token trial passed**. If it stops, share only the
step that failed. Keep the token, IP addresses and logs private.

The trial tries to sign out before Docker removes the container. A forced
stop can interrupt sign-out. **Revoke the test token in Nord Account** if
it is still listed. Use a separate token for any other devices.

## What runs

Linux Docker on x86-64 or ARM64 needs `/dev/net/tun`, nftables and a local
Docker socket. The launcher builds the image from a pinned Debian base and
checks the official NordVPN 6.2.1 package for the selected CPU. Only the
container gets `NET_ADMIN` and the tunnel device. It has a read-only root,
temporary writable directories, no host mounts and no published ports.

NordVPN reads the token directly. With IPv6 disabled, the test compares the
client's country with Cloudflare's [trace](https://developers.cloudflare.com/fundamentals/reference/cdn-cgi-endpoint/)
over HTTPS through NordLynx. The disconnect probe uses a documentation
address and a second firewall rule to catch any packet that gets through.
This checks one kind of traffic. It leaves DNS, UDP and IPv6 untested.
