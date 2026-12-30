#!/bin/bash
# Runs in a fresh container. Only NordVPN's interactive prompt handles the token.
set +ax
set -euo pipefail
umask 077
export LC_ALL=C

vpn() { timeout --foreground -k 3 45 nordvpn "$@"; }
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
  /etc/init.d/nordvpn start </dev/null
  client_ready
  vpn set analytics off
  vpn set protocol nordlynx
  vpn set killswitch on
}

ipv6_disabled() {
  [[ $(</proc/sys/net/ipv6/conf/all/disable_ipv6) == 1 ]]
}

check_settings() {
  local settings
  settings=$(vpn settings)
  grep -Fxq 'Protocol: NordLynx' <<<"$settings"
  grep -Fxq 'Firewall: enabled' <<<"$settings"
  grep -Fxq 'Kill Switch: enabled' <<<"$settings"
  ipv6_disabled
}

# Try a new, unbound connection to a documentation address. Count the
# attempts before the VPN firewall and drop anything it lets through.
# First prove the last rule catches packets with the VPN still off.
check_block() {
  local expected=$1 code=0 counts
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
  curl -q -4 --noproxy '*' --proto '=https' --silent --connect-timeout 1 \
    --max-time 2 --output /dev/null https://192.0.2.1/ || code=$?
  [[ $code == 28 || $code == 7 ]] || return 1
  counts=$(nft list table ip trial)
  nft delete table ip trial
  grep -Eq 'counter packets [1-9][0-9]* bytes [0-9]+$' <<<"$counts"
  if [[ $expected == baseline ]]; then
    grep -Eq 'counter packets [1-9][0-9]* bytes [0-9]+ drop$' <<<"$counts"
  else
    grep -Eq 'counter packets 0 bytes 0 drop$' <<<"$counts"
  fi
}

check_stopped() {
  local status
  status=$(vpn status)
  grep -Fxq 'Status: Disconnected' <<<"$status"
  check_settings
  check_block protected
}

# Use a literal HTTPS destination to avoid a separate DNS request. A
# missing NordLynx device must fail before curl opens a normal connection.
check_exit() {
  local country=$1 label=$2 status trace
  check_settings
  status=$(vpn status)
  grep -Fxq 'Status: Connected' <<<"$status"
  grep -Fxq "Country: $label" <<<"$status"
  grep -Fxq 'Protocol: NordLynx' <<<"$status"
  nft -f - <<'RULES'
table ip trial_exit {
  chain guard {
    type filter hook output priority 300; policy accept;
    ip daddr 1.1.1.1 tcp dport 443 oifname != "nordlynx" drop
  }
}
RULES
  trace=$(curl -q -4 --noproxy '*' --interface 'if!nordlynx' --proto '=https' \
    --silent --fail --connect-timeout 7 --max-time 15 --max-filesize 4096 \
    --write-out '\ntrial_status=%{response_code}\n' https://1.1.1.1/cdn-cgi/trace)
  nft delete table ip trial_exit
  # Keep the observed address in memory for the comparison only.
  observed=$(awk -F= -v expected="$country" '
    /^trial_status=/ { replies++; if ($0 != "trial_status=200") exit 1 }
    /^loc=/ { locations++; if ($0 != "loc=" expected) exit 1 }
    /^ip=/ {
      addresses++
      address = $2
      if (split($2, octets, "[.]") != 4 || NF != 2) exit 1
      for (i in octets) if (octets[i] !~ /^[0-9]{1,3}$/ || octets[i] > 255) exit 1
    }
    END {
      if (replies != 1 || locations != 1 || addresses != 1) exit 1
      print address
    }
  ' <<<"$trace")
}

exercise() {
  local phase observed us_address
  stage='US connection'
  vpn connect us >/dev/null
  check_exit US 'United States'
  echo 'United States verified. Switching to Germany.'
  us_address=$observed
  for phase in switch reconnect; do
    stage="Germany $phase"
    vpn connect de >/dev/null
    check_exit DE Germany
    [[ $observed != "$us_address" ]] || return 1
    echo "Germany verified ($phase)."
    stage='disconnect protection'
    vpn disconnect >/dev/null
    check_stopped
    echo 'Disconnected. The kill switch blocked a fresh IPv4 connection.'
  done
}

finish() {
  local result=$?
  trap - EXIT
  trap '' HUP INT TERM
  if [[ $result != 0 ]]; then echo "Stopped during $stage."; fi
  if [[ $signed_in == yes ]]; then
    if ! timeout --foreground -k 2 10 nordvpn logout >/dev/null 2>&1; then
      echo 'Could not confirm sign-out.'
      result=1
    fi
  fi
  if [[ $prompted == yes ]]; then
    echo 'Revoke the trial token in Nord Account if it is still listed.'
  fi
  exit "$result"
}

main() {
  if [[ $# != 1 || $1 != --live || ! -f /.dockerenv || ! -t 0 || ! -t 1 || ! -t 2 ]]; then
    echo 'Start this check with the token trial launcher.'
    exit 2
  fi
  stage='firewall preflight'
  prompted=no
  signed_in=no
  trap finish EXIT
  trap 'exit 130' INT HUP TERM
  echo 'Checking the firewall and VPN client before sign-in.'
  check_block baseline
  stage='client startup'
  start_client >/dev/null 2>&1
  stage='kill switch preflight'
  check_stopped
  stage='token sign-in'
  stty -echo
  prompted=yes
  echo 'Use a fresh 30-day NordVPN token. Input stays hidden. Ctrl+C cancels.'
  timeout --foreground -k 3 180 nordvpn login --token
  signed_in=yes
  echo 'Checking the US and Germany. This may take several minutes.'
  exercise
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
