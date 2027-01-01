#!/bin/bash
# Runs in a fresh container. Only NordVPN's interactive prompt handles the token.
set +ax
set -euo pipefail
umask 077
export LC_ALL=C NO_COLOR=1

vpn() {
  local limit=45
  case "$1" in status|settings) limit=8 ;; esac
  timeout --foreground -k 2 "$limit" nordvpn "$@" </dev/null 2>/dev/null
}
client_ready() {
  local attempt
  for ((attempt = 0; attempt < 30; attempt++)); do
    if timeout -k 1 3 nordvpn status >/dev/null 2>&1; then return; fi
    sleep 1
  done
  return 1
}

start_client() {
  mkdir -p /var/log/nordvpn
  cp -a /usr/local/share/nordvpn-data /var/lib/nordvpn/data
  PATH="$client_tools:$PATH" /etc/init.d/nordvpn start </dev/null
  client_ready
  vpn set analytics off
  vpn set protocol nordlynx
  vpn set killswitch on
}

ipv6_disabled() {
  local flag
  for flag in /proc/sys/net/ipv6/conf/*/disable_ipv6; do
    [[ $(<"$flag") == 1 ]] || return 1
  done
}

# NordVPN 6.2.1 reapplies settings even when they are already correct.
# Docker sets them before startup and keeps /proc/sys read-only. Only
# the daemon sees this command in PATH. Never attempt a kernel write.
client_tools=/usr/local/lib/nord-trial
network_checks=/run/nord-trial

kernel_read() { /usr/sbin/sysctl "$@"; }

confirm_setting() {
  local key value actual
  if [[ $# == 1 && $1 =~ ^net([.][a-zA-Z0-9_]+)+$ ]]; then
    kernel_read "$1"
    return
  fi
  [[ $# == 2 && $1 == -w ]] || return 1
  case "$2" in
    net.ipv6.conf.all.disable_ipv6=1) ipv6_disabled || return 1 ;;
    net.ipv4.conf.all.rp_filter=2|net.ipv4.conf.all.arp_ignore=1) ;;
    *) return 1 ;;
  esac
  key=${2%=*}
  value=${2#*=}
  actual=$(kernel_read -n "$key") || return 1
  [[ $actual == "$value" ]] || return 1
  printf '%s = %s\n' "$key" "$value"
}

# Keep only fixed milestones in the private tmpfs. Never copy client output.
daemon_setting() {
  # NordVPN logs a warning and continues if the optional HTTP/3 receive
  # buffer cannot grow. Refuse it without mistaking it for a route change.
  if [[ $# == 2 && $1 == -w && $2 == net.core.rmem_max=7500000 ]]; then
    : >"$network_checks/buffer-refused"
    return 1
  fi
  if ! confirm_setting "$@"; then
    : >"$network_checks/rejected"
    return 1
  fi
  if [[ $1 == -w ]]; then
    case "$2" in
      net.ipv6.*) : >"$network_checks/ipv6" ;;
      *.rp_filter=2) : >"$network_checks/routing" ;;
      *.arp_ignore=1) : >"$network_checks/arp" ;;
    esac
  fi
}

reset_checks() {
  rm -f -- "$network_checks"/{buffer-refused,rejected,ipv6,routing,arp}
}

check_network() {
  step='network-ipv6'
  "$client_tools/sysctl" -w net.ipv6.conf.all.disable_ipv6=1 >/dev/null || return 1
  step='network-routing'
  "$client_tools/sysctl" -w net.ipv4.conf.all.rp_filter=2 >/dev/null || return 1
  step='network-arp'
  "$client_tools/sysctl" -w net.ipv4.conf.all.arp_ignore=1 >/dev/null || return 1
  reset_checks
}

tunnel_failure() {
  local mark
  for mark in rejected arp routing ipv6; do
    if [[ -f $network_checks/$mark ]]; then
      step="tunnel-$mark"
      return
    fi
  done
  step='tunnel-no-check'
}

# Require one unambiguous value. Settings and status can also contain
# account-specific data. Never print either response.
matches() {
  awk -v key="$1: " -v expected="$2" '
    index($0, key) == 1 { count++; if ($0 == key expected) found++ }
    END { exit !(count == 1 && found == 1) }
  ' <<<"$3"
}

check_settings() {
  local settings
  step=settings
  settings=$(vpn settings)
  step=protocol
  matches Protocol NordLynx "$settings"
  step=firewall
  matches Firewall enabled "$settings"
  step='kill-switch'
  matches 'Kill Switch' enabled "$settings"
  step=routing
  matches Routing enabled "$settings"
  step=ipv6
  ipv6_disabled
  step='network-rejected'
  [[ ! -e $network_checks/rejected ]]
}

# Try a new, unbound connection to a documentation address. Count the
# attempts before the VPN firewall and drop anything it lets through.
# First prove the last rule catches packets with the VPN still off.
check_block() {
  local expected=$1 code=0 counts
  step='guard-setup'
  nft -f - <<'RULES'
table ip trial {
  chain attempts {
    type filter hook output priority -310; policy accept;
    ip daddr 192.0.2.1 tcp dport 443 counter
  }
  chain guard {
    type filter hook postrouting priority 300; policy accept;
    ip daddr 192.0.2.1 tcp dport 443 counter drop
  }
}
RULES
  step='guard-probe'
  curl -q -4 --noproxy '*' --proto '=https' --silent --connect-timeout 1 \
    --max-time 2 --output /dev/null https://192.0.2.1/ || code=$?
  [[ $code == 28 || $code == 7 ]] || return 1
  step='guard-counter'
  counts=$(nft list table ip trial)
  nft delete table ip trial
  grep -Eq 'counter packets [1-9][0-9]* bytes [0-9]+$' <<<"$counts"
  if [[ $expected == baseline ]]; then
    step='guard-baseline'
    grep -Eq 'counter packets [1-9][0-9]* bytes [0-9]+ drop$' <<<"$counts"
  else
    step='disconnect-leak'
    grep -Eq 'counter packets 0 bytes 0 drop$' <<<"$counts"
  fi
}

check_stopped() {
  local status
  step='stop-status'
  status=$(vpn status)
  matches Status Disconnected "$status"
  check_settings
  check_block protected
}

# The client can acknowledge a request before the tunnel is usable.
# The deadline covers only readiness. A rejected connection, unsafe
# setting or unexpected country must stop the test immediately.
wait_for_tunnel() {
  local label=$1 status address route
  local deadline=$((SECONDS + 20))
  while ((SECONDS < deadline)); do
    step=status
    status=$(vpn status)
    if matches Status Connecting "$status"; then
      step='still-connecting'
    else
      step='tunnel-state'
      matches Status Connected "$status"
      step='server-country'
      matches Country "$label" "$status"
      step='server-protocol'
      matches Protocol NordLynx "$status"
      step=interface
      if address=$(ip -o -4 addr show dev nordlynx scope global up 2>/dev/null) &&
        [[ $address == *' inet '* ]]; then
        step=route
        if route=$(ip -4 route get 1.1.1.1 oif nordlynx 2>/dev/null) &&
          [[ " $route " == *' dev nordlynx '* ]]; then
          return 0
        fi
      fi
    fi
    sleep 1
  done
  return 1
}

connect_to() {
  local message code=0
  step=connect
  reset_checks
  message=$(timeout --foreground -k 3 75 nordvpn connect "$1" </dev/null 2>&1) || code=$?
  if ((code == 0)); then return 0; fi
  # Only fixed labels can cross the container boundary. Some provider
  # messages include account links, server names and network details.
  if ((code == 124 || code == 137)); then
    step='connect-timeout'
  else
    case "$message" in
      *'Too many connection attempts'*) step='rate-limit' ;;
      *'access token has expired'*|*'log in again'*) step=authorization ;;
      *'trouble reaching our servers'*) step='provider-unreachable' ;;
      *"couldn't connect you to the VPN"*) tunnel_failure ;;
      *'not available'*|*'unavailable'*) step=unavailable ;;
    esac
  fi
  return 1
}

read_trace() {
  local code=0
  case "$1" in
    bound) set -- --interface 'if!nordlynx' ;;
    app) set -- ;;
    *) return 1 ;;
  esac
  trace=$(curl -q -4 --noproxy '*' "$@" --proto '=https' \
    --silent --fail --connect-timeout 7 --max-time 15 --max-filesize 4096 \
    --write-out '\ntrial_status=%{response_code}\n' https://1.1.1.1/cdn-cgi/trace) || code=$?
  case "$code" in
    0) step='trace-received' ;;
    7|28) step='exit-unreachable' ;;
    22) step='exit-http' ;;
    35|51|60|77) step='exit-tls' ;;
    45) step='interface-lost' ;;
    63) step='exit-size' ;;
    *) step='exit-request' ;;
  esac
}

# Use a literal HTTPS destination to avoid DNS. Install fresh counters
# for each socket so a successful bound probe cannot mask a routing error.
observe_exit() {
  local country=$1 label=$2 path=$3 trace address via outside
  wait_for_tunnel "$label"
  check_settings
  step='exit-guard'
  nft -f - <<'RULES'
table ip trial_exit {
  counter tunnel {}
  counter outside {}
  chain guard {
    type filter hook output priority 300; policy accept;
    oifname != "nordlynx" udp dport { 53, 853 } counter name outside drop
    oifname != "nordlynx" tcp dport { 53, 853 } counter name outside drop
    ip daddr 1.1.1.1 tcp dport 443 oifname != "nordlynx" counter name outside drop
  }
  chain route {
    type filter hook postrouting priority 300; policy accept;
    ip daddr 1.1.1.1 tcp dport 443 oifname != "nordlynx" counter name outside drop
    ip daddr 1.1.1.1 tcp dport 443 oifname "nordlynx" counter name tunnel
  }
}
RULES
  read_trace "$path"
  if [[ $step == exit-unreachable && $path == bound ]]; then
    echo 'No response from the exit check. Checking the tunnel before one retry.'
    sleep 2
    wait_for_tunnel "$label"
    check_settings
    read_trace "$path"
  fi
  via=$(nft list counter ip trial_exit tunnel) || step='guard-counter'
  outside=$(nft list counter ip trial_exit outside) || step='guard-counter'
  if ! nft delete table ip trial_exit; then step='guard-cleanup'; return 1; fi
  [[ $step != guard-counter ]] || return 1
  if ! grep -Eq '^[[:space:]]*packets 0 bytes 0$' <<<"$outside"; then
    step='outside-attempt'
    return 1
  fi
  [[ $step == trace-received ]] || return 1
  step='exit-unproven'
  grep -Eq '^[[:space:]]*packets [1-9][0-9]* bytes [1-9][0-9]*$' <<<"$via"
  step='exit-response'
  address=$(awk -F= '
    /^trial_status=/ { replies++; if ($0 != "trial_status=200") exit 1 }
    /^loc=/ { locations++; if ($0 !~ /^loc=[A-Z][A-Z]$/) exit 1 }
    /^ip=/ {
      addresses++
      address = $2
      if (split($2, octets, "[.]") != 4 || NF != 2) exit 1
      for (i in octets) if (octets[i] !~ /^(0|[1-9][0-9]?[0-9]?)$/ || octets[i] > 255) exit 1
    }
    END {
      if (replies != 1 || locations != 1 || addresses != 1) exit 1
      print address
    }
  ' <<<"$trace")
  step='exit-country'
  grep -Fxq "loc=$country" <<<"$trace"
  wait_for_tunnel "$label"
  check_settings
  observed=$address
}

check_exit() {
  local stage=$leg observed tunnel
  observe_exit "$1" "$2" bound
  tunnel=$observed
  # Ordinary app traffic relies on the system route inside the container.
  # The same guard still blocks attempts to use a different interface.
  leg="$stage-app"
  observe_exit "$1" "$2" app
  leg=$stage
  if [[ $1 == US ]]; then
    us_tunnel=$tunnel
    us_app=$observed
    return
  fi
  step='exit-unchanged'
  [[ $tunnel != "$us_tunnel" && $tunnel != "$us_app" &&
    $observed != "$us_tunnel" && $observed != "$us_app" ]]
}

exercise() {
  local phase us_tunnel us_app
  leg=US
  connect_to us
  check_exit US 'United States'
  echo 'United States verified. Switching to Germany.'
  for phase in switch reconnect; do
    leg="DE-$phase"
    connect_to de
    check_exit DE Germany
    echo "Germany verified ($phase)."
    step=disconnect
    vpn disconnect >/dev/null
    check_stopped
    echo 'Disconnected. The kill switch blocked a fresh IPv4 connection.'
  done
  leg=complete
  step=passed
}

finish() {
  local result=$? logout=unused
  trap - EXIT
  trap '' HUP INT TERM
  if [[ $result == 130 ]]; then step=cancelled; fi
  if [[ $signed_in == yes ]]; then
    if timeout --foreground -k 2 10 nordvpn logout </dev/null >/dev/null 2>&1; then
      logout=signed-out
    else
      logout=check-logout
      echo 'Could not confirm sign-out.'
      if [[ $result == 0 ]]; then step=logout; fi
      result=1
    fi
  elif [[ $prompted == yes ]]; then
    logout=unconfirmed
  fi
  if [[ $prompted == yes ]]; then
    echo 'Revoke the trial token in Nord Account if it is still listed.'
  fi
  printf 'FF-NORD-3 %s %s %s %s\n' "$arch" "$leg" "$step" "$logout"
  exit "$result"
}

main() {
  if [[ $# != 1 || $1 != --live || ! -f /.dockerenv || ! -t 0 || ! -t 1 || ! -t 2 ]]; then
    echo 'Start this check with the token trial launcher.'
    exit 2
  fi
  leg=setup
  step=preflight
  arch=unknown
  case "$(dpkg --print-architecture)" in
    amd64) arch=amd64 ;;
    arm64) arch=arm64 ;;
    *) exit 2 ;;
  esac
  prompted=no
  signed_in=no
  trap finish EXIT
  trap 'exit 130' INT HUP TERM
  echo 'Checking the firewall and VPN client before sign-in.'
  check_block baseline
  mkdir -m 700 "$network_checks"
  check_network
  step='client-start'
  start_client >/dev/null 2>&1
  check_stopped
  step='sign-in'
  stty -echo
  prompted=yes
  echo 'Use a fresh 30-day NordVPN token. Input stays hidden. Ctrl+C cancels.'
  timeout --foreground -k 3 180 nordvpn login --token
  signed_in=yes
  echo 'Checking the US and Germany. This may take several minutes.'
  exercise
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  if [[ ${0##*/} == sysctl ]]; then
    daemon_setting "$@"
  else
    main "$@"
  fi
fi
