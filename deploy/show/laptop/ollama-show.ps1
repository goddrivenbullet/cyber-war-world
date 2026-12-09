# Show config for the laptop's Ollama: one request at a time (best per-call speed), 4k context, Vulkan iGPU, localhost only.
# The previous start-ollama.ps1 is kept as start-ollama.ps1.bak-pre-show (restored by show-off.ps1).
$S = $env:OLLAMA_START_SCRIPT   # laptop Ollama start script (see deploy/show/ENV-VARS.md)
if (-not $S) { Write-Error 'Ollama start script not set: set $env:OLLAMA_START_SCRIPT to <ollama-dir>\start-ollama.ps1'; exit 1 }
if (-not (Test-Path "$S.bak-pre-show")) { Copy-Item $S "$S.bak-pre-show" }
$cfg = @'
$u = 'http://127.0.0.1:11434/api/tags'
try { Invoke-RestMethod $u -TimeoutSec 3 | Out-Null; exit 0 } catch {}
# LIVE SHOW CONFIG (pre-show script: start-ollama.ps1.bak-pre-show). One request at a time, 4k context, Vulkan iGPU, localhost only.
$env:OLLAMA_NUM_PARALLEL='1'; $env:OLLAMA_MAX_LOADED_MODELS='1'; $env:OLLAMA_VULKAN='1'; $env:OLLAMA_IGPU_ENABLE='1'; $env:OLLAMA_HOST='127.0.0.1:11434'
$env:OLLAMA_CONTEXT_LENGTH='4096'; $env:OLLAMA_FLASH_ATTENTION='1'; $env:OLLAMA_KV_CACHE_TYPE='q8_0'; $env:LLAMA_ARG_CACHE_RAM='256'; $env:OLLAMA_KEEP_ALIVE='24h'
$d = Join-Path $env:LOCALAPPDATA 'Ollama'
Start-Process -WindowStyle Hidden -FilePath "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" -ArgumentList 'serve' -RedirectStandardError (Join-Path $d 'server.log') -RedirectStandardOutput (Join-Path $d 'server-out.log')
'@
Set-Content -Path $S -Value $cfg -Encoding ASCII
Get-Process ollama*, llama-server -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 3; Start-ScheduledTask -TaskName 'CyberBot Ollama'
for ($i = 0; $i -lt 30; $i++) { try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 2 | Out-Null; 'ollama up with the show config'; break } catch { Start-Sleep 2 } }
