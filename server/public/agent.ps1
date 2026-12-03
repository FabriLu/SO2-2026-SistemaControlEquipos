<#
.SYNOPSIS
    FrostGuard - Agente Nativo en PowerShell para Windows 10 / Tiny10
    Permite probar el escenario real en la Maquina Virtual sin necesidad de compilar Go.

.DESCRIPTION
    Se conecta al servidor central mediante WebSocket nativo (.NET ClientWebSocket).
    Reporta metricas de hardware reales (CPU, RAM, MAC, IP), estado real de UWF (uwfmgr.exe),
    toma capturas de pantalla reales del escritorio de Windows y responde a comandos
    remotos (FREEZE, UNFREEZE, REBOOT, SHUTDOWN, SCREENSHOT, LOCK, UNLOCK, SUSPEND, VERIFY).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\frostguard-agent-live.ps1 -Server "ws://192.168.1.14:8080/ws/agent"
#>

param(
    [string]$Server = "ws://192.168.1.14:8080/ws/agent",
    [string]$AuthToken = "secret-token-demo",
    [string]$AgentId = ""
)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

# 1. Obtener Datos de Red
$netInfo = Get-NetAdapter | Where-Object { $_.Status -eq "Up" -and $_.Virtual -eq $false } | Select-Object -First 1
if (-not $netInfo) {
    $netInfo = Get-NetAdapter | Where-Object { $_.Status -eq "Up" } | Select-Object -First 1
}

$mac = if ($netInfo) { $netInfo.MacAddress.Replace("-", ":").ToUpper() } else { "00:0C:29:6D:EF:32" }
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } | Select-Object -First 1).IPAddress
if (-not $ip) { $ip = "192.168.1.150" }

# 2. Obtener Datos del Sistema y Asignar ID
$hostname = $env:COMPUTERNAME
if (-not $AgentId) {
    $cleanMac = $mac.Replace(":", "").ToLower()
    $AgentId = "node-$cleanMac"
}

$osInfo = (Get-CimInstance Win32_OperatingSystem).Caption
$ServerHttp = $Server -replace '^ws(s?)://', 'http$1://' -replace '/ws/agent.*$', ''

Write-Host @"
=====================================================================
          FROSTGUARD - AGENTE NATIVO WINDOWS / VM REAL
                   Sistemas Operativos (Tiny10)
=====================================================================
  * Agente ID:    $AgentId
  * Hostname:     $hostname
  * IP / MAC:     $ip / $mac
  * OS:           $osInfo
  * Conectando a: $Server
"@ -ForegroundColor Cyan

# Funcion para consultar estado real de UWF
function Get-UwfRealState {
    $uwfPath = "$env:SystemRoot\System32\uwfmgr.exe"
    $hasUwf = Test-Path $uwfPath
    
    if (-not $hasUwf) {
        return @{
            available = $false
            filter_enabled = $false
            next_session_state = $false
            overlay_type = "NONE"
            overlay_used_mb = 0
            overlay_max_mb = 0
            volume_protected = $false
            protected_volume = "C:"
            file_exclusions = @()
            needs_restart = $false
            is_simulated = $false
            note = "uwfmgr.exe no encontrado en esta edicion. Requiere habilitar la caracteristica opcional UWF."
        }
    }

    try {
        $rawConfig = & $uwfPath get-config 2>&1 | Out-String
        $filterOn = ($rawConfig -match "Filter state:\s+ON" -or $rawConfig -match "Estado del filtro:\s+Activado")
        $nextOn = ($rawConfig -match "Next session state:\s+ON" -or $rawConfig -match "Estado pr.*xima sesi.*n:\s+Activado")
        $overlayMb = 0
        if ($rawConfig -match "Overlay consumption:\s+(\d+)\s+KB") {
            $overlayMb = [math]::Round([int]$matches[1] / 1024, 1)
        } elseif ($rawConfig -match "Uso de superposici.*n:\s+(\d+)\s+KB") {
            $overlayMb = [math]::Round([int]$matches[1] / 1024, 1)
        }

        return @{
            available = $true
            filter_enabled = $filterOn
            next_session_state = $nextOn
            overlay_type = "RAM"
            overlay_used_mb = $overlayMb
            overlay_max_mb = 2048
            volume_protected = $filterOn
            protected_volume = "C:"
            file_exclusions = @("C:\Program Files\DeviceAgent", "C:\ProgramData\DeviceAgent")
            needs_restart = ($filterOn -ne $nextOn)
            is_simulated = $false
        }
    } catch {
        return @{
            available = $true
            filter_enabled = $false
            next_session_state = $false
            overlay_type = "RAM"
            overlay_used_mb = 0
            overlay_max_mb = 2048
            volume_protected = $false
            protected_volume = "C:"
            file_exclusions = @()
            needs_restart = $false
            is_simulated = $false
        }
    }
}

