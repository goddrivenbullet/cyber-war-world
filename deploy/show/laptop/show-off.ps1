param([string]$Fighter = 'Windows', [string]$Base = $env:SHOW_BASE)   # show folder; or $env:SHOW_BASE (see deploy/show/ENV-VARS.md)
# Stop the Windows side of the show and put things back: commander task stopped + disabled, power plan restored, Ollama back to the pre-show script.
Stop-ScheduledTask -TaskName "CyberShow Commander ($Fighter)" -ErrorAction SilentlyContinue
Disable-ScheduledTask -TaskName "CyberShow Commander ($Fighter)" -ErrorAction SilentlyContinue | Out-Null
Get-CimInstance Win32_Process | ? { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'ai/agent.js' } | % { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process | ? { $_.CommandLine -match 'run-commander.ps1' -and $_.ProcessId -ne $PID } | % { Stop-Process -Id $_.ProcessId -Force }
$orig = "$Base\power-original.txt"
if (Test-Path $orig) { powercfg /setactive (Get-Content $orig).Trim(); Remove-Item $orig }
$S = $env:OLLAMA_START_SCRIPT   # laptop Ollama start script; unset = skip the Ollama restore
if ($S -and (Test-Path "$S.bak-pre-show")) {
  Copy-Item "$S.bak-pre-show" $S -Force
  Get-Process ollama*, llama-server -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 3; Start-ScheduledTask -TaskName 'CyberBot Ollama'
}
"power: " + (powercfg /getactivescheme)
