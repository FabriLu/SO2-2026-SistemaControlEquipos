@echo off
setlocal
echo ========================================================
echo  Desinstalador del Agente de Congelamiento y Gestion
echo ========================================================

net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Este script requiere privilegios de Administrador.
    pause
    exit /b 1
)

echo Deteniendo servicio DeviceFreezeAgent...
net stop DeviceFreezeAgent

set BIN_DIR=C:\Program Files\DeviceAgent
if exist "%BIN_DIR%\DeviceAgent.exe" (
    "%BIN_DIR%\DeviceAgent.exe" -service uninstall
) else (
    sc delete DeviceFreezeAgent
)

echo Eliminando servicio completado.
echo Nota: Si desea eliminar los datos locales, borre manualmente C:\ProgramData\DeviceAgent
pause
