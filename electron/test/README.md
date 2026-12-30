# Tests of the Electron app

```
npm ci
npm run unit
CARTA_APP=<program of the packaged app> npm run e2e
```

The last one starts the real app and works in it as a user does. It uses a home folder of its own, so the settings and the sessions of
the user stay as they are. Its windows open on the screen and take the focus, for less than a minute.

On a server without a screen, start it with `xvfb-run -s '-screen 0 1920x1200x24'`.
