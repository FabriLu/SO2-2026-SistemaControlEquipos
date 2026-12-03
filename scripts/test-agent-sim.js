/**
 * Script de Simulación de Agentes Windows (Multi-Node Agent Simulator)
 * Permite simular N estaciones Windows con UWF activo/mantenimiento,
 * telemetría en vivo y respuesta inmediata a comandos del servidor.
 * 
 * Uso: node scripts/test-agent-sim.js [cantidad_nodos] [server_url]
 * Ejemplo: node scripts/test-agent-sim.js 4 ws://127.0.0.1:8080/ws/agent
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

// Resolver ws desde server/node_modules si no está en la raíz
let WebSocket;
try {
  WebSocket = (await import('ws')).WebSocket;
} catch {
  const wsPath = path.resolve(__dirname, '..', 'server', 'node_modules', 'ws', 'wrapper.mjs');
  WebSocket = (await import(`file://${wsPath}`)).default;
}

import { generateDesktopPreview } from '../server/src/screen/generator.js';

const count = parseInt(process.argv[2], 10) || 4;
const serverUrl = process.argv[3] || 'ws://127.0.0.1:8080/ws/agent';

console.log(`\n=============================================================`);
console.log(`🚀 Simulador de Estaciones Windows UWF (Total: ${count})`);
console.log(`🎯 Servidor Central Objetivo: ${serverUrl}`);
console.log(`=============================================================\n`);

class SimulatedAgent {
  constructor(index) {
    this.id = `win-station-lab-${String(index + 1).padStart(2, '0')}`;
    this.hostname = `LAB-PC-${String(index + 1).padStart(2, '0')}`;
    this.mac = `00:50:56:C0:00:${(index + 10).toString(16).toUpperCase().padStart(2, '0')}`;
    this.ip = `192.168.1.${100 + index}`;
    this.isFrozen = index % 2 === 0; // Alternar estado inicial
    this.overlayUsed = 40 + Math.floor(Math.random() * 80);
    this.overlayMax = 2048;
    this.ramTotal = 8192;
    this.ramUsed = 2400 + Math.floor(Math.random() * 2000);
    this.ws = null;
    this.telemetryTimer = null;
    this.needsRestart = false;
    this.exclusions = [
      'C:\\Program Files\\DeviceAgent',
      'C:\\ProgramData\\DeviceAgent'
    ];
  }

  start() {
    this.connect();
  }

  connect() {
    console.log(`[${this.hostname}] Conectando a ${serverUrl}...`);

    this.ws = new WebSocket(serverUrl, {
      headers: {
        'X-Agent-ID': this.id,
        'Authorization': 'Bearer secret-token-demo'
      }
    });

    this.ws.on('open', () => {
      console.log(`[${this.hostname}] ✅ Conectado con éxito.`);
      this.sendHandshake();
      this.startTelemetryLoop();
    });

    this.ws.on('message', (data) => {
      try {
        const env = JSON.parse(data.toString());
        this.handleMessage(env);
      } catch (err) {
        console.error(`[${this.hostname}] Error procesando mensaje:`, err.message);
      }
    });

    this.ws.on('close', () => {
      console.log(`[${this.hostname}] ⚠️ Desconectado. Reintentando en 3s...`);
      this.stopTelemetryLoop();
      setTimeout(() => this.connect(), 3000);
    });

    this.ws.on('error', (err) => {
      // Manejado en close
    });
  }

  sendEnvelope(type, payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const env = {
      type,
      agent_id: this.id,
      timestamp: new Date().toISOString(),
      payload
    };
    this.ws.send(JSON.stringify(env));
  }

  sendHandshake() {
    const payload = {
      agent_id: this.id,
      hostname: this.hostname,
      primary_mac: this.mac,
      ips: [this.ip],
      os: 'Windows 11 Enterprise (23H2)',
      arch: 'amd64',
      auth_token: 'secret-token-demo',
      uwf: {
        available: true,
        filter_enabled: this.isFrozen,
        next_session_state: this.isFrozen,
        overlay_type: 'RAM',
        overlay_used_mb: this.overlayUsed,
        overlay_max_mb: this.overlayMax,
        volume_protected: true,
        protected_volume: 'C:',
        file_exclusions: this.exclusions,
        needs_restart: this.needsRestart,
        is_simulated: true
      },
      memory: {
        total_mb: this.ramTotal,
        free_mb: this.ramTotal - this.ramUsed,
        used_mb: this.ramUsed,
        usage_percent: (this.ramUsed / this.ramTotal) * 100
      }
    };

    this.sendEnvelope('HANDSHAKE', payload);
  }

  startTelemetryLoop() {
    this.stopTelemetryLoop();
    this.telemetryTimer = setInterval(() => {
      // Simular pequeñas variaciones en RAM y consumo de overlay
      this.ramUsed = Math.min(this.ramTotal, Math.max(1000, this.ramUsed + (Math.floor(Math.random() * 40) - 20)));
      if (this.isFrozen) {
        this.overlayUsed = Math.min(this.overlayMax, this.overlayUsed + Math.floor(Math.random() * 3));
      }

      const telemetry = {
        agent_id: this.id,
        hostname: this.hostname,
        memory: {
          total_mb: this.ramTotal,
          free_mb: this.ramTotal - this.ramUsed,
          used_mb: this.ramUsed,
          usage_percent: (this.ramUsed / this.ramTotal) * 100
        },
        uptime_sec: Math.floor(process.uptime() + 7200),
        uwf: {
          available: true,
          filter_enabled: this.isFrozen,
          next_session_state: this.nextSessionState !== undefined ? this.nextSessionState : this.isFrozen,
          overlay_type: 'RAM',
          overlay_used_mb: this.overlayUsed,
          overlay_max_mb: this.overlayMax,
          volume_protected: true,
          protected_volume: 'C:',
          file_exclusions: this.exclusions,
          needs_restart: this.needsRestart,
          is_simulated: true
        },
        timestamp: new Date().toISOString()
      };

      this.sendEnvelope('TELEMETRY', telemetry);
    }, 4000);
  }

  stopTelemetryLoop() {
    if (this.telemetryTimer) {
      clearInterval(this.telemetryTimer);
      this.telemetryTimer = null;
    }
  }

  handleMessage(env) {
    if (env.type === 'COMMAND') {
      const { command_id, action, params } = env.payload;
      console.log(`[${this.hostname}] 📥 Comando recibido: [${action}] (ID: ${command_id})`);

      let success = true;
      let output = '';
      let needsRestart = false;

      switch (action.toUpperCase()) {
        case 'FREEZE':
          this.nextSessionState = true;
          this.needsRestart = (this.isFrozen !== true);
          needsRestart = this.needsRestart;
          output = 'Filtro UWF configurado para ACTIVARSE en el próximo reinicio.';
          break;

        case 'UNFREEZE':
          this.nextSessionState = false;
          this.needsRestart = (this.isFrozen !== false);
          needsRestart = this.needsRestart;
          output = 'Filtro UWF configurado para DESACTIVARSE (Descongelado).';
          break;

        case 'REBOOT':
          output = 'Reiniciando equipo y purgando overlay...';
          // Simular reinicio: overlay se limpia a cero, y el nuevo estado toma efecto
          setTimeout(() => {
            if (this.nextSessionState !== undefined) {
              this.isFrozen = this.nextSessionState;
            }
            this.needsRestart = false;
            this.overlayUsed = 35; // Reset limpio tras reboot
            console.log(`[${this.hostname}] 🔄 ¡Equipo reiniciado! Estado UWF: ${this.isFrozen ? 'CONGELADO' : 'DESCONGELADO'}`);
          }, 2000);
          break;

        case 'SHUTDOWN':
          output = 'Apagando estación...';
          break;

        case 'ADD_EXCLUSION':
          if (params?.path) {
            this.exclusions.push(params.path);
            output = `Ruta excluida de UWF: ${params.path}`;
          }
          break;

        case 'SCREENSHOT':
          output = generateDesktopPreview({
            hostname: this.hostname,
            ip: this.ip,
            primary_mac: this.mac,
            os: 'Windows 11 Enterprise (23H2)',
            uwf: { filter_enabled: this.isFrozen, overlay_used_mb: this.overlayUsed },
            memory: { total_mb: this.ramTotal, used_mb: this.ramUsed, usage_percent: (this.ramUsed / this.ramTotal) * 100 }
          });
          console.log(`[${this.hostname}] 🖥️ Captura de pantalla generada exitosamente.`);
          break;

        default:
          success = false;
          output = `Comando desconocido: ${action}`;
      }

      // Responder con ACK inmediato
      this.sendEnvelope('COMMAND_ACK', {
        command_id,
        action,
        success,
        output,
        needs_restart: needsRestart,
        timestamp: new Date().toISOString()
      });
    }
  }
}

// Inicializar nodos simulados escalonadamente
const agents = [];
for (let i = 0; i < count; i++) {
  const agent = new SimulatedAgent(i);
  agents.push(agent);
  setTimeout(() => agent.start(), i * 350);
}

process.on('SIGINT', () => {
  console.log('\nFinalizando simulador...');
  process.exit(0);
});
