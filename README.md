# FrostGuard: Sistema Centralizado de Gestión, Wake-on-LAN y Congelamiento UWF (Restore-on-Reboot)

Sistema cliente-servidor para la administración de estaciones de trabajo Windows, control remoto de encendido (**Wake-on-LAN**) y protección de estado (**Restore-on-Reboot**) mediante el filtro nativo de Microsoft **Unified Write Filter (UWF)**. Su diseño toma como arquitectura base el modelo Browser–Node.js Server–Agent sobre WebSockets de **MeshCentral** (ver comparativa en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#6-arquitectura-base-y-comparativa-con-meshcentral)).

---

## 🚀 Acceso Rápido al Panel Web

El servidor central ya se encuentra activo en tu máquina:

* **Panel de Control Web (Dashboard):** [http://localhost:8080](http://localhost:8080)
* **API REST:** [http://localhost:8080/api/nodes](http://localhost:8080/api/nodes)
* **WebSocket de Agentes:** `ws://localhost:8080/ws/agent`
* **WebSocket del Panel Administrativo:** `ws://localhost:8080/ws/admin`

---

## 📁 Estructura del Proyecto

```text
PROYECTO SO - A/
├── agent/                       # Agente Cliente en Go (Servicio Nativo de Windows)
│   ├── cmd/agent/main.go        # Entrypoint CLI y servicio (install, uninstall, start, stop, run)
│   ├── internal/
│   │   ├── config/              # Carga de configuración (C:\ProgramData\DeviceAgent\config.json)
│   │   ├── service/             # Wrapper Windows Service nativo (x/sys/windows/svc)
│   │   ├── uwf/                 # Gestor seguro de uwfmgr.exe y exclusiones de disco
│   │   ├── sysinfo/             # Telemetría de RAM (kernel32), MAC, IP, Uptime
│   │   └── transport/           # Cliente WebSocket con Reconexión Exponencial + Jitter
│   └── go.mod
├── server/                      # Servidor Central (Node.js ES Modules)
│   ├── src/
│   │   ├── index.js             # Entrada del servidor HTTP & WebSocket Hub
│   │   ├── wol/wol.js           # Módulo Wake-on-LAN (Magic Packet 102 bytes UDP)
│   │   ├── nodes/store.js       # Registro de nodos con persistencia y monitoreo de vida
│   │   ├── websocket/hub.js     # Gateway bidireccional y despacho de comandos con ACKs
│   │   └── api/routes.js        # Endpoints REST (Control individual, masivo y WoL)
│   └── public/                  # Panel Web en Tiempo Real (Dark Glassmorphism)
│       ├── index.html
│       ├── style.css
│       └── app.js
├── scripts/
│   ├── prepare-windows-uwf.ps1  # Script PowerShell para preparar Windows VM / Host
│   ├── install-agent.bat        # Instalador como Servicio de Windows
│   ├── uninstall-agent.bat      # Desinstalador del Servicio
│   └── test-agent-sim.js        # Simulador multi-nodo para pruebas inmediatas
└── docs/
    └── ARCHITECTURE.md          # Especificación y diagramas de arquitectura
```

---

## 🛠️ Comandos de Ejecución

### 1. Iniciar el Servidor Central
```powershell
cd server
npm start
```

### 2. Ejecutar el Simulador Multi-Estación (Laboratorio de Prueba)
Permite simular múltiples equipos (`LAB-PC-01` a `LAB-PC-05`) enviando telemetría en tiempo real:
```powershell
node scripts/test-agent-sim.js 5 ws://127.0.0.1:8080/ws/agent
```

### 3. Preparar la Máquina Windows o VM (PowerShell como Administrador)
Habilita la característica UWF, desactiva Inicio Rápido y habilita WoL en la tarjeta de red:
```powershell
powershell -ExecutionPolicy Bypass -File scripts\prepare-windows-uwf.ps1
```

### 4. Compilar y Desplegar el Agente en Go
```powershell
cd agent
go build -ldflags="-s -w" -o DeviceAgent.exe ./cmd/agent
```
Para registrarlo como Servicio de Windows:
```cmd
DeviceAgent.exe -service install
DeviceAgent.exe -service start
```
O ejecutar en modo consola interactiva / depuración:
```cmd
DeviceAgent.exe -run
```

---

## 🛡️ Funcionalidades del Panel Web

1. **Visibilidad en Vivo:** Monitoreo en tiempo real de RAM, estado del filtro UWF, volumen protegido, consumo del overlay en RAM y estados de estación (`ONLINE`, `BLOQUEADO`, `SUSPENDIDO`, `OFFLINE`).
2. **Acciones por Estación:**
   - 🩺 **Verificar Conexión & Parámetros:** Diagnóstico integral de WebSocket, WoL, energía, UWF, pantalla de bloqueo y telemetría.
   - 🔒 **Bloquear / Desbloquear:** Muestra u oculta la pantalla de bloqueo UNIFRANZ en el cliente.
   - 🖥️ **Pantalla:** Visualización en vivo del escritorio remoto y mosaico de pantallas.
   - ❄️ **Congelar / Descongelar:** Activa o desactiva UWF (`uwfmgr filter enable` / `disable`).
   - 🔄 **Reiniciar / 💤 Suspender:** Reinicio seguro purgando el overlay, o suspensión/standby.
   - ⚡ **Wake-on-LAN:** Emite Magic Packet UDP al equipo.
   - ℹ️ **Detalles & Exclusiones:** Consulta y añade rutas persistentes (`file add-exclusion`).
3. **Comandos Masivos y Autodetección:** Despacho simultáneo a todo el laboratorio y sondeo automático por IP (`/api/network/probe`).
