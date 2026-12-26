<#
  Registers (or re-registers) the Windows task "PlasticDB Watchdog": every minute, as SYSTEM, it runs watchdog.ps1,
  which starts the server task if the server is down. Safe to repeat. Needs Administrator.
  Called by install-server.ps1 and by the updater; can also be run by hand:

    powershell -ExecutionPolicy Bypass -File deploy\windows\register-watchdog.ps1
#>
param([int]$Port = 3001, [string]$Name = 'PlasticDB Watchdog')

$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'watchdog.ps1'
if (-not (Test-Path $script)) { throw "watchdog.ps1 not found next to this file ($PSScriptRoot)" }
$act  = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`" -Port $Port"
# every minute for good; also at start-up, so it is running again after a reboot
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$boot  = New-ScheduledTaskTrigger -AtStartup
$set   = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -Priority 4
$pri   = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $Name -Action $act -Trigger @($every, $boot) -Settings $set -Principal $pri -Description 'Starts the PlasticDB server if it is down (Windows does not restart it after it is killed).' -Force | Out-Null
Write-Host "Task '$Name' registered: checks every minute."
