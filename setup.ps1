$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ServerDir = Join-Path $RootDir "server"
$HostScript = Join-Path $ServerDir "whisper_host.py"
$HostManifest = Join-Path $ServerDir "twitch_live_captions_host.json"

Write-Host "Requirements: Python 3.9+, Firefox 109+, and ~1-2 GB free disk/RAM for tiny int8 model."
python -m pip install --upgrade fastapi "uvicorn[standard]" faster-whisper numpy

$PythonExe = (Get-Command python -ErrorAction Stop).Source
$WrapperBat = Join-Path $ServerDir "run_host.bat"
$BatContent = "@echo off`r`n`"$PythonExe`" `"$HostScript`" %*`r`n"
Set-Content -Path $WrapperBat -Value $BatContent -Encoding ASCII

$ManifestObj = [ordered]@{
  name = "twitch_live_captions_host"
  description = "Starts local Whisper WebSocket server for LiveCue"
  path = $WrapperBat
  type = "stdio"
  allowed_extensions = @("livecue@local.dev")
}

$ManifestObj | ConvertTo-Json -Depth 4 | Set-Content -Path $HostManifest -Encoding UTF8

$RegPath = "HKCU:\Software\Mozilla\NativeMessagingHosts\twitch_live_captions_host"
New-Item -Path $RegPath -Force | Out-Null
Set-ItemProperty -Path $RegPath -Name "(Default)" -Value $HostManifest

Write-Host "LiveCue setup complete. Load extension\manifest.json in Firefox about:debugging."
