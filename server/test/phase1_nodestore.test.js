import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NodeStore } from '../src/nodes/store.js';

describe('Fase 1: Almacén de Nodos y Presencia (NodeStore)', () => {
  const testStoragePath = path.resolve('data', 'test_nodes.json');
  let store;

  beforeEach(() => {
    if (fs.existsSync(testStoragePath)) {
      fs.unlinkSync(testStoragePath);
    }
    store = new NodeStore({
      storagePath: testStoragePath,
      offlineThresholdMs: 300 // Umbral corto para pruebas rápidas
    });
  });

  afterEach(() => {
    store.close();
    if (fs.existsSync(testStoragePath)) {
      fs.unlinkSync(testStoragePath);
    }
  });

  test('Debe registrar una nueva estación desde el Handshake y persistirla', () => {
    const handshakePayload = {
      agent_id: 'node-fase1-01',
      hostname: 'LAB-PC-FASE1',
      primary_mac: '00:50:56:C0:00:AA',
      ips: ['192.168.1.50'],
      os: 'Windows 11 Enterprise',
      arch: 'amd64',
      memory: { total_mb: 8192, free_mb: 4096, used_mb: 4096, usage_percent: 50 },
      uwf: {
        available: true,
        filter_enabled: true,
        next_session_state: true,
        overlay_used_mb: 50,
        overlay_max_mb: 2048,
        volume_protected: true,
        protected_volume: 'C:',
        file_exclusions: ['C:\\Program Files\\DeviceAgent']
      }
    };

    let eventFired = false;
    store.on('node:online', (node) => {
      if (node.id === 'node-fase1-01') eventFired = true;
    });

    const node = store.registerOrUpdate(handshakePayload);

    assert.equal(node.id, 'node-fase1-01');
    assert.equal(node.hostname, 'LAB-PC-FASE1');
    assert.equal(node.status, 'ONLINE');
    assert.equal(node.uwf.filter_enabled, true);
    assert.equal(node.memory.total_mb, 8192);
    assert.ok(eventFired, 'Debe emitir evento node:online');

    // Comprobar persistencia en disco
    assert.ok(fs.existsSync(testStoragePath), 'Archivo JSON debe existir en disco');
    const raw = fs.readFileSync(testStoragePath, 'utf8');
    const saved = JSON.parse(raw);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, 'node-fase1-01');
  });

  test('Debe actualizar telemetría dinámica en vivo', () => {
    store.registerOrUpdate({
      agent_id: 'node-fase1-02',
      hostname: 'PC-02',
      primary_mac: '00:50:56:C0:00:BB'
    });

    let telemetryEventReceived = false;
    store.on('telemetry:received', (data) => {
      if (data.agentId === 'node-fase1-02') telemetryEventReceived = true;
    });

    const updated = store.updateTelemetry('node-fase1-02', {
      memory: { total_mb: 8192, free_mb: 2048, used_mb: 6144, usage_percent: 75 },
      uptime_sec: 3600,
      uwf: { overlay_used_mb: 120, filter_enabled: true }
    });

    assert.equal(updated.memory.usage_percent, 75);
    assert.equal(updated.uptime_sec, 3600);
    assert.equal(updated.uwf.overlay_used_mb, 120);
    assert.ok(telemetryEventReceived, 'Debe emitir telemetry:received');
  });

  test('Debe detectar estaciones inactivas y marcarlas OFFLINE (Liveness Monitor)', async () => {
    const node = store.registerOrUpdate({
      agent_id: 'node-fase1-03',
      hostname: 'PC-INACTIVA',
      primary_mac: '00:50:56:C0:00:CC'
    });
    assert.equal(node.status, 'ONLINE');

    let offlineEmitted = false;
    store.on('node:offline', (n) => {
      if (n.id === 'node-fase1-03') offlineEmitted = true;
    });

    // Simular paso del tiempo: modificar last_heartbeat_at hacia atrás
    node.last_heartbeat_at = Date.now() - 500; // Supera los 300ms de umbral
    store.checkLiveness();

    assert.equal(store.getNode('node-fase1-03').status, 'OFFLINE');
    assert.ok(offlineEmitted, 'Debe emitir node:offline cuando la estación deja de responder');
  });
});
