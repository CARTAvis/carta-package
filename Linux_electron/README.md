## Linux Electron version of CARTA

This packages CARTA as a desktop application for Linux: an AppImage that shows the carta-frontend in an
[Electron](https://www.electronjs.org/) window and starts its own carta-backend. The AppImage from
`CARTA-AppImage-creator` opens CARTA in the web browser instead.

### Package

You need [Docker](https://www.docker.com/). An x86_64 or an arm64 host, Linux or macOS, can package both architectures:

```
./pack.sh 6.0.1                  # x86_64 and aarch64
./pack.sh 6.0.1 x86_64           # only one
```

The packages are written to `dist/`, each as an AppImage and as a `.tgz` that holds it. Give users the `.tgz`: a download or a
copy often drops the executable permission of a bare AppImage, and then a double-click does nothing.

Nothing is compiled. The backend, its libraries, the measures data and the frontend come from the CARTA AppImage of that
version, which `pack.sh` downloads from the [CARTA releases](https://github.com/CARTAvis/carta/releases). To package
another build, make its AppImage with `CARTA-AppImage-creator`, put it at
`downloads/<version>/carta-<x86_64|aarch64>.AppImage`, and run `./pack.sh <version> <architecture>`.

### Run

```
tar xzf CARTA-6.0.1-linux-x86_64.tgz
./CARTA-6.0.1-linux-x86_64.AppImage [options] [folder or images]
```

- The options are those of `carta_backend` (see `--help`), and `--inspect` to open the DevTools. Options with a hyphen in
  their name, such as `--ozone-platform=x11`, go to Chromium only.
- The system must have the libraries that Electron needs (GTK 3, NSS, ALSA, GBM) and `libcurl.so.4`, which the backend
  needs. Desktop distributions usually have them.
- To open FITS files from the file manager, start CARTA and turn on **CARTA > Show in Applications Menu**. CARTA is then
  under "Open With" for FITS files. It writes only to `~/.local/share`. Turn it off and on again after you move or rename
  the AppImage. The path of the AppImage must not contain `%`.
- FUSE 2 is not needed. Without any FUSE, such as in a container, set `APPIMAGE_EXTRACT_AND_RUN=1`.
- The Chromium sandbox is on where the system allows unprivileged user namespaces. Elsewhere the AppImage starts
  without it.

### Files

| File | What it is |
|---|---|
| `pack.sh` | Gets the AppImages and starts the packaging container |
| `pack_in_docker.sh` | Collects the files and runs electron-builder, in the container |
| `extract_appimage.sh` | Extracts an AppImage of any architecture |
| `app/main.js`, `app/arguments.js` | The Electron app |
| `app/desktop-entry.js` | Adds CARTA to the applications menu and to "Open With" |
| `app/save-downloads.js` | Asks where to save each exported file, one at a time |
| `app/run.sh` | Starts the backend with its libraries and measures data |

`preload.js` and the frontend `config` are shared with `macOS_electron`. Unlike the macOS app, this one does not check for
updates.
