#!/bin/bash
# The NAS only orchestrates Docker. All VPN and HTTP checks run in containers.
set +ax
set +o history
set -euo pipefail
umask 077
export LC_ALL=C

if [[ $# != 2 || $1 != --live || ! $2 =~ ^[0-9a-f]{40}$ || ! -t 0 || ! -t 1 || ! -t 2 ]]; then
  echo 'No trial started. Follow the Unraid steps in the NordVPN guide.'
  exit 2
fi
ref=$2
gateway=docker.io/qmcgaw/gluetun:v3.41.4@sha256:b395fc6795b153dbbbee49e30a44b3684dc111e924d4ccdf0b48d9c42a40a3f6
src=scripts/vpn/nordvpn
socket=unix:///var/run/docker.sock

fail() { echo "$1"; exit 1; }
engine() { docker --host "$socket" "$@"; }
random_hex() { od -An -v -N "$1" -tx1 /dev/urandom | tr -d ' \n'; }

echo '1/4  Checking local Docker and VPN support.'
[[ -c /dev/net/tun ]] || fail 'No /dev/net/tun. Stop here. No credentials needed.'
[[ -S /var/run/docker.sock ]] || fail 'Docker is unavailable. Check the Docker tab.'
unset DOCKER_CONTEXT DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH BUILDX_BUILDER DOCKER_DEFAULT_PLATFORM
platform=$(engine version --format '{{.Server.Os}}/{{.Server.Arch}}') || fail 'Cannot reach local Docker.'
[[ $platform == linux/amd64 || $platform == linux/arm64 ]] || fail 'Use Linux Docker on Intel, AMD or ARM64.'
echo "Docker ready on $platform."

name="ff-nord-$(random_hex 12)"
[[ $name =~ ^ff-nord-[a-f0-9]{24}$ ]] || fail 'Could not generate a trial name.'
image="$name:trial"
dir=$(mktemp -d /tmp/ff-nord.XXXXXXXXXX)
built=no
started=no
stage='downloads'
cleanup() {
  local status=$? left
  trap - EXIT
  trap '' INT HUP TERM
  set +e
  unset vpn_user vpn_pass api_key
  if [[ $started == yes ]]; then
    engine rm -f "$name-probe" "$name" >/dev/null 2>&1
    if ! left=$(engine ps -aq --filter "name=^/$name(-probe)?$") || [[ -n $left ]]; then
      echo "Check Docker for $name-probe and $name. Remove only those two containers."
      status=1
      stage=cleanup
    else
      echo 'Trial containers removed.'
    fi
  fi
  if [[ $built == yes ]] && ! engine image rm --no-prune "$image" >/dev/null 2>&1; then
    echo "Check Docker for the temporary image $image."
    stage=cleanup
    status=1
  fi
  cd /
  rm -rf -- "$dir" || { status=1; stage=cleanup; }
  if [[ $status == 0 ]]; then
    echo 'NordVPN trial passed. Flight Finder settings are unchanged.'
  elif [[ $status == 130 ]]; then
    echo 'Trial cancelled.'
  elif [[ $stage != reported ]]; then
    echo "Check failed ($stage)."
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

fetch() {
  curl -qfsS --proto '=https' --connect-timeout 10 --max-time 90 --retry 2 --create-dirs -o "$2" "$1"
}

cd "$dir"
echo '2/4  Downloading and checking the test files and images. This may take a few minutes.'
while read -r digest file; do
  fetch "https://raw.githubusercontent.com/affromero/flight-finder/$ref/$file" "$file"
  printf '%s  %s\n' "$digest" "$file" | sha256sum -c - >/dev/null
done <<'FILES'
6cd7d127a1d4af1b4768f13d98202dbf4cfb75de287a4396e9f239bfce627547  apps/web/src/lib/country-lookup.ts
a66c9c83112b4ee8763d8d728ad12ab751b8ff0c52accf2a25f04c951af00422  apps/web/src/lib/scraper/country-profiles.ts
4e966728258a4997e35611b88cd2cc2584d4b2e990adcd6a6bdacbd7b1f040aa  scripts/vpn/nordvpn/containers.ts
6133d2f766c74125bb88f91c8068d425aafa55fbee3ebcea2cd3dc0bb394a59d  scripts/vpn/nordvpn/provider.ts
61f01a528663884bfb7ac931c6b3c97a4dece3b72220aed4f86b90813c15452c  scripts/vpn/nordvpn/trial.ts
28c9971cbe401941abe3719dc928daeb8448ed7eedc036bdcee0687899370e12  scripts/vpn/nordvpn/gateway/entry.sh
2bb876c527153722ae0604cd5735db2448f2027b302179570817906c65642a00  scripts/vpn/nordvpn/gateway/settings.txt
9f7c0110d82a0f730c02fa44328861fe8c7f805ed5fdeb2bf6d2a04dd3c399ff  scripts/vpn/nordvpn/unraid/probe.ts
5d12c352c668c83fa15cb96674ead3b1f8fa40a9c7a37643d3cbcbe527111fc5  scripts/vpn/nordvpn/unraid/Dockerfile
FILES

# Both database packages have no dependencies. Match the lockfile. No npm scripts.
fetch 'https://registry.npmjs.org/mmdb-lib/-/mmdb-lib-3.0.5.tgz' reader.tgz
fetch 'https://registry.npmjs.org/@ip-location-db/geolite2-country-mmdb/-/geolite2-country-mmdb-2.3.2026061719.tgz' country.tgz
sha512sum -c - >/dev/null <<'PACKAGES'
7c186ae52407297c0be1d3f0178fd77acc3a022e67b0f95fb7b45643004e9b97e17eb42cd2bd5d47b15b2c269a287f6992e6f6b3804aac701e6548eaf8aad7ee  reader.tgz
601bc19af6bee2994d6c872826a3efc28b27d3f83eb9e193d7e9f7f5f915cbfb64d6fc9efd311f5d2a57de145e58a8963739713b941dd234ea537aa1c130fcf2  country.tgz
PACKAGES

stage='Docker preflight'
engine image inspect "$gateway" >/dev/null 2>&1 || engine pull --quiet "$gateway" >/dev/null
common=(--rm --pull=never --log-driver=none --security-opt=no-new-privileges)
locked=(--cap-drop=ALL --read-only)
entry=$(<"$src/gateway/entry.sh")
private=rw,noexec,nosuid,nodev,mode=0700
engine run "${common[@]}" "${locked[@]}" --init --network=none --device=/dev/net/tun \
  --cap-add=NET_ADMIN --cap-add=NET_RAW --tmpfs "/run:$private" \
  --entrypoint=/bin/sh "$gateway" -ec "$entry" gateway check
stage='probe build'
engine build --network=none --quiet --file "$src/unraid/Dockerfile" --tag "$image" . >/dev/null
built=yes
engine run "${common[@]}" "${locked[@]}" --init --network=none "$image" --check

# Read in a subshell with normal signal handling. A Ctrl+C between the
# prompt and read can otherwise leave the parent waiting with a pending trap.
read_service() {
  trap - HUP INT TERM
  local value
  IFS= read -rs -p "$1: " value || return $?
  printf '%s' "$value"
}

stage='service credentials'
echo '3/4  Use the two values under NordVPN > Manual setup > Service credentials.'
echo 'Both fields are hidden. Press Enter after each one. Ctrl+C cancels.'
unset vpn_user vpn_pass api_key
vpn_user=$(read_service 'Service username')
echo
[[ $vpn_user =~ ^[!-~]{8,128}$ && $vpn_user != *@* ]] || fail 'Use the service username. Keep your email private.'
vpn_pass=$(read_service 'Service password')
echo
[[ $vpn_pass =~ ^[!-~]{8,128}$ ]] || fail 'Check the service password.'
api_key=$(random_hex 32)
[[ $api_key =~ ^[0-9a-f]{64}$ ]] || fail 'Could not create a temporary control key.'

stage='container startup'
echo '4/4  Checking the US, Germany, disconnect and reconnect. Allow up to six minutes.'
settings=()
while IFS= read -r setting; do settings+=("--env=$setting"); done < "$src/gateway/settings.txt"
started=yes
engine run "${common[@]}" --name "$name" --init --detach --network=bridge \
  --cap-add=NET_ADMIN --device=/dev/net/tun --sysctl=net.ipv6.conf.all.disable_ipv6=1 \
  --tmpfs "/run/secrets:$private" --tmpfs "/etc/openvpn:$private" \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,mode=1777 "${settings[@]}" \
  --entrypoint=/bin/sh "$gateway" -ec "$entry" gateway start >/dev/null
printf '%s\n' "$vpn_user" "$vpn_pass" "$api_key" |
  engine exec -i "$name" /bin/sh -ec "$entry" gateway configure
unset vpn_user vpn_pass
stage='probe'
# A foreground Docker client delays the shell's HUP/TERM traps until it exits.
# Waiting on a background job lets the trap remove both containers immediately.
printf '%s\n' "$api_key" | engine run "${common[@]}" "${locked[@]}" --init -i \
  --name "$name-probe" --network="container:$name" "$image" --live &
client=$!
unset api_key
wait "$client" || {
  result=$?
  if [[ $result == 1 ]]; then stage=reported; fi
  exit "$result"
}
