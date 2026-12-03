/**
 * FrostGuard - Frontend Management Application
 * Conexión en tiempo real vía WebSocket y REST API
 */

// Estado global de la aplicación
const state = {
  nodes: new Map(),
  activeFilter: 'all',
  searchQuery: '',
  selectedNodeId: null,
  ws: null,
  wsConnected: false,
  viewMode: 'cards', // 'cards' | 'screens'
  screenViewerNodeId: null,
  screenAutoRefreshTimer: null,
  verifyNodeId: null
};

// Elementos DOM principales
const DOM = {
  stationsGrid: document.getElementById('stationsGrid'),
  emptyState: document.getElementById('emptyState'),
  searchInput: document.getElementById('searchInput'),
  wsStatusBadge: document.getElementById('wsStatusBadge'),
  consoleLogs: document.getElementById('consoleLogs'),
  btnClearLogs: document.getElementById('btnClearLogs'),
  btnToggleConsole: document.getElementById('btnToggleConsole'),
  
  // Selector de Modos de Vista
  viewModeCards: document.getElementById('viewModeCards'),
  viewModeScreens: document.getElementById('viewModeScreens'),

  // KPIs
  kpiTotalVal: document.getElementById('kpiTotalVal'),
  kpiOnlineVal: document.getElementById('kpiOnlineVal'),
  kpiFrozenVal: document.getElementById('kpiFrozenVal'),
  kpiLockedVal: document.getElementById('kpiLockedVal'),
  kpiSuspendedVal: document.getElementById('kpiSuspendedVal'),
  kpiRestartVal: document.getElementById('kpiRestartVal'),
  kpiOverlayVal: document.getElementById('kpiOverlayVal'),
  
  // Counts en tabs
  countAll: document.getElementById('countAll'),
  countOnline: document.getElementById('countOnline'),
  countLocked: document.getElementById('countLocked'),
  countSuspended: document.getElementById('countSuspended'),
  countFrozen: document.getElementById('countFrozen'),
  countOffline: document.getElementById('countOffline'),

  // Botones masivos
  btnBatchFreeze: document.getElementById('btnBatchFreeze'),
  btnBatchLock: document.getElementById('btnBatchLock'),
  btnBatchUnlock: document.getElementById('btnBatchUnlock'),
  btnBatchWol: document.getElementById('btnBatchWol'),
  btnBatchReboot: document.getElementById('btnBatchReboot'),

  // Modal Visor de Escritorio Remoto
  modalScreenViewer: document.getElementById('modalScreenViewer'),
  screenViewerTitle: document.getElementById('screenViewerTitle'),
  screenViewerSubtitle: document.getElementById('screenViewerSubtitle'),
  screenViewerBadge: document.getElementById('screenViewerBadge'),
  btnCloseScreenViewer: document.getElementById('btnCloseScreenViewer'),
  btnScreenFullscreen: document.getElementById('btnScreenFullscreen'),
  btnRefreshScreen: document.getElementById('btnRefreshScreen'),
  selectScreenInterval: document.getElementById('selectScreenInterval'),
  screenLastUpdated: document.getElementById('screenLastUpdated'),
  btnDownloadScreenshot: document.getElementById('btnDownloadScreenshot'),
  btnScreenFreeze: document.getElementById('btnScreenFreeze'),
  btnScreenLock: document.getElementById('btnScreenLock'),
  btnScreenUnlock: document.getElementById('btnScreenUnlock'),
  btnScreenReboot: document.getElementById('btnScreenReboot'),
  screenContainer: document.getElementById('screenContainer'),
  screenViewerImage: document.getElementById('screenViewerImage'),
  screenLoadingOverlay: document.getElementById('screenLoadingOverlay'),
  screenSpecRam: document.getElementById('screenSpecRam'),
  screenSpecOverlay: document.getElementById('screenSpecOverlay'),
  screenSpecUwf: document.getElementById('screenSpecUwf'),
  screenSpecUptime: document.getElementById('screenSpecUptime'),

  // Modales
  modalStationDetail: document.getElementById('modalStationDetail'),
  modalHostTitle: document.getElementById('modalHostTitle'),
  modalNodeId: document.getElementById('modalNodeId'),
  modalDetailBody: document.getElementById('modalDetailBody'),
  btnCloseDetail: document.getElementById('btnCloseDetail'),

  modalWolManual: document.getElementById('modalWolManual'),
  btnOpenManualWol: document.getElementById('btnOpenManualWol'),
  btnCloseWolModal: document.getElementById('btnCloseWolModal'),
  btnCancelWol: document.getElementById('btnCancelWol'),
  formWolManual: document.getElementById('formWolManual'),
  wolMacInput: document.getElementById('wolMacInput'),
  wolBroadcastInput: document.getElementById('wolBroadcastInput'),
  wolPortInput: document.getElementById('wolPortInput'),

  modalAddNode: document.getElementById('modalAddNode'),
  btnOpenAddNode: document.getElementById('btnOpenAddNode'),
  btnEmptyAdd: document.getElementById('btnEmptyAdd'),
  btnCloseAddNode: document.getElementById('btnCloseAddNode'),
  btnCancelAddNode: document.getElementById('btnCancelAddNode'),
  formAddNode: document.getElementById('formAddNode'),
  nodeHostnameInput: document.getElementById('nodeHostnameInput'),
  nodeMacInput: document.getElementById('nodeMacInput'),
  nodeIpInput: document.getElementById('nodeIpInput'),
  probeIpInput: document.getElementById('probeIpInput'),
  btnProbeIp: document.getElementById('btnProbeIp'),
  probeResultBox: document.getElementById('probeResultBox'),

  modalVerify: document.getElementById('modalVerify'),
  modalVerifyHostTitle: document.getElementById('modalVerifyHostTitle'),
  modalVerifySubtitle: document.getElementById('modalVerifySubtitle'),
  btnCloseVerifyModal: document.getElementById('btnCloseVerifyModal'),
  btnCloseVerifyBtn: document.getElementById('btnCloseVerifyBtn'),
  btnRecheckVerify: document.getElementById('btnRecheckVerify'),
  verifySummaryCard: document.getElementById('verifySummaryCard'),
  verifyScoreCircle: document.getElementById('verifyScoreCircle'),
  verifyScoreVal: document.getElementById('verifyScoreVal'),
  verifySummaryTitle: document.getElementById('verifySummaryTitle'),
  verifySummaryDesc: document.getElementById('verifySummaryDesc'),
  verifyChecklist: document.getElementById('verifyChecklist'),

  toastContainer: document.getElementById('toastContainer')
};

// -------------------------------------------------------------
// INICIALIZACIÓN
// -------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  initWebSocket();
  fetchInitialData();
  setupEventListeners();
});

