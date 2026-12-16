# MeshCentral Deep Freeze (UWF)

Plugin para **MeshCentral** que permite administrar el congelamiento (*Restore-on-Reboot*) de estaciones **Windows** de laboratorio mediante **Unified Write Filter (UWF)** de forma centralizada desde la interfaz web, tanto **por equipo individual** como **por grupo de dispositivos**.

> Proyecto desarrollado para la gestión centralizada de laboratorios de cómputo en **Ubuntu Server** (Node.js + systemd) y clientes **Windows 10/11 Enterprise / IoT Enterprise / Education**.

---

## Características principales

- **Control por dispositivo y por grupo**:
  - **Preparar UWF (1ra vez)**: desactiva *Fast Startup* (`HiberbootEnabled=0`), excluye la carpeta de `MeshAgent` en `C:` y habilita la característica `Client-UnifiedWriteFilter` si aún no está instalada.
  - **Congelar (`uwfmgr filter enable` + `volume protect C:`)**: protege el volumen del sistema para que todo cambio posterior en sesión se descarte al reiniciar.
  - **Descongelar (`uwfmgr filter disable`)**: coloca la máquina en modo mantenimiento tras reiniciar para aplicar actualizaciones o instalar software permanente.
  - **Reiniciar equipo**: ejecuta `shutdown.exe /r /f /t 3` (con respaldo `ExecPowerState`) para consolidar cambios pendientes entre sesión actual y próxima sesión.
- **Configuración del Overlay (RAM / Disco)**:
  - Selector entre almacenamiento en **RAM** (*Memoria*) o **Disk** (*Disco*).
  - Edición de **Límite máximo (MB)**, **Umbral de advertencia (MB)** y **Umbral crítico (MB)**.
  - Validación sincronizada en navegador, servidor y agente:
    - $0 < \text{Advertencia} \le \text{Crítico} < \text{Límite}$ (con $\text{Límite} \ge 256\text{ MB}$ y valores enteros).
- **Exclusiones persistentes**:
  - Alta y baja de carpetas/archivos excluidos del filtro (`uwfmgr file add-exclusion` / `remove-exclusion`) que conservan sus datos tras reiniciar.
- **Interfaz adaptativa y responsive**:
  - Detecta automáticamente temas oscuros (incluyendo `siteStyle: 3` personalizado) y modo claro, con scroll vertical integrado en la pestaña **Plugins** y tablas responsivas en vista de grupo.
- **Ejecución nativa de bajo consumo**:
  - El módulo del agente ([`modules_meshcore/win-deepfreeze.js`](modules_meshcore/win-deepfreeze.js)) invoca directamente binarios nativos (`uwfmgr.exe`, `reg.exe`, `shutdown.exe`) en Duktape ES5 sin abrir instancias pesadas de PowerShell durante consultas periódicas.

---

## Arquitectura

```mermaid
flowchart LR
    UI["Navegador Web<br/>(Pestaña Plugins y Grupo)"] -->|"WebSocket plugin<br/>deviceOp / groupOp"| SRV["MeshCentral Server<br/>deepfreeze.js"]
    SRV -->|"DispatchEvent / JSON"| UI
    SRV -->|"WebSocket MeshAgent<br/>win-deepfreeze"| AGT["MeshAgent (Duktape ES5)<br/>modules_meshcore/win-deepfreeze.js"]
    AGT -->|"execFile nativo"| UWF["Windows UWF<br/>uwfmgr.exe / reg.exe / shutdown.exe"]
```

Para mayor detalle técnico del protocolo, manejo de estado y orden de comandos de Overlay, consulta [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).

---

## Estructura del repositorio

