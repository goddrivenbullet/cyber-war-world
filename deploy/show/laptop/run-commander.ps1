# Persistent commander for the live "Windows vs macOS vs Desktop" king-of-the-hill show. Started by a scheduled task (see install-task.ps1).
# Keeps the machine awake and on the High performance plan while it lives, makes sure local Ollama (NUM_PARALLEL 1) is up and the model loaded,
# then runs ai/agent.js (FIGHTER=<name>) at High priority with a parallel look-ahead on most of the machine's threads, restarting it if it exits.
# The commander sits idle (heartbeat only) until the Mac engine seats it for a round; the engine, not this script, enforces the per-turn time budget.
param(
  [string]$Fighter = 'Windows',                       # 'Windows' (laptop) or 'Desktop'
  [string]$Base = $env:SHOW_BASE,                     # folder holding cw\ (the repo snapshot) and logs\; or $env:SHOW_BASE
  [string]$Node = $env:SHOW_NODE,                     # node.exe; or $env:SHOW_NODE; falls back to node.exe on PATH
  [string]$Model = 'qwen2.5:7b-instruct',
  [int]$Workers = 12,                                 # search threads: leave about 2 for the OS + Ollama (cores-2 on the desktop)
  [int]$MaxWidth = 8,                                 # widest look-ahead rung (depth stays 2). Desktop: 16 (more candidate plans, uses spare time budget)
  [int]$Replies = 1,                                  # opponent replies averaged over with whatever time budget is left (1 = off)
  [string]$Engine = $env:SHOW_ENGINE_URL,             # Mac Mini engine, e.g. http://<mac-tailscale-ip>:8080; or $env:SHOW_ENGINE_URL
  [string]$OllamaTask = 'CyberBot Ollama',            # scheduled task that keeps Ollama up on this machine ('' = start 'ollama serve' directly)
  [string]$Brain = '',                                # 'overmind' = play with the evolved Overmind champion genome (no LLM), the same AI as the Mac engine's fighter; '' = arena doctrine + LLM war plan
  [string]$Genome = ''                                # path of the champion genome file (the same file the Mac engine's OVERMIND_GENOME points to); needed with -Brain overmind
)
$ErrorActionPreference = 'Continue'
# Local settings (see deploy/show/ENV-VARS.md). Stop with a clear message instead of guessing a machine's paths or addresses.
if (-not $Base) { Write-Error 'Show folder not set: pass -Base <install-dir>\show or set $env:SHOW_BASE'; exit 1 }
if (-not $Engine) { Write-Error 'Mac engine URL not set: pass -Engine http://<mac-tailscale-ip>:8080 or set $env:SHOW_ENGINE_URL'; exit 1 }
if (-not $Node) { $c = Get-Command node -ErrorAction SilentlyContinue; if ($c) { $Node = $c.Source } }
if (-not $Node) { Write-Error 'node.exe not found: pass -Node <path-to-node.exe> or set $env:SHOW_NODE'; exit 1 }

