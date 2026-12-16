# Arquitectura técnica — Deep Freeze (UWF)

## 1. Funcionamiento del sistema operativo con UWF

**Unified Write Filter (UWF)** es un filtro de disco a nivel de kernel de Windows que intercepta las operaciones de escritura dirigidas al volumen protegido (`C:`) y las redirige a una capa temporal denominada **Overlay** (en memoria RAM o en un archivo temporal en disco):

- **Estado Descongelado (`Filter state: OFF`)**: todas las escrituras se graban directamente en el disco físico (`C:`). Se utiliza para mantenimiento, actualizaciones o configuración inicial del Overlay.
- **Estado Congelado (`Filter state: ON`)**: las lecturas muestran los datos del volumen protegido combinados con el Overlay; las escrituras van únicamente al Overlay y se descartan al reiniciar, restaurando el estado exacto previo al congelamiento.
- **Exclusiones persistentes**: rutas agregadas con `uwfmgr file add-exclusion` evitan el filtro y escriben directamente al disco físico aun con el sistema congelado (indispensable para la carpeta de `MeshAgent`).
- **Sesión actual vs. Próxima sesión**: `uwfmgr` aplica la mayoría de cambios (`filter enable/disable`, `overlay set-type`, `set-size`, umbrales) en la configuración de **próxima sesión**, por lo que `needs_restart` se activa cuando difieren de la sesión actual.

---

## 2. Ciclo de comunicación entre componentes

```mermaid
sequenceDiagram
    participant UI as Browser UI (deepfreeze.js exports)
    participant SRV as MeshCentral Server (deepfreeze.js)
    participant AGT as MeshAgent Windows (win-deepfreeze.js)
    participant OS as Windows UWF (uwfmgr.exe)

    UI->>SRV: deviceOp / groupOp (configure_overlay, freeze, ...)
    SRV->>SRV: validateOverlayServer() + control de permisos
    SRV->>AGT: plugin: win-deepfreeze { op, path, overlay, requestId }
    AGT->>AGT: validateOverlayParams() / runSequence()
    AGT->>OS: uwfmgr.exe / reg.exe / shutdown.exe (execNative)
    OS-->>AGT: salida CLI + código de retorno
    AGT->>OS: uwfmgr get-config + overlay get-consumption
    OS-->>AGT: configuración actual y próxima sesión
    AGT-->>SRV: method: agentResult { success, message, uwf }
    SRV->>SRV: actualiza nodeStatusCache + DispatchEvent(onUwfEvent)
    SRV-->>UI: actualización en tiempo real del panel dispositivo/grupo
```

---

## 3. Reglas y orden seguro de transición del Overlay

Las propiedades del Overlay (`Tipo`, `Límite máximo`, `Advertencia`, `Crítico`) mantienen dos invariantes obligatorias en Windows UWF:

1. `0 < Advertencia <= Crítico < Límite`
2. `256 MB <= Límite <= 1048576 MB` (enteros en MB)

Cuando el usuario modifica varios parámetros simultáneamente (por ejemplo, reduce `Límite` mientras ajusta `Crítico` y `Advertencia`), [`win-deepfreeze.js`](../modules_meshcore/win-deepfreeze.js) ejecuta los comandos en 3 fases para no violar las restricciones intermedias de `uwfmgr.exe`:

1. `uwfmgr overlay set-type {RAM | Disk}`
2. Si `nuevoLimite > limiteAnterior`: ejecuta `set-size` primero para ampliar el techo.
3. Umbrales:
   - Si `nuevoCritico >= criticoAnterior`: ejecuta `set-criticalthreshold` antes que `set-warningthreshold`.
   - Si `nuevoCritico < criticoAnterior`: ejecuta `set-warningthreshold` antes que `set-criticalthreshold`.
4. Si `nuevoLimite <= limiteAnterior`: ejecuta `set-size` al final, una vez que los umbrales ya están por debajo del nuevo límite.

---

## 4. Restricciones técnicas observadas en entorno real

- **Duktape ES5 y ASCII en `modules_meshcore`**: MeshCentral inyecta los archivos `win-*.js` al agente pasando por `escapeCodeString` (que elimina caracteres fuera del rango ASCII imprimible) y los ejecuta en **Duktape** (ES5). Por eso `win-deepfreeze.js` evita `let`, `const`, funciones flecha, template literals y tildes en sus cadenas.
- **Uso de binarios nativos en lugar de PowerShell**: bajo cargas altas de UWF en RAM con archivo de paginación restringido en `C:`, PowerShell CLR puede fallar por memoria (`System.OutOfMemoryException`). Todas las consultas y comandos frecuentes usan `child_process.execFile` directo sobre `uwfmgr.exe`, `reg.exe` y `shutdown.exe`, reservando PowerShell únicamente para el paso único de `Enable-WindowsOptionalFeature` cuando UWF aún no está instalado.
- **Serialización de `obj.exports`**: MeshCentral serializa cada método de `obj.exports` mediante `.toString()` hacia el navegador, por lo que las funciones exportadas de `deepfreeze.js` no dependen de variables del closure del servidor sino de `pluginHandler.deepfreeze.*`.
