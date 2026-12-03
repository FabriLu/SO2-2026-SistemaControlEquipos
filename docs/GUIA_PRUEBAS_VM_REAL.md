# 🧪 Guía de Pruebas en Escenario Real (VM Windows 10 Tiny10)
## Proyecto FrostGuard - Sistema de Congelamiento UWF y Wake-on-LAN

Esta guía documenta los pasos exactos y verificados para conectar y probar el sistema con la **Máquina Virtual real Windows 10 (Tiny10)**.

---

## 🌐 1. Parámetros de Red Verificados

Durante el diagnóstico de conectividad, se validaron los siguientes parámetros:

| Parámetro | Valor Verificado | Descripción |
| :--- | :--- | :--- |
| **IP Máquina Anfitriona (Servidor)** | `192.168.1.14` | Servidor FrostGuard escuchando en `0.0.0.0:8080` |
| **IP Máquina Virtual (Tiny10)** | `192.168.1.150` | Enlace de red verificado con respuesta a Ping |
| **MAC Address de la VM** | `00:0C:29:6D:EF:32` | Detectada dinámicamente vía ARP (OUI VMware) |
| **Máscara de Subred** | `255.255.255.0` | Subred local `192.168.1.0/24` |
| **Broadcast Subred WoL** | `192.168.1.255` | Dirección para ráfagas de Magic Packet UDP |

---

## ⚡ 2. Prueba de Wake-on-LAN (Fase 2) en VMware

Para que VMware Workstation despierte la VM mediante Magic Packet:

### A. Configuración previa en VMware (.vmx)
1. Cierra o apaga la máquina virtual en VMware Workstation.
2. Abre el explorador de archivos donde guardaste la VM y busca el archivo con extensión `.vmx` (ej: `Windows10.vmx`).
3. Ábrelo con el Bloc de Notas y añade o verifica la siguiente línea al final:
   ```ini
   ethernet0.wakeOnPktRcv = "TRUE"
   ```
4. Guarda el archivo `.vmx`.
5. Enciende la VM una vez y asegúrate en el Administrador de Dispositivos de Windows que la tarjeta de red tenga habilitada la opción:
   * *Propiedades del adaptador de red -> Administración de energía -> "Permitir que este dispositivo reactive el equipo"*.
   * O ejecuta en PowerShell de la VM: `scripts/prepare-windows-uwf.ps1`.

### B. Ejecución de la prueba de encendido
1. Suspende o apaga la VM en VMware Workstation (déjala en estado suspendido o apagado).
2. Desde la máquina anfitriona, abre el **Panel Web** en `http://localhost:8080`.
3. Haz clic en el botón de Wake-on-LAN e ingresa:
   * **MAC:** `00:0C:29:6D:EF:32`
   * **IP Broadcast:** `192.168.1.255` (o `255.255.255.255`)
4. O envía el paquete por consola PowerShell del host:
   ```powershell
   Invoke-RestMethod -Uri "http://localhost:8080/api/wol" -Method Post -ContentType "application/json" -Body '{"mac":"00:0c:29:6d:ef:32","broadcast":"192.168.1.255","port":9}'
   ```
5. **Resultado esperado:** VMware detectará el Magic Packet de 102 bytes y reactivará la máquina virtual automáticamente.

---

## 🖥️ 3. Conexión del Agente y Telemetría en Vivo (Fase 1 y Fase 5)

Para que el equipo cliente o máquina virtual reporte telemetría en tiempo real:

### Opción A: Instalación Permanente de Inicio Automático (Recomendado para pruebas con Reinicio)
Para que el agente se ejecute silenciosamente en segundo plano y **se reconecte automáticamente cada vez que el equipo se reinicie**:

1. En el cliente o VM Tiny10, abre **PowerShell como Administrador**.
2. Ejecuta el instalador en una sola línea (utilizando la IP del servidor en Wi-Fi o Ethernet):
   ```powershell
   irm http://192.168.1.13:8080/install.ps1 | iex
   ```
   *(El servidor inyecta automáticamente su IP actual en los scripts).*
   * **¿Qué hace esto automáticamente?**
     - Guarda el agente en `C:\ProgramData\FrostGuard\frostguard-agent.ps1`.
     - Si UWF está disponible, añade exclusión para que persista intacto entre reinicios.
     - Configura una Tarea Programada (`FrostGuardAgent`) y un acceso directo de inicio para que arranque con Windows en modo oculto (`wscript.exe` sin ventana de consola).
     - Lo inicia inmediatamente.
   * **Para desinstalarlo en el futuro:**
     ```powershell
     irm http://192.168.1.13:8080/uninstall.ps1 | iex
     ```

---

### Opción B: Ejecución Temporal en Consola (Solo para depuración)
Si solo quieres probarlo temporalmente en una ventana interactiva:
```powershell
irm http://192.168.1.13:8080/agent.ps1 | iex
```
*(Nota: Al cerrar la ventana o reiniciar el equipo, este proceso se detendrá).*

---

### Verificación:
* En tu navegador anfitrión (`http://localhost:8080`), la máquina aparecerá como tarjeta `ONLINE` en tiempo real con datos de memoria RAM, uptime y estado de congelamiento.

---

## 📸 4. Ver Pantalla del Escritorio Remoto (Screen Viewer)

1. En el panel web (`http://localhost:8080`), busca la tarjeta de la máquina virtual (ej: `VM-TINY10-150`).
2. Haz clic en el botón azul **"🖥️ Ver Pantalla"** (o cambia al modo *"Mosaico Pantallas"* en la barra superior).
3. Se abrirá la ventana modal de visualización remota.
4. En la VM, abre cualquier aplicación (ej: Bloc de Notas o Explorador de Archivos).
5. En el panel web presiona **"📸 Capturar Ahora"** o activa el refresco automático cada 2 segundos.
6. **Resultado esperado:** Verás en alta resolución el escritorio real de la máquina virtual reflejado en tu navegador.

---

## ❄️ 5. Prueba de Congelamiento de Estado (UWF - Restore-on-Reboot)

### A. Verificar si Tiny10 tiene habilitado UWF
En la consola de la VM (como Administrador), ejecuta:
```powershell
uwfmgr get-config
```
* **Si el comando existe:** Te mostrará el estado del filtro, tipo de overlay (RAM) y el volumen protegido `C:`.
* **Si no existe (típico en algunas ISOs reducidas de Tiny10):**
  Ejecuta para habilitar la característica opcional de Microsoft:
  ```powershell
  Enable-WindowsOptionalFeature -Online -FeatureName "Client-UnifiedWriteFilter" -NoRestart
  ```
  *(Nota: Si la ISO de Tiny10 eliminó por completo los paquetes de UWF, el agente activará automáticamente el modo de simulación protegido para pruebas de laboratorio sin interrumpir la operación).*

### B. Ciclo de prueba de restauración al reiniciar:
1. Desde el Dashboard web anfitrión, haz clic en **"❄️ Congelar Estado"** en la tarjeta de la VM.
2. Reinicia la máquina virtual (puedes presionar **"🔄 Reiniciar"** desde el dashboard).
3. Una vez reiniciada la VM:
   * Crea una carpeta o archivo en el Escritorio de Tiny10 (ej: `prueba_borrame.txt`).
   * Modifica alguna configuración o crea archivos temporales.
4. Presiona **"🔄 Reiniciar"** nuevamente desde el panel web.
5. Al reiniciar la VM, comprueba el Escritorio:
   * **Resultado esperado:** El archivo `prueba_borrame.txt` habrá desaparecido por completo. El estado del disco se restauró intacto al punto congelado original.
