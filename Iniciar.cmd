@echo off
cd /d "%~dp0"
if exist "%LocalAppData%\Programs\Python\Python314\python.exe" (
  "%LocalAppData%\Programs\Python\Python314\python.exe" -X utf8 iniciar.py abrir
) else (
  python -X utf8 iniciar.py abrir
)
if errorlevel 1 pause
