#!/usr/bin/env bash

# Sourced by install.sh. Never source the saved configuration as shell code.
saved_network_value() {
  [ -f "$FLIGHT_FINDER_DIR/.env" ] || return 0
  sed -n "s/^$1=//p" "$FLIGHT_FINDER_DIR/.env" | tail -n 1
}

lan_ip() {
  if [ "$OS" = macos ]; then
    ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true
  else
    hostname -I 2>/dev/null | awk '{print $1}' || true
  fi
}

port_in_use() {
  if command -v lsof >/dev/null; then
    lsof -i :"$1" >/dev/null 2>&1
  elif command -v ss >/dev/null; then
    ss -tln | grep -q ":$1 "
  elif command -v netstat >/dev/null; then
    netstat -tln 2>/dev/null | grep -q ":$1 "
  else
    return 1
  fi
}

configure_install_network() {
  local saved_port existing_web installed_port
  saved_port=$(saved_network_value HOST_PORT)
  if [ -n "$saved_port" ]; then
    HOST_PORT="$saved_port"
  fi
  [[ "$HOST_PORT" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$HOST_PORT" -le 65535 ] || fail "HOST_PORT must be between 1 and 65535, without leading zeros"
  while port_in_use "$HOST_PORT"; do
    existing_web=""
    if [ -f "$FLIGHT_FINDER_DIR/docker-compose.yml" ]; then
      existing_web=$($DC -f "$FLIGHT_FINDER_DIR/docker-compose.yml" ps -q web)
    fi
    if [ -n "$existing_web" ]; then
      installed_port=$($CONTAINER_CMD inspect --format '{{(index (index .NetworkSettings.Ports "3003/tcp") 0).HostPort}}' "$existing_web")
      [ "$installed_port" = "$HOST_PORT" ] && break
    fi
    [ -z "$saved_port" ] || fail "Saved port $HOST_PORT is occupied by another service. Free it before reinstalling."
    warn "Port ${HOST_PORT} is already in use."
    if [ "${FLIGHT_FINDER_YES:-}" = 1 ]; then
      HOST_PORT=$((HOST_PORT + 1))
    else
      local selected_port
      read -rp "  Enter a different port [default: $((HOST_PORT + 1))]: " selected_port < /dev/tty
      HOST_PORT="${selected_port:-$((HOST_PORT + 1))}"
    fi
    [[ "$HOST_PORT" =~ ^[1-9][0-9]{0,4}$ ]] && [ "$HOST_PORT" -le 65535 ] || fail "HOST_PORT must be between 1 and 65535, without leading zeros"
  done
  INSTALL_BIND_ADDRESS="${HOST_BIND_ADDRESS:-$(saved_network_value HOST_BIND_ADDRESS)}"
  derive_install_origins
  ok "Using port ${HOST_PORT}"
}

# Shared by fresh installation and host-side update migration. Never infer trust
# from a browser request or a container's bridge address.
derive_install_origins() {
  INSTALL_LAN_IP=""
  INSTALL_PASSWORD_ORIGINS="[\"http://localhost:${HOST_PORT}\",\"http://127.0.0.1:${HOST_PORT}\",\"http://[::1]:${HOST_PORT}\""
  if [ "$INSTALL_BIND_ADDRESS" != 127.0.0.1 ] && [ "$INSTALL_BIND_ADDRESS" != ::1 ]; then
    INSTALL_LAN_IP=$(lan_ip)
    if [[ "$INSTALL_LAN_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      INSTALL_PASSWORD_ORIGINS+=",\"http://${INSTALL_LAN_IP}:${HOST_PORT}\""
    else
      INSTALL_LAN_IP=""
    fi
  fi
  INSTALL_PASSWORD_ORIGINS+="]"
}

wait_for_install_access() {
  local timeout="${FLIGHT_FINDER_STARTUP_TIMEOUT:-180}" deadline
  [[ "$timeout" =~ ^[1-9][0-9]{0,4}$ ]] || fail "FLIGHT_FINDER_STARTUP_TIMEOUT must be a positive number of seconds"
  deadline=$((SECONDS + timeout))
  until curl --max-time 2 -sf "http://localhost:${HOST_PORT}/api/health" >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || fail "App did not become healthy. Run 'flight-finder logs' to diagnose startup."
    sleep 1
  done
  if ! curl --max-time 10 -fsS -H "Origin: http://localhost:${HOST_PORT}" -H 'Content-Type: application/json' \
    --data '{}' "http://localhost:${HOST_PORT}/api/access/check-origin" >/dev/null; then
    fail "Local access is not allowed by the instance configuration. Run 'flight-finder access origin http://localhost:${HOST_PORT}' or configure SIDEDOOR_PASSWORD_ORIGINS, then restart."
  fi
}

print_install_connections() {
  printf '\nConnection addresses must be configured before login.\n'
  printf '  Local: http://localhost:%s\n' "$HOST_PORT"
  if [ -n "$INSTALL_LAN_IP" ]; then
    printf '  LAN candidate: http://%s:%s\n' "$INSTALL_LAN_IP" "$HOST_PORT"
    printf '  An explicit SIDEDOOR_PASSWORD_ORIGINS list takes precedence over detected addresses.\n'
  fi
  printf '\nFor a reverse proxy, Cloudflare tunnel, or Tailscale HTTPS address:\n'
  printf '  flight-finder access origin https://your-hostname\n'
  printf 'Run that command locally after obtaining the address, before opening it.\n'
  printf 'Temporary tunnel addresses must be configured again when they change.\n'
  printf 'Use SIDEDOOR_PASSWORD_ORIGINS in the installed configuration for additional exact origins.\n'
}

# The installer and both launchers use the same project-scoped overlay.
render_expressvpn_compose() {
  local image
  case "$1" in
    amd64) image='docker.io/misioslav/expressvpn:14.4.0.16799@sha256:fc6b68583b774e4a7352f429cdae89d0d89a745195e140f54bc2e653b0976130' ;;
    arm64) image='docker.io/misioslav/expressvpn:14.4.0.16799-arm64@sha256:95e1983225a7c85bf377ba633e26bab62a88aea2e0d41addc85537785596ade0' ;;
    *) return 1 ;;
  esac
  cat <<VPN_IMAGE
# Only the ExpressVPN service gets access to the tunnel and the activation code.
# The activation code belongs only in .env.expressvpn as CODE, with mode 0600.
services:
  expressvpn:
    image: $image
    platform: linux/$1
VPN_IMAGE
  cat <<'VPN_SERVICES'
    restart: unless-stopped
    cap_add: [NET_ADMIN, SYS_PTRACE]
    devices:
      - /dev/net/tun:/dev/net/tun
    networks: [expressvpn]
    env_file: .env.expressvpn
    environment:
      SERVER: smart
      PROTOCOL: auto
      NETWORK: "on"
      SOCKS: "on"
      SOCKS_PORT: "1080"
      SOCKS_LOGS: "false"
      CONTROL_SERVER: "on"
      CONTROL_PORT: "8000"
      CONTROL_AUTH_TYPE: api_key
      CONTROL_API_KEY: ${EXPRESSVPN_CONTROL_KEY:?Missing ExpressVPN control key}
      CONTROL_AUTH_ROUTES: "GET /v1/status,GET /v1/servers,GET /v1/publicip/ip,POST /v1/connect,POST /v1/disconnect"
    healthcheck:
      test: ["CMD", "expressvpnctl", "status"]
      interval: 30s
      timeout: 10s
      retries: 3

  web:
    networks: [default, expressvpn]
    environment:
      EXPRESSVPN_CODE: ""
      EXPRESSVPN_API_URL: http://expressvpn:8000
      EXPRESSVPN_SOCKS_URL: socks5://expressvpn:1080
      EXPRESSVPN_CONTROL_KEY: ${EXPRESSVPN_CONTROL_KEY:?Missing ExpressVPN control key}

networks:
  expressvpn:
    driver: bridge
VPN_SERVICES
}

explain_expressvpn_access() {
  printf '%s\n' 'The ExpressVPN community container uses NET_ADMIN and /dev/net/tun for the tunnel.'
  printf '%s\n' 'SYS_PTRACE lets ExpressVPN inspect its own processes.'
}

confirm_expressvpn() {
  local answer
  printf '  %s [y/N] ' "$1"
  IFS= read -r answer </dev/tty || return 1
  [[ "$answer" = [yY] ]]
}

read_expressvpn_code() {
  local value
  printf '  ExpressVPN activation code from https://www.expressvpn.com/setup (hidden): ' >/dev/tty
  IFS= read -rs value </dev/tty || return 1
  printf '\n' >/dev/tty
  printf '%s' "$value"
}

expressvpn_arch() {
  local arch
  case "$CONTAINER_CMD" in
    podman) arch=$(podman info --format '{{.Host.Arch}}') || return 1 ;;
    docker) arch=$(docker info --format '{{.Architecture}}') || return 1 ;;
    *) return 1 ;;
  esac
  case "$arch" in
    amd64|x86_64) echo amd64 ;;
    arm64|aarch64) echo arm64 ;;
    *) return 1 ;;
  esac
}

