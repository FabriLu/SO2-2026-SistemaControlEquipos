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
