# Releasing CARTA Desktop for Windows

This runbook is for whoever publishes the Windows build. It covers the first
release (an **unsigned preview** attached to an existing CARTA release) and the
steps every later release must repeat.

## How Windows updates find a release

Installed builds use `electron-updater` with the GitHub feed `CARTAvis/carta`.
On each check the app reads `latest.yml` from the **latest non-prerelease**
release and compares its version with the installed one.

- `latest.yml` is the Windows file name. electron-updater derives it from the
  channel `latest` plus a platform suffix: none on Windows, `-mac` on macOS, so
  it sits next to `latest-mac.yml` in the same release without conflict. Do not
  rename it; a custom channel would also turn on `allowDowngrade`.
- A release that lacks the Windows files breaks Windows updates. A background
  check then fails silently (logged only); **CARTA → Check for Updates...**
  shows an error. Every CARTA release after the first Windows one must carry
  the three Windows files below.
- Draft releases are ignored. Prereleases are seen only by prerelease builds,
  or when `CARTA_UPDATE_ALLOW_PRERELEASE=1` is set.

Each Windows release consists of exactly these three files from the same
`npm run dist` run:

```text
CARTA-<version>-Windows-x64.exe
CARTA-<version>-Windows-x64.exe.blockmap
latest.yml
```

## Decisions

| Decision | Status |
|---|---|
| Sign the installer? | **Decided: the first release is unsigned.** Apply to SignPath Foundation afterwards; it requires an existing public release and a CI build. |
| Which GitHub release gets the files? | Open. Recommended: add them to the existing `v6.0.0` release, so 6.0.0 users get updates once a later release includes Windows files. |
| Decouple the desktop version from the backend version? | **Decided: keep the numbers equal, but not tied in code.** `"version"` (desktop) and `"cartaBackendVersion"` (bundled backend) are separate fields in `package.json` and normally hold the same CARTA version. Windows shares its releases and update feed with macOS, so a Windows-only release would break macOS updates whatever its number; a separate Windows feed is a later decision for the CARTA team, and would then only need a different `"version"`. |

## Before the release

### Code

- [ ] Merge the `zhenkai/windows` branch into `master` through a reviewed PR.
- [ ] Build from a clean checkout of the release commit on `master`.

### Payload

