import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { identifyVendor, probeHost } from '../src/network/discovery.js';
import { NodeStore } from '../src/nodes/store.js';
import { WebSocketHub } from '../src/websocket/hub.js';
import { createApiRouter } from '../src/api/routes.js';

test('Módulo de Autodetección y Sondeo de Red (Network Discovery)', async (t) => {
  await t.test('identifyVendor debe reconocer fabricantes conocidos por su OUI', () => {
    assert.strictEqual(identifyVendor('00:0C:29:AA:BB:CC'), 'VMware, Inc.');
    assert.strictEqual(identifyVendor('00:50:56:11:22:33'), 'VMware, Inc.');
    assert.strictEqual(identifyVendor('08:00:27:12:34:56'), 'Oracle VirtualBox');
    assert.strictEqual(identifyVendor('00:15:5D:DE:AD:BE'), 'Microsoft Hyper-V');
    assert.strictEqual(identifyVendor('04:8D:38:91:F3:02'), 'Huawei Technologies');
    assert.strictEqual(identifyVendor('00:00:00:00:00:00'), 'Dispositivo de Red Genérico');
  });

  await t.test('probeHost debe validar formato estricto de IPv4', async () => {
    await assert.rejects(
      async () => await probeHost('invalida'),
      /no es una dirección IPv4 válida/
    );

    await assert.rejects(
      async () => await probeHost('999.999.999.999'),
      /no es una dirección IPv4 válida/
    );

    await assert.rejects(
      async () => await probeHost(''),
      /Debe proporcionar una dirección IP válida/
    );
  });

  await t.test('probeHost en loopback 127.0.0.1 debe responder estructura válida', async () => {
    const result = await probeHost('127.0.0.1');
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.ip, '127.0.0.1');
    assert.ok(typeof result.isAlive === 'boolean');
    assert.ok(typeof result.hostname === 'string');
    assert.ok(typeof result.vendor === 'string');
    assert.ok(typeof result.osFamily === 'string');
  });

  await t.test('Endpoints REST de Sondeo y Autoregistro', async (t2) => {
    const app = express();
    app.use(express.json());
    const store = new NodeStore({ storagePath: ':memory:' });
    const dummyServer = http.createServer(app);
    const hub = new WebSocketHub(dummyServer, store);
    app.use('/api', createApiRouter(store, hub));

    const server = await new Promise(res => {
      const s = app.listen(0, '127.0.0.1', () => res(s));
    });
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    await t2.test('POST /api/network/probe debe rechazar peticiones sin IP', async () => {
      const res = await fetch(`${baseUrl}/api/network/probe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      assert.strictEqual(res.status, 400);
      const json = await res.json();
      assert.strictEqual(json.success, false);
    });

    await t2.test('POST /api/network/probe con 127.0.0.1 debe retornar datos sondeados', async () => {
      const res = await fetch(`${baseUrl}/api/network/probe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip: '127.0.0.1' })
      });
      assert.strictEqual(res.status, 200);
      const json = await res.json();
      assert.strictEqual(json.success, true);
      assert.strictEqual(json.data.ip, '127.0.0.1');
    });

    // Cleanup
    hub.close();
    store.close();
    await new Promise(r => server.close(r));
    await new Promise(r => dummyServer.close(r));
  });
});
