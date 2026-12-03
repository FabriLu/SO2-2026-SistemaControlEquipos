# Arquitectura del Sistema FrostGuard: Gestión, Bloqueo y Congelamiento de Estaciones (Restore-on-Reboot)

## 1. Diagrama de Arquitectura de Alto Nivel

```mermaid
graph TD
    subgraph "Servidor Central de Gestión (Node.js / Express)"
        SRV[HTTP / Express API Server & Static Assets]
        WSHUB[WebSocket Hub & Gateway]
        STORE[(NodeStore / data/nodes.json)]
        WOL[Módulo Wake-on-LAN UDP & VMware]
        DISC[Network Discovery / Probe ARP]
        SCREEN[Screen Preview SVG Generator]
        DASH[Panel Web Administrativo SPA - Tema UNIFRANZ]
    end

    subgraph "Estación Windows 1 (VMware / Física)"
        SVC[DeviceFreezeAgent - Windows Service SCM]
        AG1[frostguard-agent.ps1 - PS 5.1]
        SESS1[Session 1 Helper - Lock UNIFRANZ / Captura]
        UWF1[UWF Filter & Overlay RAM]
        DISK1[Volumen C: Protegido]
        NIC1[NIC con Wake-on-LAN]
    end

    subgraph "Estación Windows 2..N"
        AG2[DeviceFreezeAgent / Agente Go]
        UWF2[UWF Filter & Overlay RAM]
    end

    DASH -->|REST / WebSocket /ws/admin| SRV
    WSHUB <-->|WebSocket Bidireccional /ws/agent| AG1
    WSHUB <-->|WebSocket Bidireccional /ws/agent| AG2
    SRV -->|Descarga Dinámica /install.ps1, /agent.ps1, /assets/unifranz-lock.png| SVC
    WOL -.->|Magic Packet UDP Broadcast :9| NIC1
    DISC -.->|Ping / ARP / NetBIOS| NIC1
    SVC -->|Supervisa y Reinicia| AG1
    AG1 -->|Puente Session 0 -> Session 1| SESS1
    AG1 -->|Exec Seguro uwfmgr.exe| UWF1
    UWF1 -->|Redirección de Escrituras| DISK1
```

---

## 2. Componentes del Sistema

### 2.1. Agente Cliente (Servicio Nativo de Windows)
El sistema soporta despliegue instantáneo vía HTTP (`install.ps1` + `DeviceAgent.exe` + `frostguard-agent.ps1` en PowerShell 5.1) además de la implementación base en Go (`agent/`):
* **Servicio de Windows Nativo (`DeviceFreezeAgent`):** Binario C#/.NET (`DeviceAgent.exe`) registrado en el Service Control Manager (SCM) con recuperación automática ante fallos y exclusión en UWF (`C:\Program Files\DeviceAgent` y `C:\ProgramData\DeviceAgent`).
* **Puente Session 0 -> Session 1 (Interactivo):** Dado que los servicios de Windows se ejecutan aislados en Session 0, el agente utiliza tareas interactivas ocultas (`schtasks /it /ru "INTERACTIVE"` + `wscript.exe`) para:
  - Capturar la pantalla real del escritorio activo (`Capture-RealScreenshot` en JPEG 960x540).
  - Desplegar la pantalla de bloqueo a pantalla completa (`unifranz-lock.png` sobre fondo `#000000` con barra inferior `#FF4D00`).
* **Mapeador de UWF (`uwfmgr.exe`):**
  - Habilitar/Deshabilitar el filtro (`filter enable` / `filter disable`).
  - Proteger el volumen primario (`volume protect C:`).
  - Gestionar exclusiones de persistencia (`file add-exclusion`).
  - Monitorear consumo de overlay en RAM y detectar si la edición de Windows tiene UWF habilitado (`available: true/false`).
* **Transporte WebSocket:** Conexión persistente con reconexión automática, envío de telemetría cada 4 segundos y soporte de Exponential Backoff con Jitter en el cliente Go:
  $$\text{Backoff} = \min(\text{Initial} \times 2^{\text{attempt}}, \text{MaxDelay}) + \text{Jitter}$$