`Windows_electron/carta` is ignored by Git (see the README's Payload section).
Use the x86-64 Linux AppDir of the CARTA version being released. Confirm with
whoever builds the AppImage which artifact that is, and note it in the release
notes.

Set both `"version"` and `"cartaBackendVersion"` in `package.json` to that
version. `npm run dist` runs the payload's `carta_backend --version` in WSL
(the `Ubuntu` distro, or `CARTA_WSL_DISTRO`) and stops if it does not report
`"cartaBackendVersion"`. The build machine therefore needs WSL 2 with that
distro.

### Build

```powershell
npm ci
npm run dist
Get-FileHash .\dist\CARTA-*-Windows-x64.exe -Algorithm SHA256
```

`npm run dist` runs the syntax check, the unit tests and the payload
structure and backend version checks before packaging. Confirm the installer
is about 230 MB; a file of a few hundred KB is a failed build.

On a machine with Smart App Control enforced, electron-builder fails with
`spawn UNKNOWN` while it runs the freshly built, unsigned installer to extract
the uninstaller. A retry sometimes works and sometimes fails every time (it did
on 2026-12-02). Build the release on a machine without Smart App Control
enforced, such as a CI runner.

### Test in a clean VM

The development machine is not a valid test bed: Smart App Control there blocks
new unsigned installers, and it already has CARTA state. Use the Hyper-V VM
from `scripts/test-vm`:

- `New-CartaTestVm.ps1` creates a Windows 11 VM with nested virtualization for
  WSL 2. Install Windows, then `wsl --install -d Ubuntu`, then take a checkpoint
  (for example `clean-wsl`) and restore it before each run.
- Copy files in with `Copy-VMFile` (Guest Services is enabled). Files copied
  this way have no Mark of the Web, so they do not show SmartScreen.
- `Serve-Updates.ps1` serves an update feed inside the VM without Node.js or
  administrator rights; start CARTA with
  `$env:CARTA_UPDATE_URL = 'http://127.0.0.1:8080'`.
- To make an update to test against, build a higher version without editing
  `package.json`:
  `npx electron-builder --win nsis --x64 --publish never --config.extraMetadata.version=<next>`.
  It keeps the same backend and `"cartaBackendVersion"`, so it starts normally
  after the update.

Expect 20-50 s before a new installer or a newly installed `CARTA.exe` first
appears in a fresh VM while Windows checks it.

| Test | Last result |
|---|---|
| Per-user ("Only me") install, first launch | Passed 2026-12-02 |
| Update download, "Starting the CARTA installer" window, installer handoff, relaunch with `--updated`, no leftover `carta_backend` | Passed 2026-12-02 |
| Install path with a space (`C:\CARTA Test Dir\`) | Passed 2026-12-02 |
| Measures data found when the path has a space: open a spectral cube, then check `~/.carta/log/carta.log` for "Observatories cannot be found" | Passed 2026-12-02 |
| Double-click a `.fits` file, a second file opens a new window, drag-and-drop, Chinese folder names | Passed 2026-12-02 |
| Update with **Later**, then quit: installed on exit | Passed 2026-12-02 |
| Desktop `"version"` ahead of `"cartaBackendVersion"` (6.0.1 with backend 6.0.0) starts after updating | Passed 2026-12-02 |
| **Quit CARTA** exits the process, with one window and with two windows (confirmation dialog); `desktop.log` ends with `app.quit` | Passed 2026-12-02 |
| "Anyone who uses this computer" install, then update (UAC) | Not run |
| Uninstall removes files, the `.fits` association and backends | Not run |
| No WSL / no Ubuntu: error page names `wsl --install -d Ubuntu` | Not run (needs a checkpoint before WSL is installed) |
| Update from a real GitHub release (public test repo, `CARTA_UPDATE_URL=https://github.com/<owner>/<repo>/releases/latest/download`) | Not run |
| Download through a browser: SmartScreen prompt, for the user guide | Not run |

Repeat the whole table with the exact installer that will be published.

**Fixed 2026-12-02: Quit CARTA could leave the process running.** The CARTA
frontend sometimes registers a `beforeunload` handler (after the user has
clicked in the page). During a quit, Electron honoured it and cancelled the
quit after the backends had already stopped, so the windows closed but the
process stayed; later launches opened windows in it and ignored new
environment variables. CARTA now ignores `beforeunload` while quitting and
finishes the quit when the last window closes. `desktop.log` records each quit
step (`app.before-quit`, `window.unload-prevented`, `app.will-quit`,
`app.quit`); if a quit ever stalls again, those lines show where.

## Publishing

1. Upload the installer and blockmap first, then `latest.yml` **last**, so an
   app never reads a `latest.yml` whose installer is not there yet:

   ```powershell
   gh release upload v6.0.0 dist\CARTA-6.0.0-Windows-x64.exe dist\CARTA-6.0.0-Windows-x64.exe.blockmap -R CARTAvis/carta
   gh release upload v6.0.0 dist\latest.yml -R CARTAvis/carta
   ```

2. Add a Windows section to the release notes (template below).
3. Download the installer from the release page in a VM and install it once.

### Release notes template

```markdown
## Windows (preview)

CARTA-6.0.0-Windows-x64.exe — SHA256 `<hash>`
Built from CARTAvis/carta-package commit `<commit>`; the source archives of
this release do not include the Windows desktop code.

Requirements: Windows 10 or 11 (x64) with WSL 2 and Ubuntu. If you do not have
them, open PowerShell, run `wsl --install -d Ubuntu`, restart if asked, and
finish the Ubuntu setup before starting CARTA.

This preview installer is not code-signed yet:
- Windows may show "Windows protected your PC". Choose **More info**, then
  **Run anyway**.
- On computers where Smart App Control is turned on, Windows blocks the
  installer and it cannot be installed until a signed build is available.

Known limitations: <list>
```

## After publishing

- **Stopping a bad update:** delete `latest.yml` from the release. Apps stop
  offering the update; already installed copies stay as they are, so ship a
  fixed version.
- Add "attach the three Windows files" to the checklist for every CARTA
  release.
- Apply to SignPath Foundation for code signing; it needs a GitHub Actions
  build of the installer.

## Known issues outside this package

- The macOS and Linux launchers (`run.sh`, `carta.sh`, `AppRun`) build
  `CASAPATH` the same way the Windows launcher did, so they lose the measures
  data when installed under a path with a space. The Windows launcher now goes
  through a space-free symlink.
