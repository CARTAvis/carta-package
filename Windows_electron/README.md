# CARTA Desktop for Windows

This package runs the Windows Electron shell natively and runs the bundled CARTA 6.0.0 Linux backend inside WSL 2. Every path passed to CARTA is an absolute POSIX path in the selected WSL distro.

## Supported environment

- Windows 10 or Windows 11, x64
- WSL 2
- An x86-64 Ubuntu distro named `Ubuntu` by default
- Node.js 22.12 or later for development

WSL 1, Windows on ARM, automatic WSL installation, code signing, automatic publishing, and CASA data updates are outside this package's scope. CASA measures data is refreshed when a new application release is assembled; it is never downloaded during application startup.

## Payload

Place the Linux AppDir payload at `Windows_electron/carta`. The directory is intentionally ignored by Git. It must contain at least:

```text
carta/
  bin/carta_backend
  etc/data/
  lib/
  share/carta/frontend/index.html
```

`package.json` records the payload's backend version as `"cartaBackendVersion"`, separately from the desktop `"version"`. `npm run dist` checks this structure and runs `carta_backend --version` in WSL before packaging the payload as an Electron `extraResource`; the build stops if the reported version differs. An installed app makes the same check at startup and reports `BACKEND_VERSION_MISMATCH` if the installation was damaged.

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

This creates an unsigned, per-user, x64 NSIS installer in `dist/`. The installer associates `.fits`, `.fit`, and `.fts` files with CARTA. Code signing remains disabled, but executable resource editing stays enabled so the CARTA icon from `src/resources/carta.png` is embedded in the application.

To publish a build, follow [docs/release.md](docs/release.md).

## Application updates

Installed builds check for an application update 5 seconds after startup. **CARTA → Check for Updates...** performs an immediate visible check. When an update is found, CARTA asks before downloading it and offers **Update**, **Remind me in 7 days**, or **Skip this version**. Downloads show a small progress window with cancel and retry actions. Once ready, CARTA offers **Restart now** or **Later**. Restarting first stops every owned WSL backend session and then launches the NSIS updater; **Later** leaves the downloaded update for installation when CARTA next exits.

**CARTA → Close Window** (`Ctrl+W`) closes only the focused CARTA window and its backend. **CARTA → Quit CARTA** (`Ctrl+Q`) closes all CARTA windows and stops all backends; when multiple windows are open, it first asks for confirmation.

The production feed is the public GitHub repository `CARTAvis/carta`. A release must contain these three matching assets produced by `npm run dist`:

```text
CARTA-<version>-Windows-x64.exe
CARTA-<version>-Windows-x64.exe.blockmap
latest.yml
```

`npm run dist` uses `--publish never`, so it never uploads or publishes a release. Uploading assets and creating the GitHub Release remain explicit release-engineering steps. Draft releases are ignored; prereleases are accepted only by a prerelease build or when `CARTA_UPDATE_ALLOW_PRERELEASE=1` is set.

### Local end-to-end update test

A test repository is not required. Use a locally served generic feed:

1. Build and install the baseline version, currently 6.0.0:

   ```powershell
   npm run dist
   .\dist\CARTA-6.0.0-Windows-x64.exe
   ```

2. Build a higher-version update without editing or committing `package.json`:

   ```powershell
   npx electron-builder --win nsis --x64 --publish never --config.extraMetadata.version=6.0.1
   ```

3. In one terminal, serve the generated installer, blockmap, and `latest.yml`:

   ```powershell
   npm run serve:updates
   ```

   To slow the installer download and observe progress states, pass a limit in KB/s:

   ```powershell
   npm run serve:updates -- 512
   ```

   The default is unlimited. `CARTA_UPDATE_THROTTLE_KBPS` can also be used when the server is started directly; a limit given on the command line takes precedence.

4. Start the installed 6.0.0 build from another terminal with the test feed override:

   ```powershell
   $env:CARTA_UPDATE_URL = 'http://127.0.0.1:8080'
   & "$env:LOCALAPPDATA\Programs\CARTA\CARTA.exe"
   ```

5. Select **CARTA → Check for Updates...**, choose **Update**, wait for the download, then choose **Restart now**. Confirm that CARTA reports 6.0.1 and that no `carta_backend` process from the old app remains. Repeat once with **Later**, exit CARTA normally, and confirm that the update is installed on the next launch.

For a GitHub-specific integration test, a separate **public** test repository is recommended so production releases are not polluted. Upload the same three files and launch the baseline app with `CARTA_UPDATE_URL=https://github.com/<owner>/<repo>/releases/latest/download`. A private test repository requires authenticated update requests and is not covered by the public desktop feed.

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
- Drag/drop translates and validates every path before calling the frontend adapter.
- Electron diagnostics are written under `%APPDATA%\CARTA\logs`; backend logs remain under `~/.carta/log` in WSL.
- The Windows application updater does not launch `casa_data_autoupdate`; an independent `CasaDataUpdater` is future work. Until then, CASA measures data is refreshed when a complete application release is assembled.

See [architecture.md](docs/architecture.md), the [glossary](docs/GLOSSARY.md), and the ADRs in [docs/adr](docs/adr).
