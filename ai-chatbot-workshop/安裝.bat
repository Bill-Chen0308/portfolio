@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ==========================================
echo   AI 營養師：安裝需要的套件（只要做一次）
echo ==========================================
python --version >nul 2>&1
if errorlevel 1 (
  echo [X] 找不到 Python，請先到 https://www.python.org/downloads/ 安裝，
  echo     安裝時記得勾選「Add Python to PATH」。
  pause
  exit /b 1
)
python -m pip install -r requirements.txt
if not exist .env (
  copy .env.example .env >nul
  echo.
  echo [OK] 已幫你建立 .env 檔案，請用記事本打開它，貼上你的 API 金鑰。
)
echo.
echo [OK] 安裝完成！接下來請雙擊「啟動.bat」。
pause
