<#
  The server's guard: run every minute by the Windows task "PlasticDB Watchdog".

  Windows' own "restart if it stops" setting of the server task does NOT restart it when the program is killed
  (tested 2026-12-02: the server stayed down until somebody started it by hand). This guard does:
  if nothing listens on the server's port, and the server task is not running, and nobody is updating, it starts the task.

  It never stops or kills anything. A server that is slow (a long accounting check, a big start-up) is left alone,
  because its task is still "Running".
  -DryRun only says what it would do.
#>
param([int]$Port = 3001, [string]$TaskName = 'PlasticDB Server', [switch]$DryRun, [string]$Root = '')

$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$logs = Join-Path $Root 'logs'
$lock = Join-Path $logs 'maintenance.lock'     # made by the updater while it stops and starts the server
$log  = Join-Path $logs 'watchdog.log'
New-Item -ItemType Directory -Force $logs | Out-Null

function Say($m) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m"
  if ($DryRun) { Write-Host $line; return }
  Add-Content -Path $log -Value $line -Encoding UTF8
  # keep the file small: the last 400 lines
  try { $all = Get-Content $log -Encoding UTF8; if ($all.Count -gt 600) { Set-Content -Path $log -Value ($all | Select-Object -Last 400) -Encoding UTF8 } } catch { }
}

# an update in progress (a forgotten lock older than 45 minutes is ignored)
if (Test-Path $lock) {
  if (((Get-Date) - (Get-Item $lock).LastWriteTime).TotalMinutes -lt 45) { if ($DryRun) { Say 'update in progress: nothing to do' }; return }
  Say 'an old maintenance lock was ignored (older than 45 minutes)'
}

# the server answers its port (also when it was started some other way, e.g. by the desktop icon)
$listening = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).Count -gt 0
if ($listening) { if ($DryRun) { Say 'the server is listening: nothing to do' }; return }

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $task) { Say "the task '$TaskName' does not exist: cannot start the server"; return }
if ($task.State -eq 'Running') { if ($DryRun) { Say 'the server task is running (starting up or busy): leave it alone' }; return }

if ($DryRun) { Say "the server is down and its task is '$($task.State)': WOULD START IT"; return }
Say "the server is down (nothing on port $Port, task state '$($task.State)'): starting it"
Start-ScheduledTask -TaskName $TaskName
