@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動 AI 營養師... 瀏覽器會自動打開 http://localhost:5000
echo 想關閉時，直接關掉這個黑色視窗即可。
python app.py
pause
