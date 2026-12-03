import { WebSocketServer, WebSocket } from 'ws';
import crypto from 'node:crypto';
import { MessageTypes, createEnvelope } from './protocol.js';

/**
 * WebSocketHub gestiona las conexiones activas de los agentes cliente,
 * despacha comandos con espera de confirmación (ACK) y retransmite eventos en vivo.
 */
export class WebSocketHub {
  constructor(server, nodeStore, options = {}) {
    this.server = server;
    this.nodeStore = nodeStore;
    this.authToken = options.authToken || 'secret-token-demo';

    // Mapa de conexiones de agentes: agentId -> WebSocket
    this.agentSockets = new Map();
    // Clientes de administración web conectados (para streaming en vivo)
    this.adminSockets = new Set();
    // Mapa de promesas pendientes de confirmación: commandId -> { resolve, reject, timeoutId }
    this.pendingCommands = new Map();

    this.wssAgent = new WebSocketServer({ noServer: true });
    this.wssAdmin = new WebSocketServer({ noServer: true });

    this.setupUpgradeHandler();
    this.setupAgentWSS();
    this.setupAdminWSS();
    this.forwardNodeEventsToAdmins();
  }

  setupUpgradeHandler() {
    this.server.on('upgrade', (request, socket, head) => {
      const { pathname } = new URL(request.url, `http://${request.headers.host}`);

      if (pathname === '/ws/agent') {
        this.wssAgent.handleUpgrade(request, socket, head, (ws) => {
          this.wssAgent.emit('connection', ws, request);
        });
      } else if (pathname === '/ws/admin') {
        this.wssAdmin.handleUpgrade(request, socket, head, (ws) => {
          this.wssAdmin.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    });
  }

  setupAgentWSS() {
    this.wssAgent.on('connection', (ws, req) => {
      let agentId = req.headers['x-agent-id'];
      const clientIp = req.socket.remoteAddress;

      console.log(`[WebSocketHub] Nueva conexión de agente desde ${clientIp} (ID propuesto: ${agentId || 'pendiente'})`);

      ws.isAlive = true;
      ws.on('pong', () => {
        ws.isAlive = true;
      });

      ws.on('message', (data) => {
        try {
          const messageStr = data.toString();
          const envelope = JSON.parse(messageStr);
          this.handleAgentMessage(ws, envelope, (id) => {
            agentId = id;
          });
        } catch (err) {
          console.error('[WebSocketHub] Error procesando mensaje de agente:', err.message);
        }
      });

      ws.on('close', (code, reason) => {
        const idToLog = ws.nodeId || ws.agentId || agentId || 'desconocido';
        console.log(`[WebSocketHub] Agente desconectado: ${idToLog} (Código: ${code}, Razón: ${reason})`);
        
        // Limpiar todas las referencias a este socket
        for (const [key, val] of this.agentSockets.entries()) {
          if (val === ws) {
            this.agentSockets.delete(key);
          }
        }

        if (ws.nodeId) {
          this.nodeStore.markOffline(ws.nodeId);
        } else if (agentId) {
          this.nodeStore.markOffline(agentId);
        }
      });

      ws.on('error', (err) => {
        console.error(`[WebSocketHub] Error en socket del agente ${ws.nodeId || agentId}:`, err.message);
      });
    });

    // Heartbeat ping interval
    this.pingInterval = setInterval(() => {
      const uniqueSockets = new Set(this.agentSockets.values());
      for (const ws of uniqueSockets) {
        if (!ws.isAlive) {
          const id = ws.nodeId || ws.agentId || 'desconocido';
          console.warn(`[WebSocketHub] Agente ${id} no respondió ping, terminando socket.`);
          ws.terminate();
          for (const [key, val] of this.agentSockets.entries()) {
            if (val === ws) {
              this.agentSockets.delete(key);
            }
          }
          if (ws.nodeId) {
            this.nodeStore.markOffline(ws.nodeId);
          } else if (ws.agentId) {
            this.nodeStore.markOffline(ws.agentId);
          }
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
    }, 15000);
  }

  setupAdminWSS() {
    this.wssAdmin.on('connection', (ws) => {
      this.adminSockets.add(ws);
      console.log(`[WebSocketHub] Panel de administración conectado (Total admins: ${this.adminSockets.size})`);

      // Enviar estado actual completo de inmediato
      const initialPayload = {
        type: 'INITIAL_STATE',
        nodes: this.nodeStore.getAllNodes(),
        history: this.nodeStore.getCommandHistory().slice(0, 50)
      };
      ws.send(JSON.stringify(initialPayload));

      ws.on('close', () => {
        this.adminSockets.delete(ws);
      });
    });
  }

  forwardNodeEventsToAdmins() {
    this.nodeStore.on('node:updated', (node) => {
      this.broadcastToAdmins({ type: 'NODE_UPDATED', node });
    });

    this.nodeStore.on('telemetry:received', (data) => {
      this.broadcastToAdmins({ type: 'TELEMETRY_UPDATED', ...data });
    });

    this.nodeStore.on('command:ack', (ack) => {
      this.broadcastToAdmins({ type: 'COMMAND_ACK', ...ack });
    });

    this.nodeStore.on('node:screenshot', (data) => {
      this.broadcastToAdmins({ type: 'SCREEN_UPDATED', ...data });
    });

    this.nodeStore.on('node:deleted', ({ id }) => {
      this.broadcastToAdmins({ type: 'NODE_DELETED', id });
    });
  }

  broadcastToAdmins(data) {
    const jsonStr = JSON.stringify(data);
    for (const ws of this.adminSockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(jsonStr);
      }
    }
  }

  handleAgentMessage(ws, env, setAgentId) {
    const { type, agent_id, payload } = env;
    if (!agent_id) return;

    ws.agentId = agent_id;
    setAgentId(agent_id);
    this.agentSockets.set(agent_id, ws);

    if (payload?.primary_mac) {
      const cleanMac = payload.primary_mac.replace(/[:-]/g, '').toUpperCase();
      ws.mac = cleanMac;
      this.agentSockets.set(cleanMac, ws);
      this.agentSockets.set(payload.primary_mac, ws);
      this.agentSockets.set(`node-${cleanMac.toLowerCase()}`, ws);
    }

    switch (type) {
      case MessageTypes.HANDSHAKE: {
        console.log(`[WebSocketHub] Handshake recibido del nodo: ${agent_id} (${payload.hostname || 'sin nombre'})`);
        const updatedNode = this.nodeStore.registerOrUpdate(payload);
        if (updatedNode) {
          ws.nodeId = updatedNode.id;
          this.agentSockets.set(updatedNode.id, ws);
          if (updatedNode.primary_mac) {
            const clean = updatedNode.primary_mac.replace(/[:-]/g, '').toUpperCase();
            ws.mac = clean;
            this.agentSockets.set(clean, ws);
            this.agentSockets.set(updatedNode.primary_mac, ws);
            this.agentSockets.set(`node-${clean.toLowerCase()}`, ws);
          }
        }
        // Responder ACK al handshake
        ws.send(createEnvelope(MessageTypes.HEARTBEAT, agent_id, { status: 'acknowledged' }));
        break;
      }

      case MessageTypes.TELEMETRY:
        this.nodeStore.updateTelemetry(agent_id, payload);
        break;

      case MessageTypes.HEARTBEAT:
        this.nodeStore.updateTelemetry(agent_id, {});
        break;

      case MessageTypes.COMMAND_ACK: {
        console.log(`[WebSocketHub] ACK de comando recibido para ID: ${payload.command_id} (Éxito: ${payload.success})`);
        const pending = payload.command_id ? this.pendingCommands.get(payload.command_id) : null;
        if (!payload.action && pending?.action) {
          payload.action = pending.action;
        }
        this.nodeStore.recordCommandAck({ ...payload, agent_id });

        // Resolver promesa pendiente si existe
        if (pending) {
          clearTimeout(pending.timeoutId);
          this.pendingCommands.delete(payload.command_id);
          pending.resolve(payload);
        }
        break;
      }

      default:
        console.log(`[WebSocketHub] Tipo de mensaje no manejado: ${type}`);
    }
  }

  /**
   * Resuelve el socket WebSocket activo para un identificador (ID de nodo, ID de agente, MAC o hostname)
   * @param {string} identifier
   * @returns {WebSocket|null}
   */
  getAgentSocket(identifier) {
    if (!identifier) return null;

    // 1. Coincidencia directa en el mapa
    const directWs = this.agentSockets.get(identifier);
    if (directWs && directWs.readyState === WebSocket.OPEN) {
      return directWs;
    }

    // 2. Buscar nodo en nodeStore para resolver sus alias
    const node = this.nodeStore.findNode ? this.nodeStore.findNode(identifier) : this.nodeStore.getNode(identifier);
    if (node) {
      if (node.id && this.agentSockets.has(node.id)) {
        const nws = this.agentSockets.get(node.id);
        if (nws && nws.readyState === WebSocket.OPEN) return nws;
      }
      if (node.primary_mac) {
        const clean = node.primary_mac.replace(/[:-]/g, '').toUpperCase();
        for (const candidate of [clean, `node-${clean.toLowerCase()}`, node.primary_mac]) {
          const mws = this.agentSockets.get(candidate);
          if (mws && mws.readyState === WebSocket.OPEN) return mws;
        }
      }
    }

    // 3. Inspeccionar sockets abiertos por propiedades asignadas
    for (const ws of this.agentSockets.values()) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        if (ws.nodeId === identifier || ws.agentId === identifier) return ws;
        if (node && (ws.nodeId === node.id || ws.agentId === node.id)) return ws;
        if (ws.mac && node?.primary_mac && ws.mac === node.primary_mac.replace(/[:-]/g, '').toUpperCase()) return ws;
      }
    }

    return null;
  }

  /**
   * Envía un comando a una estación específica y espera la respuesta ACK o timeout
   * @param {string} agentId
   * @param {string} action - 'FREEZE' | 'UNFREEZE' | 'REBOOT' | 'SHUTDOWN' | 'STATUS'
   * @param {Object} [params={}]
   * @param {number} [timeoutMs=10000]
   * @returns {Promise<Object>}
   */
  sendCommand(agentId, action, params = {}, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const ws = this.getAgentSocket(agentId);
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        return reject(new Error(`La estación '${agentId}' no se encuentra conectada actualmente en el servidor.`));
      }

      const targetAgentId = ws.agentId || agentId;
      const commandId = `cmd-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const payload = {
        command_id: commandId,
        action: action.toUpperCase(),
        params
      };

      const envelopeStr = createEnvelope(MessageTypes.COMMAND, targetAgentId, payload);

      const timeoutId = setTimeout(() => {
        this.pendingCommands.delete(commandId);
        reject(new Error(`Tiempo de espera agotado (${timeoutMs}ms) esperando confirmación del agente ${agentId}`));
      }, timeoutMs);

      this.pendingCommands.set(commandId, { resolve, reject, timeoutId, action: action.toUpperCase() });

      try {
        ws.send(envelopeStr);
        console.log(`[WebSocketHub] Comando [${action}] despachado a ${agentId} (ID: ${commandId})`);
      } catch (err) {
        clearTimeout(timeoutId);
        this.pendingCommands.delete(commandId);
        reject(new Error(`Fallo de socket al enviar comando: ${err.message}`));
      }
    });
  }

  isAgentConnected(agentId) {
    const ws = this.getAgentSocket(agentId);
    return Boolean(ws && ws.readyState === WebSocket.OPEN);
  }

  getConnectedAgents() {
    return Array.from(this.agentSockets.keys());
  }

  close() {
    clearInterval(this.pingInterval);
    for (const ws of this.agentSockets.values()) {
      ws.close();
    }
    for (const ws of this.adminSockets) {
      ws.close();
    }
  }
}