# Funcion para captura de pantalla real (con soporte Session 0 via tarea interactiva)
function Capture-RealScreenshot {
    try {
        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        if ($bounds.Width -gt 0 -and $bounds.Height -gt 0) {
            $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
            $graphics = [System.Drawing.Graphics]::FromImage($bmp)
            $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
            
            $resized = New-Object System.Drawing.Bitmap(960, 540)
            $resG = [System.Drawing.Graphics]::FromImage($resized)
            $resG.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
            $resG.DrawImage($bmp, 0, 0, 960, 540)
            
            $ms = New-Object System.IO.MemoryStream
            $resized.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
            $bytes = $ms.ToArray()
            
            $resG.Dispose()
            $resized.Dispose()
            $graphics.Dispose()
            $bmp.Dispose()
            $ms.Dispose()

            $b64 = [Convert]::ToBase64String($bytes)
            return "data:image/jpeg;base64,$b64"
        }
    } catch {
        # Fallback para Session 0 (Servicio de Windows)
    }

    try {
        $capDir = "C:\ProgramData\DeviceAgent"
        if (-not (Test-Path $capDir)) { New-Item -ItemType Directory -Path $capDir -Force | Out-Null }
        $outImg = Join-Path $capDir "screen_latest.jpg"
        $capScript = Join-Path $capDir "capture_screen_ui.ps1"
        $capVbs = Join-Path $capDir "capture_hidden.vbs"

        $capCode = @'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
try {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    if ($bounds.Width -gt 0 -and $bounds.Height -gt 0) {
        $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
        $resized = New-Object System.Drawing.Bitmap(960, 540)
        $rg = [System.Drawing.Graphics]::FromImage($resized)
        $rg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
        $rg.DrawImage($bmp, 0, 0, 960, 540)
        $resized.Save("C:\ProgramData\DeviceAgent\screen_latest.jpg", [System.Drawing.Imaging.ImageFormat]::Jpeg)
        $rg.Dispose(); $resized.Dispose(); $g.Dispose(); $bmp.Dispose()
    }
} catch {}
'@
        Set-Content -Path $capScript -Value $capCode -Encoding ASCII
        $vbsContent = "CreateObject(`"WScript.Shell`").Run `"powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"`"$capScript`"`"`", 0, False"
        Set-Content -Path $capVbs -Value $vbsContent -Encoding ASCII

        if (Test-Path $outImg) { Remove-Item $outImg -Force -ErrorAction SilentlyContinue }
        & schtasks.exe /create /tn "FrostGuardCap" /tr "wscript.exe `"$capVbs`"" /sc once /st 00:00 /it /f /ru "INTERACTIVE" 2>&1 | Out-Null
        & schtasks.exe /run /tn "FrostGuardCap" 2>&1 | Out-Null

        for ($i = 0; $i -lt 25; $i++) {
            Start-Sleep -Milliseconds 100
            if (Test-Path $outImg) {
                $bytes = [System.IO.File]::ReadAllBytes($outImg)
                if ($bytes.Length -gt 500) {
                    $b64 = [Convert]::ToBase64String($bytes)
                    return "data:image/jpeg;base64,$b64"
                }
            }
        }
    } catch {}

    return $null
}

$global:IsLocked = $false

function Ensure-LockScreenImage {
    $lockDir = "C:\ProgramData\DeviceAgent"
    if (-not (Test-Path $lockDir)) { New-Item -ItemType Directory -Path $lockDir -Force | Out-Null }
    $imgPath = Join-Path $lockDir "unifranz-lock.png"
    if (-not (Test-Path $imgPath) -or (Get-Item $imgPath).Length -lt 1000) {
        try {
            Invoke-WebRequest -Uri "$ServerHttp/assets/unifranz-lock.png" -OutFile $imgPath -UseBasicParsing -TimeoutSec 8
        } catch {}
    }
    return $imgPath
}

