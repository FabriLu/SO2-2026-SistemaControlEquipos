import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

/**
 * NodeStore gestiona el inventario de estaciones cliente, su estado UWF y métricas en vivo.
 * Persiste datos en JSON local y emite eventos en tiempo real.
 */
export class NodeStore extends EventEmitter {
  constructor(options = {}) {
    super();
    this.storagePath = options.storagePath || path.resolve('data', 'nodes.json');
    this.nodes = new Map();
    this.commandHistory = [];
    this.offlineThresholdMs = options.offlineThresholdMs || 25000;

    this.ensureStorageDir();
    this.loadFromDisk();

    // Verificador periódico de estaciones fuera de línea (Liveness monitor)
    this.livenessInterval = setInterval(() => this.checkLiveness(), 5000);
    if (this.livenessInterval.unref) {
      this.livenessInterval.unref();
    }
  }

  ensureStorageDir() {
    const dir = path.dirname(this.storagePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  loadFromDisk() {
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf8');
        const list = JSON.parse(raw);
        for (const item of list) {
          // Inicialmente cargar con estado OFFLINE hasta que se conecten
          this.nodes.set(item.id, {
            ...item,
            status: 'OFFLINE'
          });
        }
        console.log(`[NodeStore] ${this.nodes.size} nodos cargados desde almacenamiento persistente.`);
      }
    } catch (err) {
      console.warn(`[NodeStore] No se pudo leer base de datos local: ${err.message}`);
    }
  }

  persistToDisk() {
    try {
      const list = Array.from(this.nodes.values()).map(node => ({
        id: node.id,
        hostname: node.hostname,
        primary_mac: node.primary_mac,
        ips: node.ips,
        os: node.os,
        arch: node.arch,
        uwf: node.uwf,
        memory: node.memory,
        registered_at: node.registered_at,
        last_seen: node.last_seen
      }));
      fs.writeFileSync(this.storagePath, JSON.stringify(list, null, 2), 'utf8');
    } catch (err) {
      console.error(`[NodeStore] Error al guardar datos de nodos en disco: ${err.message}`);
    }
  }

  /**
   * Registra o actualiza la información completa de una estación desde el Handshake
   */
  registerOrUpdate(payload) {
    const now = new Date().toISOString();
    let existing = this.nodes.get(payload.agent_id);
    let targetId = payload.agent_id;

    // Si no coincide por ID directo, buscar por dirección MAC para reutilizar nodo pre-registrado
    if (!existing && payload.primary_mac) {
      const cleanMac = payload.primary_mac.replace(/[:-]/g, '').toUpperCase();
      for (const [id, n] of this.nodes.entries()) {
        if (n.primary_mac && n.primary_mac.replace(/[:-]/g, '').toUpperCase() === cleanMac) {
          existing = n;
          targetId = id;
          break;
        }
      }
    }

    const node = {
      id: targetId,
      hostname: payload.hostname || (existing?.hostname ?? 'unknown-host'),
      primary_mac: payload.primary_mac || (existing?.primary_mac ?? ''),
      ips: payload.ips || (existing?.ips ?? []),
      os: payload.os || (existing?.os ?? 'Windows'),
      arch: payload.arch || (existing?.arch ?? 'amd64'),
      status: payload.is_locked ? 'BLOQUEADO' : (existing?.status === 'SUSPENDIDO' ? 'SUSPENDIDO' : 'ONLINE'),
      is_locked: Boolean(payload.is_locked ?? existing?.is_locked ?? false),
      uwf: payload.uwf || (existing?.uwf ?? {
        available: false,
        filter_enabled: false,
        next_session_state: false,
        overlay_used_mb: 0,
        overlay_max_mb: 2048,
        volume_protected: false,
        protected_volume: 'C:',
        file_exclusions: []
      }),
      memory: payload.memory || (existing?.memory ?? {
        total_mb: 4096,
        free_mb: 2048,
        used_mb: 2048,
        usage_percent: 50
      }),
      uptime_sec: payload.uptime_sec || (existing?.uptime_sec ?? 0),
      last_screenshot: payload.last_screenshot || (existing?.last_screenshot ?? null),
      last_screenshot_at: payload.last_screenshot_at || (existing?.last_screenshot_at ?? null),
      registered_at: existing?.registered_at || now,
      last_seen: now,
      last_heartbeat_at: Date.now()
    };

    this.nodes.set(node.id, node);
    this.persistToDisk();
    this.emit('node:updated', node);
    this.emit('node:online', node);
    return node;
  }

