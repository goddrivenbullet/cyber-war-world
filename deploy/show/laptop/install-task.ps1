# Registers (or re-registers) the scheduled task that keeps the show commander running (restart on failure, watchdog every 5 min, starts at logon).
# Run once from a normal (non-admin) PowerShell as the logged-in user.
#   Laptop:   .\install-task.ps1
#   Desktop:  .\install-task.ps1 -Fighter Desktop -Base $env:SHOW_BASE -Node "C:\Program Files\nodejs\node.exe" -Workers 14 -OllamaTask ''
param(
  [string]$Fighter = 'Windows', [string]$Base = $env:SHOW_BASE, [string]$Node = $env:SHOW_NODE,
  [string]$Model = 'qwen2.5:7b-instruct', [int]$Workers = 12, [int]$MaxWidth = 8, [int]$Replies = 1, [string]$Engine = $env:SHOW_ENGINE_URL, [string]$OllamaTask = 'CyberBot Ollama',
  [string]$Brain = '', [string]$Genome = ''   # -Brain overmind -Genome <champion.json>: same trained AI as the Mac engine's fighter
)
# Local settings (see deploy/show/ENV-VARS.md): -Base / $env:SHOW_BASE = show folder holding cw\ and logs\; -Engine / $env:SHOW_ENGINE_URL = Mac engine URL;
# -Node / $env:SHOW_NODE = node.exe (falls back to node.exe on PATH). No machine-specific defaults are kept in the repo.
if (-not $Base) { Write-Error 'Show folder not set: pass -Base <install-dir>\show or set $env:SHOW_BASE'; exit 1 }
if (-not $Engine) { Write-Error 'Mac engine URL not set: pass -Engine http://<mac-tailscale-ip>:8080 or set $env:SHOW_ENGINE_URL'; exit 1 }
if (-not $Node) { $c = Get-Command node -ErrorAction SilentlyContinue; if ($c) { $Node = $c.Source } }
if (-not $Node) { Write-Error 'node.exe not found: pass -Node <path-to-node.exe> or set $env:SHOW_NODE'; exit 1 }
$name = "CyberShow Commander ($Fighter)"
$arg = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""$Base\run-commander.ps1"" -Fighter $Fighter -Base ""$Base"" -Node ""$Node"" -Model $Model -Workers $Workers -MaxWidth $MaxWidth -Replies $Replies -Engine $Engine -OllamaTask ""$OllamaTask"""
if ($Brain) { $arg += " -Brain $Brain -Genome ""$Genome""" }
# --- Stop whatever is already running for THIS fighter (never touches other fighters or unrelated node processes) ---
# 1) stop the scheduled task, 2) kill leftover wrapper processes (powershell running run-commander.ps1 -Fighter <name>) and commander processes
#    (node ai/agent.js --fighter=<name>, or node children of a matched wrapper for older commanders), matched by command line,
# 3) wait until they are gone, then register + start the new one.
Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
function Get-FighterProcs([string]$f) {
  $esc = [regex]::Escape($f)
  $all = @(Get-CimInstance Win32_Process)
  $wrappers = @($all | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.Name -match '^(powershell|pwsh)\.exe$' -and $_.CommandLine -match 'run-commander\.ps1' -and $_.CommandLine -match ("-Fighter\s+.?" + $esc + ".?(\s|$)") })
  $nodes = @($all | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -and $_.CommandLine -match 'ai[\\/]agent\.js' -and $_.CommandLine -match ("--fighter=" + $esc + "(\s|$)") })
  $kids = @($all | Where-Object { $c = $_; $c.Name -eq 'node.exe' -and $c.CommandLine -match 'ai[\\/]agent\.js' -and ($wrappers | Where-Object { $_.ProcessId -eq $c.ParentProcessId }) })
  @($wrappers + $nodes + $kids | Sort-Object ProcessId -Unique)
}
$pidFile = "$Base\agent-$Fighter.pid"
if (Test-Path $pidFile) {
  $apid = [int](Get-Content $pidFile -Raw).Trim()
  $ap = Get-CimInstance Win32_Process -Filter "ProcessId = $apid" -ErrorAction SilentlyContinue
  if ($ap -and $ap.Name -eq 'node.exe' -and $ap.CommandLine -match 'ai[\\/]agent\.js') { Write-Host "stopping old commander node pid $apid (pid file) for fighter $Fighter"; Stop-Process -Id $apid -Force -ErrorAction SilentlyContinue }
}
$old = @(Get-FighterProcs $Fighter)
foreach ($p in $old) { Write-Host "stopping old $($p.Name) pid $($p.ProcessId) for fighter $Fighter"; Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
for ($i = 0; $i -lt 40; $i++) { if (@(Get-FighterProcs $Fighter).Count -eq 0) { break }; Start-Sleep -Milliseconds 250 }
$left = @(Get-FighterProcs $Fighter)
if ($left.Count -gt 0) { Write-Warning "$($left.Count) old process(es) for $Fighter still running; not starting a new commander"; exit 1 }
$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg
$t1 = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)   # watchdog: relaunch if the wrapper died (a running one is never doubled)
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$p = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName $name -Action $a -Trigger $t1, $t2 -Settings $s -Principal $p -Description "Live king-of-the-hill Cyber War show: $Fighter commander (High priority, auto-restart)" | Out-Null
Enable-ScheduledTask -TaskName $name | Out-Null
Start-ScheduledTask -TaskName $name
Get-ScheduledTask -TaskName $name | % { "$($_.TaskName): $($_.State)" }
