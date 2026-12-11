#Requires -RunAsAdministrator
<#
  AI 工作台：取消開機自動啟動
  用法：以系統管理員身分執行
    powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-autostart.ps1
  只會停止並移除排程工作，資料庫、備份與記錄檔都不會刪除。
#>
param([string]$TaskName = 'AI 工作台')

$ErrorActionPreference = 'Stop'
if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) {
  Write-Host "沒有找到排程工作「$TaskName」，不用移除。"
  return
}
Stop-ScheduledTask -TaskName $TaskName
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
# 排程工作停止時，伺服器本身可能還在執行，一起關掉
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*--title=ai-workbench*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Write-Host "已停止並移除排程工作「$TaskName」。資料都還在原本的位置。"
