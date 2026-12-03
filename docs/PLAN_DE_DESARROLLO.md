# Plan Maestro de Desarrollo por Fases
## Sistema de Gestión, Congelamiento de Estado (Restore-on-Reboot) y Wake-on-LAN (FrostGuard)

Este documento define la hoja de ruta de implementación estructurada en **6 fases progresivas**. Cada fase es autónoma, testeable, incluye pruebas unitarias automatizadas, guías de verificación manual y datos simulados (*fixtures/fake data*).

---

## 🗺️ Mapa de Fases

```mermaid
graph LR
    F1[Fase 1: Protocolo & Transporte WebSocket] --> F2[Fase 2: Módulo Wake-on-LAN]
    F2 --> F3[Fase 3: Gestor Nativo UWF & Parser]
    F3 --> F4[Fase 4: Servicio Windows SCM & Persistencia]
    F4 --> F5[Fase 5: Panel Web & API Masiva]
    F5 --> F6[Fase 6: Pruebas E2E en VMware Workstation]
```

---

## 📌 Fase 1: Núcleo de Transporte, Protocolo y Telemetría Bidireccional

### 🎯 Objetivo
Establecer el canal de comunicación persistente bidireccional entre el agente Go y el servidor central, con telemetría en tiempo real y algoritmo de reconexión tolerante a fallas de red.

### 📦 Entregables de la Fase
1. **Definición de Protocolo (Envelopes Tipados):** `HANDSHAKE`, `HEARTBEAT`, `TELEMETRY`, `COMMAND`, `COMMAND_ACK`, `ERROR`.
2. **Cliente Go WebSocket:** Con reconexión exponencial y jitter aleatorio ($\text{delay} = \min(\text{init} \cdot 2^{\text{attempt}}, \text{max}) + \text{jitter}$).
3. **Servidor WebSocket Hub:** Gestor de sesiones activas, ping/pong continuo y despacho de comandos con promesa basada en `command_id`.
4. **Almacén de Nodos en Memoria (`NodeStore`):** Registro de nodos, liveness monitor (detección automática de desconexión en 25 s) y persistencia en `data/nodes.json`.

### 🧪 Pruebas Unitarias Automatizadas
* `test_protocol_envelope`: Validación de serialización/deserialización JSON de todos los tipos de mensajes.
* `test_backoff_jitter`: Verificación de que los tiempos de reconexión crecen exponencialmente y respetan el rango de jitter.
* `test_node_liveness`: Comprobación de que una estación que no reporta telemetría cambia automáticamente a estado `OFFLINE`.

### 📋 Guía de Verificación y Datos Fake
* **Datos Fake:** Banco de 3 estaciones cliente simuladas (`TEST-PC-01`, `TEST-PC-02`, `TEST-PC-03`) con direcciones MAC generadas.
* **Comando de Prueba:** Ejecutar test unitario con `npm test` o `go test ./internal/transport/...`.

---

## 📌 Fase 2: Módulo Wake-on-LAN (WoL) y Gestión de Redes

### 🎯 Objetivo
Implementar la construcción exacta del Magic Packet estándar y su transmisión mediante sockets UDP broadcast a puertos 9 y 7, soportando subredes y redes locales.

### 📦 Entregables de la Fase
1. **Parser y Normalizador de Direcciones MAC:** Soporte para formatos `00:11:22:33:44:55`, `00-11-22-33-44-55` y `001122334455`.
2. **Constructor de Magic Packet (102 bytes):**
   $$\text{Payload} = \underbrace{0\text{xFF} \times 6}_{6 \text{ bytes}} + \underbrace{\text{MAC} \times 16}_{96 \text{ bytes}} = 102 \text{ bytes}$$
3. **Despachador UDP Broadcast:** Soporte de `255.255.255.255` y directed broadcast de subred (`192.168.1.255`), con ráfagas configurables (3 envíos a 100 ms) para mitigar pérdidas UDP.
4. **Endpoint REST:** `POST /api/wol` con parámetros `{ mac, broadcast, port }`.

### 🧪 Pruebas Unitarias Automatizadas
* `test_magic_packet_structure`: Inspección byte a byte del buffer generado (primeros 6 bytes `0xFF`, 16 repeticiones de la MAC).
* `test_mac_normalization`: Verificación con MACs con mayúsculas, minúsculas, guiones y dos puntos.
* `test_invalid_mac_handling`: Comprobación de error controlado ante MACs de longitud errónea o caracteres no hexadecimales.
* `test_udp_socket_transmission`: Socket de escucha local UDP en loopback para verificar que los 102 bytes llegan íntegros.

### 📋 Guía de Verificación y Datos Fake
* **Datos Fake:**
  * MAC de prueba: `00:50:56:C0:00:08` (OUI clásico de VMware).
  * MAC inválida: `00:ZZ:12:34:56:78`.
* **Prueba Manual:** Invocar endpoint `POST /api/wol` y confirmar respuesta en consola.

---

## 📌 Fase 3: Gestor Nativo de Unified Write Filter (UWF)

### 🎯 Objetivo
Integrar el agente cliente con la utilidad de Microsoft `uwfmgr.exe` para gestionar el congelamiento de disco, parser de salida textual en español e inglés, y modo de simulación seguro.

### 📦 Entregables de la Fase
1. **Módulo `uwf.Manager` en Go:**
   * Detección de presencia de `C:\Windows\System32\uwfmgr.exe`.
   * Ejecución segura con captura de `stdout` y `stderr`.
