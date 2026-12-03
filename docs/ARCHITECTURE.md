# Arquitectura del Sistema FrostGuard: Gestión y Congelamiento de Estaciones (Restore-on-Reboot)

## 1. Diagrama de Arquitectura de Alto Nivel

```mermaid
graph TD
    subgraph "Servidor Central de Gestión"
        SRV[HTTP / Express API Server]
        WSHUB[WebSocket Hub & Gateway]
        STORE[(NodeStore / DB)]
        WOL[Módulo Wake-on-LAN UDP]
        DASH[Panel Web Administrativo SPA]
    end

    subgraph "Estación Windows 1 (VMware / Física)"
        AG1[DeviceAgent.exe - Windows Service]
        UWF1[UWF Filter & Overlay RAM]
        DISK1[Volumen C: Protegido]
        NIC1[NIC con Wake-on-LAN]
    end

    subgraph "Estación Windows 2..N"
        AG2[DeviceAgent.exe]
        UWF2[UWF Filter & Overlay RAM]
    end

    DASH -->|REST / WebSocket| SRV
    WSHUB <-->|WSS / WebSocket Bidireccional| AG1
    WSHUB <-->|WSS / WebSocket Bidireccional| AG2
    WOL -.->|Magic Packet UDP Broadcast :9| NIC1
    AG1 -->|Exec Seguro| UWF1
    UWF1 -->|Redirección de Escrituras| DISK1
```

---

## 2. Componentes del Sistema

### 2.1. Agente Local (Cliente Go)
* **Binario estático único:** Sin dependencias de runtimes pesados (Node.js, JVM o Python). Consumo de memoria objetivo: `< 15 MB`.
* **Modo de Ejecución:** Servicio nativo de Windows gestionado por el Service Control Manager (SCM) a través de `golang.org/x/sys/windows/svc`.
* **Mapeador de UWF:** Invoca de forma segura `uwfmgr.exe` para:
  - Habilitar/Deshabilitar el filtro (`filter enable` / `filter disable`).
  - Proteger el volumen primario (`volume protect C:`).
  - Gestionar exclusiones de persistencia en disco (`file add-exclusion`).
  - Monitorear el consumo de overlay en RAM.
* **Módulo de Transporte:**
  - Conexión persistente WebSocket con reconexión continua.
  - **Algoritmo de Reconexión:** Exponential Backoff con Jitter:
    $$\text{Backoff} = \min(\text{Initial} \times 2^{\text{attempt}}, \text{MaxDelay}) + \text{Jitter}$$
  - Despachador de comandos entrantes con envío garantizado de paquetes ACK al servidor.

---

## 3. Máquina de Estados del Filtro UWF

```mermaid
stateDiagram-v2
    [*] --> Unfrozen: Instalación Inicial

    state Unfrozen {
        [*] --> Mantenimiento
        Mantenimiento --> ModificacionesPersistentes: Instalación software / parches
    }

    Unfrozen --> PendingFreeze: Comando FREEZE (filter enable)
    PendingFreeze --> Frozen: Reinicio del Sistema (Reboot)

    state Frozen {
        [*] --> OperativoProtegido
        OperativoProtegido --> OverlayRAM: Escrituras interceptadas en RAM
        OverlayRAM --> OperativoProtegido
    }

    Frozen --> Frozen: Reinicio (Overlay Purge / Estado Limpio)
    Frozen --> PendingUnfreeze: Comando UNFREEZE (filter disable)
    PendingUnfreeze --> Unfrozen: Reinicio del Sistema
```

---

## 4. Protocolo de Mensajería WebSocket

Todos los mensajes se transmiten en un contenedor envelope estructurado:

```json
{
  "type": "HANDSHAKE | HEARTBEAT | TELEMETRY | COMMAND | COMMAND_ACK",
  "agent_id": "win-station-lab-01",
  "timestamp": "2026-10-22T21:14:13.800Z",
  "payload": { ... }
}
```

### 4.1. Handshake (Agente -> Servidor)
Emitido inmediatamente tras el establecimiento de la sesión de socket:
* `hostname`, `primary_mac`, `ips`, `os`, `arch`, `auth_token`
* Estado actual de UWF y memoria física total/libre.

### 4.2. Telemetría en Vivo (Agente -> Servidor)
Emitido periódicamente (cada 5 segundos):
* `memory`: `{ total_mb, free_mb, used_mb, usage_percent }`
* `uptime_sec`: Segundos activo desde el boot.
* `uwf`: `{ filter_enabled, next_session_state, overlay_used_mb, overlay_max_mb, volume_protected, file_exclusions, needs_restart }`

### 4.3. Despacho de Comandos (Servidor -> Agente)
* `command_id`: Identificador único correlacionable.
* `action`:
  - `FREEZE`: Activa UWF para la próxima sesión.
  - `UNFREEZE`: Desactiva UWF para mantenimiento.
  - `REBOOT`: Ejecuta `shutdown.exe /r /t 3`.
  - `SHUTDOWN`: Ejecuta `shutdown.exe /s /t 3`.
  - `ADD_EXCLUSION`: Añade ruta a la lista persistente de UWF.
* El agente responde con un paquete `COMMAND_ACK` que resuelve la promesa en el backend.

---

## 5. Módulo Wake-on-LAN (WoL)

El estándar Magic Packet consiste en una secuencia de sincronización de 6 bytes con valor `0xFF` seguidos de 16 repeticiones de la dirección MAC objetivo (total: 102 bytes):

$$\text{Packet} = \underbrace{\text{FF FF FF FF FF FF}}_{6 \text{ bytes}} + \underbrace{\text{MAC} + \text{MAC} + \dots + \text{MAC}}_{16 \times 6 = 96 \text{ bytes}}$$

* **Despacho:** Socket UDP en broadcast (`255.255.255.255:9` o `192.168.1.255:9`).
* **Tolerancia a pérdidas:** Envío en ráfagas de 3 paquetes con espaciado de 100 ms.
