# Guía de Pruebas y Validación - FASE 1
## Núcleo de Transporte, Protocolo y Telemetría Bidireccional

Esta guía contiene las instrucciones paso a paso para validar de forma integral todos los entregables de la **Fase 1**.

---

## 1. Ejecución de Pruebas Unitarias Automatizadas

Las pruebas unitarias utilizan el test runner nativo de Node.js (`node:test`) y verifican 4 áreas críticas:
1. **Serialización del Protocolo:** Validación de sobres tipados (`HANDSHAKE`, `TELEMETRY`, `COMMAND`, `COMMAND_ACK`).
2. **Algoritmo de Backoff Exponencial con Jitter:** Crecimiento exponencial por reintento, límite de `maxDelay` y rango de jitter $\le 25\%$.
3. **Almacén de Nodos (`NodeStore`):** Registro de nodos, actualización en tiempo real, persistencia en disco y liveness monitor que marca `OFFLINE` a estaciones inactivas.
4. **Ciclo de Vida WebSocket E2E:** Conexión de socket en vivo, envío de handshake, despacho de comando `FREEZE` y recepción garantizada del `COMMAND_ACK`.

### Comando para ejecutar las pruebas:
Abre una terminal en la carpeta `server` y ejecuta:

```powershell
npm run test:phase1
```

**Resultado esperado:**
```text
✔ Fase 1: Algoritmo de Reconexión (Exponential Backoff con Jitter)
✔ Fase 1: Prueba de Integración WebSocket (Handshake, Telemetría y Despacho con ACK)
✔ Fase 1: Almacén de Nodos y Presencia (NodeStore)
✔ Fase 1: Protocolo de Comunicación (Envelopes)
ℹ tests 10
ℹ pass 10
ℹ fail 0
```

---

## 2. Prueba con Datos Fake (Estaciones Simuladas)

Hemos creado un generador de datos fake con 3 perfiles de estaciones diferentes:

| Estación | Perfil SO | Memoria RAM | Estado Inicial UWF | MAC Asignada |
| :--- | :--- | :--- | :--- | :--- |
| `FASE1-AULA-01` | Windows 11 Enterprise (23H2) | 16 GB | ❄️ Congelado (Activo) | `00:50:56:F1:00:01` |
| `FASE1-LAB-02` | Windows 10 Enterprise LTSC | 8 GB | 🛠️ Modo Mantenimiento | `00:50:56:F1:00:02` |
| `FASE1-DOCENTE-03` | Windows 11 IoT Enterprise | 4 GB | ❄️ Congelado (Overlay 110 MB) | `00:50:56:F1:00:03` |

### Pasos para ejecutar:

1. Asegúrate de que el servidor central esté corriendo:
   ```powershell
   cd server
   npm start
   ```

2. En otra terminal, inicia las estaciones con datos fake:
   ```powershell
   node scripts/fake-data-fase1.js
   ```

3. Abre el navegador en:
   👉 **[http://localhost:8080](http://localhost:8080)**

---

## 3. Lista de Verificación Manual (Checklist)

| # | Acción a Realizar | Resultado Esperado en el Dashboard |
| :---: | :--- | :--- |
| **1** | Observar el Dashboard tras iniciar `fake-data-fase1.js`. | Aparecen las 3 estaciones con sus nombres, IPs, y barras de RAM fluctuando en tiempo real cada 3 segundos. |
| **2** | Inspeccionar el panel de KPIs en la parte superior. | El contador **Total Estaciones** y **En Línea** aumenta en 3. El contador de **Overlay Total** suma los MB de las estaciones. |
| **3** | En `FASE1-LAB-02`, hacer clic en **❄️ Congelar**. | Aparece el toast de confirmación, la consola inferior registra `ACK Comando [FREEZE]: EXITOSO` y se activa el badge `⚠️ REINICIO PENDIENTE`. |
| **4** | En `FASE1-AULA-01`, hacer clic en **🛠️ Mant.**. | El agente recibe la orden, programa el cambio para el reinicio y responde con éxito al servidor. |
| **5** | En cualquiera de las tarjetas, hacer clic en **🔄 Reiniciar**. | Se simula el reinicio de Windows: el overlay de escrituras en RAM se purga de nuevo a 25 MB y el nuevo estado de protección entra en vigor. |
| **6** | Probar la API REST directamente desde PowerShell: | Ejecutar: `Invoke-RestMethod http://localhost:8080/api/nodes` y comprobar que devuelve el array JSON con las estaciones y sus métricas. |
