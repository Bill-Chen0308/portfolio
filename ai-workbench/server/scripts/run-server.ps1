<#
  AI 工作台：常駐執行伺服器（給排程工作使用，一般不用手動執行）
  伺服器意外結束時，10 秒後自動重新啟動。伺服器的訊息寫在資料夾的 logs。
#>
$server = Split-Path -Parent $PSScriptRoot
Set-Location $server
$node = (Get-Command node -ErrorAction Stop).Source
$marker = '--title=ai-workbench'

# 上一次留下來的伺服器（例如排程工作被停止時沒有一起結束）先關掉，避免連接埠被占用
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like "*$marker*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

while ($true) {
  & $node $marker --no-warnings --env-file-if-exists=.env index.js
  Start-Sleep -Seconds 10
}