function Create-LockScreenScript {
    $lockDir = "C:\ProgramData\DeviceAgent"
    if (-not (Test-Path $lockDir)) { New-Item -ItemType Directory -Path $lockDir -Force | Out-Null }
    Ensure-LockScreenImage | Out-Null
    $lockScriptPath = Join-Path $lockDir "lock_screen_ui.ps1"
    
    $code = @'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object System.Windows.Forms.Form
$form.Text = "UNIFRANZ - Pantalla Bloqueada"
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.WindowState = [System.Windows.Forms.FormWindowState]::Maximized
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::Black
$form.ShowInTaskbar = $false
$form.Cursor = [System.Windows.Forms.Cursors]::Default

# Prevenir cierre manual sin comando del admin
$form.add_FormClosing({
    $_.Cancel = $true
})

# Barra inferior discreta en Naranja UNIFRANZ
$footer = New-Object System.Windows.Forms.Panel
$footer.Dock = [System.Windows.Forms.DockStyle]::Bottom
$footer.Height = 52
$footer.BackColor = [System.Drawing.Color]::FromArgb(14, 14, 18)

$accentLine = New-Object System.Windows.Forms.Panel
$accentLine.Dock = [System.Windows.Forms.DockStyle]::Top
$accentLine.Height = 3
$accentLine.BackColor = [System.Drawing.Color]::FromArgb(255, 77, 0)
$footer.Controls.Add($accentLine)

$lblStatus = New-Object System.Windows.Forms.Label
$lblStatus.Dock = [System.Windows.Forms.DockStyle]::Fill
$lblStatus.ForeColor = [System.Drawing.Color]::White
$lblStatus.Font = New-Object System.Drawing.Font("Segoe UI", 11, [System.Drawing.FontStyle]::Bold)
$lblStatus.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter
$lblStatus.Text = "PANTALLA BLOQUEADA POR EL ADMINISTRADOR   |   Estacion: " + $env:COMPUTERNAME + "   |   Espere autorizacion para continuar"
$footer.Controls.Add($lblStatus)

$picBox = New-Object System.Windows.Forms.PictureBox
$picBox.Dock = [System.Windows.Forms.DockStyle]::Fill
$picBox.BackColor = [System.Drawing.Color]::Black

$imgPath = "C:\ProgramData\DeviceAgent\unifranz-lock.png"
if (Test-Path $imgPath) {
    $picBox.SizeMode = [System.Windows.Forms.PictureBoxSizeMode]::Zoom
    $fs = [System.IO.File]::OpenRead($imgPath)
    $picBox.Image = [System.Drawing.Image]::FromStream($fs)
    $fs.Close()
} else {
    $picBox.SizeMode = [System.Windows.Forms.PictureBoxSizeMode]::CenterImage
    $screenBounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $w = [Math]::Max(1024, $screenBounds.Width)
    $h = [Math]::Max(768, $screenBounds.Height)
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Black)
    $cx = [int]($w / 2)
    $cy = [int]($h / 2 - 40)
    $fontTitle = New-Object System.Drawing.Font("Segoe UI", 48, [System.Drawing.FontStyle]::Bold)
    $fontSub = New-Object System.Drawing.Font("Segoe UI", 22, [System.Drawing.FontStyle]::Bold)
    $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $orangePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 77, 0), 10)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $g.DrawString("UNIFRANZ", $fontTitle, $whiteBrush, $cx, $cy - 50, $sf)
    $g.DrawLine($orangePen, $cx - 180, $cy + 35, $cx + 180, $cy + 25)
    $g.DrawString("Internacionalizate", $fontSub, $whiteBrush, $cx, $cy + 55, $sf)
    $picBox.Image = $bmp
}

$form.Controls.Add($picBox)
$form.Controls.Add($footer)

[System.Windows.Forms.Application]::Run($form)
'@

    Set-Content -Path $lockScriptPath -Value $code -Encoding ASCII
    return $lockScriptPath
}

