/**
 * Generador de Datos Fake - Fase 1
 * Conecta 3 estaciones Windows simuladas con perfiles y métricas diferenciadas
 * para verificar la telemetría, el protocolo WebSocket y el despacho de comandos.
 */
import wsPkg from '../server/node_modules/ws/index.js';
const WebSocket = wsPkg.WebSocket || wsPkg;
import { generateDesktopPreview } from '../server/src/screen/generator.js';

const SERVER_URL = process.env.SERVER_URL || 'ws://127.0.0.1:8080/ws/agent';

const FAKE_STATIONS = [
  {
    id: 'fase1-pc-01',
    hostname: 'FASE1-AULA-01',
    mac: '00:50:56:F1:00:01',
    ip: '192.168.10.21',
    os: 'Windows 11 Enterprise (23H2)',
    ramTotal: 16384,
    ramUsed: 5120,
    frozen: true,
    overlayUsed: 65
  },
  {
    id: 'fase1-pc-02',
    hostname: 'FASE1-LAB-02',
    mac: '00:50:56:F1:00:02',
    ip: '192.168.10.22',
    os: 'Windows 10 Enterprise LTSC',
    ramTotal: 8192,
    ramUsed: 3200,
    frozen: false,
    overlayUsed: 0
  },
  {
    id: 'fase1-pc-03',
    hostname: 'FASE1-DOCENTE-03',
    mac: '00:50:56:F1:00:03',
    ip: '192.168.10.23',
    os: 'Windows 11 IoT Enterprise',
    ramTotal: 4096,
    ramUsed: 2100,
    frozen: true,
    overlayUsed: 110
  }
];

console.log('\n============================================================');
console.log('🧪 Iniciando Estaciones Simuladas con Datos Fake - FASE 1');
console.log(`🎯 Conectando a: ${SERVER_URL}`);
console.log('============================================================\n');

for (const pc of FAKE_STATIONS) {
  startFakeStation(pc);
}

