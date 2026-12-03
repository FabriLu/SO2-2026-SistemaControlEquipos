@echo off
setlocal
echo ========================================================
echo  Instalador del Agente de Congelamiento y Gestion (UWF)
echo            Servicio de Windows: DeviceFreezeAgent
echo ========================================================

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Este script requiere privilegios de Administrador.
    echo Por favor haga clic derecho y seleccione 'Ejecutar como administrador'.
    pause
    exit /b 1
)

set BIN_DIR=C:\Program Files\DeviceAgent
set DATA_DIR=C:\ProgramData\DeviceAgent

echo [1/5] Creando directorios de instalacion...
if not exist "%BIN_DIR%" mkdir "%BIN_DIR%"
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"

echo [2/5] Copiando binarios y scripts del agente...
if exist "DeviceAgent.exe" (
    copy /y "DeviceAgent.exe" "%BIN_DIR%\DeviceAgent.exe" >nul
) else if exist "..\server\public\DeviceAgent.exe" (
    copy /y "..\server\public\DeviceAgent.exe" "%BIN_DIR%\DeviceAgent.exe" >nul
)

if exist "frostguard-agent-live.ps1" (
    copy /y "frostguard-agent-live.ps1" "%BIN_DIR%\frostguard-agent.ps1" >nul
) else if exist "..\server\public\agent.ps1" (
    copy /y "..\server\public\agent.ps1" "%BIN_DIR%\frostguard-agent.ps1" >nul
)

echo [3/5] Deteniendo servicio previo si existia...
net stop DeviceFreezeAgent >nul 2>&1
sc stop DeviceFreezeAgent >nul 2>&1
timeout /t 1 /nobreak >nul
sc delete DeviceFreezeAgent >nul 2>&1
timeout /t 1 /nobreak >nul

echo [4/5] Registrando Servicio de Windows (DeviceFreezeAgent)...
sc create DeviceFreezeAgent binPath= "\"%BIN_DIR%\DeviceAgent.exe\"" start= auto DisplayName= "Device Management & UWF Freeze Agent"
sc description DeviceFreezeAgent "Servicio de gestion remota, telemetria y congelamiento de estado (Unified Write Filter)."
sc failure DeviceFreezeAgent reset= 0 actions= restart/5000/restart/5000/restart/5000

echo [5/5] Iniciando Servicio de Windows...
net start DeviceFreezeAgent

echo ========================================================
echo  Servicio DeviceFreezeAgent registrado y en ejecucion!
echo  Puede verificarlo abriendo 'services.msc'.
echo ========================================================
pause
