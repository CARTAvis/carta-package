<#
.SYNOPSIS
Serves a CARTA update feed (latest.yml, installer, blockmap) on 127.0.0.1
inside the test VM, where Node.js is not installed.

.DESCRIPTION
A minimal GET-only static file server built on TcpListener, so it needs no
administrator rights or URL ACL. Like scripts/serve-updates.js it ignores
Range headers and always returns the whole file. Stop it with Ctrl+C.

.EXAMPLE
.\Serve-Updates.ps1 -Root C:\CARTA-Test\feed
#>
param(
  [string]$Root = (Join-Path $PSScriptRoot 'feed'),
  [int]$Port = 8080
)

$ErrorActionPreference = 'Stop'
$rootPath = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $Root).Path).TrimEnd('\') + '\'
$types = @{ '.yml' = 'text/yaml; charset=utf-8'; '.exe' = 'application/vnd.microsoft.portable-executable' }

function Send-Response($stream, [int]$status, [string]$reason, [string]$type, [long]$length) {
  $head = "HTTP/1.1 $status $reason`r`nContent-Type: $type`r`nContent-Length: $length`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
  $bytes = [System.Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($bytes, 0, $bytes.Length)
}

function Send-Text($stream, [int]$status, [string]$reason) {
  $body = [System.Text.Encoding]::ASCII.GetBytes($reason)
  Send-Response $stream $status $reason 'text/plain' $body.Length
  $stream.Write($body, 0, $body.Length)
}

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
Write-Host "Serving $rootPath"
Write-Host "CARTA_UPDATE_URL=http://127.0.0.1:$Port"
try {
  while ($true) {
    # Poll instead of blocking in AcceptTcpClient, which Ctrl+C cannot interrupt.
    if (-not $listener.Pending()) { Start-Sleep -Milliseconds 100; continue }
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
      $requestLine = $reader.ReadLine()
      while ($reader.ReadLine()) { }
      $parts = "$requestLine".Split(' ')
      if ($parts.Count -lt 2 -or $parts[0] -ne 'GET') { Send-Text $stream 405 'Method Not Allowed'; continue }
      $relative = [Uri]::UnescapeDataString(($parts[1] -split '\?')[0]).TrimStart('/').Replace('/', '\')
      $file = [System.IO.Path]::GetFullPath((Join-Path $rootPath $relative))
      if (-not $file.StartsWith($rootPath, [StringComparison]::OrdinalIgnoreCase)) { Send-Text $stream 403 'Forbidden'; continue }
      if (-not [System.IO.File]::Exists($file)) {
        Write-Host "404 $($parts[1])"
        Send-Text $stream 404 'Not Found'
        continue
      }
      $type = $types[[System.IO.Path]::GetExtension($file).ToLowerInvariant()]
      if (-not $type) { $type = 'application/octet-stream' }
      $fileStream = [System.IO.File]::OpenRead($file)
      try {
        Send-Response $stream 200 'OK' $type $fileStream.Length
        $fileStream.CopyTo($stream)
      } finally {
        $fileStream.Dispose()
      }
      Write-Host "200 $($parts[1])"
    } catch {
      Write-Host "Request failed: $($_.Exception.Message)"
    } finally {
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
