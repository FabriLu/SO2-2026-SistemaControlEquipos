import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { generateDesktopPreview } from '../src/screen/generator.js';
import { NodeStore } from '../src/nodes/store.js';
import { createApiRouter } from '../src/api/routes.js';

describe('Función de Ver Escritorio Remoto (Screen Viewer)', () => {

  describe('Generador de Pantallas Vectoriales (generator.js)', () => {
    test('Debe generar un data URI válido en formato SVG con la resolución 16:9', () => {
      const station = {
        hostname: 'LAB-PC-TEST',
        ip: '192.168.10.150',
        primary_mac: '00:50:56:C0:00:88',
        os: 'Windows 11 Enterprise (23H2)',
        uwf: { filter_enabled: true, overlay_used_mb: 50 },
        memory: { total_mb: 8192, used_mb: 4096, usage_percent: 50 }
      };

      const dataUri = generateDesktopPreview(station);
      assert.ok(dataUri.startsWith('data:image/svg+xml;charset=utf-8,'), 'Debe ser un data URI SVG');

      const decoded = decodeURIComponent(dataUri.replace('data:image/svg+xml;charset=utf-8,', ''));
      assert.ok(decoded.includes('<svg'), 'Debe contener etiqueta svg');
      assert.ok(decoded.includes('viewBox="0 0 960 540"'), 'Debe ser resolución estándar 16:9 (960x540)');
      assert.ok(decoded.includes('LAB-PC-TEST'), 'Debe incluir el hostname');
      assert.ok(decoded.includes('192.168.10.150'), 'Debe incluir la IP');
      assert.ok(decoded.includes('CONGELADO'), 'Debe reflejar estado congelado');
    });

    test('Debe reflejar el estado DESCONGELADO si UWF está deshabilitado', () => {
      const station = {
        hostname: 'FASE1-LAB-02',
        ip: '192.168.10.22',
        uwf: { filter_enabled: false, overlay_used_mb: 0 }
      };

      const dataUri = generateDesktopPreview(station);
      const decoded = decodeURIComponent(dataUri.replace('data:image/svg+xml;charset=utf-8,', ''));
      assert.ok(decoded.includes('DESCONGELADO'), 'Debe reflejar estado descongelado');
    });

    test('Debe reflejar overlay de BLOQUEADO si la estación está bloqueada', () => {
      const station = {
        hostname: 'FASE1-LAB-LOCKED',
        ip: '192.168.10.50',
        status: 'BLOQUEADO',
        is_locked: true
      };

      const dataUri = generateDesktopPreview(station);
      const decoded = decodeURIComponent(dataUri.replace('data:image/svg+xml;charset=utf-8,', ''));
      assert.ok(decoded.includes('PANTALLA BLOQUEADA'), 'Debe incluir texto de pantalla bloqueada');
    });

    test('Debe reflejar overlay de SUSPENDIDO si la estación está suspendida', () => {
      const station = {
        hostname: 'FASE1-LAB-SLEEP',
        ip: '192.168.10.60',
        status: 'SUSPENDIDO'
      };

      const dataUri = generateDesktopPreview(station);
      const decoded = decodeURIComponent(dataUri.replace('data:image/svg+xml;charset=utf-8,', ''));
      assert.ok(decoded.includes('MODO SUSPENSIÓN'), 'Debe incluir texto de modo suspensión');
    });
  });

  describe('NodeStore y Persistencia en Memoria de Pantallas', () => {
    let nodeStore;
    const testScreenDb1 = path.resolve('data', 'test_screen_store_1.json');

    before(() => {
      if (fs.existsSync(testScreenDb1)) fs.unlinkSync(testScreenDb1);
      nodeStore = new NodeStore({ storagePath: testScreenDb1 });
      nodeStore.registerManualNode({
        id: 'screen-test-pc-01',
        hostname: 'SCREEN-PC-01',
        primary_mac: '00:50:56:C0:00:77',
        ips: ['192.168.10.77']
      });
    });

    after(() => {
      if (nodeStore) nodeStore.close();
      if (fs.existsSync(testScreenDb1)) fs.unlinkSync(testScreenDb1);
    });

    test('updateScreenshot debe registrar la captura y emitir evento node:screenshot', (t, done) => {
      const fakeImage = 'data:image/jpeg;base64,mockimagedata123';

      nodeStore.once('node:screenshot', (evt) => {
        assert.equal(evt.agentId, 'screen-test-pc-01');
        assert.equal(evt.screenshot, fakeImage);
        assert.ok(evt.timestamp);

        const node = nodeStore.getNode('screen-test-pc-01');
        assert.equal(node.last_screenshot, fakeImage);
        done();
      });

      nodeStore.updateScreenshot('screen-test-pc-01', fakeImage);
    });

    test('recordCommandAck con action SCREENSHOT debe actualizar la captura en el nodo', () => {
      const ackImage = 'data:image/jpeg;base64,ackcapturedimage';
      nodeStore.recordCommandAck({
        command_id: 'cmd-screen-01',
        agent_id: 'screen-test-pc-01',
        action: 'SCREENSHOT',
        success: true,
        output: ackImage,
        screenshot: ackImage
      });

      const node = nodeStore.getNode('screen-test-pc-01');
      assert.equal(node.last_screenshot, ackImage);
    });
  });

  describe('Endpoint REST /api/nodes/:id/screen', () => {
    let app;
    let server;
    let serverUrl;
    let nodeStore;
    const testScreenDb2 = path.resolve('data', 'test_screen_store_2.json');

    before(async () => {
      if (fs.existsSync(testScreenDb2)) fs.unlinkSync(testScreenDb2);
      nodeStore = new NodeStore({ storagePath: testScreenDb2 });
      nodeStore.registerManualNode({
        id: 'api-screen-node-01',
        hostname: 'API-SCREEN-PC',
        primary_mac: '00:50:56:C0:00:99',
        ips: ['192.168.10.99']
      });

      const mockWsHub = {
        isAgentConnected: () => false,
        sendCommand: async () => ({ success: true, output: 'data:image/svg+xml,...' })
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
      if (nodeStore) nodeStore.close();
      if (fs.existsSync(testScreenDb2)) fs.unlinkSync(testScreenDb2);
      if (server) {
        await new Promise((resolve) => server.close(resolve));
      }
    });

    test('GET /api/nodes/:id/screen debe retornar una captura o fallback válido', async () => {
      const res = await fetch(`${serverUrl}/api/nodes/api-screen-node-01/screen`);
      const json = await res.json();

      assert.equal(res.status, 200);
      assert.equal(json.success, true);
      assert.ok(json.image, 'Debe retornar campo image');
      assert.ok(json.image.startsWith('data:image/'), 'Debe ser un data URI de imagen');
    });

    test('GET /api/nodes/:id/screen para un nodo inexistente debe responder 404', async () => {
      const res = await fetch(`${serverUrl}/api/nodes/non-existent-pc/screen`);
      assert.equal(res.status, 404);
      const json = await res.json();
      assert.equal(json.success, false);
    });

    test('POST /api/nodes/:id/screenshot debe responder con la captura del escritorio', async () => {
      const res = await fetch(`${serverUrl}/api/nodes/api-screen-node-01/screenshot`, {
        method: 'POST'
      });
      const json = await res.json();

      assert.equal(res.status, 200);
      assert.equal(json.success, true);
      assert.ok(json.image);
    });
  });

});
