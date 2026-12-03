<#
.SYNOPSIS
    FrostGuard - Instalador Nativo del Servicio de Windows (DeviceFreezeAgent)
.DESCRIPTION
    Instala y registra el agente como un verdadero Servicio de Windows (visible en services.msc),
    configura exclusiones de congelamiento (UWF) y lo arranca de forma automatica en segundo plano.
#>

param(
    [string]$Server = "ws://192.168.1.13:8080/ws/agent",
    [string]$ServerHttp = "http://192.168.1.13:8080"
)

$ErrorActionPreference = "Continue"

Write-Host @"
=====================================================================
    FROSTGUARD - INSTALADOR DE SERVICIO DE WINDOWS NATIVO
                (Device Management & UWF Agent)
=====================================================================
  * Servidor WebSocket: $Server
  * Servidor HTTP:      $ServerHttp
"@ -ForegroundColor Cyan

# 1. Comprobar privilegios de Administrador
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host @"
[ERROR] Este instalador requiere privilegios de Administrador para registrar Servicios de Windows.
Por favor abra PowerShell haciendo clic derecho y 'Ejecutar como administrador'.
"@ -ForegroundColor Red
    return
}

$binDir = "C:\Program Files\DeviceAgent"
$dataDir = "C:\ProgramData\DeviceAgent"
$exePath = Join-Path $binDir "DeviceAgent.exe"
$scriptPath = Join-Path $binDir "frostguard-agent.ps1"
$configPath = Join-Path $dataDir "config.json"

# 2. Limpieza de tareas o instancias anteriores
Write-Host "`n[1/7] Limpiando procesos y configuraciones previas..." -ForegroundColor Yellow
try {
    $prevSvc = Get-Service -Name "DeviceFreezeAgent" -ErrorAction SilentlyContinue
    if ($prevSvc) {
        & net stop DeviceFreezeAgent 2>&1 | Out-Null
        & sc.exe stop DeviceFreezeAgent 2>&1 | Out-Null
        Start-Sleep -Seconds 1
    }
    & schtasks.exe /end /tn "FrostGuardAgent" 2>&1 | Out-Null
    & schtasks.exe /delete /tn "FrostGuardAgent" /f 2>&1 | Out-Null
    $startupLnk = "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup\FrostGuardAgent.lnk"
    if (Test-Path $startupLnk) { Remove-Item $startupLnk -Force -ErrorAction SilentlyContinue }
    
    Get-Process powershell -ErrorAction SilentlyContinue | Where-Object { 
        try { (Get-CimInstance Win32_Process -Filter "ProcessId = $($_.Id)").CommandLine -like "*frostguard-agent*" } catch { $false }
    } | Stop-Process -Force -ErrorAction SilentlyContinue
    Get-Process DeviceAgent -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Get-Process wscript -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Write-Host "      Entorno previo limpiado correctamente." -ForegroundColor Green
} catch {}

# 3. Crear directorios
Write-Host "[2/7] Creando directorios del sistema..." -ForegroundColor Yellow
if (-not (Test-Path $binDir)) { New-Item -ItemType Directory -Path $binDir -Force | Out-Null }
if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Path $dataDir -Force | Out-Null }
Write-Host "      Directorios listos: $binDir" -ForegroundColor Green

# 4. Obtener o compilar DeviceAgent.exe
Write-Host "[3/7] Instalando binario ejecutable de Servicio Windows..." -ForegroundColor Yellow
$downloaded = $false
try {
    Invoke-WebRequest -Uri "$ServerHttp/DeviceAgent.exe" -OutFile $exePath -UseBasicParsing -TimeoutSec 10
    if ((Test-Path $exePath) -and (Get-Item $exePath).Length -gt 1000) {
        $downloaded = $true
        Write-Host "      DeviceAgent.exe descargado exitosamente del servidor central." -ForegroundColor Green
    }
} catch {
    $downloaded = $false
}

