@echo off
rem Arranca el servidor de Mesa electoral y abre el juego y el panel.
cd /d "%~dp0"
start "" http://localhost:3230/panel
start "" http://localhost:3230/
python server.py
pause