vpn_overlay_digest() {
  awk '{sub(/\r$/, ""); print}' "$1" | openssl dgst -sha256 | awk '{print $NF}'
}

# Check an existing deployment before replacing any of its files.
plan_install_vpn() {
  local cfg="$FLIGHT_FINDER_DIR/.env" secret="$FLIGHT_FINDER_DIR/.env.expressvpn"
  local overlay="$FLIGHT_FINDER_DIR/docker-compose.vpn.yml" code key file digest
  VPN_PLAN=skip
  for file in "$FLIGHT_FINDER_DIR"/.env.vpn.??????; do
    [ ! -d "$file" ] || fail "Found unfinished ExpressVPN setup in $file. Check those files before retrying."
  done
  for file in "$cfg" "$secret" "$overlay"; do
    if [ -L "$file" ] || { [ -e "$file" ] && [ ! -f "$file" ]; }; then
      fail "ExpressVPN setup requires regular configuration files."
    fi
  done
  if [ -f "$cfg" ]; then
    awk '/^[[:space:]]*(export[[:space:]]+)?EXPRESSVPN_(CONTROL_KEY|CODE)[[:space:]]*=/ {
      if ($0 !~ /^EXPRESSVPN_(CONTROL_KEY|CODE)=/ || ++seen[substr($0,1,index($0,"="))] > 1) exit 1
    }' "$cfg" || fail "Resolve duplicate or custom ExpressVPN settings before reinstalling."
  fi
  code=$(saved_network_value EXPRESSVPN_CODE)
  key=$(saved_network_value EXPRESSVPN_CONTROL_KEY)
  if [ "$code" = file:.env.expressvpn ]; then
    [[ "$key" =~ ^[0-9a-f]{64}$ ]] && [ -f "$secret" ] && [ -f "$overlay" ] ||
      fail "ExpressVPN configuration is incomplete. Restore the missing files or control key."
    awk 'NR != 1 || !/^CODE=[a-zA-Z0-9_+=-]+$/ { exit 1 } END { if (NR != 1) exit 1 }' "$secret" ||
      fail "Expected one CODE entry in .env.expressvpn."
    VPN_ARCH=$(expressvpn_arch) || fail "ExpressVPN requires an AMD64 or ARM64 container engine."
    cmp -s "$overlay" <(render_expressvpn_compose "$VPN_ARCH") ||
      fail "ExpressVPN has a custom overlay or a different engine architecture. Review it manually before reinstalling."
    VPN_PLAN=keep
    return 0
  fi
  if [ -f "$secret" ] || [ -n "$key" ]; then
    fail "Found custom ExpressVPN settings. Review them manually before reinstalling."
  fi
  if [ -z "$code" ]; then
    [ "${FLIGHT_FINDER_YES:-}" != 1 ] || return 0
    printf '\nOptional ExpressVPN comparisons require a subscription.\n'
    explain_expressvpn_access
    confirm_expressvpn "Set up ExpressVPN?" || return 0
    [ ! -f "$overlay" ] || fail "A custom VPN overlay already exists. Review it before enabling ExpressVPN."
    VPN_PLAN=create
  else
    [ -f "$overlay" ] || fail "A saved ExpressVPN code has no matching overlay. Check the installation before retrying."
    digest=$(vpn_overlay_digest "$overlay")
    # Only the two published, unmodified legacy templates may be migrated.
    case "$digest" in
      ab78776795577a92a83ac73e6b549612def0a4c954683f7dd3b7cdbe11350703|4b8bd2754c5ea04a0b283b00d5164eaf5eac993a357a24b1f73fbaee7e7da453) ;;
      *) fail "Found a custom ExpressVPN overlay. Review it manually before reinstalling." ;;
    esac
    [[ "$code" =~ ^[a-zA-Z0-9_+=-]+$ ]] || fail "Check the saved ExpressVPN code before upgrading."
    [ "${FLIGHT_FINDER_YES:-}" != 1 ] || fail "Rerun the installer interactively to upgrade ExpressVPN."
    warn "ExpressVPN needs a new community container."
    explain_expressvpn_access
    confirm_expressvpn "Replace the original overlay and move its saved code to .env.expressvpn?" ||
      fail "Kept the existing ExpressVPN configuration. Installation stopped before replacing it."
    VPN_PREVIOUS_DIGEST=$digest
    VPN_PLAN=upgrade
  fi
  VPN_ARCH=$(expressvpn_arch) || fail "ExpressVPN requires an AMD64 or ARM64 container engine."
  if [ "$VPN_ARCH" = arm64 ] && ! confirm_expressvpn "Use the experimental ARM64 ExpressVPN image?"; then
    [ "$VPN_PLAN" = create ] || fail "Existing ExpressVPN setup unchanged. Upgrade canceled."
    VPN_PLAN=skip
  fi
}