if (-not $downloaded) {
    Write-Host "      Compilando DeviceAgent.exe nativamente en este equipo (C#/.NET)..." -ForegroundColor Yellow
    $csharpCode = @"
using System;
using System.Diagnostics;
using System.ServiceProcess;
using System.IO;
using System.Threading;

public class DeviceFreezeAgent : ServiceBase
{
    private Process _childProcess;
    private Thread _workerThread;
    private bool _stopping = false;
    private string _binDir;
    private string _dataDir;
    private string _logPath;
    private string _serverUrl = "$Server";

    public DeviceFreezeAgent()
    {
        this.ServiceName = "DeviceFreezeAgent";
        this.CanStop = true;
        this.CanShutdown = true;
    }

    private void Log(string message)
    {
        try
        {
            if (!string.IsNullOrEmpty(_logPath))
            {
                File.AppendAllText(_logPath, string.Format("[{0:yyyy-MM-dd HH:mm:ss}] {1}\r\n", DateTime.Now, message));
            }
        }
        catch { }
    }

    protected override void OnStart(string[] args)
    {
        _binDir = AppDomain.CurrentDomain.BaseDirectory;
        _dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "DeviceAgent");
        if (!Directory.Exists(_dataDir)) Directory.CreateDirectory(_dataDir);
        _logPath = Path.Combine(_dataDir, "agent_service.log");

        Log("Servicio DeviceFreezeAgent iniciando...");

        string cfgPath = Path.Combine(_dataDir, "config.json");
        if (File.Exists(cfgPath))
        {
            try
            {
                string json = File.ReadAllText(cfgPath);
                int idx = json.IndexOf("\"server_url\"");
                if (idx >= 0)
                {
                    int colon = json.IndexOf(":", idx);
                    int startQuote = json.IndexOf("\"", colon);
                    int endQuote = json.IndexOf("\"", startQuote + 1);
                    if (startQuote > 0 && endQuote > startQuote)
                    {
                        _serverUrl = json.Substring(startQuote + 1, endQuote - startQuote - 1).Trim();
                        Log("ServerURL cargado desde config.json: " + _serverUrl);
                    }
                }
            }
            catch (Exception ex)
            {
                Log("Error leyendo config.json: " + ex.Message);
            }
        }

        _stopping = false;
        _workerThread = new Thread(WorkerLoop);
        _workerThread.IsBackground = true;
        _workerThread.Start();

        Log("Servicio DeviceFreezeAgent iniciado correctamente en estado RUNNING.");
    }

    private void WorkerLoop()
    {
        string scriptPath = Path.Combine(_binDir, "frostguard-agent.ps1");
        if (!File.Exists(scriptPath))
        {
            scriptPath = Path.Combine(_dataDir, "frostguard-agent.ps1");
        }

        while (!_stopping)
        {
            try
            {
                if (!File.Exists(scriptPath))
                {
                    Log("ERROR: No se encuentra frostguard-agent.ps1 en: " + scriptPath);
                    Thread.Sleep(10000);
                    continue;
                }

                Log("Iniciando subproceso agente PowerShell...");
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "powershell.exe";
                psi.Arguments = string.Format("-NoProfile -ExecutionPolicy Bypass -File \"{0}\" -Server \"{1}\"", scriptPath, _serverUrl);
                psi.WorkingDirectory = _binDir;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;

                _childProcess = new Process();
                _childProcess.StartInfo = psi;

                _childProcess.OutputDataReceived += (sender, e) => {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[AGENTE-OUT] " + e.Data);
                };
                _childProcess.ErrorDataReceived += (sender, e) => {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[AGENTE-ERR] " + e.Data);
                };

                _childProcess.Start();
                _childProcess.BeginOutputReadLine();
                _childProcess.BeginErrorReadLine();
                Log(string.Format("Proceso agente activo con PID {0}.", _childProcess.Id));

                _childProcess.WaitForExit();
                int exitCode = _childProcess.ExitCode;
                Log(string.Format("El agente finalizo con codigo {0}.", exitCode));
            }
            catch (Exception ex)
            {
                Log("Excepcion en bucle de ejecucion: " + ex.Message);
            }

            if (!_stopping)
            {
                Log("Reiniciando subproceso del agente en 5 segundos...");
                Thread.Sleep(5000);
            }
        }
    }

    protected override void OnStop()
    {
        Log("Servicio DeviceFreezeAgent deteniendose...");
        _stopping = true;
        try
        {
            if (_childProcess != null && !_childProcess.HasExited)
            {
                _childProcess.Kill();
                Log("Proceso hijo finalizado.");
            }
        }
        catch { }
        Log("Servicio detenido.");
    }

    static void Main(string[] args)
    {
        if (args.Length > 0)
        {
            string cmd = args[0].ToLower().Trim('-', '/');
            if (cmd == "service" && args.Length > 1) cmd = args[1].ToLower().Trim('-', '/');
            
            if (cmd == "install")
            {
                string exe = Process.GetCurrentProcess().MainModule.FileName;
                Process.Start("sc.exe", "create DeviceFreezeAgent binpath= \"" + exe + "\" start= auto DisplayName= \"Device Management & UWF Freeze Agent\"").WaitForExit();
                Process.Start("sc.exe", "description DeviceFreezeAgent \"Servicio de gestion remota, telemetria y congelamiento de estado (Unified Write Filter).\"").WaitForExit();
                Process.Start("sc.exe", "failure DeviceFreezeAgent reset= 0 actions= restart/5000/restart/5000/restart/5000").WaitForExit();
                Console.WriteLine("Servicio DeviceFreezeAgent instalado exitosamente.");
                return;
            }
            if (cmd == "uninstall" || cmd == "remove")
            {
                Process.Start("net.exe", "stop DeviceFreezeAgent").WaitForExit();
                Process.Start("sc.exe", "delete DeviceFreezeAgent").WaitForExit();
                Console.WriteLine("Servicio DeviceFreezeAgent desinstalado exitosamente.");
                return;
            }
            if (cmd == "start")
            {
                Process.Start("net.exe", "start DeviceFreezeAgent").WaitForExit();
                return;
            }
            if (cmd == "stop")
            {
                Process.Start("net.exe", "stop DeviceFreezeAgent").WaitForExit();
                return;
            }
        }
        ServiceBase.Run(new DeviceFreezeAgent());
    }
}
"@
    Add-Type -TypeDefinition $csharpCode -OutputAssembly $exePath -OutputType WindowsApplication -ReferencedAssemblies "System.ServiceProcess"
    Write-Host "      DeviceAgent.exe compilado e instalado con exito en $exePath" -ForegroundColor Green
}

