# CARTA Desktop for Windows

This package runs the Windows Electron shell natively and runs the bundled CARTA 6.0.0 Linux backend inside WSL 2. Every path passed to CARTA is an absolute POSIX path in the selected WSL distro.

## Supported environment

- Windows 10 or Windows 11, x64
- WSL 2
- An x86-64 Ubuntu distro named `Ubuntu` by default
- Node.js 22.12 or later for development

WSL 1, Windows on ARM, automatic WSL installation, code signing, automatic publishing, and CASA data updates are outside this package's scope.

## Payload

Place the Linux AppDir payload at `Windows_electron/carta`. The directory is intentionally ignored by Git. It must contain at least:

```text
carta/
  bin/carta_backend
  etc/data/
  lib/
  share/carta/frontend/index.html
  carta.png
```

`npm run dist` checks this structure before packaging it as an Electron `extraResource`.

## Development

```powershell
cd Windows_electron
npm install
npm run check
npm test
npm run smoke:wsl
npm run smoke:electron
npm start
```

Use another compatible WSL distro with either:

```powershell
$env:CARTA_WSL_DISTRO = 'Ubuntu-24.04'
npm start
```

or:

```powershell
npm start -- --wsl-distro=Ubuntu-24.04
```

CARTA backend flags must follow `--` so Electron options cannot leak into the backend:

```powershell
npm start -- D:\data\cube.fits -- --verbosity=5 --read_only_mode
```

## Build

```powershell
npm run dist
```

This creates an unsigned, per-user, x64 NSIS installer in `dist/`. The installer associates `.fits`, `.fit`, and `.fts` files with CARTA. Code signing is disabled, while CARTA icon and executable metadata editing remain enabled.

## Path behavior

The Path Gateway is the only module allowed to create Carta-facing paths. It supports:

- Windows drive paths such as `C:\data\cube.fits` and `D:\science data\cube.fits`
- relative Windows paths
- absolute POSIX paths such as `/mnt/d/data/cube.fits`
- UNC paths for the selected distro, such as `\\wsl.localhost\Ubuntu\home\user\cube.fits`
- Unicode, spaces, and multiple files

Generic SMB paths such as `\\server\share\cube.fits` must first be mounted inside WSL and then supplied as a POSIX path. Symlinks are not expanded. CARTA is not restricted with `--top_level_folder`, so `/mnt/c`, `/mnt/d`, other WSL mounts, and the WSL filesystem remain accessible.

## Runtime behavior

- Electron is single-instance; later invocations create a new CARTA window in the existing process.
- Each window owns one backend session, auth token, port, Linux PID, and process group.
- The backend listens only on `127.0.0.1`.
- Closing a window sends `SIGTERM` to its process group, then `SIGKILL` only after a timeout.
- Tokens travel to WSL over stdin and are neither command-line arguments nor desktop log fields.
- Drag/drop and **File → Open FITS Files** translate and validate every path before calling the frontend adapter.
- Electron diagnostics are written under `%APPDATA%\CARTA\logs`; backend logs remain under `~/.carta/log` in WSL.

See [architecture.md](docs/architecture.md), the [glossary](docs/GLOSSARY.md), and the ADRs in [docs/adr](docs/adr).
