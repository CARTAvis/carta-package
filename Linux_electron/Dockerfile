# Packages the Linux Electron version of CARTA. Runs on x86_64 and arm64 hosts, and packages for both.
FROM node:24-bookworm-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates file squashfs-tools && \
    rm -rf /var/lib/apt/lists/*
