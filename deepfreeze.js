/**
 * @description Plugin Deep Freeze (UWF) para MeshCentral - Control por dispositivo y por grupo.
 */
'use strict';

module.exports.deepfreeze = function (parent) {
    var obj = {};
    obj.parent = parent; // pluginHandler
    obj.meshserver = parent.parent;
    obj.nodeStatusCache = {}; // nodeid -> { uwf, success, message, op, updatedAt }

    const WIN_AGENT_IDS = [1, 2, 3, 4, 21, 22, 42, 43, 10003, 10004, 10043];
    const ALLOWED_OPS = ['status', 'prepare', 'freeze', 'unfreeze', 'add_exclusion', 'remove_exclusion', 'configure_overlay', 'reboot'];
    const MUTATING_OPS = ['prepare', 'freeze', 'unfreeze', 'add_exclusion', 'remove_exclusion', 'configure_overlay', 'reboot'];

    function isWindowsAgent(agentObj) {
        if (!agentObj) return false;
        if (agentObj.agentInfo && (WIN_AGENT_IDS.indexOf(agentObj.agentInfo.agentId) >= 0)) return true;
        if (typeof agentObj.osdesc === 'string' && agentObj.osdesc.toLowerCase().indexOf('windows') >= 0) return true;
        return false;
    }

    function hasControlRights(rights) {
        if (rights === 0xFFFFFFFF) return true;
        return ((rights & 8) !== 0) || ((rights & 16) !== 0); // MESHRIGHT_REMOTECONTROL | MESHRIGHT_AGENTCONSOLE
    }

    function validateOverlayServer(ov) {
        if (!ov || typeof ov !== 'object') return { ok: false, error: 'Falta configuración de Overlay.' };
        var t = String(ov.type || '').toUpperCase();
        if (t !== 'RAM' && t !== 'DISK') return { ok: false, error: 'El tipo de Overlay debe ser RAM o DISK.' };
        var maxMb = Number(ov.maxMb);
        var warnMb = Number(ov.warningMb);
        var critMb = Number(ov.criticalMb);
        if (!Number.isInteger(maxMb) || !Number.isInteger(warnMb) || !Number.isInteger(critMb)) {
            return { ok: false, error: 'El límite y los umbrales deben ser números enteros en MB.' };
        }
        if (maxMb < 256 || maxMb > 1048576) {
            return { ok: false, error: 'El límite máximo debe estar entre 256 MB y 1048576 MB.' };
        }
        if (warnMb <= 0 || critMb <= 0) {
            return { ok: false, error: 'Los umbrales de advertencia y crítico deben ser mayores a 0 MB.' };
        }
        if (warnMb > critMb) {
            return { ok: false, error: 'La advertencia regular no puede ser mayor al umbral crítico.' };
        }
        if (critMb >= maxMb) {
            return { ok: false, error: 'El umbral crítico debe ser menor al límite máximo (no puede ser igual ni mayor).' };
        }
        return { ok: true, overlay: { type: t, maxMb: maxMb, warningMb: warnMb, criticalMb: critMb } };
    }

    obj.server_startup = function () {
        console.log('Deep Freeze (UWF) plugin cargado.');
    };

    obj.hook_agentCoreIsStable = function (agentObj, webserver) {
        try {
            if (!isWindowsAgent(agentObj)) return;
            setTimeout(function () {
                try {
                    if (webserver && webserver.wsagents && webserver.wsagents[agentObj.dbNodeKey] === agentObj) {
                        agentObj.send(JSON.stringify({
                            action: 'plugin',
                            plugin: 'win-deepfreeze',
                            op: 'status',
                            requestId: 'init'
                        }));
                    }
                } catch (e) { }
            }, 1500);
        } catch (e) { }
    };

    obj.serveraction = function (command, senderObj, webserver) {
        if (!command || !webserver) return;

        // 1. Respuesta proveniente de un MeshAgent conectado
        if (senderObj && senderObj.dbNodeKey != null) {
            if (command.method === 'agentResult') {
                var prevEntry = obj.nodeStatusCache[senderObj.dbNodeKey];
                var resolvedUwf = command.uwf || (prevEntry ? prevEntry.uwf : null);
                var entry = {
                    nodeid: senderObj.dbNodeKey,
                    meshid: senderObj.dbMeshKey,
                    op: command.op || 'status',
                    requestId: command.requestId || null,
                    success: (command.success !== false),
                    message: command.message || '',
                    uwf: resolvedUwf,
                    updatedAt: Date.now()
                };
                obj.nodeStatusCache[senderObj.dbNodeKey] = entry;

                var ev = {
                    etype: 'node',
                    action: 'plugin',
                    plugin: 'deepfreeze',
                    pluginaction: 'onUwfEvent',
                    nodeid: senderObj.dbNodeKey,
                    meshid: senderObj.dbMeshKey,
                    op: entry.op,
                    requestId: entry.requestId,
                    success: entry.success,
                    message: entry.message,
                    uwf: entry.uwf,
                    updatedAt: entry.updatedAt
                };
                if (MUTATING_OPS.indexOf(entry.op) >= 0) {
                    ev.msg = 'Deep Freeze [' + entry.op + ']: ' + entry.message;
                } else {
                    ev.nolog = 1;
                }
                obj.meshserver.DispatchEvent(['*', senderObj.dbMeshKey, senderObj.dbNodeKey], senderObj, ev);
            }
            return;
        }

        // 2. Petición proveniente de un usuario autenticado en el navegador
        if (!senderObj || !senderObj.user || !senderObj.ws) return;
        var user = senderObj.user;
        var domain = senderObj.domain;

        if (command.method === 'getDeviceStatus') {
            webserver.GetNodeWithRights(domain, user, command.nodeid, function (node, rights, visible) {
                if ((node == null) || !visible || !hasControlRights(rights)) return;
                var cached = obj.nodeStatusCache[node._id] || null;
                senderObj.send({
                    action: 'plugin',
                    plugin: 'deepfreeze',
                    method: 'onPluginMessage',
                    subAction: 'deviceStatus',
                    nodeid: node._id,
                    data: cached,
                    online: (webserver.wsagents[node._id] != null)
                });
                var shouldQuery = (command.refresh === true) && (webserver.wsagents[node._id] != null);
                if (shouldQuery && command.autoRefresh === true && cached && cached.updatedAt && (Date.now() - cached.updatedAt < 5000)) {
                    shouldQuery = false;
                }
                if (shouldQuery) {
                    webserver.wsagents[node._id].send(JSON.stringify({
                        action: 'plugin',
                        plugin: 'win-deepfreeze',
                        op: 'status',
                        requestId: command.requestId || ('dev-' + Date.now())
                    }));
                }
            });
            return;
        }

        if (command.method === 'deviceOp') {
            var op = String(command.op || '');
            if (ALLOWED_OPS.indexOf(op) === -1) return;

            var validatedOverlay = null;
            if (op === 'configure_overlay') {
                var ovCheck = validateOverlayServer(command.overlay);
                if (!ovCheck.ok) {
                    senderObj.send({
                        action: 'plugin',
                        plugin: 'deepfreeze',
                        method: 'onPluginMessage',
                        subAction: 'opFeedback',
                        nodeid: command.nodeid,
                        success: false,
                        message: ovCheck.error
                    });
                    return;
                }
                validatedOverlay = ovCheck.overlay;
            }

            webserver.GetNodeWithRights(domain, user, command.nodeid, function (node, rights, visible) {
                if ((node == null) || !visible || !hasControlRights(rights)) {
                    senderObj.send({
                        action: 'plugin',
                        plugin: 'deepfreeze',
                        method: 'onPluginMessage',
                        subAction: 'opFeedback',
                        nodeid: command.nodeid,
                        success: false,
                        message: 'No tienes permisos para controlar Deep Freeze en este equipo.'
                    });
                    return;
                }
                var agent = webserver.wsagents[node._id];
                if (!agent) {
                    senderObj.send({
                        action: 'plugin',
                        plugin: 'deepfreeze',
                        method: 'onPluginMessage',
                        subAction: 'opFeedback',
                        nodeid: node._id,
                        success: false,
                        message: 'El agente está desconectado.'
                    });
                    return;
                }
                agent.send(JSON.stringify({
                    action: 'plugin',
                    plugin: 'win-deepfreeze',
                    op: op,
                    path: (typeof command.path === 'string') ? command.path.trim() : '',
                    overlay: validatedOverlay,
                    requestId: command.requestId || ('dev-' + Date.now())
                }));
            });
            return;
        }

        if (command.method === 'getGroupStatus' || command.method === 'groupOp') {
            var meshid = command.meshid;
            var mesh = webserver.meshes ? webserver.meshes[meshid] : null;
            if (!mesh || mesh.domain !== domain.id) return;
            var meshRights = webserver.GetMeshRights(user, mesh);
            if (!hasControlRights(meshRights)) {
                senderObj.send({
                    action: 'plugin',
                    plugin: 'deepfreeze',
                    method: 'onPluginMessage',
                    subAction: 'groupFeedback',
                    meshid: meshid,
                    success: false,
                    message: 'No tienes permisos suficientes sobre este grupo de dispositivos.'
                });
                return;
            }

            var isGroupAction = (command.method === 'groupOp');
            var gOp = isGroupAction ? String(command.op || '') : 'status';
            if (ALLOWED_OPS.indexOf(gOp) === -1) return;

            var groupOverlay = null;
            if (isGroupAction && gOp === 'configure_overlay') {
                var gOvCheck = validateOverlayServer(command.overlay);
                if (!gOvCheck.ok) {
                    senderObj.send({
                        action: 'plugin',
                        plugin: 'deepfreeze',
                        method: 'onPluginMessage',
                        subAction: 'groupFeedback',
                        meshid: meshid,
                        success: false,
                        message: gOvCheck.error
                    });
                    return;
                }
                groupOverlay = gOvCheck.overlay;
            }

            var statuses = {};
            var dispatched = 0;
            for (var nid in obj.nodeStatusCache) {
                if (obj.nodeStatusCache[nid] && obj.nodeStatusCache[nid].meshid === meshid) {
                    statuses[nid] = obj.nodeStatusCache[nid];
                }
            }

            for (var agentNodeId in webserver.wsagents) {
                var ag = webserver.wsagents[agentNodeId];
                if (!ag || ag.dbMeshKey !== meshid) continue;
                if (!isWindowsAgent(ag)) continue;
                if (isGroupAction || command.refresh === true) {
                    ag.send(JSON.stringify({
                        action: 'plugin',
                        plugin: 'win-deepfreeze',
                        op: gOp,
                        path: '',
                        overlay: groupOverlay,
                        requestId: command.requestId || ('grp-' + Date.now())
                    }));
                    dispatched++;
                }
            }

            senderObj.send({
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'onPluginMessage',
                subAction: isGroupAction ? 'groupFeedback' : 'groupStatus',
                meshid: meshid,
                op: gOp,
                dispatched: dispatched,
                statuses: statuses,
                success: true,
                message: isGroupAction
                    ? ('Orden "' + gOp + '" enviada a ' + dispatched + ' equipo(s) Windows conectado(s).')
                    : ''
            });
        }
    };

    // ==================== FUNCIONES EXPORTADAS AL NAVEGADOR ====================

    obj.exports = [
        'onWebUIStartupEnd',
        'onDeviceRefreshEnd',
        'goPageEnd',
        'onPluginMessage',
        'onUwfEvent',
        'dfIsWindowsNode',
        'dfIsDarkTheme',
        'dfGetThemeColors',
        'dfEscapeHtml',
        'dfValidateOverlayInputs',
        'dfRenderDevice',
        'dfRenderGroup',
        'dfSendDeviceOp',
        'dfApplyOverlayDevice',
        'dfApplyOverlayGroup',
        'dfAddExclusion',
        'dfRemoveExclusion',
        'dfSendGroupOp',
        'dfRefreshDevice',
        'dfRefreshGroup'
    ];

    obj.onWebUIStartupEnd = function () {
        if (!pluginHandler.deepfreeze._cache) pluginHandler.deepfreeze._cache = {};
        if (!pluginHandler.deepfreeze._groupMessages) pluginHandler.deepfreeze._groupMessages = {};
    };

    obj.dfIsWindowsNode = function (node) {
        if (!node) return false;
        var winIds = [1, 2, 3, 4, 21, 22, 42, 43, 10003, 10004, 10043];
        if (node.agent && winIds.indexOf(node.agent.id) >= 0) return true;
        if (typeof node.osdesc === 'string' && node.osdesc.toLowerCase().indexOf('windows') >= 0) return true;
        return false;
    };

    obj.dfIsDarkTheme = function () {
        try {
            if (document.documentElement && document.documentElement.getAttribute('data-bs-theme') === 'dark') return true;
            if (document.body && document.body.classList && document.body.classList.contains('night')) return true;
            if (document.body) {
                var bodyCs = window.getComputedStyle(document.body);
                var bg = bodyCs.backgroundColor || '';
                var m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
                if (m && (m[4] === undefined || parseFloat(m[4]) > 0.1)) {
                    var lum = (0.299 * parseInt(m[1], 10)) + (0.587 * parseInt(m[2], 10)) + (0.114 * parseInt(m[3], 10));
                    if (lum < 128) return true;
                }
                var fg = bodyCs.color || '';
                var mfg = fg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                if (mfg) {
                    var fglum = (0.299 * parseInt(mfg[1], 10)) + (0.587 * parseInt(mfg[2], 10)) + (0.114 * parseInt(mfg[3], 10));
                    if (fglum > 160) return true;
                }
            }
            var checkIds = ['p19', 'p19pages', 'p20main'];
            for (var idx = 0; idx < checkIds.length; idx++) {
                var nodeEl = document.getElementById(checkIds[idx]);
                if (nodeEl) {
                    var nbg = window.getComputedStyle(nodeEl).backgroundColor || '';
                    var m2 = nbg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
                    if (m2 && (m2[4] === undefined || parseFloat(m2[4]) > 0.1)) {
                        var lum2 = (0.299 * parseInt(m2[1], 10)) + (0.587 * parseInt(m2[2], 10)) + (0.114 * parseInt(m2[3], 10));
                        return lum2 < 128;
                    }
                }
            }
            // En siteStyle 3 con cabecera oscura UNIFRANZ (#0b192e)
            if (document.getElementById('p19title')) {
                var tc = window.getComputedStyle(document.getElementById('p19title')).color || '';
                var mc = tc.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                if (mc) {
                    var tlum = (0.299 * parseInt(mc[1], 10)) + (0.587 * parseInt(mc[2], 10)) + (0.114 * parseInt(mc[3], 10));
                    if (tlum > 160) return true;
                }
            }
        } catch (e) { }
        return false;
    };

    obj.dfGetThemeColors = function () {
        var dark = pluginHandler.deepfreeze.dfIsDarkTheme();
        if (dark) {
            return {
                dark: true,
                panelBg: '#102036',
                panelBorder: '#243c5e',
                cardBg: '#152946',
                cardBorder: '#2a456c',
                titleText: '#f8fafc',
                bodyText: '#e2e8f0',
                mutedText: '#94a3b8',
                inputBg: '#0b1628',
                inputText: '#f8fafc',
                inputBorder: '#35527d',
                btnBg: '#1e3557',
                btnText: '#f1f5f9',
                btnBorder: '#35527d',
                accent: '#f25c05',
                barTrack: 'rgba(255,255,255,0.12)',
                rowBorder: 'rgba(255,255,255,0.1)',
                warnBg: 'rgba(245,158,11,0.15)',
                warnText: '#fcd34d',
                warnBorder: 'rgba(245,158,11,0.45)',
                errBg: 'rgba(220,38,38,0.16)',
                errText: '#fca5a5',
                errBorder: 'rgba(220,38,38,0.45)',
                okBg: 'rgba(22,163,74,0.16)',
                okText: '#86efac',
                okBorder: 'rgba(22,163,74,0.45)',
                infoBg: 'rgba(14,165,233,0.16)',
                infoText: '#7dd3fc',
                infoBorder: 'rgba(14,165,233,0.45)'
            };
        }
        return {
            dark: false,
            panelBg: '#ffffff',
            panelBorder: '#cbd5e1',
            cardBg: '#f8fafc',
            cardBorder: '#cbd5e1',
            titleText: '#111827',
            bodyText: '#1f2937',
            mutedText: '#4b5563',
            inputBg: '#ffffff',
            inputText: '#111827',
            inputBorder: '#9ca3af',
            btnBg: '#f3f4f6',
            btnText: '#111827',
            btnBorder: '#9ca3af',
            accent: '#0e6e9e',
            barTrack: 'rgba(128,128,128,0.22)',
            rowBorder: 'rgba(128,128,128,0.2)',
            warnBg: '#fff3cd',
            warnText: '#664d03',
            warnBorder: '#ffecb5',
            errBg: 'rgba(198,40,40,0.10)',
            errText: '#991b1b',
            errBorder: 'rgba(198,40,40,0.4)',
            okBg: 'rgba(46,125,50,0.10)',
            okText: '#166534',
            okBorder: 'rgba(46,125,50,0.4)',
            infoBg: 'rgba(14,110,158,0.10)',
            infoText: '#075985',
            infoBorder: 'rgba(14,110,158,0.35)'
        };
    };

    obj.dfEscapeHtml = function (str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };

    obj.dfValidateOverlayInputs = function (prefix) {
        var typeEl = document.getElementById(prefix + 'OvType');
        var maxEl = document.getElementById(prefix + 'OvMax');
        var warnEl = document.getElementById(prefix + 'OvWarn');
        var critEl = document.getElementById(prefix + 'OvCrit');
        var errEl = document.getElementById(prefix + 'OvErr');
        if (!typeEl || !maxEl || !warnEl || !critEl) return { ok: false, error: 'Controles no encontrados.' };

        var typeVal = String(typeEl.value || 'RAM').toUpperCase();
        var maxMb = Number(maxEl.value);
        var warnMb = Number(warnEl.value);
        var critMb = Number(critEl.value);

        var err = '';
        if (typeVal !== 'RAM' && typeVal !== 'DISK') {
            err = 'El tipo de Overlay debe ser RAM o Disco.';
        } else if (!maxEl.value || !warnEl.value || !critEl.value || isNaN(maxMb) || isNaN(warnMb) || isNaN(critMb)) {
            err = 'Completa los tres valores numéricos en MB.';
        } else if (Math.floor(maxMb) !== maxMb || Math.floor(warnMb) !== warnMb || Math.floor(critMb) !== critMb) {
            err = 'Los valores deben ser números enteros en MB.';
        } else if (maxMb < 256 || maxMb > 1048576) {
            err = 'El límite máximo debe estar entre 256 MB y 1048576 MB.';
        } else if (warnMb <= 0 || critMb <= 0) {
            err = 'Los umbrales de advertencia y crítico deben ser mayores a 0 MB.';
        } else if (warnMb > critMb) {
            err = 'La advertencia regular (' + warnMb + ' MB) no puede ser mayor al umbral crítico (' + critMb + ' MB).';
        } else if (critMb >= maxMb) {
            err = 'El umbral crítico (' + critMb + ' MB) debe ser menor al límite máximo (' + maxMb + ' MB); no puede ser igual ni mayor.';
        }

        if (errEl) {
            errEl.style.display = err ? 'block' : 'none';
            errEl.textContent = err;
        }
        if (err) return { ok: false, error: err };
        return { ok: true, overlay: { type: typeVal, maxMb: maxMb, warningMb: warnMb, criticalMb: critMb } };
    };

    obj.onDeviceRefreshEnd = function (nodeid, panel, refresh, event) {
        if (!pluginHandler.deepfreeze._cache) pluginHandler.deepfreeze._cache = {};
        if (typeof currentNode === 'undefined' || currentNode == null) return;
        if (!pluginHandler.deepfreeze.dfIsWindowsNode(currentNode)) return;

        pluginHandler.registerPluginTab({
            tabId: 'deepfreezeTab',
            tabTitle: 'Deep Freeze (UWF)'
        });
        pluginHandler.deepfreeze.dfRenderDevice(currentNode._id);

        if (pluginHandler.deepfreeze._lastRequestedNode !== currentNode._id) {
            pluginHandler.deepfreeze._lastRequestedNode = currentNode._id;
            meshserver.send({
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'getDeviceStatus',
                nodeid: currentNode._id,
                refresh: ((currentNode.conn & 1) !== 0),
                autoRefresh: true
            });
        }
    };

    obj.goPageEnd = function (x, event) {
        if (!pluginHandler.deepfreeze._cache) pluginHandler.deepfreeze._cache = {};
        if (!pluginHandler.deepfreeze._groupMessages) pluginHandler.deepfreeze._groupMessages = {};
        if (x === 19 && typeof currentNode !== 'undefined' && currentNode && document.getElementById('deepfreezeTab')) {
            pluginHandler.deepfreeze.dfRenderDevice(currentNode._id);
        }
        if (x !== 20 || typeof currentMesh === 'undefined' || currentMesh == null) return;

        var container = document.getElementById('p20main');
        if (!container) return;

        var panel = document.getElementById('dfGroupPanel');
        if (!panel) {
            panel = document.createElement('div');
            panel.id = 'dfGroupPanel';
            container.appendChild(panel);
        }

        pluginHandler.deepfreeze.dfRenderGroup(currentMesh._id);
        if (pluginHandler.deepfreeze._lastRequestedMesh !== currentMesh._id) {
            pluginHandler.deepfreeze._lastRequestedMesh = currentMesh._id;
            meshserver.send({
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'getGroupStatus',
                meshid: currentMesh._id,
                refresh: true
            });
        }
    };

    obj.onPluginMessage = function (server, message) {
        if (!pluginHandler.deepfreeze._cache) pluginHandler.deepfreeze._cache = {};
        if (!pluginHandler.deepfreeze._groupMessages) pluginHandler.deepfreeze._groupMessages = {};
        if (!pluginHandler.deepfreeze._refreshing) pluginHandler.deepfreeze._refreshing = {};

        if (message.subAction === 'deviceStatus') {
            if (message.data) {
                var isRef = !!pluginHandler.deepfreeze._refreshing[message.nodeid];
                var merged = message.data;
                if (isRef) {
                    merged = {
                        nodeid: message.data.nodeid,
                        meshid: message.data.meshid,
                        op: message.data.op,
                        success: true,
                        message: 'Consultando estado UWF en el equipo...',
                        uwf: message.data.uwf,
                        updatedAt: message.data.updatedAt
                    };
                }
                pluginHandler.deepfreeze._cache[message.nodeid] = merged;
            }
            if (typeof currentNode !== 'undefined' && currentNode && currentNode._id === message.nodeid) {
                pluginHandler.deepfreeze.dfRenderDevice(message.nodeid);
            }
        } else if (message.subAction === 'opFeedback') {
            delete pluginHandler.deepfreeze._refreshing[message.nodeid];
            if (pluginHandler.deepfreeze._refreshTimers && pluginHandler.deepfreeze._refreshTimers[message.nodeid]) {
                clearTimeout(pluginHandler.deepfreeze._refreshTimers[message.nodeid]);
                delete pluginHandler.deepfreeze._refreshTimers[message.nodeid];
            }
            var existing = pluginHandler.deepfreeze._cache[message.nodeid] || { nodeid: message.nodeid, uwf: null };
            existing.message = message.message;
            existing.success = message.success;
            pluginHandler.deepfreeze._cache[message.nodeid] = existing;
            if (typeof currentNode !== 'undefined' && currentNode && currentNode._id === message.nodeid) {
                pluginHandler.deepfreeze.dfRenderDevice(message.nodeid);
            }
        } else if (message.subAction === 'groupStatus' || message.subAction === 'groupFeedback') {
            if (message.statuses) {
                for (var nid in message.statuses) {
                    pluginHandler.deepfreeze._cache[nid] = message.statuses[nid];
                }
            }
            if (message.message) {
                pluginHandler.deepfreeze._groupMessages[message.meshid] = {
                    success: (message.success !== false),
                    text: message.message
                };
            }
            if (typeof currentMesh !== 'undefined' && currentMesh && currentMesh._id === message.meshid) {
                pluginHandler.deepfreeze.dfRenderGroup(message.meshid);
            }
        }
    };

    obj.onUwfEvent = function (message) {
        if (!pluginHandler.deepfreeze._cache) pluginHandler.deepfreeze._cache = {};
        if (!pluginHandler.deepfreeze._refreshing) pluginHandler.deepfreeze._refreshing = {};
        var ev = (message && message.event) ? message.event : message;
        if (!ev || !ev.nodeid) return;

        delete pluginHandler.deepfreeze._refreshing[ev.nodeid];
        if (pluginHandler.deepfreeze._refreshTimers && pluginHandler.deepfreeze._refreshTimers[ev.nodeid]) {
            clearTimeout(pluginHandler.deepfreeze._refreshTimers[ev.nodeid]);
            delete pluginHandler.deepfreeze._refreshTimers[ev.nodeid];
        }

        var prevEv = pluginHandler.deepfreeze._cache[ev.nodeid];
        pluginHandler.deepfreeze._cache[ev.nodeid] = {
            nodeid: ev.nodeid,
            meshid: ev.meshid,
            op: ev.op,
            success: ev.success,
            message: ev.message,
            uwf: ev.uwf || (prevEv ? prevEv.uwf : null),
            updatedAt: ev.updatedAt || Date.now()
        };

        if (typeof currentNode !== 'undefined' && currentNode && currentNode._id === ev.nodeid) {
            pluginHandler.deepfreeze.dfRenderDevice(ev.nodeid);
        }
        if (typeof currentMesh !== 'undefined' && currentMesh && currentMesh._id === ev.meshid && document.getElementById('dfGroupPanel')) {
            pluginHandler.deepfreeze.dfRenderGroup(ev.meshid);
        }
    };

    obj.dfRefreshDevice = function (nodeid) {
        if (!pluginHandler.deepfreeze._cache) pluginHandler.deepfreeze._cache = {};
        if (!pluginHandler.deepfreeze._refreshing) pluginHandler.deepfreeze._refreshing = {};
        if (!pluginHandler.deepfreeze._refreshTimers) pluginHandler.deepfreeze._refreshTimers = {};

        pluginHandler.deepfreeze._refreshing[nodeid] = Date.now();
        if (pluginHandler.deepfreeze._refreshTimers[nodeid]) {
            clearTimeout(pluginHandler.deepfreeze._refreshTimers[nodeid]);
        }
        pluginHandler.deepfreeze._refreshTimers[nodeid] = setTimeout(function () {
            if (!pluginHandler.deepfreeze._refreshing || !pluginHandler.deepfreeze._refreshing[nodeid]) return;
            delete pluginHandler.deepfreeze._refreshing[nodeid];
            delete pluginHandler.deepfreeze._refreshTimers[nodeid];
            var st = pluginHandler.deepfreeze._cache[nodeid] || { nodeid: nodeid, uwf: null };
            st.success = false;
            st.message = 'La consulta excedió el tiempo de espera (15s). Verifica si el equipo acaba de instalar UWF o pulsa "Actualizar estado" nuevamente.';
            pluginHandler.deepfreeze._cache[nodeid] = st;
            if (typeof currentNode !== 'undefined' && currentNode && currentNode._id === nodeid) {
                pluginHandler.deepfreeze.dfRenderDevice(nodeid);
            }
        }, 15000);

        var cur = pluginHandler.deepfreeze._cache[nodeid] || { nodeid: nodeid, uwf: null };
        cur.message = 'Consultando estado UWF en el equipo...';
        cur.success = true;
        pluginHandler.deepfreeze._cache[nodeid] = cur;
        pluginHandler.deepfreeze.dfRenderDevice(nodeid);

        meshserver.send({
            action: 'plugin',
            plugin: 'deepfreeze',
            method: 'getDeviceStatus',
            nodeid: nodeid,
            refresh: true
        });
    };

    obj.dfSendDeviceOp = function (nodeid, op, extraPath, extraOverlay) {
        var confirmMsgs = {
            prepare: '¿Preparar UWF en este equipo? Se habilitará Client-UnifiedWriteFilter, se desactivará Fast Startup y se excluirá la carpeta de MeshAgent.',
            freeze: '¿Congelar este equipo para la próxima sesión? Recuerda reiniciar el equipo para fijar el punto base.',
            unfreeze: '¿Descongelar este equipo (modo mantenimiento) para la próxima sesión? Recuerda reiniciar para aplicar.',
            reboot: '¿Reiniciar este equipo ahora? Los cambios no excluidos en el Overlay se restaurarán si UWF está activo.'
        };
        if (confirmMsgs[op] && !confirm(confirmMsgs[op])) return;

        if (!pluginHandler.deepfreeze._cache) pluginHandler.deepfreeze._cache = {};
        var cur = pluginHandler.deepfreeze._cache[nodeid] || { nodeid: nodeid, uwf: null };
        cur.message = 'Enviando orden "' + op + '" al agente...';
        cur.success = true;
        pluginHandler.deepfreeze._cache[nodeid] = cur;
        pluginHandler.deepfreeze.dfRenderDevice(nodeid);

        meshserver.send({
            action: 'plugin',
            plugin: 'deepfreeze',
            method: 'deviceOp',
            nodeid: nodeid,
            op: op,
            path: extraPath || '',
            overlay: extraOverlay || null
        });
    };

    obj.dfApplyOverlayDevice = function (nodeid) {
        var res = pluginHandler.deepfreeze.dfValidateOverlayInputs('dfDev');
        if (!res.ok) return;
        var ov = res.overlay;
        var tipoTxt = (ov.type === 'DISK') ? 'Disco' : 'RAM';
        if (!confirm('¿Aplicar configuración de Overlay (' + tipoTxt + ', Límite: ' + ov.maxMb + ' MB, Advertencia: ' + ov.warningMb + ' MB, Crítico: ' + ov.criticalMb + ' MB)?\n\nNota: requiere reiniciar el equipo para aplicarse (en algunas versiones de Windows el cambio de tipo/límite exige que el equipo esté descongelado primero).')) return;
        pluginHandler.deepfreeze.dfSendDeviceOp(nodeid, 'configure_overlay', '', ov);
    };

    obj.dfApplyOverlayGroup = function (meshid) {
        var res = pluginHandler.deepfreeze.dfValidateOverlayInputs('dfGrp');
        if (!res.ok) return;
        var ov = res.overlay;
        var tipoTxt = (ov.type === 'DISK') ? 'Disco' : 'RAM';
        if (!confirm('¿Aplicar esta configuración de Overlay (' + tipoTxt + ', Límite: ' + ov.maxMb + ' MB, Advertencia: ' + ov.warningMb + ' MB, Crítico: ' + ov.criticalMb + ' MB) a TODOS los equipos Windows conectados del grupo?')) return;

        meshserver.send({
            action: 'plugin',
            plugin: 'deepfreeze',
            method: 'groupOp',
            meshid: meshid,
            op: 'configure_overlay',
            overlay: ov
        });
    };

    obj.dfAddExclusion = function (nodeid) {
        var inp = document.getElementById('dfExclInput');
        if (!inp) return;
        var val = (inp.value || '').trim();
        if (!val) {
            alert('Ingresa una ruta de archivo o carpeta (ejemplo: C:\\DatosPersistentes)');
            return;
        }
        pluginHandler.deepfreeze.dfSendDeviceOp(nodeid, 'add_exclusion', val);
        inp.value = '';
    };

    obj.dfRemoveExclusion = function (nodeid, encodedPath) {
        var path = decodeURIComponent(encodedPath || '');
        if (!path) return;
        if (!confirm('¿Quitar la exclusión "' + path + '"?')) return;
        pluginHandler.deepfreeze.dfSendDeviceOp(nodeid, 'remove_exclusion', path);
    };

    obj.dfRefreshGroup = function (meshid) {
        if (!pluginHandler.deepfreeze._groupMessages) pluginHandler.deepfreeze._groupMessages = {};
        pluginHandler.deepfreeze._groupMessages[meshid] = { success: true, text: 'Consultando estado UWF de los equipos Windows del grupo...' };
        pluginHandler.deepfreeze.dfRenderGroup(meshid);

        meshserver.send({
            action: 'plugin',
            plugin: 'deepfreeze',
            method: 'getGroupStatus',
            meshid: meshid,
            refresh: true
        });
    };

    obj.dfSendGroupOp = function (meshid, op) {
        var labels = {
            prepare: 'PREPARAR UWF en TODOS los equipos Windows conectados de este grupo',
            freeze: 'CONGELAR TODOS los equipos Windows conectados de este grupo',
            unfreeze: 'DESCONGELAR TODOS los equipos Windows conectados de este grupo',
            reboot: 'REINICIAR TODOS los equipos Windows conectados de este grupo'
        };
        if (!confirm('¿Seguro que deseas ' + (labels[op] || op) + '?')) return;

        meshserver.send({
            action: 'plugin',
            plugin: 'deepfreeze',
            method: 'groupOp',
            meshid: meshid,
            op: op
        });
    };

    obj.dfRenderDevice = function (nodeid) {
        var el = document.getElementById('deepfreezeTab');
        if (!el) return;

        // Habilitar scroll vertical limpio dentro del panel #p19 de MeshCentral
        var p19 = document.getElementById('p19');
        var p19pages = document.getElementById('p19pages');
        if (p19pages) {
            p19pages.style.overflow = 'visible';
        }
        var scrollMaxH = 'calc(100vh - 245px)';
        try {
            var rect = el.getBoundingClientRect();
            if (rect && rect.top > 40 && rect.top < window.innerHeight - 100) {
                scrollMaxH = 'calc(100vh - ' + Math.round(rect.top + 56) + 'px)';
            }
        } catch (e) { }
        el.style.maxHeight = scrollMaxH;
        el.style.overflowY = 'auto';
        el.style.overflowX = 'hidden';
        el.style.padding = '0 6px 14px 0';
        el.style.boxSizing = 'border-box';
        if (p19) { p19.style.overflow = 'visible'; }

        var th = pluginHandler.deepfreeze.dfGetThemeColors();
        var esc = pluginHandler.deepfreeze.dfEscapeHtml;
        var entry = (pluginHandler.deepfreeze._cache && pluginHandler.deepfreeze._cache[nodeid]) ? pluginHandler.deepfreeze._cache[nodeid] : null;
        var uwf = (entry && entry.uwf) ? entry.uwf : null;
        var online = (typeof currentNode !== 'undefined' && currentNode && currentNode._id === nodeid && ((currentNode.conn & 1) !== 0));
        var rights = (typeof currentNode !== 'undefined' && currentNode && typeof GetNodeRights === 'function') ? GetNodeRights(currentNode) : 0xFFFFFFFF;
        var canControl = (rights === 0xFFFFFFFF) || ((rights & 8) !== 0) || ((rights & 16) !== 0);

        var curBadge = '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#475569;color:#fff;font-weight:bold;font-size:12px;">Consultando...</span>';
        var nextBadge = '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#475569;color:#fff;font-size:12px;">Desconocido</span>';
        var restartWarn = '';
        var overlayPct = 0;
        var overlayText = '0 / 0 MB';
        var exclHtml = '<div style="color:' + th.mutedText + ';font-size:12px;">Sin datos de exclusiones todavía.</div>';

        var formType = 'RAM';
        var formMax = 1024;
        var formWarn = 512;
        var formCrit = 900;
        var ovSummary = 'Tipo actual: — · Advertencia: — · Crítico: —';

        var btnNeutral = 'background:' + th.btnBg + ';color:' + th.btnText + ';border:1px solid ' + th.btnBorder + ';border-radius:5px;padding:6px 12px;cursor:pointer;font-size:13px;';
        var inputCss = 'padding:6px 8px;background:' + th.inputBg + ';color:' + th.inputText + ';border:1px solid ' + th.inputBorder + ';border-radius:4px;font-size:13px;box-sizing:border-box;';

        if (uwf && (uwf.available === true || uwf.available === false)) {
            if (uwf.available === false) {
                curBadge = '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#b45309;color:#fff;font-weight:bold;font-size:12px;">UWF no disponible</span>';
                nextBadge = '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#475569;color:#fff;font-size:12px;">Requiere preparación</span>';
            } else {
                curBadge = uwf.filter_enabled
                    ? '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#0284c7;color:#fff;font-weight:bold;font-size:12px;">CONGELADO (ON)</span>'
                    : '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#16a34a;color:#fff;font-weight:bold;font-size:12px;">DESCONGELADO (OFF)</span>';
                nextBadge = uwf.next_session_state
                    ? '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#0284c7;color:#fff;font-size:12px;">Congelado al reiniciar</span>'
                    : '<span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#16a34a;color:#fff;font-size:12px;">Descongelado al reiniciar</span>';

                if (uwf.needs_restart) {
                    restartWarn = '<div style="margin:0 0 12px 0;padding:10px 12px;border-radius:5px;background:' + th.warnBg + ';color:' + th.warnText + ';border:1px solid ' + th.warnBorder + ';font-weight:bold;font-size:13px;">' +
                        'Cambio pendiente: se requiere reiniciar el equipo para aplicar la nueva configuración (filtro / overlay).' +
                        '</div>';
                }

                var used = Number(uwf.overlay_used_mb || 0);
                var max = Number(uwf.overlay_max_mb || 0);
                overlayPct = (max > 0) ? Math.min(100, Math.round((used / max) * 100)) : 0;
                var tipoLabel = (uwf.overlay_type === 'DISK') ? 'Disco' : 'RAM';
                overlayText = used + ' MB / ' + max + ' MB (' + overlayPct + '%) · Tipo: ' + esc(tipoLabel);

                formType = (uwf.next_overlay_type === 'DISK' || uwf.overlay_type === 'DISK') ? 'DISK' : 'RAM';
                formMax = Number(uwf.next_overlay_max_mb || uwf.overlay_max_mb || 1024);
                formWarn = Number(uwf.next_overlay_warning_mb || uwf.overlay_warning_mb || Math.floor(formMax * 0.5));
                formCrit = Number(uwf.next_overlay_critical_mb || uwf.overlay_critical_mb || Math.max(formWarn, formMax - 128));
                if (formCrit >= formMax) formCrit = Math.max(1, formMax - 64);
                if (formWarn > formCrit) formWarn = Math.max(1, Math.floor(formCrit / 2));

                var curWarnVal = Number(uwf.overlay_warning_mb || 0);
                var curCritVal = Number(uwf.overlay_critical_mb || 0);
                var nextTipoLabel = (uwf.next_overlay_type === 'DISK') ? 'Disco' : 'RAM';
                ovSummary = 'Sesión actual: <b>' + esc(tipoLabel) + '</b> (Límite ' + max + ' MB · Adv. ' + curWarnVal + ' MB · Crít. ' + curCritVal + ' MB)';
                if (uwf.next_overlay_type && (uwf.next_overlay_type !== uwf.overlay_type || uwf.next_overlay_max_mb !== uwf.overlay_max_mb || uwf.next_overlay_warning_mb !== uwf.overlay_warning_mb || uwf.next_overlay_critical_mb !== uwf.overlay_critical_mb)) {
                    ovSummary += '<br/><span style="color:' + th.warnText + ';">Próxima sesión: <b>' + esc(nextTipoLabel) + '</b> (Límite ' + formMax + ' MB · Adv. ' + formWarn + ' MB · Crít. ' + formCrit + ' MB)</span>';
                }

                var list = Array.isArray(uwf.file_exclusions) ? uwf.file_exclusions : [];
                if (list.length === 0) {
                    exclHtml = '<div style="color:' + th.mutedText + ';font-size:12px;">No hay exclusiones configuradas.</div>';
                } else {
                    exclHtml = '<table style="width:100%;border-collapse:collapse;font-size:12px;color:' + th.bodyText + ';">';
                    for (var i = 0; i < list.length; i++) {
                        var p = list[i];
                        var encP = encodeURIComponent(p);
                        exclHtml += '<tr style="border-bottom:1px solid ' + th.rowBorder + ';">' +
                            '<td style="padding:6px 4px;font-family:monospace;word-break:break-all;">' + esc(p) + '</td>' +
                            '<td style="padding:6px 4px;text-align:right;white-space:nowrap;">' +
                            (canControl && online ? '<input type="button" value="Quitar" style="' + btnNeutral + 'padding:3px 9px;font-size:12px;" onclick="pluginHandler.deepfreeze.dfRemoveExclusion(\'' + esc(nodeid) + '\',\'' + encP + '\')" />' : '') +
                            '</td></tr>';
                    }
                    exclHtml += '</table>';
                }
            }
        }

        var disabledAttr = (!online || !canControl) ? ' disabled="disabled"' : '';
        var barColor = (overlayPct >= 80) ? '#dc2626' : ((overlayPct >= 50) ? '#ea580c' : '#0284c7');

        var html = '<div style="width:100%;max-width:1120px;box-sizing:border-box;padding:16px;font-family:inherit;color:' + th.bodyText + ';background:' + th.panelBg + ';border:1px solid ' + th.panelBorder + ';border-top:3px solid ' + th.accent + ';border-radius:8px;">';

        html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px;">';
        html += '<div><h3 style="margin:0;color:' + th.titleText + ';font-size:18px;">Deep Freeze — Unified Write Filter (UWF)</h3>' +
            '<div style="font-size:12px;color:' + th.mutedText + ';margin-top:2px;">Control de congelamiento, Overlay RAM/Disco y exclusiones persistentes</div></div>';
        html += '<input type="button" value="Actualizar estado" style="' + btnNeutral + '" onclick="pluginHandler.deepfreeze.dfRefreshDevice(\'' + esc(nodeid) + '\')"' + disabledAttr + ' />';
        html += '</div>';

        if (!online) {
            html += '<div style="margin-bottom:12px;padding:9px 12px;border-radius:5px;background:' + th.errBg + ';color:' + th.errText + ';border:1px solid ' + th.errBorder + ';font-size:13px;">Equipo desconectado. Conéctalo para consultar o aplicar cambios UWF.</div>';
        }
        if (uwf && uwf.available === false && uwf.note) {
            html += '<div style="margin-bottom:12px;padding:9px 12px;border-radius:5px;background:' + th.warnBg + ';color:' + th.warnText + ';border:1px solid ' + th.warnBorder + ';font-size:13px;">' + esc(uwf.note) + '</div>';
        }

        html += restartWarn;

        // Tarjetas de estado superior
        html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:12px;">';
        html += '<div style="padding:12px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;">' +
            '<div style="font-size:11px;color:' + th.mutedText + ';margin-bottom:6px;letter-spacing:0.4px;">ESTADO ACTUAL</div>' + curBadge + '</div>';
        html += '<div style="padding:12px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;">' +
            '<div style="font-size:11px;color:' + th.mutedText + ';margin-bottom:6px;letter-spacing:0.4px;">PRÓXIMA SESIÓN (TRAS REINICIAR)</div>' + nextBadge + '</div>';
        html += '<div style="padding:12px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;">' +
            '<div style="font-size:11px;color:' + th.mutedText + ';margin-bottom:6px;letter-spacing:0.4px;">VOLUMEN Y PREPARACIÓN</div>' +
            '<div style="font-size:13px;">Volumen <b>' + esc(uwf && uwf.protected_volume ? uwf.protected_volume : 'C:') + '</b>: ' + (uwf && uwf.volume_protected ? 'Protegido' : 'Sin proteger') + '</div>' +
            '<div style="font-size:12px;margin-top:4px;color:' + th.mutedText + ';">Inicio Rápido desactivado: <b style="color:' + th.bodyText + ';">' + (uwf && uwf.fast_startup_disabled ? 'Sí' : 'No') + '</b> · Agente excluido: <b style="color:' + th.bodyText + ';">' + (uwf && uwf.agent_excluded ? 'Sí' : 'No') + '</b></div>' +
            '</div>';
        html += '</div>';

        // Barra de consumo del Overlay
        html += '<div style="padding:12px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;margin-bottom:12px;">';
        html += '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:13px;margin-bottom:6px;"><span><b>Consumo del Overlay</b></span><span>' + overlayText + '</span></div>';
        html += '<div style="width:100%;height:10px;background:' + th.barTrack + ';border-radius:5px;overflow:hidden;">' +
            '<div style="width:' + overlayPct + '%;height:100%;background:' + barColor + ';"></div></div>';
        html += '<div style="font-size:12px;color:' + th.mutedText + ';margin-top:6px;">' + ovSummary + '</div>';
        html += '</div>';

        // Grid medio: Acciones de Control + Configuracion del Overlay
        html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;margin-bottom:12px;">';

        // Bloque Acciones de Control
        html += '<div style="padding:12px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;">';
        html += '<div style="font-weight:bold;margin-bottom:10px;color:' + th.titleText + ';">Acciones de Control</div>';
        html += '<div style="display:flex;flex-wrap:wrap;gap:8px;">';
        html += '<input type="button" value="Preparar UWF (1ra vez)" style="' + btnNeutral + '" onclick="pluginHandler.deepfreeze.dfSendDeviceOp(\'' + esc(nodeid) + '\',\'prepare\')"' + disabledAttr + ' />';
        html += '<input type="button" value="Congelar (Activar UWF)" style="background:#0284c7;color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfSendDeviceOp(\'' + esc(nodeid) + '\',\'freeze\')"' + disabledAttr + ' />';
        html += '<input type="button" value="Descongelar (Mantenimiento)" style="background:#16a34a;color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfSendDeviceOp(\'' + esc(nodeid) + '\',\'unfreeze\')"' + disabledAttr + ' />';
        html += '<input type="button" value="Reiniciar equipo" style="background:#dc2626;color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfSendDeviceOp(\'' + esc(nodeid) + '\',\'reboot\')"' + disabledAttr + ' />';
        html += '</div></div>';

        // Bloque Configuracion del Overlay
        html += '<div style="padding:12px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;">';
        html += '<div style="font-weight:bold;margin-bottom:8px;color:' + th.titleText + ';">Configuración del Overlay</div>';
        html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:8px;">';
        html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Tipo de almacenamiento</label>' +
            '<select id="dfDevOvType" style="' + inputCss + 'width:100%;"' + disabledAttr + '>' +
            '<option value="RAM"' + (formType === 'RAM' ? ' selected="selected"' : '') + '>RAM (Memoria)</option>' +
            '<option value="DISK"' + (formType === 'DISK' ? ' selected="selected"' : '') + '>Disco (Almacenamiento)</option>' +
            '</select></div>';
        html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Límite máximo (MB)</label>' +
            '<input id="dfDevOvMax" type="number" min="256" step="64" value="' + formMax + '" oninput="pluginHandler.deepfreeze.dfValidateOverlayInputs(\'dfDev\')" style="' + inputCss + 'width:100%;"' + disabledAttr + ' /></div>';
        html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Advertencia (MB)</label>' +
            '<input id="dfDevOvWarn" type="number" min="1" step="32" value="' + formWarn + '" oninput="pluginHandler.deepfreeze.dfValidateOverlayInputs(\'dfDev\')" style="' + inputCss + 'width:100%;"' + disabledAttr + ' /></div>';
        html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Advertencia crítica (MB)</label>' +
            '<input id="dfDevOvCrit" type="number" min="1" step="32" value="' + formCrit + '" oninput="pluginHandler.deepfreeze.dfValidateOverlayInputs(\'dfDev\')" style="' + inputCss + 'width:100%;"' + disabledAttr + ' /></div>';
        html += '</div>';
        html += '<div id="dfDevOvErr" style="display:none;margin-bottom:8px;padding:6px 8px;border-radius:4px;font-size:12px;background:' + th.errBg + ';color:' + th.errText + ';border:1px solid ' + th.errBorder + ';"></div>';
        html += '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">';
        html += '<span style="font-size:11px;color:' + th.mutedText + ';">Regla: 0 &lt; Advertencia ≤ Crítico &lt; Límite</span>';
        html += '<input type="button" value="Aplicar Overlay" style="background:' + th.accent + ';color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfApplyOverlayDevice(\'' + esc(nodeid) + '\')"' + disabledAttr + ' />';
        html += '</div></div>';

        html += '</div>';

        // Bloque Exclusiones Persistentes
        html += '<div style="padding:12px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;margin-bottom:12px;">';
        html += '<div style="font-weight:bold;margin-bottom:6px;color:' + th.titleText + ';">Exclusiones Persistentes (se conservan tras reiniciar)</div>';
        html += '<div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap;">' +
            '<input id="dfExclInput" type="text" placeholder="Ej: C:\\DatosPersistentes" style="' + inputCss + 'flex:1;min-width:220px;"' + disabledAttr + ' />' +
            '<input type="button" value="Agregar exclusión" style="' + btnNeutral + '" onclick="pluginHandler.deepfreeze.dfAddExclusion(\'' + esc(nodeid) + '\')"' + disabledAttr + ' />' +
            '</div>';
        html += exclHtml + '</div>';

        if (entry && entry.message) {
            var msgBg = entry.success ? th.okBg : th.errBg;
            var msgTx = entry.success ? th.okText : th.errText;
            var msgBd = entry.success ? th.okBorder : th.errBorder;
            html += '<div style="padding:9px 12px;border-radius:5px;font-size:12px;background:' + msgBg + ';color:' + msgTx + ';border:1px solid ' + msgBd + ';">' +
                '<b>Último resultado:</b> ' + esc(entry.message) + '</div>';
        }

        html += '</div>';
        el.innerHTML = html;
    };

    obj.dfRenderGroup = function (meshid) {
        var panel = document.getElementById('dfGroupPanel');
        if (!panel) return;

        var th = pluginHandler.deepfreeze.dfGetThemeColors();
        var esc = pluginHandler.deepfreeze.dfEscapeHtml;
        var btnNeutralG = 'background:' + th.btnBg + ';color:' + th.btnText + ';border:1px solid ' + th.btnBorder + ';border-radius:5px;padding:6px 12px;cursor:pointer;font-size:13px;';
        var inputCss = 'padding:6px 8px;background:' + th.inputBg + ';color:' + th.inputText + ';border:1px solid ' + th.inputBorder + ';border-radius:4px;font-size:13px;box-sizing:border-box;';

        var meshObj = (typeof meshes !== 'undefined' && meshes[meshid]) ? meshes[meshid] : null;
        var meshRights = (meshObj && typeof GetMeshRights === 'function') ? GetMeshRights(meshObj) : 0xFFFFFFFF;
        var canControl = (meshRights === 0xFFFFFFFF) || ((meshRights & 8) !== 0) || ((meshRights & 16) !== 0);

        var winNodes = [];
        if (typeof nodes !== 'undefined' && Array.isArray(nodes)) {
            for (var i = 0; i < nodes.length; i++) {
                if (nodes[i] && nodes[i].meshid === meshid && pluginHandler.deepfreeze.dfIsWindowsNode(nodes[i])) {
                    winNodes.push(nodes[i]);
                }
            }
        }

        var onlineCount = 0;
        var frozenCount = 0;
        var unfrozenCount = 0;
        var pendingCount = 0;
        var rowsHtml = '';

        for (var j = 0; j < winNodes.length; j++) {
            var n = winNodes[j];
            var isOn = ((n.conn & 1) !== 0);
            if (isOn) onlineCount++;
            var st = (pluginHandler.deepfreeze._cache && pluginHandler.deepfreeze._cache[n._id]) ? pluginHandler.deepfreeze._cache[n._id] : null;
            var u = st ? st.uwf : null;

            var estadoTxt = 'Sin datos';
            var proxTxt = '-';
            var overlayTxt = '-';
            if (u) {
                if (u.available === false) {
                    estadoTxt = 'UWF no disponible';
                } else {
                    if (u.filter_enabled) { frozenCount++; estadoTxt = 'Congelado (ON)'; }
                    else { unfrozenCount++; estadoTxt = 'Descongelado (OFF)'; }
                    proxTxt = u.next_session_state ? 'Congelado' : 'Descongelado';
                    if (u.needs_restart) { pendingCount++; proxTxt += ' (Reinicio pendiente)'; }
                    var tLbl = (u.overlay_type === 'DISK') ? 'Disco' : 'RAM';
                    overlayTxt = tLbl + ': ' + (u.overlay_used_mb || 0) + ' / ' + (u.overlay_max_mb || 0) + ' MB';
                }
            }

            rowsHtml += '<tr style="border-bottom:1px solid ' + th.rowBorder + ';">' +
                '<td style="padding:6px;">' + esc(n.name) + '</td>' +
                '<td style="padding:6px;">' + (isOn ? '<span style="color:#22c55e;font-weight:bold;">Conectado</span>' : '<span style="color:' + th.mutedText + ';">Desconectado</span>') + '</td>' +
                '<td style="padding:6px;">' + esc(estadoTxt) + '</td>' +
                '<td style="padding:6px;">' + esc(proxTxt) + '</td>' +
                '<td style="padding:6px;">' + esc(overlayTxt) + '</td>' +
                '</tr>';
        }

        var dis = (!canControl || onlineCount === 0) ? ' disabled="disabled"' : '';
        var gMsg = (pluginHandler.deepfreeze._groupMessages && pluginHandler.deepfreeze._groupMessages[meshid]) ? pluginHandler.deepfreeze._groupMessages[meshid] : null;

        var html = '<div style="margin-top:16px;margin-bottom:20px;padding:14px;border:1px solid ' + th.panelBorder + ';border-top:3px solid ' + th.accent + ';border-radius:8px;background:' + th.panelBg + ';color:' + th.bodyText + ';">';
        html += '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">';
        html += '<h3 style="margin:0;color:' + th.titleText + ';font-size:17px;">Control Deep Freeze (UWF) del Grupo</h3>';
        html += '<input type="button" value="Actualizar estado del grupo" style="' + btnNeutralG + '" onclick="pluginHandler.deepfreeze.dfRefreshGroup(\'' + esc(meshid) + '\')" />';
        html += '</div>';

        html += '<div style="font-size:12px;margin-bottom:10px;color:' + th.mutedText + ';">' +
            'Equipos Windows: <b style="color:' + th.bodyText + ';">' + winNodes.length + '</b> · Conectados: <b style="color:' + th.bodyText + ';">' + onlineCount + '</b> · ' +
            'Congelados: <b style="color:' + th.bodyText + ';">' + frozenCount + '</b> · Descongelados: <b style="color:' + th.bodyText + ';">' + unfrozenCount + '</b> · ' +
            'Reinicio pendiente: <b style="color:' + th.bodyText + ';">' + pendingCount + '</b></div>';

        if (canControl) {
            html += '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;">';
            html += '<input type="button" value="Preparar UWF (Todo el grupo)" style="' + btnNeutralG + '" onclick="pluginHandler.deepfreeze.dfSendGroupOp(\'' + esc(meshid) + '\',\'prepare\')"' + dis + ' />';
            html += '<input type="button" value="Congelar Todo el Grupo" style="background:#0284c7;color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfSendGroupOp(\'' + esc(meshid) + '\',\'freeze\')"' + dis + ' />';
            html += '<input type="button" value="Descongelar Todo el Grupo" style="background:#16a34a;color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfSendGroupOp(\'' + esc(meshid) + '\',\'unfreeze\')"' + dis + ' />';
            html += '<input type="button" value="Reiniciar Todo el Grupo" style="background:#dc2626;color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfSendGroupOp(\'' + esc(meshid) + '\',\'reboot\')"' + dis + ' />';
            html += '</div>';

            html += '<div style="padding:10px;background:' + th.cardBg + ';border:1px solid ' + th.cardBorder + ';border-radius:6px;margin-bottom:10px;">';
            html += '<div style="font-weight:bold;font-size:13px;margin-bottom:8px;color:' + th.titleText + ';">Configurar Overlay en Todo el Grupo</div>';
            html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:8px;">';
            html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Tipo</label>' +
                '<select id="dfGrpOvType" style="' + inputCss + 'width:100%;"' + dis + '><option value="RAM">RAM (Memoria)</option><option value="DISK">Disco (Almacenamiento)</option></select></div>';
            html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Límite máximo (MB)</label>' +
                '<input id="dfGrpOvMax" type="number" min="256" step="64" value="2048" oninput="pluginHandler.deepfreeze.dfValidateOverlayInputs(\'dfGrp\')" style="' + inputCss + 'width:100%;"' + dis + ' /></div>';
            html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Advertencia (MB)</label>' +
                '<input id="dfGrpOvWarn" type="number" min="1" step="32" value="1024" oninput="pluginHandler.deepfreeze.dfValidateOverlayInputs(\'dfGrp\')" style="' + inputCss + 'width:100%;"' + dis + ' /></div>';
            html += '<div><label style="display:block;font-size:11px;color:' + th.mutedText + ';margin-bottom:3px;">Advertencia crítica (MB)</label>' +
                '<input id="dfGrpOvCrit" type="number" min="1" step="32" value="1800" oninput="pluginHandler.deepfreeze.dfValidateOverlayInputs(\'dfGrp\')" style="' + inputCss + 'width:100%;"' + dis + ' /></div>';
            html += '</div>';
            html += '<div id="dfGrpOvErr" style="display:none;margin-bottom:8px;padding:6px 8px;border-radius:4px;font-size:12px;background:' + th.errBg + ';color:' + th.errText + ';border:1px solid ' + th.errBorder + ';"></div>';
            html += '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">';
            html += '<span style="font-size:11px;color:' + th.mutedText + ';">Regla: 0 &lt; Advertencia ≤ Crítico &lt; Límite</span>';
            html += '<input type="button" value="Aplicar Overlay al Grupo" style="background:' + th.accent + ';color:#fff;border:0;padding:6px 12px;border-radius:5px;cursor:pointer;font-size:13px;" onclick="pluginHandler.deepfreeze.dfApplyOverlayGroup(\'' + esc(meshid) + '\')"' + dis + ' />';
            html += '</div></div>';
        }

        if (gMsg && gMsg.text) {
            html += '<div style="margin-bottom:10px;padding:8px 10px;border-radius:4px;font-size:12px;background:' + th.infoBg + ';color:' + th.infoText + ';border:1px solid ' + th.infoBorder + ';">' +
                esc(gMsg.text) + '</div>';
        }

        if (winNodes.length === 0) {
            html += '<div style="font-size:12px;color:' + th.mutedText + ';">No hay equipos Windows registrados en este grupo.</div>';
        } else {
            html += '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12px;color:' + th.bodyText + ';">' +
                '<thead><tr style="text-align:left;border-bottom:2px solid ' + th.panelBorder + ';color:' + th.mutedText + ';">' +
                '<th style="padding:6px;">Equipo</th>' +
                '<th style="padding:6px;">Conexión</th>' +
                '<th style="padding:6px;">Estado UWF</th>' +
                '<th style="padding:6px;">Próxima sesión</th>' +
                '<th style="padding:6px;">Overlay</th>' +
                '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
        }

        html += '</div>';
        panel.innerHTML = html;
    };

    return obj;
};