  /**
   * Busca un nodo por su ID, dirección MAC, ID de agente o hostname
   */
  findNode(identifier) {
    if (!identifier) return null;
    if (this.nodes.has(identifier)) {
      return this.nodes.get(identifier);
    }
    const cleanId = String(identifier).replace(/[:-]/g, '').toUpperCase();
    for (const node of this.nodes.values()) {
      if (node.primary_mac && node.primary_mac.replace(/[:-]/g, '').toUpperCase() === cleanId) {
        return node;
      }
      if (node.id && node.id.replace(/[:-]/g, '').toUpperCase() === cleanId) {
        return node;
      }
    }
    if (String(identifier).toLowerCase().startsWith('node-')) {
      const macSuffix = String(identifier).substring(5).replace(/[:-]/g, '').toUpperCase();
      for (const node of this.nodes.values()) {
        if (node.primary_mac && node.primary_mac.replace(/[:-]/g, '').toUpperCase() === macSuffix) {
          return node;
        }
      }
    }
    for (const node of this.nodes.values()) {
      if (node.hostname && node.hostname.toLowerCase() === String(identifier).toLowerCase()) {
        return node;
      }
    }
    return null;
  }

  /**
   * Actualiza la captura de pantalla del escritorio de una estación
   */
  updateScreenshot(agentId, screenshotData) {
    const node = this.findNode(agentId);
    if (!node) return null;

    const now = new Date().toISOString();
    node.last_screenshot = screenshotData;
    node.last_screenshot_at = now;

    this.emit('node:screenshot', {
      agentId: node.id,
      screenshot: screenshotData,
      timestamp: now
    });
    this.emit('node:updated', node);
    return node;
  }

  /**
   * Actualiza telemetría en tiempo real recibida del agente
   */
  updateTelemetry(agentId, telemetry) {
    const node = this.findNode(agentId);
    if (!node) return null;

    const now = new Date().toISOString();
    node.last_seen = now;
    node.last_heartbeat_at = Date.now();

    if (telemetry.is_locked !== undefined) {
      node.is_locked = Boolean(telemetry.is_locked);
    }

    if (telemetry.status) {
      node.status = telemetry.status;
    } else if (node.is_locked) {
      node.status = 'BLOQUEADO';
    } else if (node.status === 'SUSPENDIDO') {
      // Si reporta telemetría activa, ya no está suspendido
      node.status = 'ONLINE';
    } else {
      node.status = 'ONLINE';
    }

    if (telemetry.memory) node.memory = telemetry.memory;
    if (telemetry.uptime_sec !== undefined) node.uptime_sec = telemetry.uptime_sec;
    if (telemetry.uwf) node.uwf = telemetry.uwf;
    if (telemetry.hostname) node.hostname = telemetry.hostname;
    if (telemetry.screenshot) {
      node.last_screenshot = telemetry.screenshot;
      node.last_screenshot_at = now;
    }

    this.emit('node:updated', node);
    this.emit('telemetry:received', { agentId: node.id, telemetry, timestamp: now });
    return node;
  }

  /**
   * Marca una estación como desconectada
   */
  markOffline(agentId) {
    const node = this.findNode(agentId);
    if (node && node.status !== 'OFFLINE') {
      node.status = 'OFFLINE';
      this.emit('node:updated', node);
      this.emit('node:offline', node);
    }
  }

