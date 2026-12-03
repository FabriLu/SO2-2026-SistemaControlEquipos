# Guía de Pruebas y Validación - FASE 2
## Módulo Wake-on-LAN (WoL) y Gestión de Redes

Esta guía detalla el procedimiento para validar de forma exhaustiva todos los entregables de la **Fase 2** del proyecto FrostGuard.

> [!NOTE]
> **Pruebas sin Máquina Virtual física:** Siguiendo la indicación del proyecto, no es necesario contar con la máquina virtual de VMware encendida para verificar esta fase. Se incluye un **Sniffer/Receptor de paquetes UDP en vivo (`scripts/test-wol-listener.js`)** que intercepta e inspecciona byte a byte los Magic Packets emitidos tanto por la API REST como por la interfaz Web.

---

## 1. Ejecución de Pruebas Automatizadas

La suite automatizada utiliza el ejecutor nativo `node:test` y cubre los 4 componentes del estándar Wake-on-LAN más la API REST:

1. **`test_mac_normalization`**: Parser multiformato (`:`, `-`, `.`, continuo), case-insensitive y con limpieza de espacios.
2. **`test_invalid_mac_handling`**: Detección de caracteres no hexadecimales (ej. `00:ZZ:12:34:56:78`), longitudes anómalas y tipos de datos inválidos.
3. **`test_magic_packet_structure`**: Verificación exacta de los 102 bytes:
   $$\text{Magic Packet} = \underbrace{0\text{xFF} \times 6}_{6 \text{ bytes}} + \underbrace{\text{MAC} \times 16}_{96 \text{ bytes}} = 102 \text{ bytes}$$
4. **`test_udp_socket_transmission`**: Levantamiento de socket UDP de prueba en loopback (`127.0.0.1`), emisión de ráfaga de 3 paquetes y comprobación de integridad del payload recibido.
5. **`test_api_wol_endpoint`**: Validación del endpoint `POST /api/wol` con MAC directa, resolución por `nodeId`, y respuestas HTTP `200` y `400 Bad Request`.

### Comando para ejecutar las pruebas de la Fase 2:
Abre una terminal en la carpeta `server/` y ejecuta:

```powershell
npm run test:phase2
```

O para ejecutar la suite completa (Fase 1 + Fase 2):
```powershell
npm test
```

**Resultado esperado:**
```text
✔ Fase 2: Módulo Wake-on-LAN (WoL) y Gestión de Redes
  ✔ test_mac_normalization (5 tests)
  ✔ test_invalid_mac_handling (4 tests)
  ✔ test_magic_packet_structure (5 tests)
  ✔ test_udp_socket_transmission (1 test)
  ✔ test_api_wol_endpoint (4 tests)
ℹ tests 19
ℹ suites 6
ℹ pass 19
ℹ fail 0
```

---

## 2. Prueba Interactiva en Vivo (Sniffer UDP sin VM)

Para simular una estación apagada en la red esperando el paquete mágico, hemos creado `scripts/test-wol-listener.js`.

### Paso 1: Iniciar el Sniffer UDP en una terminal
En una ventana de PowerShell o terminal:
```powershell
node scripts/test-wol-listener.js 9
```
*El script quedará escuchando paquetes broadcast en el puerto UDP 9.*

### Paso 2: Asegurar que el servidor central esté activo
En otra ventana:
```powershell
cd server
npm start
```

### Paso 3: Disparar el Magic Packet desde el Dashboard Web o API