# 5. Descargar el script del agente y configuracion
Write-Host "[4/7] Configurando scripts del agente y parametros..." -ForegroundColor Yellow
try {
    Invoke-WebRequest -Uri "$ServerHttp/agent.ps1" -OutFile $scriptPath -UseBasicParsing
    Write-Host "      frostguard-agent.ps1 actualizado." -ForegroundColor Green
} catch {
    Write-Warning "Fallo al descargar agent.ps1 de $ServerHttp. Buscando archivo local..."
    if (Test-Path ".\agent.ps1") { Copy-Item ".\agent.ps1" $scriptPath -Force }
}

# Guardar config.json
$configJson = @"
{
  "server_url": "$Server",
  "agent_id": "auto",
  "auth_token": "secret-token-demo"
}
"@
Set-Content -Path $configPath -Value $configJson -Encoding ASCII
Write-Host "      config.json creado en: $configPath" -ForegroundColor Green

# Descargar imagen oficial de pantalla de bloqueo
try {
    $lockImgPath = Join-Path $dataDir "unifranz-lock.png"
    Invoke-WebRequest -Uri "$ServerHttp/assets/unifranz-lock.png" -OutFile $lockImgPath -UseBasicParsing -TimeoutSec 8
    Write-Host "      Imagen de pantalla de bloqueo descargada." -ForegroundColor Green
} catch {}

