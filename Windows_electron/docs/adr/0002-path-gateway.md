# ADR 0002: Translate every Carta-facing path at one seam

- Status: Accepted
- Date: 2026-09-17

## Context

CLI, Explorer associations, dialogs, drag/drop, defaults, and packaged resource lookup all produce paths in different forms. Passing any Windows path to CARTA violates its POSIX-only contract.

## Decision

Every ingress must call `PathGateway`. Downstream modules hold only absolute WSL Paths. Support all Windows drive letters, POSIX paths, and selected-distro WSL UNC paths. Reject generic SMB UNC paths unless users supply an already-mounted POSIX path. Validate existence inside WSL and preserve symlinks.

## Consequences

Path policy has one interface and one test surface. `/mnt/c`, `/mnt/d`, other mounts, and WSL-native storage all work. Multi-file operations can retain valid items while reporting invalid ones.
