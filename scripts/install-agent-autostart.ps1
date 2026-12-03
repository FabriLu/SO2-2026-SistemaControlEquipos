<#
.SYNOPSIS
    FrostGuard - Instalador de Inicio Automatico para Agente Cliente (Windows / Tiny10)
#>

param(
    [string]$Server = "ws://192.168.1.14:8080/ws/agent",
    [string]$ServerHttp = "http://192.168.1.14:8080",
    [string]$InstallDir = "C:\ProgramData\FrostGuard"
)

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Warning "[AVISO] Se recomienda ejecutar PowerShell como Administrador para configurar la Tarea Programada con maximos privilegios."
}

Write-Host @"
=====================================================================
          FROSTGUARD - INSTALADOR DE INICIO AUTOMATICO              
               (Persistencia tras Reinicios / UWF)                  
=====================================================================
  * Servidor WS:    $Server
  * Directorio:     $InstallDir
"@ -ForegroundColor Cyan

if (-not (Test-Path $InstallDir)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    Write-Host "[1/4] Directorio creado: $InstallDir" -ForegroundColor Green
} else {
    Write-Host "[1/4] Directorio verificado: $InstallDir" -ForegroundColor Green
}

$targetScript = Join-Path $InstallDir "frostguard-agent.ps1"
try {
    Write-Host "[2/4] Obteniendo agente actualizado desde $ServerHttp/agent.ps1 ..." -ForegroundColor Yellow
    Invoke-WebRequest -Uri "$ServerHttp/agent.ps1" -OutFile $targetScript -UseBasicParsing
    Write-Host "      Agente descargado con exito en: $targetScript" -ForegroundColor Green
} catch {
    Write-Warning "No se pudo descargar via HTTP ($ServerHttp), buscando archivo local..."
    if (Test-Path "$PSScriptRoot\frostguard-agent-live.ps1") {
        Copy-Item "$PSScriptRoot\frostguard-agent-live.ps1" -Destination $targetScript -Force
    } elseif (Test-Path ".\scripts\frostguard-agent-live.ps1") {
        Copy-Item ".\scripts\frostguard-agent-live.ps1" -Destination $targetScript -Force
    } else {
        throw "No se encontro el script del agente para instalar."
    }
}

if (Test-Path "$env:SystemRoot\System32\uwfmgr.exe") {
    try {
        Write-Host "[3/4] Configurando exclusion de archivo en UWF para persistencia..." -ForegroundColor Yellow
        & "$env:SystemRoot\System32\uwfmgr.exe" file add-exclusion $InstallDir 2>&1 | Out-Null
        Write-Host "      Exclusion UWF configurada para $InstallDir" -ForegroundColor Green
    } catch {
        Write-Warning "No se pudo registrar exclusion UWF: $_"
    }
} else {
    Write-Host "[3/4] UWF no instalado en este sistema, omitiendo exclusion." -ForegroundColor DarkGray
}

$vbsPath = Join-Path $InstallDir "run-hidden.vbs"
$vbsLines = @(
    'Set WshShell = CreateObject("WScript.Shell")',
    'q = Chr(34)',
    ('cmd = "powershell.exe -WindowStyle Hidden -ExecutionPolicy Bypass -File " & q & "' + $targetScript + '" & q & " -Server " & q & "' + $Server + '" & q'),
    'WshShell.Run cmd, 0, False'
)
Set-Content -Path $vbsPath -Value $vbsLines -Encoding ASCII
Write-Host "      Lanzador silencioso VBS creado correctamente." -ForegroundColor Green

Write-Host "[4/4] Registrando Tarea Programada de inicio automatico..." -ForegroundColor Yellow
$taskName = "FrostGuardAgent"
$taskCreated = $false

try {
    if (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue) {
        $action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbsPath`""
        $trigger = New-ScheduledTaskTrigger -AtLogOn
        if ($isAdmin) {
            $principal = New-ScheduledTaskPrincipal -GroupId "S-1-5-32-544" -RunLevel Highest
        } else {
            $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -RunLevel Limited
        }
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
        $taskCreated = $true
        Write-Host "      Tarea Programada '$taskName' registrada con exito." -ForegroundColor Green
    }
} catch {
    $taskCreated = $false
}

if (-not $taskCreated) {
    try {
        & schtasks.exe /create /tn $taskName /tr "wscript.exe `"$vbsPath`"" /sc ONLOGON /f 2>&1 | Out-Null
        Write-Host "      Tarea Programada '$taskName' registrada (schtasks.exe)." -ForegroundColor Green
    } catch {
        Write-Warning "Aviso en Tarea Programada: $_"
    }
}

$startupFolders = @(
    "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup",
    "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup"
)

foreach ($folder in $startupFolders) {
    try {
        if (Test-Path $folder) {
            $wsh = New-Object -ComObject WScript.Shell
            $shortcut = $wsh.CreateShortcut((Join-Path $folder "FrostGuardAgent.lnk"))
            $shortcut.TargetPath = "wscript.exe"
            $shortcut.Arguments = "`"$vbsPath`""
            $shortcut.WindowStyle = 7
            $shortcut.Description = "FrostGuard Live Agent Autostart"
            $shortcut.Save()
            Write-Host "      Acceso directo de inicio agregado en: $folder" -ForegroundColor Green
            break
        }
    } catch {}
}

try {
    Get-Process powershell -ErrorAction SilentlyContinue | Where-Object { 
        try { (Get-CimInstance Win32_Process -Filter "ProcessId = $($_.Id)").CommandLine -like "*frostguard-agent*" } catch { $false }
    } | Stop-Process -Force -ErrorAction SilentlyContinue
} catch {}

Write-Host "`n[INICIANDO] Arrancando agente FrostGuard en segundo plano..." -ForegroundColor Cyan
Start-Process "wscript.exe" -ArgumentList "`"$vbsPath`""

Write-Host @"
=====================================================================
       INSTALACION COMPLETADA EXITOSAMENTE
=====================================================================
  El agente FrostGuard ya esta corriendo silenciosamente en segundo
  plano y se iniciara AUTOMATICAMENTE en cada reinicio del equipo.
"@ -ForegroundColor Green