$B = $Base; $L = "$B\logs"; New-Item -ItemType Directory -Force $L | Out-Null
# Single-instance guard per fighter: a named mutex. If another wrapper for the same fighter already runs (e.g. the watchdog fired while it lives), this one exits.
$mutex = New-Object System.Threading.Mutex($false, "Local\CyberShowCommander-$Fighter")
if (-not $mutex.WaitOne(0)) { Log "another wrapper for fighter $Fighter is already running; exiting"; exit 0 }
$PID | Set-Content "$B\wrapper-$Fighter.pid"
$ollama = (Get-Command ollama -ErrorAction SilentlyContinue).Source; if (-not $ollama) { $ollama = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" }
function Log($m) { ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) | Add-Content "$L\wrapper.log" }
if ((Test-Path "$L\commander.log") -and (Get-Item "$L\commander.log").Length -gt 20MB) { Move-Item "$L\commander.log" "$L\commander.old.log" -Force }
Add-Type -Namespace W -Name K -MemberDefinition '[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[void][W.K]::SetThreadExecutionState([uint32]2147483649)   # ES_CONTINUOUS | ES_SYSTEM_REQUIRED: no sleep while the show runs
$high = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
$cur = ((powercfg /getactivescheme) -replace '.*GUID:\s*(\S+).*', '$1').Trim()
if ($cur -ne $high) { Set-Content "$B\power-original.txt" $cur; powercfg /setactive $high 2>&1 | Out-Null; Log "power plan $cur -> High performance" }
try {
  for ($i = 0; $i -lt 40; $i++) {
    try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 2 | Out-Null; break }
    catch { if ($i -eq 0) { if ($OllamaTask) { Start-ScheduledTask -TaskName $OllamaTask -ErrorAction SilentlyContinue } else { Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden } }; Start-Sleep 3 }
  }
  if ($Brain -ne 'overmind') { try { Invoke-RestMethod http://127.0.0.1:11434/api/generate -Method Post -ContentType 'application/json' -Body (@{ model = $Model; prompt = 'ok'; stream = $false; keep_alive = '5m'; options = @{ num_predict = 1 } } | ConvertTo-Json) -TimeoutSec 180 | Out-Null; Log "model $Model loaded (keep_alive 5m, default idle unload)" } catch { Log "model preload failed: $_" } } else { Log "brain overmind: no LLM, model preload skipped (genome $Genome)" }
  while ($true) {
    if (Test-Path "$B\commander.token") { $env:COMMANDER_TOKEN = (Get-Content "$B\commander.token" -Raw).Trim() }   # local file only, never printed
    $env:ENGINE_URL = $Engine; $env:SIDE = 'auto'; $env:FIGHTER = $Fighter; $env:DOCTRINE = 'cyber'; $env:LOOKAHEAD = '2'; $env:WIDTH = '3'
    $env:OLLAMA_URL = 'http://127.0.0.1:11434'; $env:AI_MODEL = $Model; $env:LLM_TIMEOUT_MS = '60000'; $env:LLM_EVERY_N_TURNS = '5'; $env:LLM_DESIGN_EVERY = '1000000'
    if ($Brain -eq 'overmind') { $env:BRAIN = 'overmind'; $env:OVERMIND_GENOME = $Genome } else { Remove-Item Env:BRAIN -ErrorAction SilentlyContinue; Remove-Item Env:OVERMIND_GENOME -ErrorAction SilentlyContinue }
    $env:PLAN_FIRST = '1'; $env:PLAN_WAIT_MS = '45000'; $env:SEARCH_WORKERS = "$Workers"; $env:SEARCH_MAX_WIDTH = "$MaxWidth"; $env:SEARCH_REPLIES = "$Replies"; $env:SEARCH_SAFETY_MS = '250'; $env:NODE_NO_WARNINGS = '1'
    $p = Start-Process -FilePath $Node -ArgumentList 'ai/agent.js', "--fighter=$Fighter" -WorkingDirectory "$B\cw" -PassThru -WindowStyle Hidden -RedirectStandardOutput "$L\commander.log" -RedirectStandardError "$L\commander.err"
    try { $p.PriorityClass = 'High' } catch {}
    $p.Id | Set-Content "$B\agent-$Fighter.pid"
    Log "commander ($Fighter) started pid $($p.Id) (High priority, $Workers search workers, $Model)"
    Get-Process -Name ollama, llama-server, 'ollama app' -ErrorAction SilentlyContinue | % { try { $_.PriorityClass = 'AboveNormal' } catch {} }
    $p.WaitForExit()
    if ($p.ExitCode -eq 3) { Log "commander ($Fighter) exited: superseded by a newer commander process; this wrapper stops (no restart)"; break }
    Log "commander exited code $($p.ExitCode); restarting in 5 s"; Start-Sleep 5
  }
} finally {
  if (Test-Path "$B\power-original.txt") { powercfg /setactive (Get-Content "$B\power-original.txt").Trim() 2>&1 | Out-Null }
  [void][W.K]::SetThreadExecutionState([uint32]2147483648)
}
