FROM docker.io/library/debian:13-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

# Check each download against Nord's signed Debian package index.
RUN set -eu; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
        amd64) sha=9d9068f3c83d839597b724b6b93359f0ae06e75df600f1cd601c2fe028cb173e ;; \
        arm64) sha=901ae348cc4260701838d445f872647efa6289a6521605e9075a0f78f8e1f5a4 ;; \
        *) exit 2 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl iptables nftables; \
    url="https://repo.nordvpn.com/deb/nordvpn/debian/pool/main/n/nordvpn"; \
    curl -qfsS --proto '=https' --max-time 120 "$url/nordvpn_6.2.1_${arch}.deb" -o /tmp/client.deb; \
    echo "$sha  /tmp/client.deb" | sha256sum -c -; \
    apt-get install -y --no-install-recommends /tmp/client.deb; \
    mv /var/lib/nordvpn/data /usr/local/share/nordvpn-data; \
    rm -f /tmp/client.deb; \
    rm -rf /var/lib/apt/lists/*

COPY --chmod=0755 check.sh /usr/local/lib/check.sh
# Only the NordVPN daemon gets this directory in PATH.
RUN mkdir /usr/local/lib/nord-trial && ln -s ../check.sh /usr/local/lib/nord-trial/sysctl
ENTRYPOINT ["timeout", "--foreground", "--kill-after=15", "600", "/bin/bash", "/usr/local/lib/check.sh"]