2. **Parser de Estado (`uwfmgr get-config`):**
   * Estado de sesión actual (`Filter state: ON/OFF`).
   * Estado próxima sesión (`Next session state: ON/OFF`).
   * Overlay de RAM (`Overlay consumption` y `Maximum size`).
   * Estado del volumen (`Volume C: PROTECTED/UNPROTECTED`).
   * Lista de exclusiones de archivos.
3. **Comandos de Gestión:**
   * `EnableFilter()`: Activa filtro y protege volumen `C:`.
   * `DisableFilter()`: Desactiva filtro para mantenimiento.
   * `AddFileExclusion(path)`: Excluye directorios críticos de persistencia.
4. **Modo de Simulación (Mock):** Permite ejecutar y probar el agente en sistemas que no tengan Windows Enterprise o la característica UWF activada.

### 🧪 Pruebas Unitarias Automatizadas
* `test_parse_uwf_english`: Fixture con salida en inglés de Windows 10/11 Enterprise.
* `test_parse_uwf_spanish`: Fixture con salida en español ("Estado del filtro: Activado").
* `test_needs_restart_flag`: Verificación de que si `CurrentState != NextState`, la bandera `NeedsRestart` es `true`.
* `test_exclusion_sanitization`: Validación de rutas seguras para evitar inyecciones.

### 📋 Guía de Verificación y Datos Fake
* **Datos Fake:** Archivos de texto con capturas de salida de `uwfmgr get-config`.

---

## 📌 Fase 4: Integración como Servicio de Windows (SCM) y Persistencia

### 🎯 Objetivo
Empaquetar el agente como un servicio nativo de Windows gestionable mediante el Service Control Manager (SCM), con arranque automático y persistencia en carpetas excluidas.

### 📦 Entregables de la Fase
1. **Driver de Servicio Windows:** Uso de `golang.org/x/sys/windows/svc` y `golang.org/x/sys/windows/svc/mgr`.
2. **Manejo de Señales del Sistema Operativo:** Respuesta a eventos `svc.Stop`, `svc.Shutdown` e `svc.Interrogate`.
3. **Mapeo de Rutas de Persistencia Excluidas:**
   * Binario: `C:\Program Files\DeviceAgent\`
   * Datos y configuración: `C:\ProgramData\DeviceAgent\`
4. **Scripts de Instalación y Aprovisionamiento:**
   * `scripts/install-agent.bat`
   * `scripts/uninstall-agent.bat`
   * `scripts/prepare-windows-uwf.ps1` (activa característica UWF, deshabilita `HiberbootEnabled` y configura la NIC).

### 🧪 Pruebas Unitarias Automatizadas
* `test_service_flags`: Comprobación de que `-service install`, `-service start`, `-service stop` y `-run` funcionan correctamente.
* `test_config_persistence`: Guardar y leer configuración desde `C:\ProgramData\DeviceAgent\config.json`.

---

## 📌 Fase 5: Panel de Control Web Administrativo (Dashboard SPA) y API Masiva

### 🎯 Objetivo
Desarrollar una interfaz gráfica reactiva y visualmente premium (Dark Glassmorphism) para supervisar todas las estaciones, despachar comandos individuales o masivos, y emitir Wake-on-LAN.

### 📦 Entregables de la Fase
1. **Frontend SPA:** HTML5, CSS moderno y JS vanilla sin dependencias externas pesadas.
2. **Dashboard en Tiempo Real:**
   * KPI Cards: Total, En Línea, Congeladas, Mantenimiento, Reinicios Pendientes, Overlay Total.
   * Cuadrícula de Estaciones con barras dinámicas de RAM y Overlay de escrituras.
   * Filtros dinámicos por estado y búsqueda instantánea por Hostname, IP o MAC.
3. **Modal de Detalle y Exclusiones:**
   * Visualización detallada de la estación.
   * Formulario para añadir exclusiones de archivos en caliente.
4. **Despacho Masivo (Batch Actions):** Congelar, poner en mantenimiento o reiniciar todas las estaciones simultáneamente.
5. **Simulador Multi-Estación:** Script `scripts/test-agent-sim.js` capaz de emular $N$ máquinas conectadas.

### 🧪 Pruebas de Integración y API
* Pruebas de endpoints REST: `GET /api/nodes`, `POST /api/nodes/:id/command`, `POST /api/nodes/batch/command`, `POST /api/wol`.
* Pruebas de propagación de eventos vía WebSocket administrativo (`/ws/admin`).

---

## 📌 Fase 6: Entorno de Pruebas Real en VMware Workstation y Validación E2E

### 🎯 Objetivo
Verificar la solución completa en una Máquina Virtual con Windows 10/11 Enterprise en VMware Workstation, validando la restauración en el reinicio y el encendido remoto.

### 📦 Entregables de la Fase
1. **Configuración de VMware Workstation (`.vmx`):**
   * `ethernet0.wakeOnPktRcv = "TRUE"`
   * `powerType.powerOff = "soft"`
   * Adaptador en modo Puente (Bridged).
2. **Aprovisionamiento de la VM:**
   * Ejecución de `prepare-windows-uwf.ps1`.
   * Instalación del agente con `install-agent.bat`.
3. **Batería de Pruebas End-to-End (E2E):**
   * **Prueba 1 (Restore-on-Reboot):** Descargar un archivo o crear una carpeta en el escritorio -> Reiniciar -> Verificar que el archivo desaparece por completo.
   * **Prueba 2 (Modo Mantenimiento):** Poner en modo Mantenimiento desde el Dashboard -> Reiniciar -> Instalar software -> Volver a congelar -> Reiniciar -> Verificar que el software instalado persiste.
   * **Prueba 3 (Wake-on-LAN):** Apagar la VM -> Enviar `⚡ WoL` desde el Dashboard -> Verificar que la máquina virtual enciende automáticamente.
