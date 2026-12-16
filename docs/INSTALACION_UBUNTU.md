# Guía de instalación en Ubuntu Server (Node.js nativo)

Esta guía documenta el despliegue en producción sobre **Ubuntu Server** ejecutando **MeshCentral** de forma nativa con **Node.js** y **systemd** (el entorno validado en laboratorio).

---

## 1. Instalación base de MeshCentral en Ubuntu Server

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

sudo useradd -r -m -d /opt/meshcentral -s /usr/sbin/nologin meshcentral
sudo mkdir -p /opt/meshcentral/meshcentral-data/plugins
cd /opt/meshcentral
sudo npm install meshcentral
sudo chown -R meshcentral:meshcentral /opt/meshcentral
```

### Archivo de servicio `systemd` (`/etc/systemd/system/meshcentral.service`)

```ini
[Unit]
Description=MeshCentral Server
After=network.target

[Service]
Type=simple
User=meshcentral
Group=meshcentral
WorkingDirectory=/opt/meshcentral
ExecStart=/usr/bin/node /opt/meshcentral/node_modules/meshcentral
Restart=always
RestartSec=10
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
```

> `CAP_NET_BIND_SERVICE` permite enlazar los puertos `80` y `443` sin ejecutar Node.js como `root`.

Habilitar el servicio:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now meshcentral
```

---

## 2. Configuración de `config.json`

Edita `/opt/meshcentral/meshcentral-data/config.json` usando como referencia [config.example.json](config.example.json). Asegúrate de incluir dentro de `"settings"`:

```json
"plugins": {
  "enabled": true,
  "list": ["deepfreeze"]
}
```

> Si se omite `"list": ["deepfreeze"]` cuando se instala manualmente por carpeta, MeshCentral puede no cargar el plugin local al iniciar.

---

## 3. Despliegue y actualización del plugin

Desde tu máquina de desarrollo (Windows PowerShell) hacia el servidor Ubuntu (`<usuario>@<ip-servidor>`):

```powershell
scp -r "...\deepfreeze" usuario@IP_SERVIDOR:~/
```

En el servidor Ubuntu:

```bash
sudo rm -rf /opt/meshcentral/meshcentral-data/plugins/deepfreeze
sudo cp -r ~/deepfreeze /opt/meshcentral/meshcentral-data/plugins/
sudo chown -R meshcentral:meshcentral /opt/meshcentral/meshcentral-data/plugins/deepfreeze
sudo systemctl restart meshcentral
```

Verifica la carga correcta en los logs:

```bash
sudo journalctl -u meshcentral -n 30 --no-pager
```

Salida esperada:

```text
Deep Freeze (UWF) plugin cargado.
MeshCentral HTTPS server running on port 443.
```

---

## 4. Verificación en el navegador

1. Recarga la interfaz web forzando caché (`Ctrl + F5`) para descargar la versión actualizada de `/pluginHandler.js`.
2. Instala el **MeshAgent** en las máquinas cliente Windows desde el grupo de dispositivos correspondiente.
3. Abre una máquina conectada → pestaña **Plugins** → **Deep Freeze (UWF)** o entra al grupo para gestionar todas las máquinas simultáneamente.