# The last rename commits the new setup. Until then restore only files
# this install replaced. Leave the backup for recovery if restoration fails.
finish_install_vpn() {
  trap '' HUP INT TERM
  local stage="$1" secret="$FLIGHT_FINDER_DIR/.env.expressvpn"
  local overlay="$FLIGHT_FINDER_DIR/docker-compose.vpn.yml"
  if [ -f "$stage/config" ]; then
    if [ ! -e "$stage/overlay" ] && [ -f "$overlay" ] && [ ! -L "$overlay" ]; then
      cmp -s "$overlay" <(render_expressvpn_compose "$VPN_ARCH") ||
        fail "ExpressVPN overlay changed. Check $stage before retrying."
      if [ -f "$stage/previous" ]; then
        mv "$stage/previous" "$overlay" || fail "Restore the previous ExpressVPN overlay from $stage."
      else
        rm -f "$overlay"
      fi
    fi
    if [ ! -e "$stage/secret" ] && [ -f "$secret" ] && [ ! -L "$secret" ]; then
      cmp -s "$secret" <(printf 'CODE=%s\n' "$2") ||
        fail "ExpressVPN code file changed. Check $stage before retrying."
      rm -f "$secret"
    fi
  fi
  rm -f "$stage"/{config,secret,overlay,previous}
  rmdir "$stage"
}

