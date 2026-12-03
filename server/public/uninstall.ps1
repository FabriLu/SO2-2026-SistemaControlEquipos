<#
.SYNOPSIS
    FrostGuard - Desinstalador Completo del Agente y Servicio de Windows
.DESCRIPTION
    Detiene y elimina el Servicio de Windows (DeviceFreezeAgent), tareas programadas
    legadas y limpia todos los archivos y configuraciones locales.
#>

param(
    [string]$ServiceName = "DeviceFreezeAgent",
    [string]$LegacyTask = "FrostGuardAgent"
)

Write-Host @"
=====================================================================
         FROSTGUARD - DESINSTALADOR DE AGENTE Y SERVICIO
=====================================================================
"@ -ForegroundColor Yellow

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "[ERROR] Este script requiere ejecutarse como Administrador." -ForegroundColor Red
    return
}

Write-Host "[1/5] Deteniendo y eliminando Servicio de Windows ($ServiceName)..." -ForegroundColor Yellow
try {
    & net stop $ServiceName 2>&1 | Out-Null
    & sc.exe stop $ServiceName 2>&1 | Out-Null
    Start-Sleep -Seconds 1
    & sc.exe delete $ServiceName 2>&1 | Out-Null
    Write-Host "      Servicio $ServiceName eliminado de Windows SCM." -ForegroundColor Green
} catch {
    Write-Warning "Fallo al remover servicio: $_"
}

Write-Host "[2/5] Deteniendo procesos activos del agente..." -ForegroundColor Yellow
try {
    Get-Process powershell -ErrorAction SilentlyContinue | Where-Object { 
        try { (Get-CimInstance Win32_Process -Filter "ProcessId = $($_.Id)").CommandLine -like "*frostguard-agent*" } catch { $false }
    } | Stop-Process -Force -ErrorAction SilentlyContinue
    Get-Process DeviceAgent -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Get-Process wscript -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Write-Host "      Procesos finalizados." -ForegroundColor Green
} catch {
    Write-Warning "Fallo al detener procesos: $_"
}

Write-Host "[3/5] Eliminando tareas programadas y accesos directos heredados..." -ForegroundColor Yellow
try {
    & schtasks.exe /delete /tn $LegacyTask /f 2>&1 | Out-Null
    $startupLnk = "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup\FrostGuardAgent.lnk"
    if (Test-Path $startupLnk) { Remove-Item $startupLnk -Force -ErrorAction SilentlyContinue }
    Write-Host "      Tareas heredadas eliminadas." -ForegroundColor Green
} catch {
    Write-Warning "Fallo al eliminar tareas heredadas: $_"
}

Write-Host "[4/5] Limpiando exclusiones UWF si corresponde..." -ForegroundColor Yellow
if (Test-Path "$env:SystemRoot\System32\uwfmgr.exe") {
    try {
        & "$env:SystemRoot\System32\uwfmgr.exe" file remove-exclusion "C:\Program Files\DeviceAgent" 2>&1 | Out-Null
        & "$env:SystemRoot\System32\uwfmgr.exe" file remove-exclusion "C:\ProgramData\DeviceAgent" 2>&1 | Out-Null
        Write-Host "      Exclusiones de UWF removidas." -ForegroundColor Green
    } catch {}
}

Write-Host "[5/5] Eliminando directorios de instalacion..." -ForegroundColor Yellow
$folders = @("C:\Program Files\DeviceAgent", "C:\ProgramData\DeviceAgent", "C:\ProgramData\FrostGuard")
foreach ($f in $folders) {
    if (Test-Path $f) {
        Remove-Item -Recurse -Force $f -ErrorAction SilentlyContinue
        Write-Host "      Directorio eliminado: $f" -ForegroundColor Green
    }
}

Write-Host @"

=====================================================================
       DESINSTALACIoN COMPLETADA EXITOSAMENTE
=====================================================================
  El agente y el servicio de Windows han sido completamente removidos.
=====================================================================
"@ -ForegroundColor Green