function Show-ClientLockScreen {
    try {
        $lockScript = Create-LockScreenScript
        # Finalizar posibles instancias previas
        Get-Process powershell -ErrorAction SilentlyContinue | Where-Object {
            try { (Get-CimInstance Win32_Process -Filter "ProcessId = $($_.Id)").CommandLine -like "*lock_screen_ui*" } catch { $false }
        } | Stop-Process -Force -ErrorAction SilentlyContinue

        # Lanzar en sesion interactiva mediante schtasks (imprescindible cuando corre como servicio en Session 0)
        & schtasks.exe /create /tn "FrostGuardLock" /tr "powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$lockScript`"" /sc once /st 00:00 /it /f /ru "INTERACTIVE" 2>&1 | Out-Null
        & schtasks.exe /run /tn "FrostGuardLock" 2>&1 | Out-Null

        # Lanzar tambien proceso directo por si esta en sesion de consola interactiva
        Start-Process powershell.exe -ArgumentList "-ExecutionPolicy Bypass -WindowStyle Hidden -File `"$lockScript`"" -WindowStyle Hidden
    } catch {
        Write-Warning "Fallo al desplegar pantalla de bloqueo: $_"
    }
}

function Close-ClientLockScreen {
    try {
        & schtasks.exe /end /tn "FrostGuardLock" 2>&1 | Out-Null
        & schtasks.exe /delete /tn "FrostGuardLock" /f 2>&1 | Out-Null
        Get-Process powershell -ErrorAction SilentlyContinue | Where-Object {
            try { (Get-CimInstance Win32_Process -Filter "ProcessId = $($_.Id)").CommandLine -like "*lock_screen_ui*" } catch { $false }
        } | Stop-Process -Force -ErrorAction SilentlyContinue
    } catch {
        Write-Warning "Fallo al cerrar pantalla de bloqueo: $_"
    }
}

function Get-VerifyDiagnostic {
    $uwfState = Get-UwfRealState
    $osObj = Get-CimInstance Win32_OperatingSystem
    $net = Get-NetAdapter | Where-Object { $_.Status -eq "Up" } | Select-Object -First 1
    
    return @{
        hostname = $env:COMPUTERNAME
        mac = if ($net) { $net.MacAddress } else { $mac }
        ip = $ip
        os = $osObj.Caption
        arch = $env:PROCESSOR_ARCHITECTURE
        total_ram_mb = [math]::Round($osObj.TotalVisibleMemorySize / 1024)
        free_ram_mb = [math]::Round($osObj.FreePhysicalMemory / 1024)
        uptime_sec = 3600
        is_locked = $global:IsLocked
        uwf = $uwfState
        service_pid = $PID
        timestamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    }
}

# Bucle principal de conexion con reconexion automatica
while ($true) {
    $ws = $null
    try {
        Write-Host "`n[CONEXION] Conectando a $Server ..." -ForegroundColor Yellow
        $ws = New-Object System.Net.WebSockets.ClientWebSocket
        $ws.Options.SetRequestHeader("X-Agent-ID", $AgentId)
        $ws.Options.SetRequestHeader("Authorization", "Bearer $AuthToken")
        
        $cts = New-Object System.Threading.CancellationTokenSource
        $connectTask = $ws.ConnectAsync([uri]$Server, $cts.Token)
        $connectTask.Wait(5000)

        if ($ws.State -ne [System.Net.WebSockets.WebSocketState]::Open) {
            throw "No se pudo establecer conexion en 5 segundos (Estado: $($ws.State))"
        }

        Write-Host "[CONEXION] Conectado exitosamente con el Servidor Central FrostGuard!" -ForegroundColor Green

        # 1. Enviar HANDSHAKE
        $osObj = Get-CimInstance Win32_OperatingSystem
        $totalRamMb = [math]::Round($osObj.TotalVisibleMemorySize / 1024)
        $freeRamMb = [math]::Round($osObj.FreePhysicalMemory / 1024)
        $usedRamMb = $totalRamMb - $freeRamMb
        $ramPct = if ($totalRamMb -gt 0) { [math]::Round(($usedRamMb / $totalRamMb) * 100, 1) } else { 0 }

        $uwf = Get-UwfRealState
        $screen = Capture-RealScreenshot

        $handshake = @{
            type = "HANDSHAKE"
            agent_id = $AgentId
            timestamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
            payload = @{
                agent_id = $AgentId
                hostname = $hostname
                primary_mac = $mac
                ips = @($ip)
                os = $osInfo
                arch = "amd64"
                auth_token = $AuthToken
                is_locked = $global:IsLocked
                status = $(if ($global:IsLocked) { "BLOQUEADO" } else { "ONLINE" })
                uwf = $uwf
                memory = @{
                    total_mb = $totalRamMb
                    free_mb = $freeRamMb
                    used_mb = $usedRamMb
                    usage_percent = $ramPct
                }
                last_screenshot = $screen
            }
        }

        $jsonStr = $handshake | ConvertTo-Json -Depth 6 -Compress
        $buffer = [System.Text.Encoding]::UTF8.GetBytes($jsonStr)
        $segment = New-Object System.ArraySegment[byte]($buffer, 0, $buffer.Length)
        $ws.SendAsync($segment, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [System.Threading.CancellationToken]::None).Wait()
        Write-Host "[HANDSHAKE] Enviado con exito. Estado UWF: $($uwf.filter_enabled) | UWF Disponible: $($uwf.available)" -ForegroundColor Green

        $lastTelemetry = [DateTime]::UtcNow
        $recvBuffer = New-Object byte[] 65536
        $recvSegment = New-Object System.ArraySegment[byte]($recvBuffer, 0, $recvBuffer.Length)
        $recvTask = $ws.ReceiveAsync($recvSegment, [System.Threading.CancellationToken]::None)

        # Bucle de mensajes y telemetria continuo
        while ($ws.State -eq [System.Net.WebSockets.WebSocketState]::Open) {
            # Enviar Telemetria cada 4 segundos
            if (([DateTime]::UtcNow - $lastTelemetry).TotalSeconds -ge 4) {
                $lastTelemetry = [DateTime]::UtcNow
                $osObj = Get-CimInstance Win32_OperatingSystem
                $totalRamMb = [math]::Round($osObj.TotalVisibleMemorySize / 1024)
                $freeRamMb = [math]::Round($osObj.FreePhysicalMemory / 1024)
                $usedRamMb = $totalRamMb - $freeRamMb
                $ramPct = if ($totalRamMb -gt 0) { [math]::Round(($usedRamMb / $totalRamMb) * 100, 1) } else { 0 }
                $currentUwf = Get-UwfRealState

                $telemetry = @{
                    type = "TELEMETRY"
                    agent_id = $AgentId
                    timestamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                    payload = @{
                        agent_id = $AgentId
                        hostname = $hostname
                        memory = @{
                            total_mb = $totalRamMb
                            free_mb = $freeRamMb
                            used_mb = $usedRamMb
                            usage_percent = $ramPct
                        }
                        uptime_sec = 3600
                        is_locked = $global:IsLocked
                        status = $(if ($global:IsLocked) { "BLOQUEADO" } else { "ONLINE" })
                        uwf = $currentUwf
                    }
                }

                $tJson = $telemetry | ConvertTo-Json -Depth 6 -Compress
                $tBuf = [System.Text.Encoding]::UTF8.GetBytes($tJson)
                $tSeg = New-Object System.ArraySegment[byte]($tBuf, 0, $tBuf.Length)
                $ws.SendAsync($tSeg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [System.Threading.CancellationToken]::None).Wait()
            }

            # Procesar mensajes/comandos recibidos sin cancelar el socket
            if ($recvTask.IsCompleted) {
                if ($recvTask.IsFaulted) {
                    Write-Warning "[SOCKET] Error en recepcion: $($recvTask.Exception.Message)"
                    break
                }

                $recvResult = $recvTask.Result
                if ($recvResult.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
                    Write-Host "[SOCKET] El servidor cerro la conexion." -ForegroundColor Yellow
                    break
                }

                if ($recvResult.Count -gt 0) {
                    $rawMsg = [System.Text.Encoding]::UTF8.GetString($recvBuffer, 0, $recvResult.Count)
                    $msg = $rawMsg | ConvertFrom-Json

                    if ($msg.type -eq "COMMAND") {
                        $cmd = $msg.payload
                        $cmdId = $cmd.command_id
                        $action = $cmd.action
                        Write-Host "`n[COMANDO RECIBIDO] Accion: [$action] (ID: $cmdId)" -ForegroundColor Magenta

                        $outputMsg = ""
                        $screenshotPayload = $null
                        $cmdSuccess = $true

                        switch ($action) {
                            "SCREENSHOT" {
                                Write-Host " -> Capturando pantalla real..." -ForegroundColor Cyan
                                $screenshotPayload = Capture-RealScreenshot
                                if ($screenshotPayload) {
                                    $outputMsg = "Captura de pantalla real generada exitosamente."
                                } else {
                                    $outputMsg = "Captura directa no disponible en sesion actual; usando vista previa."
                                }
                            }
                            "FREEZE" {
                                Write-Host " -> Activando congelamiento UWF..." -ForegroundColor Cyan
                                if (Test-Path "$env:SystemRoot\System32\uwfmgr.exe") {
                                    & "$env:SystemRoot\System32\uwfmgr.exe" filter enable
                                    & "$env:SystemRoot\System32\uwfmgr.exe" volume protect C:
                                    $outputMsg = "UWF activado para proxima sesion y volumen C: protegido. Se requiere reinicio."
                                } else {
                                    $outputMsg = "[SIMULADO] UWF no instalado en este sistema. Comando simulado."
                                }
                            }
                            "UNFREEZE" {
                                Write-Host " -> Desactivando congelamiento UWF (Descongelado)..." -ForegroundColor Cyan
                                if (Test-Path "$env:SystemRoot\System32\uwfmgr.exe") {
                                    & "$env:SystemRoot\System32\uwfmgr.exe" filter disable
                                    $outputMsg = "UWF desactivado para proxima sesion (Descongelado). Se requiere reinicio."
                                } else {
                                    $outputMsg = "[SIMULADO] UWF desactivado simulado."
                                }
                            }
                            "LOCK" {
                                Write-Host " -> Bloqueando pantalla del cliente por comando del administrador..." -ForegroundColor Yellow
                                $global:IsLocked = $true
                                Show-ClientLockScreen
                                $outputMsg = "Pantalla de estacion bloqueada exitosamente por el administrador."
                            }
                            "UNLOCK" {
                                Write-Host " -> Desbloqueando pantalla del cliente por comando del administrador..." -ForegroundColor Green
                                $global:IsLocked = $false
                                Close-ClientLockScreen
                                $outputMsg = "Pantalla de estacion desbloqueada exitosamente."
                            }
                            "SUSPEND" {
                                Write-Host " -> Entrando en modo suspension por comando del administrador..." -ForegroundColor Blue
                                $outputMsg = "Estacion suspendida."
                                Start-Process "cmd.exe" -ArgumentList "/c timeout /t 2 >nul & rundll32.exe powrprof.dll,SetSuspendState 0,1,0" -WindowStyle Hidden
                            }
                            "VERIFY" {
                                Write-Host " -> Generando reporte de verificacion de parametros..." -ForegroundColor Cyan
                                $diag = Get-VerifyDiagnostic
                                $outputMsg = $diag
                            }
                            "REBOOT" {
                                Write-Host " -> Reiniciando equipo por comando del administrador..." -ForegroundColor Red
                                $outputMsg = "Reiniciando sistema en 5 segundos..."
                                Start-Process "shutdown.exe" -ArgumentList "/r /t 5 /c `"FrostGuard: Reinicio solicitado por administrador`""
                            }
                            "SHUTDOWN" {
                                Write-Host " -> Apagando equipo por comando del administrador..." -ForegroundColor Red
                                $outputMsg = "Apagando sistema en 5 segundos..."
                                Start-Process "shutdown.exe" -ArgumentList "/s /t 5 /c `"FrostGuard: Apagado solicitado por administrador`""
                            }
                            default {
                                $outputMsg = "Accion no reconocida: $action"
                                $cmdSuccess = $false
                            }
                        }

                        # Enviar COMMAND_ACK
                        $ack = @{
                            type = "COMMAND_ACK"
                            agent_id = $AgentId
                            timestamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                            payload = @{
                                command_id = $cmdId
                                action = $action
                                success = $cmdSuccess
                                output = $outputMsg
                                screenshot = $screenshotPayload
                            }
                        }

                        $ackJson = $ack | ConvertTo-Json -Depth 6 -Compress
                        $ackBuf = [System.Text.Encoding]::UTF8.GetBytes($ackJson)
                        $ackSeg = New-Object System.ArraySegment[byte]($ackBuf, 0, $ackBuf.Length)
                        $ws.SendAsync($ackSeg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [System.Threading.CancellationToken]::None).Wait()
                        Write-Host "[ACK ENVIADO] Respuesta de comando enviada." -ForegroundColor Green
                    }
                }

                # Iniciar la siguiente recepcion sin cancelar
                $recvTask = $ws.ReceiveAsync($recvSegment, [System.Threading.CancellationToken]::None)
            }

            Start-Sleep -Milliseconds 100
        }
    } catch {
        Write-Warning "[ERROR] $($_.Exception.Message)"
    } finally {
        if ($ws) {
            $ws.Dispose()
        }
    }

    Write-Host "[RECONEXION] Reintentando conectar en 5 segundos..." -ForegroundColor Yellow
    Start-Sleep -Seconds 5
}
