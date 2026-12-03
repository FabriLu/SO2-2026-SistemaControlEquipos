# ==============================================================================
# Script de Preparación de Máquina Virtual Windows para UWF y Wake-on-LAN
# Ejecutar en PowerShell con privilegios de Administrador
# ==============================================================================

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Configurando Entorno Windows (Restore-on-Reboot & WoL)    " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Verificar Elevación de Privilegios
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Error "Este script debe ejecutarse como Administrador. Abra PowerShell como Administrador e intente de nuevo."
    exit 1
}

# 2. Habilitar la Característica Opcional de Unified Write Filter (UWF)
Write-Host "`n[1/3] Habilitando característica Unified Write Filter (Client-UnifiedWriteFilter)..." -ForegroundColor Yellow
try {
    $uwfState = Get-WindowsOptionalFeature -Online -FeatureName "Client-UnifiedWriteFilter"
    if ($uwfState.State -ne "Enabled") {
        Enable-WindowsOptionalFeature -Online -FeatureName "Client-UnifiedWriteFilter" -NoRestart
        Write-Host " -> Característica UWF habilitada exitosamente." -ForegroundColor Green
    } else {
        Write-Host " -> La característica UWF ya se encuentra habilitada." -ForegroundColor Green
    }
} catch {
    Write-Warning "No se pudo habilitar automáticamente. Asegúrese de que esta edición de Windows sea Enterprise, IoT Enterprise o Pro Education."
}

# 3. Desactivar Inicio Rápido (Fast Startup / Hiberboot)
# CRÍTICO: Si Fast Startup está activo, el apagado entra en hibernación híbrida en lugar de reiniciar limpiamente el overlay de UWF.
Write-Host "`n[2/3] Desactivando Inicio Rápido (HiberbootEnabled = 0)..." -ForegroundColor Yellow
try {
    Set-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power" -Name "HiberbootEnabled" -Value 0 -Type DWord
    Write-Host " -> Inicio Rápido desactivado correctamente." -ForegroundColor Green
} catch {
    Write-Warning "Fallo al modificar HiberbootEnabled en el registro: $_"
}

# 4. Habilitar Wake-on-LAN en los Adaptadores de Red
Write-Host "`n[3/3] Configurando Adaptadores de Red para Wake-on-LAN..." -ForegroundColor Yellow
try {
    $adapters = Get-NetAdapter | Where-Object { $_.Status -eq "Up" -or $_.Virtual -eq $false }
    foreach ($adapter in $adapters) {
        Write-Host " -> Configurando adaptador: $($adapter.Name) ($($adapter.InterfaceDescription))"
        
        # Habilitar Wake on Magic Packet si la propiedad existe
        Set-NetAdapterAdvancedProperty -Name $adapter.Name -DisplayName "Wake on Magic Packet" -DisplayValue "Enabled" -ErrorAction SilentlyContinue
        Set-NetAdapterAdvancedProperty -Name $adapter.Name -RegistryKeyword "*WakeOnMagicPacket" -RegistryValue 1 -ErrorAction SilentlyContinue
        Set-NetAdapterPowerManagement -Name $adapter.Name -WakeOnMagicPacket Enabled -ErrorAction SilentlyContinue
    }
    Write-Host " -> Adaptadores configurados para WoL." -ForegroundColor Green
} catch {
    Write-Warning "Configuración automática de tarjeta de red incompleta. Verifique Administrador de Dispositivos manualmente si es necesario."
}

Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host " Configuración completada. Se recomienda reiniciar el equipo. " -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan
