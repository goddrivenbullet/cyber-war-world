# Registers (or re-registers) the scheduled task that keeps the show commander running (restart on failure, watchdog every 5 min, starts at logon).
# Run once from a normal (non-admin) PowerShell as the logged-in user.
#   Laptop:   .\install-task.ps1
#   Desktop:  .\install-task.ps1 -Fighter Desktop -Base C:\BotForge\show -Node "C:\Program Files\nodejs\node.exe" -Workers 14 -OllamaTask ''
param(
  [string]$Fighter = 'Windows', [string]$Base = 'C:\BotForge\show', [string]$Node = 'C:\BotForge\tools\node\node.exe',
  [string]$Model = 'qwen2.5:7b-instruct', [int]$Workers = 12, [int]$MaxWidth = 8, [int]$Replies = 1, [string]$Engine = 'http://100.113.171.80:8080', [string]$OllamaTask = 'CyberBot Ollama'
)
$name = "CyberShow Commander ($Fighter)"
$arg = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""$Base\run-commander.ps1"" -Fighter $Fighter -Base ""$Base"" -Node ""$Node"" -Model $Model -Workers $Workers -MaxWidth $MaxWidth -Replies $Replies -Engine $Engine -OllamaTask ""$OllamaTask"""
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