# 6. Configurar exclusiones UWF si uwfmgr existe
Write-Host "[5/7] Verificando proteccion contra congelamiento (UWF)..." -ForegroundColor Yellow
if (Test-Path "$env:SystemRoot\System32\uwfmgr.exe") {
    try {
        & "$env:SystemRoot\System32\uwfmgr.exe" file add-exclusion $binDir 2>&1 | Out-Null
        & "$env:SystemRoot\System32\uwfmgr.exe" file add-exclusion $dataDir 2>&1 | Out-Null
        Write-Host "      Exclusiones agregadas a UWF para $binDir y $dataDir" -ForegroundColor Green
    } catch {
        Write-Warning "No se pudo registrar exclusion en UWF: $_"
    }
} else {
    Write-Host "      UWF no presente en este equipo (modo estandar)." -ForegroundColor DarkGray
}

# 7. Registrar Servicio de Windows nativo en SCM
Write-Host "[6/7] Registrando Servicio de Windows (DeviceFreezeAgent)..." -ForegroundColor Yellow
$existingSvc = Get-Service -Name "DeviceFreezeAgent" -ErrorAction SilentlyContinue
if ($existingSvc) {
    & net stop DeviceFreezeAgent 2>&1 | Out-Null
    & sc.exe stop DeviceFreezeAgent 2>&1 | Out-Null
    Start-Sleep -Seconds 1
    & sc.exe delete DeviceFreezeAgent 2>&1 | Out-Null
    Start-Sleep -Seconds 1
}

$svcCreated = $false
try {
    New-Service -Name "DeviceFreezeAgent" -BinaryPathName "`"$exePath`"" -DisplayName "Device Management & UWF Freeze Agent" -StartupType Automatic -ErrorAction Stop | Out-Null
    $svcCreated = $true
} catch {
    # Fallback con sc.exe
    & sc.exe create DeviceFreezeAgent binpath= "`"$exePath`"" start= auto DisplayName= "Device Management & UWF Freeze Agent" 2>&1 | Out-Null
}

try {
    Set-Service -Name "DeviceFreezeAgent" -Description "Servicio de gestion remota, telemetria y congelamiento de estado (Unified Write Filter)." -StartupType Automatic -ErrorAction SilentlyContinue
} catch {}

& sc.exe failure DeviceFreezeAgent reset= 0 actions= restart/5000/restart/5000/restart/5000 2>&1 | Out-Null
Write-Host "      Servicio registrado exitosamente en Windows Service Control Manager." -ForegroundColor Green

# 8. Iniciar el Servicio de Windows
Write-Host "[7/7] Iniciando Servicio de Windows..." -ForegroundColor Yellow
try {
    Start-Service -Name "DeviceFreezeAgent" -ErrorAction SilentlyContinue
} catch {}
& net start DeviceFreezeAgent 2>&1 | Out-Null
Start-Sleep -Seconds 4

# Verificar estado del servicio
$service = Get-Service -Name "DeviceFreezeAgent" -ErrorAction SilentlyContinue
if ($service -and $service.Status -eq "Running") {
    $logPreview = ""
    $logFile = Join-Path $dataDir "agent_service.log"
    if (Test-Path $logFile) {
        $logPreview = (Get-Content $logFile -Tail 6 -ErrorAction SilentlyContinue) -join "`n  "
    }
    Write-Host @"

=====================================================================
       SERVICIO DE WINDOWS INSTALADO Y EN EJECUCION
=====================================================================
  * Nombre del Servicio:  DeviceFreezeAgent
  * Nombre para Mostrar:  Device Management & UWF Freeze Agent
  * Estado:               $($service.Status) (En ejecucion)
  * Tipo de Inicio:       Automatico (Inicia solo con Windows)
  * Log en Vivo:          $logFile

  Ultimas lineas del log:
  $logPreview

  El servicio ya es visible en la consola 'services.msc' de Windows
  y permanecera activo de forma permanente tras reiniciar el equipo.

  Para verificar conexion en vivo:
  Get-Content "$logFile" -Wait -Tail 20

  Para desinstalar en el futuro:
  irm $ServerHttp/uninstall.ps1 | iex
=====================================================================
"@ -ForegroundColor Green
} else {
    Write-Host @"
[AVISO] El servicio se registro pero se encuentra en estado: $(if ($service) { $service.Status } else { 'No detectado' }).
Revise el log en: $dataDir\agent_service.log o intente iniciarlo con:
net start DeviceFreezeAgent
"@ -ForegroundColor Yellow
}
