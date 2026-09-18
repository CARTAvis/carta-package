# ADR 0003: Own one backend session per CARTA window

- Status: Accepted
- Date: 2026-09-17

## Context

The macOS implementation mixes global paths and tokens, does not wait for readiness, and kills backends using broad process-name patterns.

## Decision

Each BrowserWindow owns a `BackendSession` with a unique token, port, Linux PID, and process group. The session starts through a fixed launcher, binds to localhost, and becomes ready only after an HTTP probe succeeds. Window close targets only the first process group ID emitted by that session's `setsid` launcher, using TERM and a timed KILL fallback; cleanup never searches for backends by process name or port.

## Consequences

Windows are isolated, cleanup is exact, and one backend failure does not corrupt another window's state. Startup is slightly more expensive per window, which is accepted for correctness and fault isolation.
