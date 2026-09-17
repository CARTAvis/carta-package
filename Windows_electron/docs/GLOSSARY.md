# Glossary

## Native Windows Path

A path received by Electron from Explorer, a file association, CLI arguments, a file dialog, or `webUtils.getPathForFile`. It must never be passed directly to CARTA.

## WSL Path

An absolute POSIX path valid inside the selected WSL distro. Once a path crosses the Path Gateway, all downstream desktop state stores this form only.

## WSL Distro

The WSL 2 Linux environment that executes CARTA. Selection order is `--wsl-distro`, `CARTA_WSL_DISTRO`, then `Ubuntu`.

## Path Gateway

The deep module whose interface translates and validates paths. It owns drive-letter conversion, selected-distro UNC handling, SMB rejection, existence checks, Unicode, relative path resolution, and partial failure reporting.

## WSL Gateway

The deep module whose interface executes argument-safe `wsl.exe` commands and verifies distro existence, WSL version, and CPU architecture. No caller constructs shell command strings.

## Backend Session

One CARTA backend process group owned by one Electron window. It includes a distro, base directory, token, port, Linux PID, lifecycle state, and readiness state.

## Frontend Adapter

The single integration seam around the compiled frontend's `globalThis.app.appendFile` interface. It receives WSL Paths only and transports its payload as base64-encoded UTF-8 rather than interpolating user strings into JavaScript.

## Carta Payload

The ignored Linux AppDir tree under `Windows_electron/carta` during development and `resources/carta` in an installed application.
