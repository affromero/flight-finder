# The launcher supplies only pinned, public inputs. Build without network.
FROM docker.io/library/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS prepare
WORKDIR /trial
COPY reader.tgz country.tgz ./
RUN set -eu; \
    db=node_modules/@ip-location-db/geolite2-country-mmdb; \
    mkdir -p "$db" node_modules/mmdb-lib; \
    tar -xzf reader.tgz --strip-components=1 -C node_modules/mmdb-lib; \
    tar -xzf country.tgz --strip-components=1 -C "$db"; \
    cp -L /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /trial/
COPY apps/ apps/
COPY scripts/ scripts/
RUN chmod -R a+rX apps scripts node_modules

FROM docker.io/curlimages/curl:8.24.0@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c
COPY --from=prepare /usr/local/bin/node /usr/local/bin/node
COPY --from=prepare /trial/libstdc++.so.6 /trial/libgcc_s.so.1 /usr/lib/
WORKDIR /trial
COPY --from=prepare /trial/node_modules node_modules
COPY --from=prepare /trial/apps apps
COPY --from=prepare /trial/scripts scripts
USER curl_user
ENTRYPOINT ["timeout", "-k", "5", "360", "node", "scripts/vpn/nordvpn/unraid/probe.ts"]
CMD ["--check"]