function startFakeStation(pc) {
  console.log(`[${pc.hostname}] Conectando...`);
  const ws = new WebSocket(SERVER_URL, {
    headers: {
      'X-Agent-ID': pc.id,
      'Authorization': 'Bearer secret-token-demo'
    }
  });

  let telemetryInterval = null;

  ws.on('open', () => {
    console.log(`[${pc.hostname}] ✅ Handshake enviado con éxito (IP: ${pc.ip}, MAC: ${pc.mac})`);

    // 1. Handshake inicial
    const handshake = {
      type: 'HANDSHAKE',
      agent_id: pc.id,
      timestamp: new Date().toISOString(),
      payload: {
        agent_id: pc.id,
        hostname: pc.hostname,
        primary_mac: pc.mac,
        ips: [pc.ip],
        os: pc.os,
        arch: 'amd64',
        auth_token: 'secret-token-demo',
        uwf: {
          available: true,
          filter_enabled: pc.frozen,
          next_session_state: pc.frozen,
          overlay_type: 'RAM',
          overlay_used_mb: pc.overlayUsed,
          overlay_max_mb: 2048,
          volume_protected: true,
          protected_volume: 'C:',
          file_exclusions: ['C:\\Program Files\\DeviceAgent', 'C:\\ProgramData\\DeviceAgent'],
          needs_restart: false,
          is_simulated: true
        },
        memory: {
          total_mb: pc.ramTotal,
          free_mb: pc.ramTotal - pc.ramUsed,
          used_mb: pc.ramUsed,
          usage_percent: (pc.ramUsed / pc.ramTotal) * 100
        },
        last_screenshot: generateDesktopPreview({
          hostname: pc.hostname,
          ip: pc.ip,
          primary_mac: pc.mac,
          os: pc.os,
          uwf: { filter_enabled: pc.frozen, overlay_used_mb: pc.overlayUsed },
          memory: { total_mb: pc.ramTotal, used_mb: pc.ramUsed, usage_percent: (pc.ramUsed / pc.ramTotal) * 100 }
        })
      }
    };
    ws.send(JSON.stringify(handshake));

    // 2. Loop de Telemetría cada 3 segundos
    telemetryInterval = setInterval(() => {
      // Fluctuación realista de RAM (+- 15 MB)
      pc.ramUsed = Math.min(pc.ramTotal - 500, Math.max(1000, pc.ramUsed + (Math.floor(Math.random() * 30) - 15)));
      if (pc.frozen) {
        pc.overlayUsed = Math.min(2048, pc.overlayUsed + Math.floor(Math.random() * 2));
      }

      const telemetry = {
        type: 'TELEMETRY',
        agent_id: pc.id,
        timestamp: new Date().toISOString(),
        payload: {
          agent_id: pc.id,
          hostname: pc.hostname,
          memory: {
            total_mb: pc.ramTotal,
            free_mb: pc.ramTotal - pc.ramUsed,
            used_mb: pc.ramUsed,
            usage_percent: (pc.ramUsed / pc.ramTotal) * 100
          },
          uptime_sec: Math.floor(process.uptime() + 3600),
          uwf: {
            available: true,
            filter_enabled: pc.frozen,
            next_session_state: pc.nextSessionState !== undefined ? pc.nextSessionState : pc.frozen,
            overlay_type: 'RAM',
            overlay_used_mb: pc.overlayUsed,
            overlay_max_mb: 2048,
            volume_protected: true,
            protected_volume: 'C:',
            file_exclusions: ['C:\\Program Files\\DeviceAgent', 'C:\\ProgramData\\DeviceAgent'],
            needs_restart: pc.needsRestart || false,
            is_simulated: true
          }
        }
      };
      ws.send(JSON.stringify(telemetry));
    }, 3000);
  });

  // 3. Receptor de Comandos
  ws.on('message', (data) => {
    try {
      const env = JSON.parse(data.toString());
      if (env.type === 'COMMAND') {
        const { command_id, action } = env.payload;
        console.log(`[${pc.hostname}] 📥 Comando recibido: [${action}] (ID: ${command_id})`);

        let output = '';
        let screenshotData = null;

        if (action === 'FREEZE') {
          pc.nextSessionState = true;
          pc.needsRestart = (pc.frozen !== true);
          output = 'UWF programado para ACTIVARSE tras el próximo reinicio.';
        } else if (action === 'UNFREEZE') {
          pc.nextSessionState = false;
          pc.needsRestart = (pc.frozen !== false);
          output = 'UWF programado para DESACTIVARSE (Descongelado).';
        } else if (action === 'REBOOT') {
          output = 'Reiniciando equipo y purgando escrituras del overlay...';
          setTimeout(() => {
            if (pc.nextSessionState !== undefined) pc.frozen = pc.nextSessionState;
            pc.needsRestart = false;
            pc.overlayUsed = 25; // Overlay reseteado tras reinicio
            console.log(`[${pc.hostname}] 🔄 Reiniciado con éxito. Estado: ${pc.frozen ? 'CONGELADO' : 'DESCONGELADO'}`);
          }, 1500);
        } else if (action === 'SCREENSHOT') {
          screenshotData = generateDesktopPreview({
            hostname: pc.hostname,
            ip: pc.ip,
            primary_mac: pc.mac,
            os: pc.os,
            uwf: { filter_enabled: pc.frozen, overlay_used_mb: pc.overlayUsed },
            memory: { total_mb: pc.ramTotal, used_mb: pc.ramUsed, usage_percent: (pc.ramUsed / pc.ramTotal) * 100 }
          });
          output = screenshotData;
          console.log(`[${pc.hostname}] 🖥️ Captura de escritorio generada exitosamente.`);
        }

        // Enviar ACK al servidor
        const ack = {
          type: 'COMMAND_ACK',
          agent_id: pc.id,
          timestamp: new Date().toISOString(),
          payload: {
            command_id,
            action,
            success: true,
            output,
            screenshot: screenshotData,
            needs_restart: pc.needsRestart,
            timestamp: new Date().toISOString()
          }
        };
        ws.send(JSON.stringify(ack));
      }
    } catch (e) {
      console.error(`[${pc.hostname}] Error procesando mensaje:`, e.message);
    }
  });

  ws.on('close', () => {
    clearInterval(telemetryInterval);
    console.log(`[${pc.hostname}] Desconectado. Reintentando en 3s...`);
    setTimeout(() => startFakeStation(pc), 3000);
  });

  ws.on('error', () => {
    // Evitar excepción no controlada si el servidor se está reiniciando
  });
}

process.on('SIGINT', () => {
  console.log('\nFinalizando estaciones fake...');
  process.exit(0);
});
