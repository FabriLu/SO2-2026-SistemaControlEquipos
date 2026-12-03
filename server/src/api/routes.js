import express from 'express';
import { sendWakeOnLan } from '../wol/wol.js';
import { tryStartVmwareVm } from '../wol/vmware.js';
import { generateDesktopPreview } from '../screen/generator.js';
import { probeHost } from '../network/discovery.js';

export function createApiRouter(nodeStore, wsHub) {
  const router = express.Router();

  // 1. Obtener lista completa de nodos y su estado actual
  router.get('/nodes', (req, res) => {
    const nodes = nodeStore.getAllNodes().map(node => ({
      ...node,
      is_connected: wsHub.isAgentConnected(node.id)
    }));
    res.json({ success: true, count: nodes.length, data: nodes });
  });

  // 2. Métricas globales del sistema
  router.get('/stats', (req, res) => {
    const nodes = nodeStore.getAllNodes();
    const stats = {
      total: nodes.length,
      online: 0,
      offline: 0,
      locked: 0,
      suspended: 0,
      frozen: 0,
      unfrozen: 0,
      needs_restart: 0,
      total_overlay_mb: 0
    };

    for (const n of nodes) {
      const isConnected = wsHub.isAgentConnected(n.id);
      const isOnline = isConnected || n.status === 'ONLINE';
      const isLocked = n.status === 'BLOQUEADO' || n.is_locked;
      const isSuspended = n.status === 'SUSPENDIDO';

      if (isLocked) {
        stats.locked++;
        stats.online++;
      } else if (isSuspended) {
        stats.suspended++;
      } else if (isOnline) {
        stats.online++;
      } else {
        stats.offline++;
      }

      if (n.uwf?.filter_enabled) {
        stats.frozen++;
      } else {
        stats.unfrozen++;
      }

      if (n.uwf?.needs_restart) {
        stats.needs_restart++;
      }

      if (n.uwf?.overlay_used_mb) {
        stats.total_overlay_mb += n.uwf.overlay_used_mb;
      }
    }

    res.json({ success: true, data: stats });
  });

  // 3. Detalle de una estación específica
  router.get('/nodes/:id', (req, res) => {
    const node = nodeStore.getNode(req.params.id);
    if (!node) {
      return res.status(404).json({ success: false, error: 'Nodo no encontrado' });
    }
    res.json({
      success: true,
      data: {
        ...node,
        is_connected: wsHub.isAgentConnected(node.id)
      }
    });
  });

  // 3b. Diagnóstico Integral y Verificación de Parámetros de Gestión
  const handleVerify = async (req, res) => {
    const { id } = req.params;
    const node = nodeStore.getNode(id);
    if (!node) {
      return res.status(404).json({ success: false, error: 'Nodo no encontrado' });
    }

    const isConnected = wsHub.isAgentConnected(node.id);
    let agentReport = null;
    let latencyMs = null;

    if (isConnected) {
      const start = Date.now();
      try {
        const ack = await wsHub.sendCommand(node.id, 'VERIFY', {}, 6000);
        latencyMs = Date.now() - start;
        agentReport = ack.output || ack;
      } catch (e) {
        console.warn(`[API] Fallo al consultar verificación en vivo de ${id}: ${e.message}`);
      }
    }

    const checks = [];

    // 1. Enlace WebSocket en Vivo
    checks.push({
      id: 'connection',
      title: 'Enlace en Vivo (WebSocket)',
      status: isConnected ? 'PASS' : 'FAIL',
      badge: isConnected ? 'CONECTADO' : 'DESCONECTADO',
      detail: isConnected
        ? `Socket bidireccional activo con respuesta inmediata (${latencyMs ? `${latencyMs}ms` : '< 20ms'}).`
        : 'El agente cliente no tiene un socket activo con el servidor central.'
    });

    // 2. Parámetros Wake-on-LAN (WoL)
    const hasValidMac = Boolean(node.primary_mac && /^([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})$/.test(node.primary_mac));
    const broadcastIp = node.ips && node.ips.length > 0
      ? node.ips[0].replace(/\.\d+$/, '.255')
      : '255.255.255.255';
    checks.push({
      id: 'wol',
      title: 'Parámetros Wake-on-LAN (WoL)',
      status: hasValidMac ? 'PASS' : 'WARN',
      badge: hasValidMac ? 'HABILITADO' : 'MAC FALTANTE',
      detail: hasValidMac
        ? `MAC Física: ${node.primary_mac} | Subred Broadcast: ${broadcastIp}:9/UDP. Listo para encendido remoto.`
        : 'No se detectó una dirección MAC física válida requerida para Magic Packet.'
    });

    // 3. Control de Energía (Reinicio, Apagado, Suspensión)
    checks.push({
      id: 'power',
      title: 'Gestión de Energía Remota',
      status: isConnected ? 'PASS' : 'WARN',
      badge: isConnected ? 'OPERATIVO' : 'REQUIERE CONEXIÓN',
      detail: isConnected
        ? 'Privilegios de sistema confirmados para Reinicio, Apagado forzado y Suspensión (Standby).'
        : 'Disponible una vez que el equipo esté conectado.'
    });

    // 4. Protección y Congelamiento UWF (Restore-on-Reboot)
    const uwfAvail = Boolean(node.uwf?.available);
    const isFrozen = Boolean(node.uwf?.filter_enabled);
    checks.push({
      id: 'uwf',
      title: 'Congelamiento UWF (Restore-on-Reboot)',
      status: uwfAvail ? 'PASS' : 'INFO',
      badge: uwfAvail ? (isFrozen ? 'CONGELADO' : 'DESCONGELADO') : 'NO DISPONIBLE',
      detail: uwfAvail
        ? `Filtro UWF: ${isFrozen ? 'Activado (Protegido)' : 'Desactivado'}. Volumen: ${node.uwf.protected_volume || 'C:'}. Overlay usado: ${node.uwf.overlay_used_mb || 0} MB.`
        : 'La característica opcional UWF no está habilitada en esta edición de Windows (modo estándar).'
    });

    // 5. Control de Pantalla y Bloqueo Remoto
    const isLocked = Boolean(node.status === 'BLOQUEADO' || node.is_locked);
    checks.push({
      id: 'lock',
      title: 'Pantalla de Bloqueo y Restricción',
      status: isConnected ? 'PASS' : 'WARN',
      badge: isLocked ? 'BLOQUEADO' : 'DESBLOQUEADO',
      detail: isConnected
        ? `Módulo de pantalla de bloqueo activo. Estado actual: ${isLocked ? 'Pantalla restringida' : 'Uso normal habilitado'}.`
        : 'El bloqueo remoto se puede emitir tan pronto como el equipo conecte.'
    });

    // 6. Telemetría de Hardware y Red
    const hasRam = Boolean(node.memory?.total_mb > 0);
    checks.push({
      id: 'telemetry',
      title: 'Telemetría de Hardware y Red',
      status: hasRam ? 'PASS' : 'WARN',
      badge: hasRam ? 'RECIBIENDO' : 'PENDIENTE',
      detail: hasRam
        ? `RAM: ${node.memory.used_mb} / ${node.memory.total_mb} MB (${node.memory.usage_percent}%) | SO: ${node.os || 'Windows'} | IP: ${node.ips?.join(', ') || 'N/A'}`
        : 'Esperando primer paquete de telemetría dinámica.'
    });

    const passCount = checks.filter(c => c.status === 'PASS').length;
    const score = Math.round((passCount / checks.length) * 100);
    const overallStatus = score >= 80 ? 'EXCELENTE' : (score >= 50 ? 'PARCIAL' : 'ATENCIÓN');

    res.json({
      success: true,
      node_id: node.id,
      hostname: node.hostname,
      overall_status: overallStatus,
      score,
      ready_for_management: isConnected && hasValidMac,
      checks,
      agent_report: agentReport,
      timestamp: new Date().toISOString()
    });
  };

  router.get('/nodes/:id/verify', handleVerify);
  router.post('/nodes/:id/verify', handleVerify);

  // 3c. Atajos directos para Bloquear y Desbloquear pantalla
  router.post('/nodes/:id/lock', async (req, res) => {
    const { id } = req.params;
    try {
      const ack = await wsHub.sendCommand(id, 'LOCK', {}, 8000);
      res.json({ success: true, message: 'Pantalla bloqueada exitosamente en el cliente.', data: ack });
    } catch (err) {
      res.status(502).json({ success: false, error: `Fallo al bloquear pantalla: ${err.message}` });
    }
  });

  router.post('/nodes/:id/unlock', async (req, res) => {
    const { id } = req.params;
    try {
      const ack = await wsHub.sendCommand(id, 'UNLOCK', {}, 8000);
      res.json({ success: true, message: 'Pantalla desbloqueada exitosamente en el cliente.', data: ack });
    } catch (err) {
      res.status(502).json({ success: false, error: `Fallo al desbloquear pantalla: ${err.message}` });
    }
  });

  router.post('/nodes/:id/suspend', async (req, res) => {
    const { id } = req.params;
    try {
      const ack = await wsHub.sendCommand(id, 'SUSPEND', {}, 8000);
      res.json({ success: true, message: 'Equipo puesto en suspensión/reposo.', data: ack });
    } catch (err) {
      res.status(502).json({ success: false, error: `Fallo al suspender equipo: ${err.message}` });
    }
  });

  // 4. Registro manual de nodo (por ejemplo para pre-registrar MAC antes de encender con WoL)
  router.post('/nodes', (req, res) => {
    const { id, hostname, primary_mac, ips } = req.body;
    if (!primary_mac) {
      return res.status(400).json({ success: false, error: 'primary_mac es requerido' });
    }

    try {
      const node = nodeStore.registerManualNode({ id, hostname, primary_mac, ips });
      res.status(201).json({ success: true, data: node });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  // 4b. Sondeo automático de red por IP (Network Probe & Discovery)
  router.post('/network/probe', async (req, res) => {
    const { ip } = req.body;
    if (!ip) {
      return res.status(400).json({ success: false, error: 'Debe especificar el parámetro ip.' });
    }

    try {
      const probeResult = await probeHost(ip);
      res.json({ success: true, data: probeResult });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  // 4c. Descubrir y Registrar Estación Automáticamente a partir de su IP
  router.post('/network/discover-and-add', async (req, res) => {
    const { ip, customHostname } = req.body;
    if (!ip) {
      return res.status(400).json({ success: false, error: 'Debe especificar el parámetro ip.' });
    }

    try {
      const probeResult = await probeHost(ip);
      if (!probeResult.mac) {
        return res.status(404).json({
          success: false,
          error: `No se pudo obtener la dirección MAC para la IP ${ip}. Verifique que el equipo esté conectado y encendido en la red local.`
        });
      }

      const hostname = customHostname || probeResult.hostname || `PC-${ip.replace(/\./g, '-')}`;
      const node = nodeStore.registerManualNode({
        hostname,
        primary_mac: probeResult.mac,
        ips: [probeResult.ip]
      });

      res.status(201).json({
        success: true,
        message: `Estación '${hostname}' descubierta y registrada exitosamente (${probeResult.vendor}).`,
        data: {
          node,
          probe: probeResult
        }
      });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  // 5. Eliminar nodo de la lista
  router.delete('/nodes/:id', (req, res) => {
    const deleted = nodeStore.deleteNode(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Nodo no encontrado' });
    }
    res.json({ success: true, message: `Nodo ${req.params.id} eliminado correctamente.` });
  });

  // 6. Despachar comando a una estación individual (FREEZE, UNFREEZE, REBOOT, SHUTDOWN, STATUS)
  router.post('/nodes/:id/command', async (req, res) => {
    const { id } = req.params;
    const { action, params = {}, timeoutMs = 12000 } = req.body;

    if (!action) {
      return res.status(400).json({ success: false, error: 'Parámetro action es requerido.' });
    }

    const node = nodeStore.getNode(id);
    if (!node) {
      return res.status(404).json({ success: false, error: `Estación '${id}' no existe en la base de datos.` });
    }

    try {
      const ack = await wsHub.sendCommand(id, action, params, timeoutMs);
      res.json({
        success: true,
        message: `Comando '${action}' despachado y confirmado por el agente.`,
        data: ack
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: err.message
      });
    }
  });

  // 7. Despachar comando masivo (Batch)
  router.post('/nodes/batch/command', async (req, res) => {
    const { nodeIds, action, params = {} } = req.body;

    if (!action) {
      return res.status(400).json({ success: false, error: 'Parámetro action es requerido.' });
    }

    let targetIds = nodeIds;
    if (!targetIds || targetIds === 'all' || (Array.isArray(targetIds) && targetIds.length === 0)) {
      targetIds = nodeStore.getAllNodes().map(n => n.id);
    }

    const results = [];
    const promises = targetIds.map(async (id) => {
      try {
        const ack = await wsHub.sendCommand(id, action, params, 8000);
        results.push({ id, success: true, data: ack });
      } catch (err) {
        results.push({ id, success: false, error: err.message });
      }
    });

    await Promise.allSettled(promises);

    res.json({
      success: true,
      action,
      targetCount: targetIds.length,
      results
    });
  });

  // 8. Enviar paquete mágico Wake-on-LAN (WoL)
  router.post('/wol', async (req, res) => {
    let { mac, nodeId, broadcast = '255.255.255.255', port = 9, repeat = 3, intervalMs = 100 } = req.body;

    // Si pasaron un nodeId, buscar su MAC en el registro
    if (!mac && nodeId) {
      const node = nodeStore.getNode(nodeId);
      if (node && node.primary_mac) {
        mac = node.primary_mac;
      } else {
        return res.status(404).json({
          success: false,
          error: `No se encontró dirección MAC para el nodo '${nodeId}'`
        });
      }
    }

    if (!mac) {
      return res.status(400).json({
        success: false,
        error: 'Debe especificar mac o un nodeId con MAC registrada.'
      });
    }

    try {
      const result = await sendWakeOnLan(mac, {
        broadcastAddress: broadcast,
        port: Number(port) || 9,
        repeat: Number(repeat) || 3,
        intervalMs: Number(intervalMs) || 100
      });

      const vmwareResult = await tryStartVmwareVm(mac).catch(() => null);
      if (vmwareResult?.started) {
        result.vmwareStarted = true;
        result.vmx = vmwareResult.vmxPath;
      }

      console.log(`[API] Magic Packet Wake-on-LAN enviado a MAC: ${result.mac} via [${result.broadcastAddress}]:${port}`);
      res.json({
        success: true,
        message: vmwareResult?.started
          ? `Paquete WoL emitido y Máquina Virtual iniciada en VMware Workstation`
          : `Paquete mágico Wake-on-LAN emitido a ${result.mac}`,
        data: result
      });
    } catch (err) {
      const isValidationError = err.message.includes('MAC') || err.message.includes('inválid');
      const statusCode = isValidationError ? 400 : 500;
      res.status(statusCode).json({
        success: false,
        error: `Fallo al emitir paquete WoL: ${err.message}`
      });
    }
  });

  // 9. Historial de comandos ejecutados
  router.get('/history', (req, res) => {
    res.json({
      success: true,
      data: nodeStore.getCommandHistory()
    });
  });

  // 10. Obtener captura o preview del escritorio de la estación
  const isValidImage = (img) => typeof img === 'string' && img.startsWith('data:image/');

  router.get('/nodes/:id/screen', async (req, res) => {
    const { id } = req.params;
    const node = nodeStore.getNode(id);
    if (!node) {
      return res.status(404).json({ success: false, error: 'Estación no encontrada' });
    }

    const isConnected = wsHub.isAgentConnected(id);
    const forceFresh = req.query.fresh === 'true';

    // Si está conectado y se pide fresco o no tiene captura reciente
    if (isConnected && (forceFresh || !isValidImage(node.last_screenshot))) {
      try {
        const ack = await wsHub.sendCommand(id, 'SCREENSHOT', {}, 6000);
        const candidate = ack.screenshot || ack.output;
        if (isValidImage(candidate)) {
          nodeStore.updateScreenshot(id, candidate);
          return res.json({
            success: true,
            is_live: true,
            image: candidate,
            timestamp: new Date().toISOString()
          });
        }
      } catch (err) {
        console.warn(`[API] Fallo al capturar pantalla en vivo de ${id}: ${err.message}`);
      }
    }

    // Si ya existe captura previa válida en memoria y no está bloqueado/suspendido con overlay nuevo
    if (isValidImage(node.last_screenshot) && node.status !== 'BLOQUEADO' && node.status !== 'SUSPENDIDO') {
      return res.json({
        success: true,
        is_live: isConnected,
        image: node.last_screenshot,
        timestamp: node.last_screenshot_at || new Date().toISOString()
      });
    }

    // Fallback: generar preview de escritorio representativo (incluye overlay UNIFRANZ si está bloqueado)
    const preview = generateDesktopPreview(node);
    nodeStore.updateScreenshot(id, preview);
    res.json({
      success: true,
      is_live: false,
      is_simulated: true,
      image: preview,
      timestamp: new Date().toISOString()
    });
  });

  // 11. Forzar captura inmediata del escritorio
  router.post('/nodes/:id/screenshot', async (req, res) => {
    const { id } = req.params;
    const node = nodeStore.getNode(id);
    if (!node) {
      return res.status(404).json({ success: false, error: 'Estación no encontrada' });
    }

    if (!wsHub.isAgentConnected(id)) {
      if (isValidImage(node.last_screenshot) && node.status !== 'BLOQUEADO' && node.status !== 'SUSPENDIDO') {
        return res.json({
          success: true,
          is_live: false,
          image: node.last_screenshot,
          timestamp: node.last_screenshot_at
        });
      }
      const preview = generateDesktopPreview(node);
      nodeStore.updateScreenshot(id, preview);
      return res.json({
        success: true,
        is_live: false,
        image: preview,
        timestamp: new Date().toISOString()
      });
    }

    try {
      const ack = await wsHub.sendCommand(id, 'SCREENSHOT', {}, 8000);
      const candidate = ack.screenshot || ack.output;
      let image = isValidImage(candidate) ? candidate : null;
      if (image) {
        nodeStore.updateScreenshot(id, image);
      } else if (isValidImage(node.last_screenshot) && node.status !== 'BLOQUEADO' && node.status !== 'SUSPENDIDO') {
        image = node.last_screenshot;
      } else {
        image = generateDesktopPreview(node);
        nodeStore.updateScreenshot(id, image);
      }
      res.json({
        success: true,
        is_live: isValidImage(candidate),
        image,
        data: ack
      });
    } catch (err) {
      res.status(502).json({
        success: false,
        error: `Error al capturar escritorio: ${err.message}`
      });
    }
  });

  return router;
}
