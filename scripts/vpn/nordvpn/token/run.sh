#!/bin/bash
# Only this launcher runs on the NAS. Nord's own client reads the token.
set +ax
set +o history
set -euo pipefail
umask 077
export LC_ALL=C

if [[ $# != 1 || $1 != --live || ! -t 0 || ! -t 1 || ! -t 2 ]]; then
  echo 'No trial started. Run the token trial with --live in a terminal.'
  exit 2
fi

fail() { echo "$1"; exit 1; }
[[ -c /dev/net/tun ]] || fail 'VPN device unavailable. No token needed.'
[[ -S /var/run/docker.sock ]] || fail 'Start local Docker first.'
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
name=ff-token-$(od -An -v -N12 -tx1 /dev/urandom | tr -d ' \n')
[[ $name =~ ^ff-token-[a-f0-9]{24}$ ]] || fail 'Could not choose a trial name.'
image="$name:trial"
scratch=$(mktemp -d /tmp/ff-token.XXXXXXXXXX)
started=no
built=no

# Ignore remote Docker contexts, builders, proxies and saved registry logins.
engine() {
  env -i PATH="$PATH" HOME="$scratch" docker --host unix:///var/run/docker.sock "$@"
}

cleanup() {
  local result=$? left
  trap - EXIT
  trap '' INT HUP TERM
  set +e
  if [[ $started == yes ]]; then
    engine rm -f "$name" >/dev/null 2>&1
    if ! left=$(engine ps -aq --filter "name=^/$name$") || [[ -n $left ]]; then
      echo "Check Docker for $name and remove that container."
      result=1
    else
      echo 'Trial container removed.'
    fi
  fi
  if [[ $built == yes ]] && ! engine image rm --no-prune "$image" >/dev/null 2>&1; then
    echo "Check Docker for temporary image $image."
    result=1
  fi
  rm -rf -- "$scratch" || result=1
  if [[ $result == 0 ]]; then
    echo 'Token trial passed. Flight Finder settings are unchanged.'
  elif [[ $result == 130 ]]; then
    echo 'Trial cancelled.'
  else
    echo 'Trial stopped. Keep your token private.'
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

platform=$(engine version --format '{{.Server.Os}}/{{.Server.Arch}}') || fail 'Local Docker is unavailable.'
[[ $platform == linux/amd64 || $platform == linux/arm64 ]] || fail 'Use Linux Docker on Intel, AMD or ARM64.'
echo "Preparing NordVPN for $platform. This may take a few minutes."
mkdir "$scratch/build"
cp "$source_dir"/{Dockerfile,check.sh} "$scratch/build/"
engine build --quiet --tag "$image" "$scratch/build" >/dev/null
built=yes
private=rw,nosuid,nodev,noexec,mode=0700
started=yes
# Keep the launcher responsive to a closed terminal while the client waits
# for input. A foreground process can defer shell traps until it exits.
engine run --rm --init --interactive --tty --pull=never --name "$name" \
  --network=bridge --cap-add=NET_ADMIN --device=/dev/net/tun --read-only \
  --sysctl=net.ipv6.conf.all.disable_ipv6=1 --sysctl=net.ipv6.conf.default.disable_ipv6=1 \
  --sysctl=net.ipv4.conf.all.rp_filter=2 --sysctl=net.ipv4.conf.all.arp_ignore=1 \
  --security-opt=no-new-privileges \
  --log-driver=none --ulimit core=0 --pids-limit=384 \
  --tmpfs "/var/lib/nordvpn:$private" --tmpfs "/root:$private" \
  --tmpfs "/var/log:$private" --tmpfs /run:rw,nosuid,nodev,noexec,mode=0755 \
  --tmpfs /tmp:rw,nosuid,nodev,noexec,mode=1777 "$image" --live </dev/tty &
client=$!
wait "$client"