// -------------------------------------------------------------
// WEBSOCKET & SINCRONIZACIÓN EN TIEMPO REAL
// -------------------------------------------------------------
function initWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws/admin`;

  try {
    state.ws = new WebSocket(wsUrl);

    state.ws.onopen = () => {
      state.wsConnected = true;
      updateConnectionBadge(true);
      logConsole('system', 'Conexión WebSocket establecida con el servidor central.');
    };

    state.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleServerEvent(msg);
      } catch (e) {
        console.error('Error parseando mensaje WS:', e);
      }
    };

    state.ws.onclose = () => {
      state.wsConnected = false;
      updateConnectionBadge(false);
      logConsole('system', 'Conexión WebSocket cerrada. Reintentando en 3s...');
      setTimeout(initWebSocket, 3000);
    };

    state.ws.onerror = (err) => {
      console.warn('Error en WebSocket:', err);
    };
  } catch (err) {
    console.error('Error al inicializar WebSocket:', err);
    setTimeout(initWebSocket, 3000);
  }
}

function updateConnectionBadge(connected) {
  if (connected) {
    DOM.wsStatusBadge.innerHTML = `
      <span class="status-dot pulsing"></span>
      <span class="status-label">Enlace en Vivo</span>
    `;
    DOM.wsStatusBadge.style.borderColor = 'rgba(16, 185, 129, 0.4)';
    DOM.wsStatusBadge.style.color = '#10b981';
  } else {
    DOM.wsStatusBadge.innerHTML = `
      <span class="status-dot" style="background:#ef4444"></span>
      <span class="status-label">Reconectando...</span>
    `;
    DOM.wsStatusBadge.style.borderColor = 'rgba(239, 68, 68, 0.4)';
    DOM.wsStatusBadge.style.color = '#ef4444';
  }
}

function handleServerEvent(msg) {
  switch (msg.type) {
    case 'INITIAL_STATE':
      state.nodes.clear();
      (msg.nodes || []).forEach(n => state.nodes.set(n.id, n));
      renderDashboard();
      break;

    case 'NODE_UPDATED':
      state.nodes.set(msg.node.id, msg.node);
      renderDashboard();
      if (state.selectedNodeId === msg.node.id) {
        renderModalDetail(msg.node);
      }
      break;

    case 'TELEMETRY_UPDATED':
      const node = state.nodes.get(msg.agentId);
      if (node) {
        if (msg.telemetry.memory) node.memory = msg.telemetry.memory;
        if (msg.telemetry.uwf) node.uwf = msg.telemetry.uwf;
        if (msg.telemetry.uptime_sec !== undefined) node.uptime_sec = msg.telemetry.uptime_sec;
        if (msg.telemetry.is_locked !== undefined) node.is_locked = Boolean(msg.telemetry.is_locked);
        node.status = msg.telemetry.status || (node.is_locked ? 'BLOQUEADO' : 'ONLINE');
        node.is_connected = true;
        node.last_seen = msg.timestamp;
        renderDashboard();
        if (state.selectedNodeId === node.id) {
          renderModalDetail(node);
        }
      }
      logConsole('telemetry', `Telemetría recibida de [${msg.agentId}]: RAM ${msg.telemetry.memory?.usage_percent?.toFixed(1) || 0}% | Overlay ${msg.telemetry.uwf?.overlay_used_mb || 0}MB`);
      break;

    case 'COMMAND_ACK': {
      const actionName = msg.action || 'REMOTO';
      const detailMsg = typeof msg.output === 'string' ? msg.output : '';
      logConsole(msg.success ? 'success' : 'error',
        `ACK Comando [${actionName}] en nodo ${msg.agent_id}: ${msg.success ? 'EXITOSO' : 'FALLIDO'}${detailMsg ? ' - ' + detailMsg : ''}${msg.error_message ? ' - ' + msg.error_message : ''}`);
      // No saturar con toasts repetitivos en capturas automáticas de pantalla o verificación
      const silentSuccessActions = new Set(['SCREENSHOT', 'VERIFY', 'STATUS']);
      if (!msg.success || !silentSuccessActions.has(actionName)) {
        showToast(
          msg.success ? `Comando ${actionName} aplicado correctamente` : `Fallo en ${actionName}: ${msg.error_message || 'Error desconocido'}`,
          msg.success ? 'success' : 'error'
        );
      }
      break;
    }

    case 'SCREEN_UPDATED':
      const targetNode = state.nodes.get(msg.agentId);
      if (targetNode && typeof msg.screenshot === 'string' && msg.screenshot.startsWith('data:image/')) {
        targetNode.last_screenshot = msg.screenshot;
        targetNode.last_screenshot_at = msg.timestamp;
      }
      if (state.screenViewerNodeId === msg.agentId && typeof msg.screenshot === 'string' && msg.screenshot.startsWith('data:image/')) {
        DOM.screenViewerImage.src = msg.screenshot;
        DOM.screenLastUpdated.textContent = `Actualizado: ${new Date().toLocaleTimeString()}`;
        DOM.screenLoadingOverlay.classList.add('hidden');
      }
      if (state.viewMode === 'screens') {
        renderDashboard();
      }
      break;

    case 'NODE_DELETED':
      state.nodes.delete(msg.id);
      renderDashboard();
      break;
  }
}

async function fetchInitialData() {
  try {
    const res = await fetch('/api/nodes');
    const json = await res.json();
    if (json.success && Array.isArray(json.data)) {
      json.data.forEach(n => state.nodes.set(n.id, n));
      renderDashboard();
    }
  } catch (err) {
    console.error('Error cargando nodos iniciales:', err);
  }
}

// -------------------------------------------------------------
// RENDERIZADO DEL DASHBOARD Y KPIS
// -------------------------------------------------------------
function renderDashboard() {
  const allNodes = Array.from(state.nodes.values());

  // Métricas
  let total = allNodes.length;
  let online = 0;
  let locked = 0;
  let suspended = 0;
  let frozen = 0;
  let offline = 0;
  let restart = 0;
  let totalOverlayMB = 0;

  allNodes.forEach(n => {
    const isLocked = Boolean(n.status === 'BLOQUEADO' || n.is_locked);
    const isSuspended = Boolean(n.status === 'SUSPENDIDO');
    const isOnline = Boolean((n.status === 'ONLINE' || n.is_connected) && !isLocked && !isSuspended);

    if (isLocked) {
      locked++;
      online++;
    } else if (isSuspended) {
      suspended++;
    } else if (isOnline) {
      online++;
    } else {
      offline++;
    }

    if (n.uwf?.filter_enabled) frozen++;
    if (n.uwf?.needs_restart) restart++;
    if (n.uwf?.overlay_used_mb) totalOverlayMB += n.uwf.overlay_used_mb;
  });

  if (DOM.kpiTotalVal) DOM.kpiTotalVal.textContent = total;
  if (DOM.kpiOnlineVal) DOM.kpiOnlineVal.textContent = online;
  if (DOM.kpiFrozenVal) DOM.kpiFrozenVal.textContent = frozen;
  if (DOM.kpiLockedVal) DOM.kpiLockedVal.textContent = locked;
  if (DOM.kpiSuspendedVal) DOM.kpiSuspendedVal.textContent = suspended;
  if (DOM.kpiRestartVal) DOM.kpiRestartVal.textContent = restart;
  if (DOM.kpiOverlayVal) DOM.kpiOverlayVal.textContent = `${totalOverlayMB} MB`;

  if (DOM.countAll) DOM.countAll.textContent = total;
  if (DOM.countOnline) DOM.countOnline.textContent = online;
  if (DOM.countLocked) DOM.countLocked.textContent = locked;
  if (DOM.countSuspended) DOM.countSuspended.textContent = suspended;
  if (DOM.countFrozen) DOM.countFrozen.textContent = frozen;
  if (DOM.countOffline) DOM.countOffline.textContent = offline;

  // Filtrado
  const filtered = allNodes.filter(node => {
    const isLocked = Boolean(node.status === 'BLOQUEADO' || node.is_locked);
    const isSuspended = Boolean(node.status === 'SUSPENDIDO');
    const isOnline = Boolean((node.status === 'ONLINE' || node.is_connected) && !isLocked && !isSuspended);
    const isOffline = !isOnline && !isLocked && !isSuspended;

    // Filtro por pestaña
    if (state.activeFilter === 'online' && !(isOnline || isLocked)) return false;
    if (state.activeFilter === 'locked' && !isLocked) return false;
    if (state.activeFilter === 'suspended' && !isSuspended) return false;
    if (state.activeFilter === 'frozen' && !node.uwf?.filter_enabled) return false;
    if (state.activeFilter === 'offline' && !isOffline) return false;

    // Filtro por búsqueda
    if (state.searchQuery) {
      const q = state.searchQuery.toLowerCase();
      const matchName = node.hostname?.toLowerCase().includes(q);
      const matchMac = node.primary_mac?.toLowerCase().includes(q);
      const matchIp = (node.ips || []).some(ip => ip.includes(q));
      const matchId = node.id?.toLowerCase().includes(q);
      if (!matchName && !matchMac && !matchIp && !matchId) return false;
    }

    return true;
  });

  // Renderizar Grid
  DOM.stationsGrid.innerHTML = '';
  if (state.viewMode === 'screens') {
    DOM.stationsGrid.classList.add('screen-wall-mode');
  } else {
    DOM.stationsGrid.classList.remove('screen-wall-mode');
  }

  if (filtered.length === 0) {
    DOM.emptyState.classList.remove('hidden');
  } else {
    DOM.emptyState.classList.add('hidden');
    filtered.forEach(node => {
      if (state.viewMode === 'screens') {
        DOM.stationsGrid.appendChild(createScreenWallCard(node));
      } else {
        DOM.stationsGrid.appendChild(createStationCard(node));
      }
    });
  }
}

function createStationCard(node) {
  const isConnected = Boolean(node.is_connected);
  const isLocked = Boolean(node.status === 'BLOQUEADO' || node.is_locked);
  const isSuspended = Boolean(node.status === 'SUSPENDIDO');
  const isOnline = Boolean((node.status === 'ONLINE' || isConnected) && !isLocked && !isSuspended);
  const isFrozen = Boolean(node.uwf?.filter_enabled);
  const needsRestart = Boolean(node.uwf?.needs_restart);

  const card = document.createElement('div');
  const cardStatusClass = isLocked ? 'locked' : (isSuspended ? 'suspended' : (isOnline ? (isFrozen ? 'frozen' : 'unfrozen') : 'offline'));
  card.className = `station-card ${cardStatusClass}`;
  card.dataset.id = node.id;

  const ramUsedMB = node.memory?.used_mb || 0;
  const ramTotalMB = node.memory?.total_mb || 4096;
  const ramPercent = node.memory?.usage_percent?.toFixed(0) || Math.min(100, Math.round((ramUsedMB / ramTotalMB) * 100));

  const overlayUsedMB = node.uwf?.overlay_used_mb || 0;
  const overlayMaxMB = node.uwf?.overlay_max_mb || 2048;
  const overlayPercent = Math.min(100, Math.round((overlayUsedMB / overlayMaxMB) * 100));

  const primaryIp = (node.ips && node.ips.length > 0) ? node.ips[0] : 'Sin IP Asignada';
  const macStr = node.primary_mac || 'MAC Desconocida';

  let statusBadgeHtml = '<span class="badge badge-offline">APAGADO</span>';
  if (isLocked) {
    statusBadgeHtml = '<span class="badge badge-locked">🔒 BLOQUEADO</span>';
  } else if (isSuspended) {
    statusBadgeHtml = '<span class="badge badge-suspended">💤 SUSPENDIDO</span>';
  } else if (isOnline) {
    statusBadgeHtml = '<span class="badge badge-online">EN LÍNEA</span>';
  }

  card.innerHTML = `
    <div class="card-top">
      <div class="station-identity">
        <div class="os-icon" title="Windows">${getOsIcon(node.os)}</div>
        <div>
          <div class="station-name">${escapeHtml(node.hostname || node.id)}</div>
          <div class="station-ip">${escapeHtml(primaryIp)}</div>
        </div>
      </div>
      <div class="station-badges">
        ${statusBadgeHtml}
        <span class="badge ${isFrozen ? 'badge-frozen' : 'badge-unfrozen'}">${isFrozen ? '❄️ CONGELADO' : 'DESCONGELADO'}</span>
        ${needsRestart ? '<span class="badge badge-restart" title="Cambio de filtro pendiente tras reiniciar">⚠️ REINICIO PENDIENTE</span>' : ''}
      </div>
    </div>

    <div class="card-metrics">
      <div class="metric-row">
        <div class="metric-labels">
          <span>Memoria RAM</span>
          <strong>${ramUsedMB} / ${ramTotalMB} MB (${ramPercent}%)</strong>
        </div>
        <div class="progress-bar-bg">
          <div class="progress-bar-fill fill-purple" style="width: ${ramPercent}%"></div>
        </div>
      </div>

      <div class="metric-row">
        <div class="metric-labels">
          <span>Overlay UWF (Escrituras)</span>
          <strong>${overlayUsedMB} / ${overlayMaxMB} MB (${overlayPercent}%)</strong>
        </div>
        <div class="progress-bar-bg">
          <div class="progress-bar-fill ${overlayPercent > 75 ? 'fill-amber' : 'fill-cyan'}" style="width: ${overlayPercent}%"></div>
        </div>
      </div>
    </div>

    <div class="card-meta-info">
      <span>MAC: <strong>${escapeHtml(macStr)}</strong></span>
      <span>Unidad: <strong>${escapeHtml(node.uwf?.protected_volume || 'C:')}</strong></span>
      <span>Próx. Sesión: <strong>${node.uwf?.next_session_state ? 'CONGELADO' : 'DESCONGELADO'}</strong></span>
      <span>Uptime: <strong>${formatUptime(node.uptime_sec)}</strong></span>
    </div>

    <div class="card-actions">
      <button class="act-verify" title="Verificar conexión completa y parámetros para todas las gestiones" data-action="verify" data-id="${node.id}">
        🩺 Verificar Conexión &amp; Parámetros
      </button>
      ${isLocked ? `
      <button class="act-unlock" title="Desbloquear pantalla de la estación" data-action="unlock" data-id="${node.id}">
        🔓 Desbloquear
      </button>` : `
      <button class="act-lock" title="Bloquear pantalla del equipo con pantalla de bloqueo remota" data-action="lock" data-id="${node.id}">
        🔒 Bloquear
      </button>`}
      <button class="act-screen" title="Ver escritorio remoto de la estación" data-action="screen" data-id="${node.id}">
        🖥️ Pantalla
      </button>
      <button class="act-wol" title="Enviar Magic Packet Wake-on-LAN" data-action="wol" data-id="${node.id}">
        ⚡ WoL
      </button>
      <button class="act-freeze" title="${isFrozen ? 'Descongelar estación' : 'Congelar estación con UWF'}" data-action="${isFrozen ? 'unfreeze' : 'freeze'}" data-id="${node.id}">
        ${isFrozen ? '🔓 Descongelar' : '❄️ Congelar'}
      </button>
      <button class="act-reboot" title="Reiniciar equipo de forma remota" data-action="reboot" data-id="${node.id}">
        🔄 Reiniciar
      </button>
      <button class="act-suspend" title="Poner equipo en suspensión (Standby)" data-action="suspend" data-id="${node.id}">
        💤 Suspender
      </button>
      <button class="act-more" title="Ver detalles y exclusiones" data-action="detail" data-id="${node.id}">
        ℹ️
      </button>
    </div>
  `;

  return card;
}

function createScreenWallCard(node) {
  const isConnected = Boolean(node.is_connected);
  const isLocked = Boolean(node.status === 'BLOQUEADO' || node.is_locked);
  const isSuspended = Boolean(node.status === 'SUSPENDIDO');
  const isOnline = Boolean((node.status === 'ONLINE' || isConnected) && !isLocked && !isSuspended);
  const isFrozen = Boolean(node.uwf?.filter_enabled);
  const primaryIp = (node.ips && node.ips.length > 0) ? node.ips[0] : 'Sin IP';
  const screenSrc = node.last_screenshot || `/api/nodes/${encodeURIComponent(node.id)}/screen`;

  const card = document.createElement('div');
  const wallStatusClass = isLocked ? 'locked' : (isSuspended ? 'suspended' : (isOnline ? (isFrozen ? 'frozen' : 'unfrozen') : 'offline'));
  card.className = `station-screen-card ${wallStatusClass}`;
  card.dataset.id = node.id;

  const ramPercent = node.memory?.usage_percent?.toFixed(0) || '0';
  const overlayMB = node.uwf?.overlay_used_mb || 0;

  let statusBadgeHtml = '<span class="badge badge-offline" style="font-size: 0.68rem;">APAGADO</span>';
  if (isLocked) {
    statusBadgeHtml = '<span class="badge badge-locked" style="font-size: 0.68rem;">🔒 BLOQUEADO</span>';
  } else if (isSuspended) {
    statusBadgeHtml = '<span class="badge badge-suspended" style="font-size: 0.68rem;">💤 SUSPENDIDO</span>';
  } else if (isOnline) {
    statusBadgeHtml = '<span class="badge badge-online" style="font-size: 0.68rem;">EN LÍNEA</span>';
  }

  card.innerHTML = `
    <div class="screen-card-header">
      <div class="screen-card-title">
        <span class="status-dot ${isOnline ? 'pulsing' : ''}" style="background: ${isLocked ? '#f59e0b' : (isSuspended ? '#818cf8' : (isOnline ? '#10b981' : '#64748b'))}"></span>
        <div>
          <div class="screen-card-name">${escapeHtml(node.hostname || node.id)}</div>
          <div class="screen-card-ip">${escapeHtml(primaryIp)}</div>
        </div>
      </div>
      <div style="display: flex; gap: 0.25rem;">
        ${statusBadgeHtml}
        <span class="badge ${isFrozen ? 'badge-frozen' : 'badge-unfrozen'}" style="font-size: 0.68rem;">
          ${isFrozen ? '❄️ CONGELADO' : 'DESCONGELADO'}
        </span>
      </div>
    </div>

    <div class="screen-card-thumb-wrap" data-action="screen" data-id="${node.id}" title="Haga clic para ver el escritorio remoto en vivo">
      <img class="screen-card-thumb" src="${screenSrc}" alt="Escritorio de ${escapeHtml(node.hostname)}" loading="lazy">
      <div class="screen-card-overlay-btn">
        <span class="screen-zoom-pill">🔍 Ver Pantalla Remota</span>
      </div>
    </div>

    <div class="screen-card-footer">
      <div class="screen-card-metrics">
        <span>RAM: <strong>${ramPercent}%</strong></span>
        <span>Overlay: <strong>${overlayMB} MB</strong></span>
      </div>
      <div class="screen-card-actions">
        <button title="Verificar Conexión y Parámetros" data-action="verify" data-id="${node.id}">🩺</button>
        <button title="${isLocked ? 'Desbloquear Pantalla' : 'Bloquear Pantalla'}" data-action="${isLocked ? 'unlock' : 'lock'}" data-id="${node.id}">${isLocked ? '🔓' : '🔒'}</button>
        <button title="Ver Pantalla Remota" data-action="screen" data-id="${node.id}">🖥️</button>
        <button title="Enviar Magic Packet WoL" data-action="wol" data-id="${node.id}">⚡</button>
        <button title="${isFrozen ? 'Descongelar' : 'Congelar UWF'}" data-action="${isFrozen ? 'unfreeze' : 'freeze'}" data-id="${node.id}">${isFrozen ? '🔓' : '❄️'}</button>
        <button title="Reiniciar" data-action="reboot" data-id="${node.id}">🔄</button>
      </div>
    </div>
  `;

  return card;
}

function getOsIcon(os) {
  return '🪟';
}

function formatUptime(seconds) {
  if (!seconds || seconds <= 0) return '0m';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  })[m]);
}

// -------------------------------------------------------------
// EVENTOS Y ACCIONES
// -------------------------------------------------------------
function setupEventListeners() {
  // Filtros de pestañas
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeFilter = btn.dataset.filter;
      renderDashboard();
    });
  });

  // Búsqueda en tiempo real
  DOM.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    renderDashboard();
  });

  // Selector de Vista: Tarjetas vs Mosaico de Pantallas
  DOM.viewModeCards.addEventListener('click', () => {
    DOM.viewModeCards.classList.add('active');
    DOM.viewModeScreens.classList.remove('active');
    state.viewMode = 'cards';
    renderDashboard();
  });

  DOM.viewModeScreens.addEventListener('click', () => {
    DOM.viewModeScreens.classList.add('active');
    DOM.viewModeCards.classList.remove('active');
    state.viewMode = 'screens';
    renderDashboard();
  });

  // Delegación de clics en tarjetas de estación (soporta botones y miniaturas)
  DOM.stationsGrid.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;

    const action = target.dataset.action;
    const nodeId = target.dataset.id;
    if (!action || !nodeId) return;

    handleNodeAction(action, nodeId);
  });

  // Acciones Masivas
  DOM.btnBatchFreeze?.addEventListener('click', () => dispatchBatchCommand('FREEZE', '¿Desea CONGELAR (Activar UWF) en todas las estaciones?'));
  DOM.btnBatchLock?.addEventListener('click', () => dispatchBatchCommand('LOCK', '¿Desea BLOQUEAR la pantalla en todas las estaciones conectadas?'));
  DOM.btnBatchUnlock?.addEventListener('click', () => dispatchBatchCommand('UNLOCK', '¿Desea DESBLOQUEAR la pantalla en todas las estaciones conectadas?'));
  DOM.btnBatchReboot?.addEventListener('click', () => dispatchBatchCommand('REBOOT', '¿Desea REINICIAR remotamente todas las estaciones?'));
  DOM.btnBatchWol?.addEventListener('click', async () => {
    if (!confirm('¿Desea emitir paquetes mágicos Wake-on-LAN a todas las estaciones registradas?')) return;
    const allNodes = Array.from(state.nodes.values()).filter(n => n.primary_mac);
    showToast(`Emitiendo paquetes Wake-on-LAN a ${allNodes.length} estaciones...`, 'info');
    for (const node of allNodes) {
      await sendWakeOnLanRequest(node.primary_mac, node.id);
    }
  });

  // Modales
  DOM.btnCloseDetail.addEventListener('click', () => closeModal(DOM.modalStationDetail));
  DOM.modalStationDetail.addEventListener('click', (e) => {
    if (e.target === DOM.modalStationDetail) closeModal(DOM.modalStationDetail);
  });

  // Modal Visor de Pantalla Remota
  DOM.btnCloseScreenViewer.addEventListener('click', closeScreenViewerModal);
  DOM.modalScreenViewer.addEventListener('click', (e) => {
    if (e.target === DOM.modalScreenViewer) closeScreenViewerModal();
  });
  DOM.btnRefreshScreen.addEventListener('click', () => {
    if (state.screenViewerNodeId) fetchScreenCapture(state.screenViewerNodeId, true);
  });
  DOM.selectScreenInterval.addEventListener('change', setupScreenAutoRefresh);
  DOM.btnScreenFullscreen.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      DOM.screenContainer.requestFullscreen().catch(err => console.warn(err));
    } else {
      document.exitFullscreen().catch(err => console.warn(err));
    }
  });
  DOM.btnDownloadScreenshot.addEventListener('click', () => {
    if (!DOM.screenViewerImage.src) return;
    const a = document.createElement('a');
    a.href = DOM.screenViewerImage.src;
    a.download = `escritorio-${state.screenViewerNodeId || 'captura'}-${Date.now()}.png`;
    a.click();
  });

  // Comandos rápidos desde el visor de pantalla
  DOM.btnScreenFreeze?.addEventListener('click', () => {
    if (state.screenViewerNodeId) handleNodeAction('freeze', state.screenViewerNodeId);
  });
  DOM.btnScreenLock?.addEventListener('click', () => {
    if (state.screenViewerNodeId) handleNodeAction('lock', state.screenViewerNodeId);
  });
  DOM.btnScreenUnlock?.addEventListener('click', () => {
    if (state.screenViewerNodeId) handleNodeAction('unlock', state.screenViewerNodeId);
  });
  DOM.btnScreenReboot?.addEventListener('click', () => {
    if (state.screenViewerNodeId) handleNodeAction('reboot', state.screenViewerNodeId);
  });

  // Modal de Verificación Integral
  DOM.btnCloseVerifyModal?.addEventListener('click', () => closeModal(DOM.modalVerify));
  DOM.btnCloseVerifyBtn?.addEventListener('click', () => closeModal(DOM.modalVerify));
  DOM.modalVerify?.addEventListener('click', (e) => {
    if (e.target === DOM.modalVerify) closeModal(DOM.modalVerify);
  });
  DOM.btnRecheckVerify?.addEventListener('click', () => {
    if (state.verifyNodeId) openVerifyModal(state.verifyNodeId);
  });

  // WoL Manual Modal
  DOM.btnOpenManualWol.addEventListener('click', () => openModal(DOM.modalWolManual));
  DOM.btnCloseWolModal.addEventListener('click', () => closeModal(DOM.modalWolManual));
  DOM.btnCancelWol.addEventListener('click', () => closeModal(DOM.modalWolManual));
  DOM.modalWolManual.addEventListener('click', (e) => {
    if (e.target === DOM.modalWolManual) closeModal(DOM.modalWolManual);
  });

  DOM.formWolManual.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mac = DOM.wolMacInput.value.trim();
    const broadcast = DOM.wolBroadcastInput.value.trim() || '255.255.255.255';
    const port = Number(DOM.wolPortInput.value) || 9;

    await sendWakeOnLanRequest(mac, null, broadcast, port);
    closeModal(DOM.modalWolManual);
    DOM.formWolManual.reset();
  });

  // Add Node Modal
  const openAddNode = () => {
    if (DOM.probeResultBox) DOM.probeResultBox.classList.add('hidden');
    if (DOM.probeIpInput) DOM.probeIpInput.value = '';
    openModal(DOM.modalAddNode);
  };
  DOM.btnOpenAddNode?.addEventListener('click', openAddNode);
  DOM.btnEmptyAdd?.addEventListener('click', openAddNode);
  DOM.btnCloseAddNode?.addEventListener('click', () => closeModal(DOM.modalAddNode));
  DOM.btnCancelAddNode?.addEventListener('click', () => closeModal(DOM.modalAddNode));
  DOM.modalAddNode?.addEventListener('click', (e) => {
    if (e.target === DOM.modalAddNode) closeModal(DOM.modalAddNode);
  });

  // Autodetección rápida por IP
  DOM.btnProbeIp?.addEventListener('click', async () => {
    const ip = DOM.probeIpInput?.value.trim();
    if (!ip) {
      showToast('Ingresa una dirección IP para sondear la red', 'error');
      return;
    }

    DOM.btnProbeIp.disabled = true;
    DOM.btnProbeIp.textContent = 'Sondeando...';
    DOM.probeResultBox.classList.remove('hidden');
    DOM.probeResultBox.innerHTML = `
      <div style="display:flex; align-items:center; gap:0.5rem; color:var(--accent-cyan); padding:0.5rem;">
        <span class="spinner" style="width:14px; height:14px;"></span>
        <span>Sondeando ${ip} (Ping, ARP, NetBIOS)...</span>
      </div>
    `;

    try {
      const res = await fetch('/api/network/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip })
      });
      const json = await res.json();

      if (!json.success || !json.data) {
        throw new Error(json.error || 'No se pudo obtener información del equipo');
      }

      const d = json.data;
      if (!d.mac && !d.isAlive) {
        DOM.probeResultBox.innerHTML = `
          <div style="color:var(--accent-rose); padding:0.25rem;">
            ⚠️ No se localizó ningún equipo activo en la IP ${escapeHtml(ip)}. Verifique que esté encendido y en la misma red.
          </div>
        `;
        showToast(`No se detectó ningún equipo en ${ip}`, 'error');
        return;
      }

      // Rellenar automáticamente los campos del formulario
      if (d.hostname) DOM.nodeHostnameInput.value = d.hostname;
      if (d.mac) DOM.nodeMacInput.value = d.mac;
      DOM.nodeIpInput.value = d.ip;

      // Mostrar tarjeta de resultados
      DOM.probeResultBox.innerHTML = `
        <div class="probe-result-header">
          <span class="badge ${d.isAlive ? 'badge-online' : 'badge-offline'}">
            ${d.isAlive ? '✅ ACTIVO EN RED' : '⚠️ DETECTADO EN CACHÉ ARP'}
          </span>
          <span style="font-size:0.75rem; color:var(--text-muted);">${d.responseTimeMs || ''}</span>
        </div>
        <div class="probe-result-grid">
          <div class="probe-result-item">
            <span class="lbl">Hostname</span>
            <span class="val">${escapeHtml(d.hostname || 'N/A')}</span>
          </div>
          <div class="probe-result-item">
            <span class="lbl">Dirección MAC</span>
            <span class="val" style="color:var(--accent-cyan);">${d.mac || 'N/A'}</span>
          </div>
          <div class="probe-result-item">
            <span class="lbl">Fabricante</span>
            <span class="val">${escapeHtml(d.vendor || 'Genérico')}</span>
          </div>
          <div class="probe-result-item">
            <span class="lbl">SO Estimado</span>
            <span class="val">${escapeHtml(d.osFamily || 'Windows')}</span>
          </div>
        </div>
        <div style="margin-top:0.75rem;">
          <small style="color:var(--accent-green);">✨ Formulario autocompletado. Haz clic en "Guardar Estación" para registrarla.</small>
        </div>
      `;

      showToast(`Equipo detectado: ${d.hostname} (${d.mac})`, 'success');
      logConsole('success', `Sondeo de red exitoso en ${ip}: MAC=${d.mac}, Hostname=${d.hostname}, Fabricante=${d.vendor}`);
    } catch (err) {
      DOM.probeResultBox.innerHTML = `
        <div style="color:var(--accent-rose); font-size:0.8rem; padding:0.25rem;">
          ❌ Fallo al sondear equipo: ${escapeHtml(err.message)}
        </div>
      `;
      showToast(err.message, 'error');
      logConsole('error', `Fallo al sondear IP ${ip}: ${err.message}`);
    } finally {
      DOM.btnProbeIp.disabled = false;
      DOM.btnProbeIp.textContent = 'Sondear';
    }
  });

  DOM.formAddNode?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const hostname = DOM.nodeHostnameInput.value.trim();
    const primary_mac = DOM.nodeMacInput.value.trim();
    const ip = DOM.nodeIpInput.value.trim();

    try {
      const res = await fetch('/api/nodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostname,
          primary_mac,
          ips: ip ? [ip] : []
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Estación ${hostname} registrada correctamente`, 'success');
        logConsole('success', `Estación '${hostname}' (${primary_mac}) registrada manualmente.`);
        closeModal(DOM.modalAddNode);
        DOM.formAddNode.reset();
        if (DOM.probeResultBox) DOM.probeResultBox.classList.add('hidden');
        await fetchInitialData();
      } else {
        showToast(data.error || 'Error registrando nodo', 'error');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Consola de eventos
  DOM.btnClearLogs.addEventListener('click', () => {
    DOM.consoleLogs.innerHTML = '';
  });

  DOM.btnToggleConsole.addEventListener('click', () => {
    DOM.consoleLogs.classList.toggle('collapsed');
  });
}

