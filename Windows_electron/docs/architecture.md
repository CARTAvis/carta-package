# Architecture

The Electron main process is an orchestrator. Platform complexity is concentrated behind three deep module interfaces:

```text
Explorer / CLI / file association / dialog / drag-drop
                         │
                         ▼
                  PathGateway
              NativeWindowsPath → WslPath
                         │
                         ▼
       ┌────────── BackendSession ──────────┐
       │ WslGateway + launcher + readiness │
       └────────────────────────────────────┘
                         │
                         ▼
             CARTA backend in WSL 2
                         │ localhost + token
                         ▼
             compiled CARTA frontend
```

## Module interfaces

### `WslGateway`

- `preflight()` verifies the distro, WSL 2, and x86-64.
- `windowsToWslPath(path)` performs argument-safe `wslpath` conversion.
- `pathExists(path)` validates inside the selected distro.
- `exec(command, args)` is the sole WSL command interface.

Its implementation owns UTF-8/UTF-16 output decoding, timeouts, `wsl.exe` argv construction, and error normalization.

### `PathGateway`

- `translate(path)` returns one validated WSL Path.
- `translateMany(paths)` returns accepted paths and per-item rejections.

The interface guarantees absolute POSIX output and never expands symlinks. The implementation owns every native path shape and is shared by every ingress.

### `BackendSession`

- `start({baseDirectory, backendArgs})` resolves only after the backend HTTP endpoint is ready.
- `stop()` is idempotent and performs exact process-group cleanup.

The implementation hides token delivery, launcher argv, port discovery, readiness polling, Linux PID capture, TERM/KILL escalation, and `wsl.exe` attachment.

## Security properties

- Browser windows use `contextIsolation`, disabled Node integration, and the Electron sandbox.
- The preload exposes four narrow loading-page actions and a validated file-drop channel.
- IPC senders must belong to a tracked CARTA window.
- The backend binds only to `127.0.0.1` and uses a random token per window.
- The token is supplied over stdin and omitted from desktop logs.
- User paths are passed as argv entries, never shell fragments.
- The frontend adapter embeds only base64 data in a fixed script template.

## Failure behavior

The loading page reports which phase failed: WSL preflight, path translation, backend startup, or frontend load. It offers retry, diagnostics copying, and WSL setup help. A failed startup retains no intentionally running backend; Carta's own initial/exit timeouts are secondary safeguards.

## Application updates

`UpdateManager` is the sole interface to `electron-updater`. It hides the startup/manual checks, GitHub versus generic feeds, persisted skip/remind choices, download progress UI, user prompts, cancellation/retry, and install handoff. Before `quitAndInstall`, it crosses the existing backend-session seam through `prepareToQuit()` so every WSL process group is stopped before Electron closes its windows.

The current update unit is the complete Windows application, including the Carta Payload and bundled CASA measures data. A separate `CasaDataUpdater` is intentionally deferred and must not be implemented by invoking the macOS `casa_data_autoupdate` script.
