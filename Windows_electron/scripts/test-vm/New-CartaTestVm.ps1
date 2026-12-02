<#
.SYNOPSIS
Creates a clean Windows 11 Hyper-V VM for testing the CARTA installer,
updates, file associations and drag-and-drop.

.DESCRIPTION
The VM is a Generation 2 machine with Secure Boot and a virtual TPM (both
required by Windows 11), static memory and nested virtualization (required
for WSL 2 inside the VM), and Guest Services enabled so installers can be
copied in with Copy-VMFile. Automatic checkpoints are off: take a checkpoint
yourself once Windows and WSL are installed, and restore it before each test.

Run from an elevated PowerShell, or as a member of the local
"Hyper-V Administrators" group.

.EXAMPLE
.\New-CartaTestVm.ps1 -IsoPath "$env:USERPROFILE\Downloads\Win11_English_x64.iso"
#>
param(
  [Parameter(Mandatory)]
  [string]$IsoPath,
  [string]$Name = 'CARTA-Test',
  [string]$VmRoot = 'C:\Hyper-V',
  [int]$MemoryGB = 10,
  [int]$ProcessorCount = 4,
  [int]$DiskGB = 100,
  [string]$SwitchName = 'Default Switch'
)

$ErrorActionPreference = 'Stop'

if (-not (Get-Command New-VM -ErrorAction SilentlyContinue)) {
  throw 'Hyper-V is not enabled. Enable the Microsoft-Hyper-V-All feature and restart Windows first.'
}
if (Get-VM -Name $Name -ErrorAction SilentlyContinue) {
  throw "A VM named '$Name' already exists. Remove it or pass -Name."
}
if (-not (Get-VMSwitch -Name $SwitchName -ErrorAction SilentlyContinue)) {
  throw "The virtual switch '$SwitchName' was not found. Pass -SwitchName with one from Get-VMSwitch."
}

$iso = (Resolve-Path -LiteralPath $IsoPath).Path
$vmFolder = Join-Path $VmRoot $Name
$vhd = Join-Path $vmFolder "$Name.vhdx"
New-Item -ItemType Directory -Force -Path $vmFolder | Out-Null

New-VM -Name $Name -Generation 2 -Path $VmRoot `
  -MemoryStartupBytes ([int64]$MemoryGB * 1GB) `
  -NewVHDPath $vhd -NewVHDSizeBytes ([int64]$DiskGB * 1GB) `
  -SwitchName $SwitchName | Out-Null

# WSL 2 inside the VM needs nested virtualization, which needs static memory.
Set-VMMemory -VMName $Name -DynamicMemoryEnabled $false
Set-VMProcessor -VMName $Name -Count $ProcessorCount -ExposeVirtualizationExtensions $true

# Windows 11 requires Secure Boot and TPM 2.0.
Set-VMFirmware -VMName $Name -EnableSecureBoot On -SecureBootTemplate 'MicrosoftWindows'
Set-VMKeyProtector -VMName $Name -NewLocalKeyProtector
Enable-VMTPM -VMName $Name

# Copy-VMFile needs Guest Services; manual checkpoints keep test states predictable.
Enable-VMIntegrationService -VMName $Name -Name 'Guest Service Interface'
Set-VM -Name $Name -AutomaticCheckpointsEnabled $false

$dvd = Add-VMDvdDrive -VMName $Name -Path $iso -Passthru
Set-VMFirmware -VMName $Name -FirstBootDevice $dvd

Start-VM -Name $Name
Write-Host "Created and started '$Name' ($MemoryGB GB RAM, $ProcessorCount CPUs, $DiskGB GB disk at $vhd)."
Write-Host 'In the console window, press a key when it says "Press any key to boot from CD or DVD".'
vmconnect.exe localhost $Name
