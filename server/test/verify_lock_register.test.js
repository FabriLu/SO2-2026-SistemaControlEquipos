import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { NodeStore } from '../src/nodes/store.js';
import { WebSocketHub } from '../src/websocket/hub.js';
import { createApiRouter } from '../src/api/routes.js';
import { WebSocket } from 'ws';

describe('Registro de Estación, Verificación, Bloqueo/Desbloqueo y Estados', () => {
  let app;
  let server;
  let port;
  let nodeStore;
  let wsHub;
  const testDbPath = path.resolve('data', 'test_verify_lock_register.json');

  before(async () => {
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    nodeStore = new NodeStore({ storagePath: testDbPath });
    app = express();
    app.use(express.json());
    server = http.createServer(app);
    wsHub = new WebSocketHub(server, nodeStore, { authToken: 'test-token' });
    app.use('/api', createApiRouter(nodeStore, wsHub));

    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        resolve();
      });
    });
  });

  after(async () => {
    wsHub.close();
    nodeStore.close();
    await new Promise((resolve) => server.close(resolve));
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  });

  test('POST /api/nodes registra una estación manualmente y normaliza la MAC', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hostname: 'LAB-PC-99',
        primary_mac: '00-50-56-c0-00-99',
        ips: ['192.168.1.199']
      })
    });
    const json = await res.json();
    assert.equal(res.status, 201);
    assert.equal(json.success, true);
    assert.equal(json.data.hostname, 'LAB-PC-99');
    assert.equal(json.data.primary_mac, '00:50:56:C0:00:99');
    assert.deepEqual(json.data.ips, ['192.168.1.199']);
  });

  test('POST /api/nodes rechaza petición sin primary_mac', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostname: 'SIN-MAC' })
    });
    const json = await res.json();
    assert.equal(res.status, 400);
    assert.equal(json.success, false);
  });

  test('POST /api/nodes/:id/verify en nodo offline retorna diagnóstico parcial/atención con 6 parámetros', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/nodes/node-lab-pc-99/verify`, {
      method: 'POST'
    });
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.success, true);
    assert.equal(json.checks.length, 6);
    assert.equal(json.ready_for_management, false);
    const wolCheck = json.checks.find(c => c.id === 'wol');
    assert.equal(wolCheck.status, 'PASS');
  });

  test('Ciclo completo con agente conectado: VERIFY, LOCK, UNLOCK, SUSPEND y STATS', async () => {
    const agentWs = new WebSocket(`ws://127.0.0.1:${port}/ws/agent`, {
      headers: { 'x-agent-id': 'node-verify-live-01' }
    });

    await new Promise((resolve) => agentWs.once('open', resolve));

    agentWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'COMMAND') {
        const { command_id, action } = msg.payload;
        let output = `ACK ${action}`;
        if (action === 'VERIFY') {
          output = {
            hostname: 'LIVE-VERIFY-PC',
            mac: 'AA:BB:CC:DD:EE:01',
            ip: '192.168.1.180',
            total_ram_mb: 8192,
            free_ram_mb: 4096,
            service_pid: 4321
          };
        }
        agentWs.send(JSON.stringify({
          type: 'COMMAND_ACK',
          agent_id: 'node-verify-live-01',
          timestamp: new Date().toISOString(),
          payload: {
            command_id,
            action,
            success: true,
            output
          }
        }));
      }
    });

    // Handshake
    agentWs.send(JSON.stringify({
      type: 'HANDSHAKE',
      agent_id: 'node-verify-live-01',
      timestamp: new Date().toISOString(),
      payload: {
        agent_id: 'node-verify-live-01',
        hostname: 'LIVE-VERIFY-PC',
        primary_mac: 'AA:BB:CC:DD:EE:01',
        ips: ['192.168.1.180'],
        uwf: { available: true, filter_enabled: true, protected_volume: 'C:', overlay_used_mb: 12 },
        memory: { total_mb: 8192, free_mb: 4096, used_mb: 4096, usage_percent: 50 }
      }
    }));

    await new Promise((r) => setTimeout(r, 80));

    // VERIFY
    const verifyRes = await fetch(`http://127.0.0.1:${port}/api/nodes/node-verify-live-01/verify`, { method: 'POST' });
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.success, true);
    assert.equal(verifyJson.score, 100);
    assert.equal(verifyJson.ready_for_management, true);
    assert.equal(verifyJson.agent_report.service_pid, 4321);

    // LOCK -> BLOQUEADO
    const lockRes = await fetch(`http://127.0.0.1:${port}/api/nodes/node-verify-live-01/lock`, { method: 'POST' });
    const lockJson = await lockRes.json();
    assert.equal(lockJson.success, true);
    assert.equal(nodeStore.getNode('node-verify-live-01').status, 'BLOQUEADO');
    assert.equal(nodeStore.getNode('node-verify-live-01').is_locked, true);

    let statsRes = await fetch(`http://127.0.0.1:${port}/api/stats`);
    let statsJson = await statsRes.json();
    assert.equal(statsJson.data.locked, 1);

    // UNLOCK -> ONLINE
    const unlockRes = await fetch(`http://127.0.0.1:${port}/api/nodes/node-verify-live-01/unlock`, { method: 'POST' });
    const unlockJson = await unlockRes.json();
    assert.equal(unlockJson.success, true);
    assert.equal(nodeStore.getNode('node-verify-live-01').status, 'ONLINE');
    assert.equal(nodeStore.getNode('node-verify-live-01').is_locked, false);

    // SUSPEND -> SUSPENDIDO
    const suspRes = await fetch(`http://127.0.0.1:${port}/api/nodes/node-verify-live-01/suspend`, { method: 'POST' });
    const suspJson = await suspRes.json();
    assert.equal(suspJson.success, true);
    assert.equal(nodeStore.getNode('node-verify-live-01').status, 'SUSPENDIDO');

    statsRes = await fetch(`http://127.0.0.1:${port}/api/stats`);
    statsJson = await statsRes.json();
    assert.equal(statsJson.data.suspended, 1);

    agentWs.close();
  });

  test('GET /api/nodes/:id/screen hace fallback a SVG si el agente envía texto en output y propaga action en COMMAND_ACK', async () => {
    const agentWs = new WebSocket(`ws://127.0.0.1:${port}/ws/agent`, {
      headers: { 'x-agent-id': 'node-screen-fallback-01' }
    });
    await new Promise((resolve) => agentWs.once('open', resolve));

    let ackEvent = null;
    nodeStore.once('command:ack', (evt) => {
      ackEvent = evt;
    });

    agentWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'COMMAND') {
        agentWs.send(JSON.stringify({
          type: 'COMMAND_ACK',
          agent_id: 'node-screen-fallback-01',
          timestamp: new Date().toISOString(),
          payload: {
            command_id: msg.payload.command_id,
            success: true,
            output: 'Captura de pantalla real generada exitosamente.',
            screenshot: null
          }
        }));
      }
    });

    agentWs.send(JSON.stringify({
      type: 'HANDSHAKE',
      agent_id: 'node-screen-fallback-01',
      timestamp: new Date().toISOString(),
      payload: {
        agent_id: 'node-screen-fallback-01',
        hostname: 'FALLBACK-PC',
        primary_mac: 'AA:BB:CC:DD:EE:02',
        ips: ['192.168.100.200']
      }
    }));

    await new Promise((r) => setTimeout(r, 60));

    const screenRes = await fetch(`http://127.0.0.1:${port}/api/nodes/node-screen-fallback-01/screen?fresh=true`);
    const screenJson = await screenRes.json();
    assert.equal(screenRes.status, 200);
    assert.equal(screenJson.success, true);
    assert.ok(screenJson.image.startsWith('data:image/svg+xml'), 'Debe caer en fallback SVG válido y nunca devolver texto plano');
    assert.equal(ackEvent?.action, 'SCREENSHOT', 'WebSocketHub debe propagar action aunque el agente la omita');

    agentWs.close();
  });

  test('Integridad UI: todos los document.getElementById en app.js existen en index.html y no hay textos de mantenimiento', () => {
    const publicDir = path.resolve('public');
    const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');

    const getByIdMatches = [...appJs.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)];
    assert.ok(getByIdMatches.length > 10, 'Debe encontrar referencias DOM en app.js');

    for (const match of getByIdMatches) {
      const id = match[1];
      const inHtmlOrTemplate = html.includes(`id="${id}"`) || appJs.includes(`id="${id}"`);
      assert.ok(inHtmlOrTemplate, `El ID '${id}' referenciado en app.js debe existir en index.html o en una plantilla de app.js`);
    }

    assert.equal(/mantenimiento/i.test(html), false, 'index.html no debe contener referencias a mantenimiento');
    assert.equal(/mantenimiento/i.test(appJs), false, 'app.js no debe contener referencias a mantenimiento');
  });
});