async function handleNodeAction(action, nodeId) {
  const node = state.nodes.get(nodeId);
  if (!node && action !== 'wol') return;

  switch (action) {
    case 'verify':
      await openVerifyModal(nodeId);
      break;

    case 'lock':
      await lockOrUnlockStation(nodeId, true);
      break;

    case 'unlock':
      await lockOrUnlockStation(nodeId, false);
      break;

    case 'suspend':
      if (confirm(`¿Suspender estación '${node.hostname}' (modo Standby)? Podrá reactivarla con WoL.`)) {
        await suspendStation(nodeId);
      }
      break;

    case 'screen':
      openScreenViewerModal(nodeId);
      break;

    case 'wol':
      const mac = node?.primary_mac;
      if (!mac) {
        showToast(`No hay dirección MAC registrada para ${nodeId}`, 'error');
        return;
      }
      await sendWakeOnLanRequest(mac, nodeId);
      break;

    case 'freeze':
      if (confirm(`¿Congelar estación '${node.hostname}'? El filtro UWF se activará tras el reinicio.`)) {
        await sendNodeCommand(nodeId, 'FREEZE');
      }
      break;

    case 'unfreeze':
      if (confirm(`¿Descongelar estación '${node.hostname}'? El filtro UWF se desactivará tras el reinicio.`)) {
        await sendNodeCommand(nodeId, 'UNFREEZE');
      }
      break;

    case 'reboot':
      if (confirm(`¿Reiniciar estación '${node.hostname}' inmediatamente?`)) {
        await sendNodeCommand(nodeId, 'REBOOT');
      }
      break;

    case 'detail':
      openStationDetailModal(nodeId);
      break;
  }
}

