# ADR 0004: Update the complete application from GitHub Releases

- Status: Accepted
- Date: 2026-09-17

## Context

CARTA Desktop needs in-app updates, while CASA measures data must remain release-pinned inside the bundled Carta Payload until a separate data updater is designed. macOS has an existing Electron updater, but its custom `.app` replacement flow is not reusable for Windows. Windows already produces NSIS metadata (`latest.yml` and a blockmap) suitable for electron-updater.

## Decision

Use `electron-updater` with the `CARTAvis/carta` public GitHub Releases feed. Check once after startup and on explicit user request. Ask before downloading, persist seven-day reminders and skipped versions, show a small progress window with cancellation/retry, and ask before restarting. Stop all owned WSL backend sessions before `quitAndInstall` closes Electron windows. Permit a `CARTA_UPDATE_URL` generic-feed override for isolated local or public test-repository verification.

The Windows updater never invokes `casa_data_autoupdate`. Until a separate `CasaDataUpdater` is designed, CASA measures data changes only when a complete application update is built and released.

## Consequences

Every release must publish the installer, blockmap, and `latest.yml` together. Release publication remains manual. Local end-to-end testing needs two monotonically increasing application versions but no external repository. Current unsigned builds can test updater mechanics but do not provide Windows publisher trust; a qualifying open-source signing service or a trusted production certificate remains a release-engineering decision.

Until that signing pipeline exists, `signAndEditExecutable` remains disabled. Modifying Electron's executable resources without re-signing invalidates its upstream signature and is blocked by Windows Device Guard on managed systems.
