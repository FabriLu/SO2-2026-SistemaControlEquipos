import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import path from 'node:path';
import fs from 'node:fs';

import { NodeStore } from '../src/nodes/store.js';
import { WebSocketHub } from '../src/websocket/hub.js';
import { MessageTypes, createEnvelope } from '../src/websocket/protocol.js';

describe('Fase 1: Prueba de Integración WebSocket (Handshake, Telemetría y Despacho con ACK)', () => {
  let server;
  let wsHub;
  let nodeStore;
  let serverPort;
  const testDb = path.resolve('data', 'test_e2e_nodes.json');

  before((_, done) => {
    if (fs.existsSync(testDb)) fs.unlinkSync(testDb);

    server = http.createServer();
    nodeStore = new NodeStore({ storagePath: testDb });
    wsHub = new WebSocketHub(server, nodeStore);

    server.listen(0, '127.0.0.1', () => {
      serverPort = server.address().port;
      done();
    });
  });

  after((_, done) => {
    wsHub.close();
    nodeStore.close();
    server.close(() => {
      if (fs.existsSync(testDb)) fs.unlinkSync(testDb);
      done();
    });
  });

  test('Debe completar el ciclo de vida Handshake -> Telemetría -> Despacho de Comando -> Retorno de ACK', async () => {
    const agentId = 'agent-test-e2e-01';
    const wsUrl = `ws://127.0.0.1:${serverPort}/ws/agent`;

    const client = new WebSocket(wsUrl, {
      headers: {
        'X-Agent-ID': agentId,
        'Authorization': 'Bearer secret-token-demo'
      }
    });

    await new Promise((resolve) => client.on('open', resolve));

    // 1. Enviar Handshake Inicial
    const handshake = {
      agent_id: agentId,
      hostname: 'E2E-WINDOWS-CLIENT',
      primary_mac: '00:50:56:EA:00:01',
      ips: ['10.0.0.15'],
      os: 'Windows 11 Enterprise',
      arch: 'amd64',
      memory: { total_mb: 8192, free_mb: 4096, used_mb: 4096, usage_percent: 50 },
      uwf: {
        available: true,
        filter_enabled: false,
        next_session_state: false,
        overlay_used_mb: 20,
        overlay_max_mb: 2048,
        volume_protected: true,
        protected_volume: 'C:',
        file_exclusions: []
      }
    };

    client.send(createEnvelope(MessageTypes.HANDSHAKE, agentId, handshake));

    // Esperar a que el hub registre la conexión activa
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(wsHub.isAgentConnected(agentId), true, 'El agente debe figurar como conectado');

    const registeredNode = nodeStore.getNode(agentId);
    assert.ok(registeredNode, 'El nodo debe estar registrado en el almacén');
    assert.equal(registeredNode.hostname, 'E2E-WINDOWS-CLIENT');
    assert.equal(registeredNode.status, 'ONLINE');

    // 2. Preparar al cliente para responder al comando entrante
    let commandReceived = null;
    client.on('message', (raw) => {
      const env = JSON.parse(raw.toString());
      if (env.type === MessageTypes.COMMAND) {
        commandReceived = env.payload;
        // Simular ejecución y responder ACK
        const ackPayload = {
          command_id: env.payload.command_id,
          action: env.payload.action,
          success: true,
          output: 'Filtro UWF programado para ACTIVARSE (requiere reinicio).',
          needs_restart: true,
          timestamp: new Date().toISOString()
        };
        client.send(createEnvelope(MessageTypes.COMMAND_ACK, agentId, ackPayload));
      }
    });

    // 3. Servidor despacha comando FREEZE hacia el agente
    const ackPromise = wsHub.sendCommand(agentId, 'FREEZE', {}, 3000);
    const ackResult = await ackPromise;

    assert.ok(commandReceived, 'El cliente debió recibir el comando COMMAND');
    assert.equal(commandReceived.action, 'FREEZE');
    assert.equal(ackResult.success, true);
    assert.equal(ackResult.needs_restart, true);
    assert.match(ackResult.output, /UWF programado/);

    client.close();
  });

  test('Debe resolver alias y despachar comando correctamente cuando el ID registrado difiere del ID del agente', async () => {
    // 1. Pre-registrar un nodo con ID "node-host-custom" y MAC "7C:10:C9:85:84:9A"
    nodeStore.registerManualNode({
      id: 'node-host-custom',
      hostname: 'DESKTOP-CUSTOM',
      primary_mac: '7C:10:C9:85:84:9A',
      ips: ['192.168.1.200']
    });

    const agentGeneratedId = 'node-7c10c985849a';
    const wsUrl = `ws://127.0.0.1:${serverPort}/ws/agent`;

    const client = new WebSocket(wsUrl, {
      headers: {
        'X-Agent-ID': agentGeneratedId,
        'Authorization': 'Bearer secret-token-demo'
      }
    });

    await new Promise((resolve) => client.on('open', resolve));

    // Enviar Handshake con el ID generado automáticamente por el agente
    const handshake = {
      agent_id: agentGeneratedId,
      hostname: 'DESKTOP-CUSTOM',
      primary_mac: '7C:10:C9:85:84:9A',
      ips: ['192.168.1.200'],
      os: 'Microsoft Windows 11 Pro',
      arch: 'amd64'
    };
    client.send(createEnvelope(MessageTypes.HANDSHAKE, agentGeneratedId, handshake));

    await new Promise((resolve) => setTimeout(resolve, 150));

    // Ambos identificadores deben figurar como conectados
    assert.equal(wsHub.isAgentConnected('node-host-custom'), true, 'El ID de la tarjeta pre-registrada debe figurar como conectado');
    assert.equal(wsHub.isAgentConnected(agentGeneratedId), true, 'El ID del agente debe figurar como conectado');
    assert.equal(wsHub.isAgentConnected('7C:10:C9:85:84:9A'), true, 'La MAC debe figurar como conectada');

    let receivedAction = null;
    client.on('message', (raw) => {
      const env = JSON.parse(raw.toString());
      if (env.type === MessageTypes.COMMAND) {
        receivedAction = env.payload.action;
        const ackPayload = {
          command_id: env.payload.command_id,
          action: env.payload.action,
          success: true,
          output: 'Reinicio programado exitosamente'
        };
        client.send(createEnvelope(MessageTypes.COMMAND_ACK, agentGeneratedId, ackPayload));
      }
    });

    // Despachar comando usando el ID del frontend 'node-host-custom'
    const ack = await wsHub.sendCommand('node-host-custom', 'REBOOT', {}, 3000);
    assert.equal(receivedAction, 'REBOOT', 'El agente debió recibir el comando REBOOT');
    assert.equal(ack.success, true);
    assert.match(ack.output, /Reinicio/);

    client.close();
  });
});