#### Opción A: Desde el Panel de Control Web
1. Abre [http://localhost:8080](http://localhost:8080) en tu navegador.
2. Haz clic en el botón superior **`⚡ WoL Manual`**.
3. Ingresa la MAC de prueba: `00:50:56:C0:00:08`, IP de Broadcast: `127.0.0.1` y Puerto: `9`.
4. Haz clic en **`⚡ Emitir Magic Packet`**.
5. Observa la terminal del sniffer: **detectará y decodificará inmediatamente el Magic Packet**.

#### Opción B: Desde PowerShell (REST API)
Ejecuta el siguiente comando en PowerShell:

```powershell
Invoke-RestMethod -Method POST http://localhost:8080/api/wol `
  -ContentType "application/json" `
  -Body '{"mac":"00:50:56:C0:00:08", "broadcast":"127.0.0.1", "port":9}'
```

**Salida en la consola del Sniffer (`test-wol-listener.js`):**
```text
📦 [17:45:00] Paquete UDP recibido (#1)
   📍 Origen: 127.0.0.1:53120
   📏 Tamaño: 102 bytes
   ✅ ¡MAGIC PACKET VÁLIDO DETECTADO!
   🎯 MAC de Destino Objetivo: 00:50:56:C0:00:08
   🔒 Estructura: 6x 0xFF + 16x MAC (00:50:56:C0:00:08) verificado byte a byte.
   ⚡ Estado: El hardware con esta MAC encendería en este instante.
```

---

## 3. Matriz de Formatos MAC Soportados

El normalizador de la Fase 2 acepta cualquiera de los formatos estándar:

| Formato Entrada | Tipo de Delimitador | Salida Normalizada | Válido |
| :--- | :--- | :--- | :---: |
| `00:50:56:C0:00:08` | Dos puntos (Linux/IEEE) | `00:50:56:C0:00:08` | ✅ |
| `00-50-56-C0-00-08` | Guiones (Windows) | `00:50:56:C0:00:08` | ✅ |
| `005056C00008` | Continuo sin separadores | `00:50:56:C0:00:08` | ✅ |
| `0050.56C0.0008` | Cisco (tres grupos de 4) | `00:50:56:C0:00:08` | ✅ |
| `00:50:56:c0:00:08` | Minúsculas | `00:50:56:C0:00:08` | ✅ |
| `00:ZZ:12:34:56:78` | Letras no hexadecimales | *Error 400 Bad Request* | ❌ |
| `00:11:22:33:44` | Incompleto (< 12 hex) | *Error 400 Bad Request* | ❌ |

---

## 4. Checklist de Validación de la Fase 2

| # | Criterio de Aceptación | Estado | Método de Comprobación |
| :---: | :--- | :---: | :--- |
| **1** | Parser de MAC robusto y normalizador canónico | ✅ APROBADO | `npm run test:phase2` (`test_mac_normalization`) |
| **2** | Rechazo controlado de MACs inválidas (400 Bad Request) | ✅ APROBADO | `npm run test:phase2` (`test_invalid_mac_handling`) |
| **3** | Magic Packet con estructura exacta de 102 bytes | ✅ APROBADO | `npm run test:phase2` (`test_magic_packet_structure`) |
| **4** | Despachador UDP con ráfaga configurable (tolerancia a fallos) | ✅ APROBADO | `npm run test:phase2` (`test_udp_socket_transmission`) |
| **5** | Endpoint REST `/api/wol` funcional con `{mac, broadcast, port}` | ✅ APROBADO | `npm run test:phase2` (`test_api_wol_endpoint`) |
| **6** | Botón individual y masivo de WoL en Dashboard Web | ✅ APROBADO | Verificación visual y funcional en `http://localhost:8080` |
| **7** | Sniffer UDP de verificación en vivo sin máquina virtual | ✅ APROBADO | Ejecución de `node scripts/test-wol-listener.js` |

---

## 5. Próximo Paso en Fase 6: Pruebas Físicas con VMware Workstation

Cuando dispongas de la máquina virtual con Windows 10/11 Enterprise en la **Fase 6**, solo requerirá estas configuraciones en su archivo `.vmx`:

```ini
ethernet0.wakeOnPktRcv = "TRUE"
powerType.powerOff = "soft"
```
Y el adaptador de red configurado en **Bridged (Puente)** para que comparta el segmento de red física con el servidor central.
