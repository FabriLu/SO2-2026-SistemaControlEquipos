import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';

import { NodeStore } from './nodes/store.js';
import { WebSocketHub } from './websocket/hub.js';
import { createApiRouter } from './api/routes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 8080;
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
const server = http.createServer(app);

// Middlewares estándar
app.use(cors());
app.use(express.json());

// Servir panel web estático con codificación UTF-8 para scripts
const publicDir = path.resolve(__dirname, '..', 'public');

// Endpoints dinámicos para scripts PowerShell que auto-inyectan la IP real del servidor
app.get(['/install.ps1', '/agent.ps1', '/uninstall.ps1'], (req, res) => {
  const host = req.headers.host || `localhost:${PORT}`;
  const scriptName = req.path.replace(/^\//, '');
  const filePath = path.join(publicDir, scriptName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send('# Script no encontrado');
  }
  let content = fs.readFileSync(filePath, 'utf8');
  // Reemplazar dinámicamente cualquier IP o host previo con la IP/puerto exacto de la petición
  content = content.replace(/ws:\/\/[\w.-]+:\d+\/ws\/agent/g, `ws://${host}/ws/agent`);
  content = content.replace(/http:\/\/[\w.-]+:\d+/g, `http://${host}`);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(content);
});

app.use((req, res, next) => {
  if (req.path.endsWith('.ps1')) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  }
  next();
});
app.use(express.static(publicDir));

// Inicializar almacenamiento y Hub WebSocket
const nodeStore = new NodeStore({
  storagePath: path.resolve(__dirname, '..', 'data', 'nodes.json')
});

const wsHub = new WebSocketHub(server, nodeStore, {
  authToken: process.env.AUTH_TOKEN || 'secret-token-demo'
});

// Montar API REST
app.use('/api', createApiRouter(nodeStore, wsHub));

// Fallback para SPA en el frontend
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
    return next();
  }
  res.sendFile(path.join(publicDir, 'index.html'));
});

server.listen(PORT, HOST, () => {
  const ifaces = os.networkInterfaces();
  const lanIps = [];
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        lanIps.push(`${net.address} (${name})`);
      }
    }
  }

  console.log(`
╔═══════════════════════════════════════════════════════════════════╗
║     SERVIDOR CENTRAL DE GESTIÓN Y CONGELAMIENTO (UWF & WoL)      ║
║                  Sistemas Operativos - Fase 2                     ║
╚═══════════════════════════════════════════════════════════════════╝
  ▶ Panel Web de Administración: http://localhost:${PORT}
  ▶ IPs en Red Local detectadas:
${lanIps.map(ip => `     • http://${ip.split(' ')[0]}:${PORT}  [${ip.split(' ')[1] || ''}]`).join('\n')}
  ▶ Endpoint WebSocket Agentes:  ws://localhost:${PORT}/ws/agent
  ▶ Endpoint WebSocket Admins:   ws://localhost:${PORT}/ws/admin
  ▶ API REST de Gestión:         http://localhost:${PORT}/api/nodes
  ▶ Comando de Instalación para Clientes / VMs:
     irm http://${lanIps[0] ? lanIps[0].split(' ')[0] : 'localhost'}:${PORT}/install.ps1 | iex
`);
});

// Manejo de apagado ordenado
const shutdown = () => {
  console.log('\n[Server] Apagando servidor central ordenadamente...');
  wsHub.close();
  nodeStore.close();
  server.close(() => {
    console.log('[Server] Servidor detenido.');
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
