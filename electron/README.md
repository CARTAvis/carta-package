# CARTA desktop app

One [Electron](https://www.electronjs.org/) app for macOS, Linux and Windows, with carta-engine (the Rust image server) and the
`dev-rust` branch of carta-frontend. Each window has its own server.

## Package

```
node pack.mjs <frontend build folder> <carta_backend> <version> --license <LICENSE of carta-engine>
```

It needs Node.js 22 or newer. The app is for the system of `carta_backend`. The result is in `build/dist`: a `.dmg`, an AppImage or an
installer. With `--test`, it is only the folder of the app, which is quicker and not signed.

- It needs carta-engine cb752af or newer, which ends when the app closes its stdin.
- `strip` the Linux server first. It is about 300 MB with its debug information.
- A Linux server needs the glibc of the computer that built it, or a newer one. So build it on the oldest system that you support.
- The first lines of `pack.mjs` say how to sign and notarize for macOS.

## Files

| File | What it is |
|---|---|
| `app/main.js` | The windows and their servers |
| `app/platform/` | What only one system needs. `index.js` lists it |
| `app/window-list.js` | Remembers where the windows were, for the next start |
| `app/updater.js` | Finds and offers updates. It is off (`hasNoUpdates` in `package.json`), because the releases have carta-backend |
| `app/save-downloads.js` | Asks where to save each exported file, one at a time |
| `test/` | Tests, also some that work in the real app. See its README |
