#!/bin/sh
# Runs inside the VPN container. Receive the three values on stdin only.
set -eu
umask 077
if [ "$1" = check ]; then
  # Preflight runs with only loopback in a disposable network namespace.
  test -c /dev/net/tun
  test -x /gluetun-entrypoint
  ip tuntap add dev ff-check mode tun
  ip tuntap del dev ff-check mode tun
  iptables-legacy -t filter -S >/dev/null 2>&1 || iptables-nft -t filter -S >/dev/null
  exit 0
fi
if [ "$1" = configure ]; then
  cd /run/secrets
  IFS= read -r user
  IFS= read -r pass
  IFS= read -r key
  printf '%s' "$user" > openvpn_user
  printf '%s' "$pass" > openvpn_password
  {
    echo '[[roles]]'
    echo 'name = "trial"'
    echo 'auth = "apikey"'
    printf 'apikey = "%s"\n' "$key"
    echo 'routes = ["GET /v1/vpn/status", "PUT /v1/vpn/status", "PUT /v1/vpn/settings", "GET /v1/publicip/ip"]'
  } > config.toml
  touch ready
  exit 0
fi
test "$1" = start
# Bound a trial even if the browser or its terminal disappears.
i=0
while [ ! -f /run/secrets/ready ]; do
  test "$i" -lt 30
  sleep 1
  i=$((i + 1))
done
exec timeout -k 5 420 /gluetun-entrypoint
