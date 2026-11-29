@echo off
rem Repetidor local de Mesa electoral: Interactive debe apuntar a http://127.0.0.1:3231/webhook
cd /d "%~dp0"
python relay.py
pause