  /**
   * Registra una respuesta de comando en el historial
   */
  recordCommandAck(ack) {
    const entry = {
      ...ack,
      id: ack.command_id || String(Date.now()),
      received_at: new Date().toISOString()
    };

    const maybeImg = ack.screenshot || ack.output;
    if (ack.action === 'SCREENSHOT' && typeof maybeImg === 'string' && maybeImg.startsWith('data:image/')) {
      this.updateScreenshot(ack.agent_id, maybeImg);
    }

    const node = this.findNode(ack.agent_id);
    if (node) {
      if (ack.action === 'LOCK' && ack.success) {
        node.is_locked = true;
        node.status = 'BLOQUEADO';
        this.emit('node:updated', node);
      } else if (ack.action === 'UNLOCK' && ack.success) {
        node.is_locked = false;
        node.status = 'ONLINE';
        this.emit('node:updated', node);
      } else if (ack.action === 'SUSPEND' && ack.success) {
        node.status = 'SUSPENDIDO';
        this.emit('node:updated', node);
      } else if (ack.action === 'VERIFY') {
        node.last_verification = ack;
        this.emit('node:updated', node);
      }
    }

    this.commandHistory.unshift(entry);
    if (this.commandHistory.length > 200) {
      this.commandHistory.pop();
    }

    this.emit('command:ack', entry);
    return entry;
  }

  /**
   * Registra un nodo manualmente (útil para preconfigurar MAC para Wake-on-LAN)
   */
  registerManualNode({ id, hostname, primary_mac, ips = [] }) {
    if (!primary_mac) {
      throw new Error('primary_mac es requerido para registrar un nodo.');
    }
    const trimmedMac = String(primary_mac).trim().toUpperCase().replace(/-/g, ':');
    const safeHost = (hostname ? String(hostname).trim() : '') || trimmedMac.replace(/:/g, '');
    const cleanId = id || `node-${safeHost.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
    const now = new Date().toISOString();

    const node = {
      id: cleanId,
      hostname: safeHost,
      primary_mac: trimmedMac,
      ips: Array.isArray(ips) ? ips.filter(Boolean) : (ips ? [ips] : []),
      os: 'Windows',
      arch: 'amd64',
      status: 'OFFLINE',
      is_locked: false,
      uwf: {
        available: true,
        filter_enabled: false,
        next_session_state: false,
        overlay_used_mb: 0,
        overlay_max_mb: 2048,
        volume_protected: false,
        protected_volume: 'C:',
        file_exclusions: []
      },
      memory: { total_mb: 0, free_mb: 0, used_mb: 0, usage_percent: 0 },
      uptime_sec: 0,
      registered_at: now,
      last_seen: now,
      last_heartbeat_at: 0
    };

    this.nodes.set(node.id, node);
    this.persistToDisk();
    this.emit('node:updated', node);
    return node;
  }

  deleteNode(id) {
    const deleted = this.nodes.delete(id);
    if (deleted) {
      this.persistToDisk();
      this.emit('node:deleted', { id });
    }
    return deleted;
  }

  getNode(id) {
    return this.findNode(id);
  }

  getAllNodes() {
    return Array.from(this.nodes.values());
  }

  getCommandHistory() {
    return this.commandHistory;
  }

  /**
   * Evalúa qué nodos no han reportado actividad dentro del umbral de tiempo
   */
  checkLiveness() {
    const now = Date.now();
    for (const node of this.nodes.values()) {
      if ((node.status === 'ONLINE' || node.status === 'BLOQUEADO') && node.last_heartbeat_at) {
        if (now - node.last_heartbeat_at > this.offlineThresholdMs) {
          this.markOffline(node.id);
        }
      }
    }
  }

  close() {
    clearInterval(this.livenessInterval);
    this.persistToDisk();
  }
}
