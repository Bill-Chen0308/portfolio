#Requires -RunAsAdministrator
<#
  AI 工作台：設定開機自動啟動（Windows 工作排程器）
  用法：以系統管理員身分開啟 PowerShell，執行
    powershell -ExecutionPolicy Bypass -File .\scripts\install-autostart.ps1
  會建立「AI 工作台」排程工作：開機時啟動，伺服器意外結束時 10 秒後自動重啟（run-server.ps1）。
  預設以 SYSTEM 執行；資訊部若要改用專用服務帳號，可在工作排程器修改。
#>
param([string]$TaskName = 'AI 工作台')

$ErrorActionPreference = 'Stop'
$server = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $server '.env'

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw '找不到 Node.js，請先安裝 Node.js 24 以上' }
$major = [int]((& $node --version).TrimStart('v').Split('.')[0])
if ($major -lt 24) { throw "Node.js 版本太舊（$(& $node --version)），需要 24 以上" }

# 以 SYSTEM 執行時，預設的資料位置會跑到系統資料夾，所以一定要在 .env 指定 APP_DATA_DIR
if (-not (Test-Path $envFile)) { throw "找不到 $envFile，請先把 .env.example 複製成 .env 並填寫" }
$dataLine = Select-String -Path $envFile -Pattern '^\s*APP_DATA_DIR\s*=\s*\S' | Select-Object -First 1
if (-not $dataLine) { throw '.env 沒有設定 APP_DATA_DIR（資料庫與備份的位置），請先設定，例如 APP_DATA_DIR=D:\ai-workbench-data' }
if (-not (Test-Path (Join-Path $server 'node_modules'))) { throw '還沒有安裝套件，請先在 server 資料夾執行 npm install' }

$runner = Join-Path $PSScriptRoot 'run-server.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runner`"" -WorkingDirectory $server
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'AI 工作台伺服器（開機自動啟動）' -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "已建立排程工作「$TaskName」，伺服器已啟動。"
Write-Host "資料位置：$(($dataLine.Line -split '=', 2)[1].Trim())（記錄檔在 logs、備份在 backups）"
Write-Host '檢查是否正常：開啟 http://127.0.0.1:8765/healthz （有改 PORT 的話換成設定的連接埠）'
