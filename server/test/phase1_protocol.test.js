import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MessageTypes, createEnvelope } from '../src/websocket/protocol.js';

describe('Fase 1: Protocolo de Comunicación (Envelopes)', () => {
  test('Debe definir todos los tipos requeridos de mensajes', () => {
    assert.equal(MessageTypes.HANDSHAKE, 'HANDSHAKE');
    assert.equal(MessageTypes.HEARTBEAT, 'HEARTBEAT');
    assert.equal(MessageTypes.TELEMETRY, 'TELEMETRY');
    assert.equal(MessageTypes.COMMAND, 'COMMAND');
    assert.equal(MessageTypes.COMMAND_ACK, 'COMMAND_ACK');
    assert.equal(MessageTypes.ERROR, 'ERROR');
  });

  test('Debe construir un envelope válido con timestamp ISO y payload', () => {
    const agentId = 'node-test-01';
    const payload = {
      hostname: 'PC-LAB-TEST',
      os: 'Windows 11',
      memory: { total_mb: 8192, free_mb: 4096 }
    };

    const envelopeStr = createEnvelope(MessageTypes.HANDSHAKE, agentId, payload);
    const parsed = JSON.parse(envelopeStr);

    assert.equal(parsed.type, 'HANDSHAKE');
    assert.equal(parsed.agent_id, 'node-test-01');
    assert.ok(parsed.timestamp, 'Debe incluir timestamp');
    assert.ok(!isNaN(Date.parse(parsed.timestamp)), 'Timestamp debe ser una fecha ISO válida');
    assert.deepEqual(parsed.payload, payload);
  });

  test('Debe soportar payloads de comandos con command_id único', () => {
    const cmdPayload = {
      command_id: 'cmd-12345',
      action: 'REBOOT',
      params: { delaySec: '5' }
    };

    const envelopeStr = createEnvelope(MessageTypes.COMMAND, 'target-node', cmdPayload);
    const parsed = JSON.parse(envelopeStr);

    assert.equal(parsed.type, 'COMMAND');
    assert.equal(parsed.payload.action, 'REBOOT');
    assert.equal(parsed.payload.command_id, 'cmd-12345');
    assert.equal(parsed.payload.params.delaySec, '5');
  });
});
