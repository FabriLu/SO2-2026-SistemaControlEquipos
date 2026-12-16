# Pruebas y validación del sistema

## 1. Pruebas automatizadas (`tests/deepfreeze.test.js`)

La suite usa el runner nativo de Node.js (`node:test`) y valida sin dependencias externas:

| Caso | Qué verifica | Resultado esperado |
| :--- | :--- | :--- |
| Metadatos de plugin | Existencia y campos de `config.json` (`shortName: "deepfreeze"`) | Pasa |
| Compatibilidad MeshCore | Solo ASCII (32..127, `\t`, `\r`, `\n`) y sintaxis ES5 estricta en `win-deepfreeze.js` | Pasa |
| Exportaciones navegador | Compilación independiente de las 20 funciones de `obj.exports` | Pasa |
| Validación de Overlay UI | Reglas en `dfValidateOverlayInputs`: `RAM`/`DISK`, enteros, `max >= 256`, `0 < warn <= crit < max` | Pasa |
| Diseño y Scroll | Detección de tema oscuro UNIFRANZ / claro, `#deepfreezeTab` con `overflow-y: auto` y `maxHeight` | Pasa |
| Validación en Servidor | `serveraction` rechaza parámetros inválidos en `deviceOp` y `groupOp`, y despacha los válidos | Pasa |
| Parser multi-idioma | `parseUwfOutputs` interpreta `uwfmgr` en español e inglés y detecta `needs_restart` | Pasa |
| Transiciones de Overlay | 4 escenarios de cambio simultáneo de límite y umbrales manteniendo invariantes de `uwfmgr` | Pasa |
| Vía rápida WMI + Registro | `status` consulta `win-registry` y `win-wmi-fixed` sin lanzar `reg.exe` ni `uwfmgr get-config` | Pasa |
| Protección anti-bloqueo | `execNative` mata procesos colgados por timeout y libera `_opBusy` | Pasa |

Ejecución local o en CI:

```bash
npm test
```

---

## 2. Protocolo de pruebas funcionales en laboratorio (Windows + MeshCentral)

Ejecuta estos pasos sobre un equipo Windows real o máquina virtual con Windows Enterprise / IoT Enterprise / Education:

### Prueba A — Preparación inicial y exclusión del agente
1. Verificar estado inicial en **Plugins → Deep Freeze (UWF)**: si UWF no está activo, pulsar **Preparar UWF (1ra vez)**.
2. Reiniciar el equipo si se acaba de habilitar la característica `Client-UnifiedWriteFilter`.
3. Confirmar en el bloque **VOLUMEN Y PREPARACIÓN**: `Inicio Rápido desactivado: Sí` y `Agente excluido: Sí`.

### Prueba B — Demostración de congelamiento (*Restore-on-Reboot*)
1. Pulsar **Congelar (Activar UWF)** y luego **Reiniciar equipo**.
2. Confirmar que **ESTADO ACTUAL** cambie a **`CONGELADO (ON)`**.
3. Crear un archivo de prueba en el escritorio o en `C:\prueba_freeze.txt` e instalar/modificar cualquier configuración temporal.
4. Pulsar **Reiniciar equipo**.
5. Verificar tras el arranque que `C:\prueba_freeze.txt` **desapareció** y el sistema volvió al estado previo.

### Prueba C — Exclusión persistente
1. En **Exclusiones Persistentes**, agregar una ruta (ej. `C:\DatosPersistentes`) estando congelado o durante mantenimiento (aplicar reinicio si UWF requiere sesión siguiente).
2. Guardar un archivo dentro de `C:\DatosPersistentes` estando **`CONGELADO (ON)`**.
3. Reiniciar y verificar que el archivo dentro de la carpeta excluida **se conserva**, mientras archivos fuera de la ruta se descartan.

### Prueba D — Modo mantenimiento (Descongelar)
1. Pulsar **Descongelar (Mantenimiento)** y luego **Reiniciar equipo**.
2. Confirmar que **ESTADO ACTUAL** cambie a **`DESCONGELADO (OFF)`**.
3. Crear un archivo o instalar una actualización y reiniciar: el cambio debe persistir.

### Prueba E — Cambio de Overlay (RAM / Disco, límite y umbrales)
1. Con el equipo conectado (preferiblemente **Descongelado (OFF)**), intentar ingresar valores inválidos en la UI:
   - `Advertencia > Crítico` → la UI bloquea el envío y muestra mensaje de error.
   - `Crítico = Límite` → la UI bloquea el envío y muestra mensaje de error.
