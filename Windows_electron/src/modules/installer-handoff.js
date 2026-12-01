'use strict';

const childProcess = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 45_000;
// Grace period on top of the script's own deadline, in case PowerShell itself
// is stuck (for example inside Start-Process while antivirus holds the file).
const WATCHDOG_GRACE_MS = 10_000;

// Starts the installer and reports when it shows a window. The installer is
// started from PowerShell rather than from Electron because Windows Defender
// can hold CreateProcess for ~10 s on the first run of a new, unsigned
// installer. Node's spawn() is synchronous, so doing it here would freeze
// Electron's main thread and the "Starting the installer" window with it.
//
// Process.MainWindowHandle is non-zero only for a visible, unowned top-level
// window, which for an NSIS installer is its setup dialog.
const HANDOFF_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  $startArgs = @{ FilePath = $env:CARTA_INSTALLER_PATH; PassThru = $true }
  if ($env:CARTA_INSTALLER_ARGS) { $startArgs.ArgumentList = $env:CARTA_INSTALLER_ARGS }
  $installer = Start-Process @startArgs
  $null = $installer.Handle
} catch {
  [Console]::Out.WriteLine('error ' + $_.Exception.Message)
  exit 2
}
[Console]::Out.WriteLine('started ' + $installer.Id)
$deadline = [DateTime]::UtcNow.AddMilliseconds([int]$env:CARTA_INSTALLER_TIMEOUT_MS)
while ([DateTime]::UtcNow -lt $deadline) {
  $installer.Refresh()
  if ($installer.HasExited) {
    [Console]::Out.WriteLine('exited ' + $installer.ExitCode)
    exit 0
  }
  if ($installer.MainWindowHandle -ne [IntPtr]::Zero) {
    [Console]::Out.WriteLine('visible')
    exit 0
  }
  Start-Sleep -Milliseconds 150
}
[Console]::Out.WriteLine('timeout')
`;

function encodeCommand(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

class InstallerHandoffError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'InstallerHandoffError';
    this.code = code;
  }
}

/**
 * Resolves with { outcome: 'visible' | 'timeout', pid } once the installer's
 * window is up, or once the timeout passes with the installer presumably still
 * starting. Rejects when the installer cannot be started or exits before it
 * shows a window; the app should then stay open.
 */
function launchInstaller({
  installerPath,
  args = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  spawn = childProcess.spawn,
  onStarted = () => {},
} = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let pid;
    let buffered = '';
    let errorMessage = '';
    let child;

    function finish(callback, value) {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      callback(value);
    }

    function handleLine(line) {
      const [kind, ...rest] = line.trim().split(' ');
      const detail = rest.join(' ');
      if (kind === 'started') {
        pid = Number(detail) || undefined;
        try {
          onStarted(pid);
        } catch {
          // Progress reporting must not affect the handoff.
        }
      } else if (kind === 'visible' || kind === 'timeout') {
        finish(resolve, { outcome: kind, pid });
      } else if (kind === 'exited') {
        finish(reject, new InstallerHandoffError(
          'INSTALLER_EXITED',
          `The installer closed before it opened (exit code ${detail || 'unknown'}).`,
        ));
      } else if (kind === 'error') {
        errorMessage = detail;
      }
    }

    const watchdog = setTimeout(() => {
      // PowerShell did not answer in time. The installer is most likely still
      // being started, so behave like a timeout instead of a failure.
      finish(resolve, { outcome: 'timeout', pid });
      child?.kill();
    }, timeoutMs + WATCHDOG_GRACE_MS);

    try {
      child = spawn('powershell.exe', [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encodeCommand(HANDOFF_SCRIPT),
      ], {
        env: {
          ...process.env,
          CARTA_INSTALLER_ARGS: args.join(' '),
          CARTA_INSTALLER_PATH: installerPath,
          CARTA_INSTALLER_TIMEOUT_MS: String(timeoutMs),
        },
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch (error) {
      finish(reject, error);
      return;
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffered += chunk;
      let newline = buffered.indexOf('\n');
      while (newline >= 0) {
        handleLine(buffered.slice(0, newline));
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf('\n');
      }
    });
    child.on('error', (error) => finish(reject, error));
    child.on('close', (code) => {
      if (buffered) handleLine(buffered);
      finish(reject, new InstallerHandoffError(
        'INSTALLER_START_FAILED',
        errorMessage
          ? `The installer could not be started: ${errorMessage}`
          : `The installer could not be started (PowerShell exit code ${code}).`,
      ));
    });
  });
}

module.exports = { InstallerHandoffError, launchInstaller };