### 2.2. Servidor Central (`server/`)
* **API REST (`src/api/routes.js`):** Gestión de nodos (`/api/nodes`), registro manual, verificación integral de 6 pilares (`/api/nodes/:id/verify`), bloqueo/desbloqueo (`/lock`, `/unlock`), suspensión (`/suspend`), visor de pantalla (`/screen`, `/screenshot`), despacho masivo (`/nodes/batch/command`), sondeo de red (`/network/probe`, `/network/discover-and-add`) y Wake-on-LAN (`/api/wol`).
* **WebSocket Hub (`src/websocket/hub.js`):** Enruta mensajes entre agentes (`/ws/agent`) y paneles administrativos (`/ws/admin`), correlacionando respuestas `COMMAND_ACK` mediante `command_id` y garantizando la propagación de `action`.
* **Generador de Pantallas (`src/screen/generator.js`):** Fallback vectorial SVG (16:9) cuando el agente está desconectado o en Session 0 sin sesión interactiva, incluyendo overlays para estados `BLOQUEADO` (UNIFRANZ) y `SUSPENDIDO`.
* **Interfaz Web SPA (`server/public/`):** Tema oscuro de alto contraste basado en la paleta **UNIFRANZ** (`#050507` fondo, `#ffffff` tipografía, `#ff4d00` acento principal naranja).

---

## 3. Máquina de Estados del Filtro UWF y Estaciones

### 3.1. Ciclo de Congelamiento UWF (Punto de Retorno / Imagen Base)
UWF no utiliza snapshots por fecha; el **punto de retorno** es exactamente el estado en disco del volumen `C:` en el momento en que el equipo se reinicia con el filtro activado (`Filter state: ON`):

```mermaid
stateDiagram-v2
    [*] --> Descongelado: Instalación Inicial (filter_enabled = false)

    state Descongelado {
        [*] --> CambiosPersistentes
        CambiosPersistentes --> CambiosPersistentes: Instalar software / actualizar punto base
    }

    Descongelado --> CongelamientoPendiente: Comando FREEZE (filter enable + protect C:)
    CongelamientoPendiente --> Congelado: Reinicio del Sistema (Fija el Punto Base)

    state Congelado {
        [*] --> OperativoProtegido
        OperativoProtegido --> OverlayRAM: Escrituras interceptadas en RAM
        OverlayRAM --> OperativoProtegido
    }

    Congelado --> Congelado: Reinicio (Purga Overlay -> Vuelve al Punto Base)
    Congelado --> DescongelamientoPendiente: Comando UNFREEZE (filter disable)
    DescongelamientoPendiente --> Descongelado: Reinicio del Sistema
```

### 3.2. Estados Operativos de Estación
Cada nodo reporta y mantiene uno de los siguientes estados en `NodeStore` y el Dashboard:
* `ONLINE`: Estación conectada y operativa.
* `BLOQUEADO`: Estación conectada con pantalla bloqueada remotamente (`is_locked: true`, muestra imagen UNIFRANZ).
* `SUSPENDIDO`: Estación puesta en suspensión/standby (`powrprof.dll,SetSuspendState`).
* `OFFLINE`: Estación apagada o sin heartbeat reciente (umbral de 25 s).

---

## 4. Protocolo de Mensajería WebSocket

Todos los mensajes se transmiten en un envelope JSON estructurado:

```json
{
  "type": "HANDSHAKE | HEARTBEAT | TELEMETRY | COMMAND | COMMAND_ACK | ERROR",
  "agent_id": "node-000c296def32",
  "timestamp": "2026-12-03T01:24:43.080Z",
  "payload": { ... }
}
```

### 4.1. Handshake (Agente -> Servidor)
Emitido inmediatamente tras el establecimiento de la sesión de socket:
* `agent_id`, `hostname`, `primary_mac`, `ips`, `os`, `arch`, `auth_token`
* `status` (`ONLINE` | `BLOQUEADO`), `is_locked`, estado `uwf`, `memory` y `last_screenshot` inicial.

### 4.2. Telemetría en Vivo (Agente -> Servidor)
Emitida periódicamente (cada 4 segundos en el agente PowerShell):
* `status`, `is_locked`
* `memory`: `{ total_mb, free_mb, used_mb, usage_percent }`
* `uptime_sec`: Segundos activo desde el boot.
* `uwf`: `{ available, filter_enabled, next_session_state, overlay_type, overlay_used_mb, overlay_max_mb, volume_protected, protected_volume, file_exclusions, needs_restart }`