2. Ingresar valores válidos (ej. `Tipo: Disco`, `Límite: 2048 MB`, `Advertencia: 1024 MB`, `Crítico: 1800 MB`) y pulsar **Aplicar Overlay**.
3. Verificar que aparezca el aviso de cambio pendiente (`Próxima sesión`), reiniciar y confirmar en **Consumo del Overlay** que la sesión actual refleja el nuevo tipo, límite y umbrales.

### Prueba F — Operación masiva por grupo
1. Abrir la vista del **Grupo de dispositivos** en MeshCentral.
2. Probar **Actualizar estado del grupo**, **Congelar Todo el Grupo**, **Descongelar Todo el Grupo** y **Aplicar Overlay al Grupo** con al menos dos equipos conectados, verificando la tabla de resumen por equipo.

---

## 3. Registro de pruebas en VM y máquina real (problemas encontrados y soluciones)

A continuación se documentan las pruebas realizadas durante el desarrollo en máquina virtual (`DESKTOP-EGNV7H3`), servidor Ubuntu nativo y equipo físico de laboratorio (`PC_16`), junto con los incidentes reales detectados y las correcciones aplicadas en el plugin.

### 3.1 Pruebas en Máquina Virtual (`DESKTOP-EGNV7H3`)

| Entorno / Etapa | Problema observado | Causa raíz | Solución aplicada |
| :--- | :--- | :--- | :--- |
| **VM con Windows + preparación inicial de UWF** | El panel mostraba **`UWF no disponible`** (`uwfmgr.exe no encontrado`), y al comprobar por consola `Client-UnifiedWriteFilter` figuraba `Enabled`, pero `uwfmgr get-config` devolvía: `The command failed (An operation is currently in progress with the device.).` | La habilitación previa de la característica UWF tenía una operación pendiente de reinicio en Windows y el volumen aún no terminaba su inicialización tras activar `Client-UnifiedWriteFilter`. | Se realizó reinicio completo de la VM para completar la instalación de la característica y se agregó manejo explícito del mensaje *"in progress"* en [`queryUwfStatus`](../modules_meshcore/win-deepfreeze.js) para reportar el estado pendiente sin romper el parser. |
| **VM tras habilitar congelamiento y reiniciar** | El sistema operativo se encontraba congelado en la práctica, pero la UI seguía mostrando **Descongelado** y *Descongelado al reiniciar* o los cambios de próxima sesión no entraban en vigor tras reiniciar. | 1) **Fast Startup** (*Inicio Rápido* / `HiberbootEnabled`) en Windows realiza un apagado híbrido que impide aplicar la transición completa entre sesión actual y próxima sesión de UWF.<br/>2) El parser no contemplaba todas las variantes de formato de `uwfmgr get-config` ni protegía el directorio de `MeshAgent`. | 1) La acción **Preparar UWF (1ra vez)** fuerza `HiberbootEnabled = 0` en el registro (`HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Power`) antes de congelar.<br/>2) Tanto `prepare` como `freeze` agregan automáticamente la ruta de `MeshAgent` a las exclusiones persistentes (`uwfmgr file add-exclusion`).<br/>3) En `reboot` se usa `shutdown.exe /r /f /t 3` (reinicio completo forzado, evitando arranque rápido) con respaldo `ExecPowerState(3, 1)`. |

### 3.2 Despliegue en Servidor Ubuntu nativo (`Node.js v22` + `MeshCentral v1.3.2`)

| Entorno / Etapa | Problema observado | Causa raíz | Solución aplicada |
| :--- | :--- | :--- | :--- |
| **Servidor Ubuntu Server con Node.js y `systemd`** | Tras copiar la carpeta del plugin en `/opt/meshcentral/meshcentral-data/plugins/deepfreeze` y reiniciar `meshcentral.service`, el servidor arrancaba pero el plugin **no aparecía ni cargaba** en la interfaz web. | `/opt/meshcentral/meshcentral-data/config.json` tenía `"plugins": { "enabled": true }`, pero faltaba declarar explícitamente `"list": ["deepfreeze"]` para plugins instalados manualmente en disco. | Se añadió `"list": ["deepfreeze"]` dentro de `settings.plugins` en `config.json` (documentado en [config.example.json](config.example.json)) y se verificó en `journalctl -u meshcentral` la línea `Deep Freeze (UWF) plugin cargado.`. |

### 3.3 Pruebas en máquina real (`PC_16` — `Laboratorio de Computación 301`)

