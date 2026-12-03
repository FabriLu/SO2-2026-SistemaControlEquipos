import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import {
  parseMacAddress,
  normalizeMac,
  createMagicPacket,
  sendWakeOnLan
} from '../src/wol/wol.js';
import { createApiRouter } from '../src/api/routes.js';
import { NodeStore } from '../src/nodes/store.js';

describe('Fase 2: Módulo Wake-on-LAN (WoL) y Gestión de Redes', () => {

  // -------------------------------------------------------------
  // 1. Normalización y Validación de Direcciones MAC
  // -------------------------------------------------------------
  describe('test_mac_normalization', () => {
    const expectedBytes = Buffer.from([0x00, 0x50, 0x56, 0xC0, 0x00, 0x08]);
    const expectedCanonical = '00:50:56:C0:00:08';

    test('Debe parsear y normalizar formato estándar con dos puntos (00:50:56:C0:00:08)', () => {
      const parsed = parseMacAddress('00:50:56:C0:00:08');
      assert.deepEqual(parsed, expectedBytes);
      assert.equal(normalizeMac('00:50:56:C0:00:08'), expectedCanonical);
    });

    test('Debe parsear y normalizar formato con guiones (00-50-56-C0-00-08)', () => {
      const parsed = parseMacAddress('00-50-56-C0-00-08');
      assert.deepEqual(parsed, expectedBytes);
      assert.equal(normalizeMac('00-50-56-C0-00-08'), expectedCanonical);
    });

    test('Debe parsear y normalizar formato continuo plano (005056C00008)', () => {
      const parsed = parseMacAddress('005056C00008');
      assert.deepEqual(parsed, expectedBytes);
      assert.equal(normalizeMac('005056C00008'), expectedCanonical);
    });

    test('Debe parsear y normalizar formato Cisco con puntos (0050.56C0.0008)', () => {
      const parsed = parseMacAddress('0050.56C0.0008');
      assert.deepEqual(parsed, expectedBytes);
      assert.equal(normalizeMac('0050.56C0.0008'), expectedCanonical);
    });

    test('Debe ser tolerante a minúsculas y espacios circundantes', () => {
      const parsed = parseMacAddress('  00:50:56:c0:00:08  ');
      assert.deepEqual(parsed, expectedBytes);
      assert.equal(normalizeMac('  00:50:56:c0:00:08  '), expectedCanonical);
    });
  });

  // -------------------------------------------------------------
  // 2. Manejo de Errores ante MACs Inválidas
  // -------------------------------------------------------------
  describe('test_invalid_mac_handling', () => {
    test('Debe rechazar caracteres no hexadecimales (ej. 00:ZZ:12:34:56:78)', () => {
      assert.throws(
        () => parseMacAddress('00:ZZ:12:34:56:78'),
        /caracteres hexadecimales inválidos|exactamente 12/
      );
    });

    test('Debe rechazar MAC con longitud insuficiente (ej. 00:11:22:33:44)', () => {
      assert.throws(
        () => parseMacAddress('00:11:22:33:44'),
        /exactamente 12 dígitos hexadecimales/
      );
    });

    test('Debe rechazar MAC con longitud excesiva (ej. 00:11:22:33:44:55:66)', () => {
      assert.throws(
        () => parseMacAddress('00:11:22:33:44:55:66'),
        /exactamente 12 dígitos hexadecimales/
      );
    });

    test('Debe rechazar valores nulos, vacíos o no-strings', () => {
      assert.throws(() => parseMacAddress(''), /Dirección MAC inválida/);
      assert.throws(() => parseMacAddress(null), /Dirección MAC inválida/);
      assert.throws(() => parseMacAddress(undefined), /Dirección MAC inválida/);
      assert.throws(() => parseMacAddress(123456789), /Dirección MAC inválida/);
    });
  });

  // -------------------------------------------------------------
  // 3. Estructura Exacta del Magic Packet (102 Bytes)
  // -------------------------------------------------------------
  describe('test_magic_packet_structure', () => {
    const testMac = '00:50:56:C0:00:08';
    const macBytes = Buffer.from([0x00, 0x50, 0x56, 0xC0, 0x00, 0x08]);

    test('El tamaño total del Magic Packet debe ser exactamente 102 bytes', () => {
      const packet = createMagicPacket(testMac);
      assert.equal(packet.length, 102, 'Magic Packet debe medir exactamente 102 bytes');
    });

    test('Los primeros 6 bytes deben ser estrictamente 0xFF', () => {
      const packet = createMagicPacket(testMac);
      for (let i = 0; i < 6; i++) {
        assert.equal(
          packet[i],
          0xFF,
          `El byte en índice ${i} debe ser 0xFF (255), obtenido: ${packet[i]}`
        );
      }
    });

    test('Los siguientes 96 bytes deben contener exactamente 16 repeticiones de la MAC de 6 bytes', () => {
      const packet = createMagicPacket(testMac);

      for (let rep = 0; rep < 16; rep++) {
        const offset = 6 + rep * 6;
        const slice = packet.subarray(offset, offset + 6);
        assert.deepEqual(
          slice,
          macBytes,
          `La repetición ${rep + 1} en offset ${offset} no coincide con la MAC original`
        );
      }
    });

    test('Debe permitir la creación directa pasando un Buffer de 6 bytes', () => {
      const packetFromBuffer = createMagicPacket(macBytes);
      const packetFromString = createMagicPacket(testMac);
      assert.deepEqual(packetFromBuffer, packetFromString);
    });

    test('Debe lanzar error si se pasa un Buffer con longitud distinta a 6 bytes', () => {
      assert.throws(
        () => createMagicPacket(Buffer.alloc(8)),
        /debe ser de exactamente 6 bytes/
      );
    });
  });

  // -------------------------------------------------------------
  // 4. Transmisión Real por Sockets UDP (Loopback Test)
  // -------------------------------------------------------------
  describe('test_udp_socket_transmission', () => {
    let receiverSocket;
    let receiverPort;

    before(async () => {
      // Iniciar un socket UDP de escucha en loopback (127.0.0.1) en un puerto dinámico
      receiverSocket = dgram.createSocket('udp4');
      await new Promise((resolve) => {
        receiverSocket.bind(0, '127.0.0.1', () => {
          receiverPort = receiverSocket.address().port;
          resolve();
        });
      });
    });

    after(async () => {
      if (receiverSocket) {
        await new Promise((resolve) => receiverSocket.close(resolve));
      }
    });

    test('Debe transmitir ráfagas de paquetes mágicos íntegros de 102 bytes por socket UDP', async () => {
      const targetMac = '00:50:56:C0:00:08';
      const expectedPacket = createMagicPacket(targetMac);
      const packetsReceived = [];

      const onMessage = (msg) => {
        packetsReceived.push(msg);
      };

      receiverSocket.on('message', onMessage);

      // Enviar WoL vía loopback con ráfaga de 3 paquetes
      const result = await sendWakeOnLan(targetMac, {
        broadcastAddress: '127.0.0.1',
        port: receiverPort,
        repeat: 3,
        intervalMs: 30
      });

      // Esperar brevemente a que todos los paquetes lleguen al listener
      await new Promise((r) => setTimeout(r, 150));
      receiverSocket.off('message', onMessage);

      assert.equal(result.success, true);
      assert.equal(result.packetsSent, 3);
      assert.equal(result.packetSizeBytes, 102);
      assert.equal(result.mac, targetMac);

      assert.ok(
        packetsReceived.length >= 3,
        `Se esperaban al menos 3 paquetes, se recibieron ${packetsReceived.length}`
      );

      for (let i = 0; i < packetsReceived.length; i++) {
        const received = packetsReceived[i];
        assert.equal(received.length, 102, `El paquete ${i + 1} no mide 102 bytes`);
        assert.deepEqual(received, expectedPacket, `El payload del paquete ${i + 1} no coincide con el Magic Packet`);
      }
    });
  });

  // -------------------------------------------------------------
  // 5. Verificación de Endpoint REST /api/wol
  // -------------------------------------------------------------
  describe('test_api_wol_endpoint', () => {
    let app;
    let server;
    let serverUrl;
    let nodeStore;
    const testWolDb = path.resolve('data', 'test_wol_api_nodes.json');

    before(async () => {
      if (fs.existsSync(testWolDb)) fs.unlinkSync(testWolDb);
      nodeStore = new NodeStore({ storagePath: testWolDb });
      nodeStore.registerManualNode({
        id: 'vm-test-pc-01',
        hostname: 'VM-WIN11-TEST',
        primary_mac: '00:50:56:C0:00:08',
        ips: ['192.168.10.50']
      });

      const mockWsHub = {
        isAgentConnected: () => false,
        sendCommand: async () => ({ success: true })
      };

      app = express();
      app.use(express.json());
      app.use('/api', createApiRouter(nodeStore, mockWsHub));

      await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          serverUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    after(async () => {
      if (nodeStore) {
        nodeStore.close();
      }
      if (fs.existsSync(testWolDb)) {
        fs.unlinkSync(testWolDb);
      }
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    test('POST /api/wol con MAC explícita debe retornar éxito 200 y detalles', async () => {
      const response = await fetch(`${serverUrl}/api/wol`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mac: '00:50:56:C0:00:08',
          broadcast: '127.0.0.1',
          port: 9
        })
      });

      const json = await response.json();
      assert.equal(response.status, 200);
      assert.equal(json.success, true);
      assert.equal(json.data.mac, '00:50:56:C0:00:08');
      assert.equal(json.data.packetSizeBytes, 102);
    });

    test('POST /api/wol resolviendo por nodeId debe usar la MAC registrada del nodo', async () => {
      const response = await fetch(`${serverUrl}/api/wol`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'vm-test-pc-01',
          broadcast: '127.0.0.1',
          port: 9
        })
      });

      const json = await response.json();
      assert.equal(response.status, 200);
      assert.equal(json.success, true);
      assert.equal(json.data.mac, '00:50:56:C0:00:08');
    });

    test('POST /api/wol con MAC inválida debe retornar 400 Bad Request', async () => {
      const response = await fetch(`${serverUrl}/api/wol`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mac: '00:ZZ:12:34:56:78'
        })
      });

      const json = await response.json();
      assert.equal(response.status, 400);
      assert.equal(json.success, false);
      assert.ok(json.error.includes('caracteres hexadecimales inválidos') || json.error.includes('inválid'));
    });

    test('POST /api/wol sin mac ni nodeId debe retornar 400 Bad Request', async () => {
      const response = await fetch(`${serverUrl}/api/wol`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });

      const json = await response.json();
      assert.equal(response.status, 400);
      assert.equal(json.success, false);
      assert.ok(json.error.includes('Debe especificar mac'));
    });
  });

});