async function lockOrUnlockStation(nodeId, shouldLock) {
  const endpoint = shouldLock ? 'lock' : 'unlock';
  const label = shouldLock ? 'Bloquear pantalla' : 'Desbloquear pantalla';
  logConsole('command', `Ejecutando [${label}] en ${nodeId}...`);

  try {
    const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const json = await res.json();
    if (!json.success) {
      showToast(json.error || `Error al ${label.toLowerCase()}`, 'error');
      logConsole('error', `Fallo al ${label.toLowerCase()} en ${nodeId}: ${json.error}`);
      return;
    }

    const node = state.nodes.get(nodeId);
    if (node) {
      node.is_locked = shouldLock;
      node.status = shouldLock ? 'BLOQUEADO' : 'ONLINE';
      renderDashboard();
      if (state.screenViewerNodeId === nodeId) {
        openScreenViewerModal(nodeId);
      }
    }
    showToast(json.message || `${label} aplicado correctamente`, 'success');
    logConsole('success', `${label} aplicado en ${nodeId}.`);
  } catch (err) {
    showToast(`Error de red: ${err.message}`, 'error');
    logConsole('error', `Excepción en ${label}: ${err.message}`);
  }
}

async function suspendStation(nodeId) {
  logConsole('command', `Enviando comando de suspensión [SUSPEND] a ${nodeId}...`);
  try {
    const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/suspend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const json = await res.json();
    if (!json.success) {
      showToast(json.error || 'Fallo al suspender equipo', 'error');
      logConsole('error', `Fallo al suspender ${nodeId}: ${json.error}`);
      return;
    }
    const node = state.nodes.get(nodeId);
    if (node) {
      node.status = 'SUSPENDIDO';
      renderDashboard();
    }
    showToast(json.message || 'Estación puesta en suspensión', 'success');
    logConsole('success', `Estación ${nodeId} puesta en estado SUSPENDIDO.`);
  } catch (err) {
    showToast(`Error de red: ${err.message}`, 'error');
    logConsole('error', `Excepción al suspender ${nodeId}: ${err.message}`);
  }
}

