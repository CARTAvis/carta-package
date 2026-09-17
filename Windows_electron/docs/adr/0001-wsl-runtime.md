# ADR 0001: Execute the Linux backend in the selected WSL 2 distro

- Status: Accepted
- Date: 2026-09-17

## Context

The available CARTA payload is an x86-64 Linux ELF with bundled shared libraries. CARTA accepts POSIX paths, while Electron receives Windows paths and events.

## Decision

Run the payload in place from its DrvFS path through `wsl.exe --distribution <distro> --exec`. Default to `Ubuntu`, allow CLI/environment overrides, and require WSL 2 x86-64. Do not copy the 520 MB payload into WSL ext4 and do not install or terminate a distro.

## Consequences

Development and installed builds use one payload. Startup includes an explicit WSL/payload preflight. Windows on ARM and WSL 1 are unsupported. DrvFS performance is accepted to avoid duplicated, stale payloads.