```text
deepfreeze/
├── config.json                        # Metadatos del plugin para MeshCentral
├── deepfreeze.js                      # Lógica de servidor y UI exportada al navegador
├── modules_meshcore/
│   └── win-deepfreeze.js              # Módulo MeshCore ES5 ejecutado en agentes Windows
├── tests/
│   └── deepfreeze.test.js             # Suite de pruebas automatizadas (node:test)
├── docs/
│   ├── ARQUITECTURA.md                # Diagramas y flujo interno de estado/comandos
│   ├── INSTALACION_UBUNTU.md          # Despliegue en Ubuntu Server (Node.js + systemd)
│   ├── PRUEBAS_Y_VALIDACION.md        # Matriz de pruebas unitarias e integración
│   └── config.example.json            # Plantilla sanitizada de config.json de MeshCentral
├── .github/workflows/ci.yml           # Integración continua con GitHub Actions
├── package.json
└── README.md
```

---

## Requisitos

### Servidor
- **Ubuntu Server 22.04 / 24.04 LTS** (o distribución Linux compatible).
- **Node.js** `>= 18.x` (probado en `v22.x`).
- **MeshCentral** `>= 1.0.0` (probado en `v1.3.2` con `siteStyle: 3`).

### Equipos cliente (estaciones a congelar)
- **Windows 10 / 11 Enterprise**, **IoT Enterprise** o **Education** (ediciones donde Microsoft incluye `Client-UnifiedWriteFilter` / `uwfmgr.exe`).
- **MeshAgent** conectado con permisos de administración del sistema (`LOCAL SYSTEM`).

---

## Instalación rápida en servidor Ubuntu (Node.js nativo)

1. Copiar la carpeta `deepfreeze` dentro de `meshcentral-data/plugins/` en el servidor:
   ```bash
   sudo mkdir -p /opt/meshcentral/meshcentral-data/plugins
   sudo cp -r deepfreeze /opt/meshcentral/meshcentral-data/plugins/
   sudo chown -R meshcentral:meshcentral /opt/meshcentral/meshcentral-data/plugins/deepfreeze
   ```
2. Habilitar plugins en `/opt/meshcentral/meshcentral-data/config.json` dentro de `"settings"` (ver plantilla completa en [docs/config.example.json](docs/config.example.json)):
   ```json
   "plugins": {
     "enabled": true,
     "list": ["deepfreeze"]
   }
   ```
3. Reiniciar el servicio y verificar en los logs que aparezca `Deep Freeze (UWF) plugin cargado.`:
   ```bash
   sudo systemctl restart meshcentral
   sudo journalctl -u meshcentral -n 30 --no-pager
   ```

La guía completa paso a paso (instalación inicial de MeshCentral, permisos y actualización) está en [docs/INSTALACION_UBUNTU.md](docs/INSTALACION_UBUNTU.md).

---

## Flujo de operación en laboratorio

1. En MeshCentral, abre un equipo Windows conectado → pestaña **Plugins** → **Deep Freeze (UWF)** (o abre el grupo para acciones masivas).
2. Pulsa **Preparar UWF (1ra vez)** y reinicia si el sistema acaba de habilitar la característica UWF.
3. Verifica que el equipo esté **Descongelado (OFF)** si deseas cambiar el **Tipo de Overlay (`RAM`/`Disco`)** o el **Límite máximo (MB)**; ajusta los umbrales y pulsa **Aplicar Overlay**.
4. Pulsa **Congelar (Activar UWF)** y luego **Reiniciar equipo**.
5. Cuando el equipo vuelva a conectarse, **ESTADO ACTUAL** mostrará **`CONGELADO (ON)`**: cualquier archivo creado en `C:\` fuera de las exclusiones persistentes desaparecerá en el siguiente reinicio.

---

## Pruebas automatizadas

No requiere dependencias externas (`node_modules` vacío). Ejecuta:

```bash
npm test
```

Esto verifica sintaxis (`node --check`), compatibilidad ASCII/ES5 de Duktape para `win-deepfreeze.js`, compilación de las `20` funciones exportadas al navegador, reglas de validación de Overlay en UI y servidor, parseo de `uwfmgr` en español e inglés, y secuencias de transición de `configure_overlay`. El protocolo de laboratorio y el registro de pruebas en máquina virtual y equipo real (con problemas y soluciones aplicadas) están en [docs/PRUEBAS_Y_VALIDACION.md](docs/PRUEBAS_Y_VALIDACION.md).