async function openVerifyModal(nodeId) {
  state.verifyNodeId = nodeId;
  const node = state.nodes.get(nodeId);
  const displayName = node?.hostname || nodeId;

  DOM.modalVerifyHostTitle.textContent = `Verificación: ${displayName}`;
  DOM.modalVerifySubtitle.textContent = `ID: ${nodeId} | MAC: ${node?.primary_mac || 'Sin MAC'}`;
  DOM.verifyScoreVal.textContent = '--%';
  DOM.verifyScoreCircle.className = 'verify-score-circle';
  DOM.verifySummaryTitle.textContent = 'Analizando parámetros del equipo...';
  DOM.verifySummaryDesc.textContent = 'Comprobando enlace WebSocket, Wake-on-LAN, energía, UWF, pantalla y telemetría.';
  DOM.verifyChecklist.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:center; gap:0.75rem; padding:2rem; color:var(--accent-cyan);">
      <span class="spinner" style="width:20px; height:20px;"></span>
      <span>Sondeando parámetros en tiempo real...</span>
    </div>
  `;

  openModal(DOM.modalVerify);

  try {
    const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.error || 'Error al verificar estación');
    }

    const score = data.score ?? 0;
    DOM.verifyScoreVal.textContent = `${score}%`;
    DOM.verifyScoreCircle.className = 'verify-score-circle' + (score < 50 ? ' score-fail' : (score < 80 ? ' score-partial' : ''));

    DOM.verifySummaryTitle.textContent = `Estado General: ${data.overall_status} ${data.ready_for_management ? '(Listo para Gestión Completa)' : '(Gestión Limitada)'}`;
    DOM.verifySummaryDesc.textContent = data.ready_for_management
      ? 'Todos los parámetros críticos están presentes para WoL, reinicio, bloqueo de pantalla y control remoto.'
      : 'Algunos parámetros o la conexión en vivo requieren atención antes de operar todas las gestiones.';

    const badgeClassMap = {
      PASS: 'verify-status-pass',
      WARN: 'verify-status-warn',
      FAIL: 'verify-status-fail',
      INFO: 'verify-status-info'
    };

    const checksHtml = (data.checks || []).map(chk => {
      const badgeCls = badgeClassMap[chk.status] || 'verify-status-info';
      return `
        <div class="verify-item">
          <span class="verify-status-badge ${badgeCls}">${escapeHtml(chk.badge || chk.status)}</span>
          <div class="verify-item-content">
            <div class="verify-item-title-row">
              <span class="verify-item-title">${escapeHtml(chk.title)}</span>
            </div>
            <div class="verify-item-detail">${escapeHtml(chk.detail)}</div>
          </div>
        </div>
      `;
    }).join('');

    let agentBoxHtml = '';
    if (data.agent_report && typeof data.agent_report === 'object') {
      const r = data.agent_report;
      agentBoxHtml = `
        <div class="verify-item" style="border-color:rgba(0,240,255,0.2);">
          <span class="verify-status-badge verify-status-info">AGENTE EN VIVO</span>
          <div class="verify-item-content">
            <div class="verify-item-title-row">
              <span class="verify-item-title">Reporte Directo del Cliente (PID ${escapeHtml(r.service_pid ?? 'N/A')})</span>
            </div>
            <div class="verify-item-detail">
              Host: ${escapeHtml(r.hostname)} | MAC: ${escapeHtml(r.mac)} | IP: ${escapeHtml(r.ip)} | RAM Libre: ${escapeHtml(r.free_ram_mb)} / ${escapeHtml(r.total_ram_mb)} MB
            </div>
          </div>
        </div>
      `;
    }

    DOM.verifyChecklist.innerHTML = checksHtml + agentBoxHtml;
    logConsole('success', `Verificación completada para ${displayName}: ${score}% (${data.overall_status}).`);
  } catch (err) {
    DOM.verifyScoreVal.textContent = '0%';
    DOM.verifyScoreCircle.className = 'verify-score-circle score-fail';
    DOM.verifySummaryTitle.textContent = 'Error en verificación';
    DOM.verifySummaryDesc.textContent = err.message;
    DOM.verifyChecklist.innerHTML = `<div style="color:var(--accent-rose); padding:1rem;">❌ ${escapeHtml(err.message)}</div>`;
    logConsole('error', `Fallo verificando ${displayName}: ${err.message}`);
  }
}

async function sendNodeCommand(nodeId, action, params = {}) {
  logConsole('command', `Despachando comando [${action}] hacia ${nodeId}...`);
  try {
    const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, params })
    });
    const json = await res.json();
    if (!json.success) {
      showToast(json.error || `Error al despachar ${action}`, 'error');
      logConsole('error', `Fallo al enviar ${action} a ${nodeId}: ${json.error}`);
    } else {
      showToast(`Comando ${action} enviado con éxito`, 'info');
    }
  } catch (err) {
    showToast(`Error de red: ${err.message}`, 'error');
    logConsole('error', `Excepción de red en ${action}: ${err.message}`);
  }
}

async function dispatchBatchCommand(action, confirmMsg) {
  if (!confirm(confirmMsg)) return;

  logConsole('command', `Iniciando despacho masivo [${action}] para todas las estaciones...`);
  try {
    const res = await fetch('/api/nodes/batch/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, nodeIds: 'all' })
    });
    const json = await res.json();
    if (json.success) {
      showToast(`Despacho masivo ${action} procesado para ${json.targetCount} equipos`, 'success');
      logConsole('success', `Despacho masivo completado. Éxitos: ${json.results.filter(r => r.success).length} / ${json.targetCount}`);
    } else {
      showToast(json.error || 'Fallo en comando masivo', 'error');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function sendWakeOnLanRequest(mac, nodeId = null, broadcast = '255.255.255.255', port = 9) {
  logConsole('command', `Emitiendo Magic Packet Wake-on-LAN a ${mac} (${broadcast}:${port})...`);
  try {
    const res = await fetch('/api/wol', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mac, nodeId, broadcast, port })
    });
    const json = await res.json();
    if (json.success) {
      showToast(`⚡ Paquete WoL emitido a ${mac}`, 'success');
      logConsole('success', `Wake-on-LAN exitoso: 102 bytes transmitidos vía UDP broadcast.`);
    } else {
      showToast(`Fallo WoL: ${json.error}`, 'error');
      logConsole('error', `Error en WoL: ${json.error}`);
    }
  } catch (err) {
    showToast(`Error enviando WoL: ${err.message}`, 'error');
  }
}

// -------------------------------------------------------------
// MODAL DE DETALLE DE ESTACIÓN Y CONFIGURACIÓN UWF
// -------------------------------------------------------------
function openStationDetailModal(nodeId) {
  state.selectedNodeId = nodeId;
  const node = state.nodes.get(nodeId);
  if (!node) return;

  DOM.modalHostTitle.textContent = `${node.hostname || node.id}`;
  DOM.modalNodeId.textContent = `ID: ${node.id} | MAC: ${node.primary_mac || 'N/A'}`;

  renderModalDetail(node);
  openModal(DOM.modalStationDetail);
}

function renderModalDetail(node) {
  const isLocked = Boolean(node.status === 'BLOQUEADO' || node.is_locked);
  const isSuspended = Boolean(node.status === 'SUSPENDIDO');
  const isOnline = Boolean((node.status === 'ONLINE' || node.is_connected) && !isLocked && !isSuspended);
  const isFrozen = Boolean(node.uwf?.filter_enabled);
  const exclusions = node.uwf?.file_exclusions || [];

  let statusBadge = '<span class="badge badge-offline">APAGADO</span>';
  if (isLocked) statusBadge = '<span class="badge badge-locked">🔒 BLOQUEADO</span>';
  else if (isSuspended) statusBadge = '<span class="badge badge-suspended">💤 SUSPENDIDO</span>';
  else if (isOnline) statusBadge = '<span class="badge badge-online">EN LÍNEA</span>';

  DOM.modalDetailBody.innerHTML = `
    <table class="detail-table">
      <tbody>
        <tr>
          <th>Estado Conexión</th>
          <td>${statusBadge}</td>
        </tr>
        <tr>
          <th>Estado Filtro UWF (Sesión Actual)</th>
          <td><span class="badge ${isFrozen ? 'badge-frozen' : 'badge-unfrozen'}">${isFrozen ? '❄️ HABILITADO (CONGELADO)' : 'DESHABILITADO (DESCONGELADO)'}</span></td>
        </tr>
        <tr>
          <th>Estado Filtro UWF (Próxima Sesión)</th>
          <td>${node.uwf?.next_session_state ? '❄️ HABILITADO' : 'DESHABILITADO'} ${node.uwf?.needs_restart ? '<span class="badge badge-restart">REQUIERE REINICIO</span>' : ''}</td>
        </tr>
        <tr>
          <th>Volumen Protegido</th>
          <td>${escapeHtml(node.uwf?.protected_volume || 'C:')} (${node.uwf?.volume_protected ? 'PROTEGIDO' : 'NO PROTEGIDO'})</td>
        </tr>
        <tr>
          <th>Tipo de Overlay</th>
          <td>${escapeHtml(node.uwf?.overlay_type || 'RAM')}</td>
        </tr>
        <tr>
          <th>Uso de Overlay en RAM</th>
          <td>${node.uwf?.overlay_used_mb || 0} MB de ${node.uwf?.overlay_max_mb || 2048} MB configurados</td>
        </tr>
        <tr>
          <th>Dirección MAC Principal</th>
          <td>${escapeHtml(node.primary_mac || 'No disponible')}</td>
        </tr>
        <tr>
          <th>Direcciones IP</th>
          <td>${(node.ips || []).join(', ') || 'No asignada'}</td>
        </tr>
        <tr>
          <th>Sistema Operativo</th>
          <td>${escapeHtml(node.os || 'Windows')} (${escapeHtml(node.arch || 'amd64')})</td>
        </tr>
        <tr>
          <th>Última Conexión / Telemetría</th>
          <td>${node.last_seen ? new Date(node.last_seen).toLocaleString() : 'N/A'}</td>
        </tr>
      </tbody>
    </table>

    <div style="margin-top:1.25rem;">
      <h3 style="font-size:0.9rem; margin-bottom:0.5rem; color:var(--text-main);">
        📁 Exclusiones de Archivos / Carpetas Persistentes (${exclusions.length}):
      </h3>
      <div class="exclusions-box">
        ${exclusions.length === 0 ? '<div style="color:var(--text-dim)">No hay exclusiones configuradas</div>' : ''}
        ${exclusions.map(ex => `
          <div class="exclusion-item">
            <span>${escapeHtml(ex)}</span>
          </div>
        `).join('')}
      </div>

      <form id="formAddExclusion" style="display:flex; gap:0.5rem; margin-top:0.75rem;">
        <input type="text" id="inputNewExclusion" placeholder="Ej. C:\\MiCarpetaPersistente" style="flex:1; background:rgba(255,255,255,0.05); border:1px solid var(--border-color); border-radius:6px; padding:0.4rem 0.6rem; color:#fff; font-family:var(--font-mono); font-size:0.75rem;" required>
        <button type="submit" class="btn btn-sm btn-primary">Añadir Exclusión</button>
      </form>
    </div>

    <!-- Acceso a Pantalla Remota desde Detalle -->
    <div style="margin-top:1.25rem; display:flex; justify-content:space-between; align-items:center; background:rgba(56, 189, 248, 0.08); padding:0.85rem 1rem; border-radius:var(--radius-sm); border:1px solid rgba(56, 189, 248, 0.25);">
      <div>
        <strong style="color:var(--text-main); font-size:0.875rem;">🖥️ Escritorio de la Estación</strong>
        <p style="color:var(--text-muted); font-size:0.75rem; margin:0;">Supervisión visual en tiempo real de la pantalla de trabajo</p>
      </div>
      <button class="btn btn-sm btn-primary" id="btnDetailOpenScreen" style="background:#0284c7;">
        🖥️ Ver Escritorio
      </button>
    </div>

    <div style="display:flex; justify-content:space-between; margin-top:1.5rem; border-top:1px solid var(--border-color); padding-top:1rem;">
      <button class="btn btn-secondary" id="btnDeleteNode" style="color:#ef4444; border-color:rgba(239,68,68,0.3);">Eliminar Estación</button>
      <div style="display:flex; gap:0.5rem;">
        <button class="btn btn-amber" id="btnDetailUnfreeze">Descongelar</button>
        <button class="btn btn-cyan" id="btnDetailFreeze">Congelar Equipo</button>
        <button class="btn btn-purple" id="btnDetailReboot">Reiniciar</button>
      </div>
    </div>
  `;

  // Listeners dentro del modal
  document.getElementById('formAddExclusion').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('inputNewExclusion');
    const path = input.value.trim();
    if (!path) return;

    await sendNodeCommand(node.id, 'ADD_EXCLUSION', { path });
    input.value = '';
    showToast(`Solicitud de exclusión enviada para ${path}`, 'info');
  });

  document.getElementById('btnDetailFreeze').addEventListener('click', () => handleNodeAction('freeze', node.id));
  document.getElementById('btnDetailUnfreeze').addEventListener('click', () => handleNodeAction('unfreeze', node.id));
  document.getElementById('btnDetailReboot').addEventListener('click', () => handleNodeAction('reboot', node.id));

  const btnOpenScreen = document.getElementById('btnDetailOpenScreen');
  if (btnOpenScreen) {
    btnOpenScreen.addEventListener('click', () => {
      closeModal(DOM.modalStationDetail);
      openScreenViewerModal(node.id);
    });
  }

  document.getElementById('btnDeleteNode').addEventListener('click', async () => {
    if (!confirm(`¿Eliminar la estación '${node.hostname}' del registro?`)) return;
    try {
      const res = await fetch(`/api/nodes/${encodeURIComponent(node.id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        showToast('Estación eliminada', 'success');
        closeModal(DOM.modalStationDetail);
        state.nodes.delete(node.id);
        renderDashboard();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// -------------------------------------------------------------
// CONTROL DEL VISOR DE ESCRITORIO REMOTO
// -------------------------------------------------------------
async function openScreenViewerModal(nodeId) {
  state.screenViewerNodeId = nodeId;
  const node = state.nodes.get(nodeId);
  if (!node) return;

  const isLocked = Boolean(node.status === 'BLOQUEADO' || node.is_locked);
  const isSuspended = Boolean(node.status === 'SUSPENDIDO');
  const isOnline = Boolean((node.status === 'ONLINE' || node.is_connected) && !isLocked && !isSuspended);
  const primaryIp = (node.ips && node.ips.length > 0) ? node.ips[0] : 'Sin IP Asignada';
  const macStr = node.primary_mac || 'MAC N/A';

  DOM.screenViewerTitle.textContent = `Escritorio Remoto: ${node.hostname || node.id}`;
  DOM.screenViewerSubtitle.textContent = `IP: ${primaryIp} | MAC: ${macStr} | SO: ${node.os || 'Windows'}`;
  if (isLocked) {
    DOM.screenViewerBadge.textContent = '🔒 BLOQUEADO';
    DOM.screenViewerBadge.className = 'badge badge-locked';
  } else if (isSuspended) {
    DOM.screenViewerBadge.textContent = '💤 SUSPENDIDO';
    DOM.screenViewerBadge.className = 'badge badge-suspended';
  } else {
    DOM.screenViewerBadge.textContent = isOnline ? 'EN LÍNEA' : 'APAGADO';
    DOM.screenViewerBadge.className = `badge ${isOnline ? 'badge-online' : 'badge-offline'}`;
  }

  // Actualizar métricas en la barra inferior
  const ramUsed = node.memory?.used_mb || 0;
  const ramTotal = node.memory?.total_mb || 4096;
  const ramPercent = node.memory?.usage_percent?.toFixed(1) || '0';
  DOM.screenSpecRam.textContent = `${ramUsed} / ${ramTotal} MB (${ramPercent}%)`;
  DOM.screenSpecOverlay.textContent = `${node.uwf?.overlay_used_mb || 0} MB`;
  DOM.screenSpecUwf.textContent = node.uwf?.filter_enabled ? '❄️ CONGELADO' : 'DESCONGELADO';
  DOM.screenSpecUptime.textContent = formatUptime(node.uptime_sec);

  // Mostrar captura previa si existe y es imagen válida para visualización inmediata
  if (typeof node.last_screenshot === 'string' && node.last_screenshot.startsWith('data:image/')) {
    DOM.screenViewerImage.src = node.last_screenshot;
    DOM.screenLastUpdated.textContent = `Actualizado: ${new Date(node.last_screenshot_at || Date.now()).toLocaleTimeString()}`;
  } else {
    DOM.screenViewerImage.removeAttribute('src');
  }

  openModal(DOM.modalScreenViewer);

  // Solicitar captura fresca al agente
  await fetchScreenCapture(nodeId, !(typeof node.last_screenshot === 'string' && node.last_screenshot.startsWith('data:image/')));

  // Iniciar auto-refresco si está configurado
  setupScreenAutoRefresh();
}

async function fetchScreenCapture(nodeId, showSpinner = true) {
  if (state.screenViewerNodeId !== nodeId) return;

  if (showSpinner) {
    DOM.screenLoadingOverlay.classList.remove('hidden');
  }

  try {
    const res = await fetch(`/api/nodes/${encodeURIComponent(nodeId)}/screen?fresh=true`);
    const data = await res.json();
    if (data.success && typeof data.image === 'string' && data.image.startsWith('data:image/')) {
      DOM.screenViewerImage.src = data.image;
      DOM.screenLastUpdated.textContent = `Actualizado (${data.is_live ? 'En Vivo' : 'Vista Simulada'}): ${new Date().toLocaleTimeString()}`;
      
      const node = state.nodes.get(nodeId);
      if (node) {
        node.last_screenshot = data.image;
        node.last_screenshot_at = data.timestamp;
      }
    }
  } catch (err) {
    console.error('Error al obtener captura de pantalla:', err);
  } finally {
    DOM.screenLoadingOverlay.classList.add('hidden');
  }
}

function setupScreenAutoRefresh() {
  if (state.screenAutoRefreshTimer) {
    clearInterval(state.screenAutoRefreshTimer);
    state.screenAutoRefreshTimer = null;
  }

  const intervalMs = parseInt(DOM.selectScreenInterval.value, 10);
  if (intervalMs > 0 && state.screenViewerNodeId) {
    state.screenAutoRefreshTimer = setInterval(() => {
      if (state.screenViewerNodeId && !DOM.modalScreenViewer.classList.contains('hidden')) {
        fetchScreenCapture(state.screenViewerNodeId, false);
      } else {
        clearInterval(state.screenAutoRefreshTimer);
        state.screenAutoRefreshTimer = null;
      }
    }, intervalMs);
  }
}

function closeScreenViewerModal() {
  if (state.screenAutoRefreshTimer) {
    clearInterval(state.screenAutoRefreshTimer);
    state.screenAutoRefreshTimer = null;
  }
  state.screenViewerNodeId = null;
  closeModal(DOM.modalScreenViewer);
}

// -------------------------------------------------------------
// UTILIDADES UI: LOGS, MODALES, TOASTS
// -------------------------------------------------------------
function logConsole(type, message) {
  const timeStr = new Date().toLocaleTimeString();
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.textContent = `[${timeStr}] ${message}`;

  DOM.consoleLogs.appendChild(entry);
  DOM.consoleLogs.scrollTop = DOM.consoleLogs.scrollHeight;

  // Limitar histórico en DOM
  while (DOM.consoleLogs.children.length > 150) {
    DOM.consoleLogs.removeChild(DOM.consoleLogs.firstChild);
  }
}

function openModal(modalEl) {
  modalEl.classList.remove('hidden');
}

function closeModal(modalEl) {
  if (!modalEl) return;
  modalEl.classList.add('hidden');
  if (modalEl === DOM.modalStationDetail) {
    state.selectedNodeId = null;
  } else if (modalEl === DOM.modalVerify) {
    state.verifyNodeId = null;
  }
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <span>${type === 'success' ? '✅' : type === 'error' ? '❌' : 'ℹ️'}</span>
    <span>${escapeHtml(message)}</span>
  `;

  DOM.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}
