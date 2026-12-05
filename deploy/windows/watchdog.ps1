<#
  The server's guard: run every minute by the Windows task "PlasticDB Watchdog".

  1. Windows' own "restart if it stops" setting of the server task does NOT restart it when the program is killed
     (tested 2026-12-02: the server stayed down until somebody started it by hand). This guard does:
     if nothing listens on the server's port, and the server task is not running, and nobody is updating, it starts the task.

  2. A start that hangs (seen 2026-12-05 after a power cut: the task stayed "Running" for 50 minutes, nothing listened
     on the port and nothing was written to logs\app.log). If the task has been running for -StuckMinutes or more,
     nothing listens on the port, and app.log has not grown for -StuckMinutes either, the guard stops that task
     (and the node program it started) and starts it again.
     A server that is merely slow keeps writing to app.log ("Waiting for the database ...") and is left alone;
     a server that answers its port is never touched; nothing is done while an update is running.

  -DryRun only says what it would do.
#>
param([int]$Port = 3001, [string]$TaskName = 'PlasticDB Server', [switch]$DryRun, [string]$Root = '', [double]$StuckMinutes = 10)

$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$logs  = Join-Path $Root 'logs'
$lock  = Join-Path $logs 'maintenance.lock'     # made by the updater while it stops and starts the server
$log   = Join-Path $logs 'watchdog.log'
$app   = Join-Path $logs 'app.log'              # the server's own output
$state = Join-Path $logs 'watchdog.state'       # app.log size and since when it has had that size
New-Item -ItemType Directory -Force $logs | Out-Null

function Say($m) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m"
  if ($DryRun) { Write-Host $line; return }
  Add-Content -Path $log -Value $line -Encoding UTF8
  # keep the file small: the last 400 lines
  try { $all = Get-Content $log -Encoding UTF8; if ($all.Count -gt 600) { Set-Content -Path $log -Value ($all | Select-Object -Last 400) -Encoding UTF8 } } catch { }
}

# How many minutes app.log has kept the same size. The size is read through an open handle, because the size and
# time shown in a folder listing are not updated while the server keeps the file open.
function Minutes-Since-AppLog-Grew {
  $size = -1
  try { $f = [IO.File]::Open($app, 'Open', 'Read', 'ReadWrite, Delete'); $size = $f.Length; $f.Close() } catch { }
  $now = Get-Date
  $since = $now
  try {
    $old = (Get-Content $state -ErrorAction Stop | Select-Object -First 1) -split '\|'
    if ([int64]$old[0] -eq $size) { $since = [datetime]::ParseExact($old[1], 's', $null) }
  } catch { }
  if (-not $DryRun -and $since -eq $now) { Set-Content -Path $state -Value "$size|$($now.ToString('s'))" -Encoding ascii }
  return ($now - $since).TotalMinutes
}

# an update in progress (a forgotten lock older than 45 minutes is ignored)
if (Test-Path $lock) {
  if (((Get-Date) - (Get-Item $lock).LastWriteTime).TotalMinutes -lt 45) { if ($DryRun) { Say 'update in progress: nothing to do' }; return }
  Say 'an old maintenance lock was ignored (older than 45 minutes)'
}

# keep track of app.log on every run, so that "has not grown for N minutes" is known when it matters
$quiet = Minutes-Since-AppLog-Grew

# the server answers its port (also when it was started some other way, e.g. by the desktop icon)
$listening = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).Count -gt 0
if ($listening) { if ($DryRun) { Say 'the server is listening: nothing to do' }; return }

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $task) { Say "the task '$TaskName' does not exist: cannot start the server"; return }

if ($task.State -eq 'Running') {
  $running = ((Get-Date) - ($task | Get-ScheduledTaskInfo).LastRunTime).TotalMinutes
  if ($running -lt $StuckMinutes -or $quiet -lt $StuckMinutes) {
    if ($DryRun) { Say ("the server task is running (starting up or busy for {0:N1} min, app.log quiet for {1:N1} min): leave it alone" -f $running, $quiet) }
    return
  }
  $msg = "the server task has been running for {0:N0} min, nothing listens on port $Port and app.log has not changed for {1:N0} min: the start hung" -f $running, $quiet
  if ($DryRun) { Say "$msg - WOULD STOP AND START IT AGAIN"; return }
  Say "$msg - stopping and starting it again"
  # the node program this task started: the task runs cmd.exe with the task's own arguments, which runs node.
  # A server started some other way (e.g. the desktop icon) has a different command line and is not touched.
  $taskArgs = "$($task.Actions[0].Arguments)".Trim()
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='cmd.exe' OR Name='node.exe'")
  $shells = @($procs | Where-Object { $_.Name -eq 'cmd.exe' -and $taskArgs -and "$($_.CommandLine)".Contains($taskArgs) } | ForEach-Object { $_.ProcessId })
  $nodes  = @($procs | Where-Object { $_.Name -eq 'node.exe' -and $shells -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId })
  try { Stop-ScheduledTask -TaskName $TaskName } catch { Say "could not stop the task: $($_.Exception.Message)" }
  foreach ($id in $nodes) { try { Stop-Process -Id $id -Force -ErrorAction Stop; Say "stopped the hung server program (process $id)" } catch { } }
  Start-Sleep -Seconds 3
  Start-ScheduledTask -TaskName $TaskName
  return
}

if ($DryRun) { Say "the server is down and its task is '$($task.State)': WOULD START IT"; return }
Say "the server is down (nothing on port $Port, task state '$($task.State)'): starting it"
Start-ScheduledTask -TaskName $TaskName
