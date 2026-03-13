@echo off
cd /d %~dp0
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [错误] 你的电脑还没有安装 Node.js。
  echo 请先去 https://nodejs.org/ 下载并安装 LTS 版本，然后再双击这个文件。
  echo.
  pause
  exit /b 1
)

echo 正在启动 AI 狼人杀联机版...
node server.js
pause