write_install_vpn() (
  set +x
  umask 077
  local cfg="$FLIGHT_FINDER_DIR/.env" key overlay="$FLIGHT_FINDER_DIR/docker-compose.vpn.yml"
  # Bash 3 drops function locals before running EXIT on errors. Keep the
  # trap inputs in this subshell so cleanup also works on macOS.
  export -n vpn_code vpn_stage
  case "$VPN_PLAN" in
    skip) return 0 ;;
    keep) chmod 600 "$cfg" "$FLIGHT_FINDER_DIR/.env.expressvpn"; return 0 ;;
    create) vpn_code=$(read_expressvpn_code) || fail "Could not read the ExpressVPN activation code." ;;
    upgrade) vpn_code=$(saved_network_value EXPRESSVPN_CODE) ;;
    *) fail "Unknown ExpressVPN setup selection." ;;
  esac
  [[ "$vpn_code" =~ ^[a-zA-Z0-9_+=-]+$ ]] || fail "Enter only the ExpressVPN activation code. No VPN files were written."
  key=$(openssl rand -hex 32) || fail "Could not generate the ExpressVPN control key."
  [[ "$key" =~ ^[0-9a-f]{64}$ ]] || fail "Invalid ExpressVPN control key."
  vpn_stage=$(mktemp -d "$FLIGHT_FINDER_DIR/.env.vpn.XXXXXX") || fail "Cannot stage ExpressVPN setup."
  trap 'finish_install_vpn "$vpn_stage" "$vpn_code"' EXIT
  trap 'exit 1' HUP INT TERM
  if [ "$VPN_PLAN" = upgrade ]; then
    cp -p "$overlay" "$vpn_stage/previous"
    [ "$(vpn_overlay_digest "$vpn_stage/previous")" = "$VPN_PREVIOUS_DIGEST" ] ||
      fail "ExpressVPN overlay changed during setup. Check it before retrying."
  elif [ -e "$overlay" ] || [ -L "$overlay" ]; then
    fail "A VPN overlay appeared during setup. Check it before retrying."
  fi
  if [ -e "$FLIGHT_FINDER_DIR/.env.expressvpn" ] || [ -L "$FLIGHT_FINDER_DIR/.env.expressvpn" ]; then
    fail "An ExpressVPN code file appeared during setup. Check it before retrying."
  fi
  render_expressvpn_compose "$VPN_ARCH" > "$vpn_stage/overlay"
  printf 'CODE=%s\n' "$vpn_code" > "$vpn_stage/secret"
  # Older desktop and CLI launchers use a nonempty EXPRESSVPN_CODE to
  # select the overlay. Keep only a file reference in their shared config.
  {
    awk '!/^EXPRESSVPN_(CODE|CONTROL_KEY)=/' "$cfg"
    printf 'EXPRESSVPN_CODE=file:.env.expressvpn\nEXPRESSVPN_CONTROL_KEY=%s\n' "$key"
  } > "$vpn_stage/config"
  mv "$vpn_stage/secret" "$FLIGHT_FINDER_DIR/.env.expressvpn"
  mv "$vpn_stage/overlay" "$overlay"
  mv "$vpn_stage/config" "$cfg"
  ok "ExpressVPN configured. Choose ExpressVPN in Settings after startup."
)

select_install_compose() {
  [ "$VPN_PLAN" != skip ] || return 0
  COMPOSE_FILE=docker-compose.yml
  if [ -f "$FLIGHT_FINDER_DIR/docker-compose.override.yml" ]; then
    COMPOSE_FILE+=:docker-compose.override.yml
  fi
  export COMPOSE_FILE="$COMPOSE_FILE:docker-compose.vpn.yml"
}