| Entorno / Etapa | Problema observado | Causa raíz | Solución aplicada |
| :--- | :--- | :--- | :--- |
| **PC real al actualizar estado UWF** | El plugin funcionaba en la operación inicial, pero al consultar estado devolvía el error:<br/>`No se pudo leer la respuesta de PowerShell/UWF: format-default : Se produjo una excepción de tipo 'System.OutOfMemoryException'... Microsoft.PowerShell.Commands.FormatDefaultCommand`. | Ejecutar `powershell.exe` en cada consulta/acción creaba un runtime CLR pesado (~100+ MB de commit) que agotaba memoria cuando UWF ya reservaba RAM para el Overlay y restringía la paginación en `C:`. | Se reescribió [`win-deepfreeze.js`](../modules_meshcore/win-deepfreeze.js) para **eliminar PowerShell** en consultas y comandos cotidianos (`status`, `freeze`, `unfreeze`, exclusiones, `configure_overlay`, `reboot`), llamando directamente por `child_process.execFile` a binarios Win32 ligeros (`uwfmgr.exe`, `reg.exe`, `shutdown.exe`). PowerShell quedó únicamente para el paso único de habilitación de característica cuando UWF aún no está instalado. |
| **Interfaz visual en servidor UNIFRANZ (`siteStyle: 3`) en PC real** | El panel se mostraba como un bloque blanco que desentonaba con el tema azul oscuro UNIFRANZ, y cuando crecía en contenido se cortaba por debajo de la pantalla sin permitir hacer scroll vertical. | `siteStyle: 3` de MeshCentral fija la altura de las vistas de dispositivo respecto a la barra superior e inferior, pero `#p19` / `#p19pages` no traían `overflow-y: auto` ni adaptación automática de colores del plugin. | Se implementó detección automática de tema oscuro ([`dfIsDarkTheme`](../deepfreeze.js) / `dfGetThemeColors`) adaptada a la paleta UNIFRANZ (`#102036`, `#152946`, acento `#f25c05`), y se configuró `#deepfreezeTab` con `overflow-y: auto`, `overflow-x: hidden` y `max-height` dinámico respecto al viewport y pie de página. |
| **Gestión de Overlay y bloqueos con equipo desconectado (`PC_16`)** | Se requería alternar el almacenamiento entre **RAM** y **Disco**, ajustar límite y umbrales (`Advertencia <= Crítico < Límite`), y al probar sobre `PC_16` apagada los controles aparecían bloqueados. | 1) Cambiar límites y umbrales de `uwfmgr` en cualquier orden puede fallar si un paso intermedio viola `warning <= critical < max`.<br/>2) Con el equipo desconectado (`!online`), la UI bloquea los campos y botones porque `win-deepfreeze.js` debe ejecutar `uwfmgr.exe` en vivo sobre el agente conectado. | 1) Validación sincronizada en UI, servidor y agente (`0 < Advertencia <= Crítico < Límite` y `Límite >= 256 MB`).<br/>2) Secuencia de 3 fases en `configure_overlay` que ajusta primero crecimiento de tamaño o baja umbrales antes de reducir el límite.<br/>3) Documentado el aviso *"Equipo desconectado"* y la recomendación de que el equipo esté encendido y **Descongelado (OFF)** antes de cambiar tipo (`RAM`/`Disco`) o tamaño máximo. |
| **Demora excesiva al consultar estado (VM y PC real)** | Al pulsar **Actualizar estado** o abrir el equipo, la consulta demoraba demasiado o quedaba bloqueada en *"Consultando..."*. | 1) Cada consulta lanzaba secuencialmente 3 procesos (`reg.exe`, `uwfmgr get-config` con enumeración de exclusiones de registro y `uwfmgr overlay get-consumption`).<br/>2) `execNative` no cerraba `stdin` ni tenía timeout; si un subproceso se trababa (incluso en el chequeo automático al conectar), `_opBusy['status']` quedaba bloqueado indefinidamente. | 1) Lectura directa de `HiberbootEnabled` vía `win-registry` (sin `reg.exe`).<br/>2) Consulta principal de UWF mediante WMI en proceso (`win-wmi-fixed` sobre `ROOT\standardcimv2\embedded`) + `uwfmgr file get-exclusions` ligero, manteniendo `uwfmgr get-config` solo como respaldo.<br/>3) Cierre de `stdin`, comillas en argumentos, timeout con `child.kill()` en `execNative`, expiración/cola de `_opBusy['status']` y watchdog de `15s` en UI. |