### 4.3. Despacho de Comandos (Servidor -> Agente)
* `command_id`: Identificador único correlacionable.
* `action`:
  - `FREEZE`: Activa UWF y protege `C:` para la próxima sesión.
  - `UNFREEZE`: Desactiva UWF para la próxima sesión (Descongelado).
  - `LOCK` / `UNLOCK`: Muestra u oculta la pantalla de bloqueo UNIFRANZ en el cliente.
  - `SUSPEND`: Pone la estación en suspensión/reposo.
  - `SCREENSHOT`: Captura pantalla real del escritorio activo en formato `data:image/jpeg;base64,...`.
  - `VERIFY`: Retorna reporte en vivo de hardware, red, PID del servicio y estado UWF.
  - `REBOOT` / `SHUTDOWN`: Reinicia o apaga el equipo (`shutdown.exe`).
  - `ADD_EXCLUSION`: Añade ruta a la lista persistente de UWF.
* El agente responde con un paquete `COMMAND_ACK` (incluyendo `action`) que resuelve la promesa en el backend y actualiza el estado en tiempo real hacia `/ws/admin`.

---

## 5. Módulo Wake-on-LAN (WoL)

El estándar Magic Packet consiste en una secuencia de sincronización de 6 bytes con valor `0xFF` seguidos de 16 repeticiones de la dirección MAC objetivo (total: 102 bytes):

$$\text{Packet} = \underbrace{\text{FF FF FF FF FF FF}}_{6 \text{ bytes}} + \underbrace{\text{MAC} + \text{MAC} + \dots + \text{MAC}}_{16 \times 6 = 96 \text{ bytes}}$$

* **Despacho:** Socket UDP en broadcast (`255.255.255.255:9` o broadcast de subred).
* **Tolerancia a pérdidas:** Envío en ráfagas de 3 paquetes con espaciado de 100 ms, con soporte adicional de arranque automático para máquinas virtuales VMware Workstation cuando aplica.

---

## 6. Arquitectura Base y Comparativa con MeshCentral

El diseño de FrostGuard toma como **modelo arquitectónico base** la especificación de **MeshCentral v2** ([MeshCentral Design & Architecture](https://docs.meshcentral.com/design/)), adaptando su patrón de administración remota en tiempo real sobre Node.js y WebSockets a las necesidades específicas de congelamiento de estado con **UWF**, **Wake-on-LAN** y control de aula **UNIFRANZ**. *(Nota: FrostGuard no depende ni ejecuta binarios de MeshCentral; reimplementa de forma ligera y especializada su arquitectura base).*

| Dimensión (`docs.meshcentral.com/design/`) | Diseño Base de MeshCentral v2 | Implementación en FrostGuard |
| :--- | :--- | :--- |
| **Tríada de componentes** | **Web Application** (navegador) + **Server** (Node.js) + **MeshAgent** (servicio en segundo plano). | **Panel SPA** (`server/public/app.js`) + **Servidor Node.js/Express** (`server/src/index.js`) + **Servicio Windows `DeviceFreezeAgent`** (`install.ps1` / `agent.ps1` y base Go en `agent/`). |
| **Protocolo de comunicación** | **WebSockets persistentes** en lugar de polling HTTP continuo, con intercambio **JSON-over-WebSocket** para control, estados y heartbeats. | **WebSockets persistentes** (`/ws/agent` y `/ws/admin` en `server/src/websocket/hub.js`) con envelopes **JSON tipados** (`HANDSHAKE`, `TELEMETRY`, `HEARTBEAT`, `COMMAND`, `COMMAND_ACK`). |
| **Flujo de sesiones** | **Sesiones retransmitidas por el servidor (Server-Relayed)** por defecto para atravesar NAT/firewalls; canal P2P WebRTC opcional para streams pesados. | **Retransmisión vía Servidor Central** (`WebSocketHub` enlaza comandos y pantallas entre `/ws/admin` y `/ws/agent` sin abrir puertos en los clientes); visor con captura JPEG + fallback SVG. |
| **Persistencia de inventario** | Servidor Node.js con MongoDB, PostgreSQL o NeDB/SQLite. | `NodeStore` en memoria con persistencia ligera en JSON (`server/data/nodes.json`). |
| **Seguridad en conexión** | TLS con verificación mutua de certificados/hashes entre servidor y agente. | Autenticación por token (`Authorization: Bearer` / `auth_token` en `HANDSHAKE`) sobre LAN/WebSocket (`ws://`, extensible a `wss://`/TLS). |
| **Especialización funcional** | Plataforma RMM general multi-plataforma (escritorio interactivo, archivos, Intel AMT). | Especializado en **Restore-on-Reboot (Windows UWF `uwfmgr.exe`)**, **Wake-on-LAN UDP**, **bloqueo de pantalla UNIFRANZ** y **diagnóstico integral de 6 pilares (`/verify`)**. |
