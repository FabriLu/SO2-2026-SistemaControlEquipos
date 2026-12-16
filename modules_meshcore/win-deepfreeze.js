/*
 * Modulo de agente Windows (Duktape ES5) para Deep Freeze (UWF - uwfmgr.exe).
 * Ejecuta binarios nativos Win32 (uwfmgr.exe, reg.exe, shutdown.exe) sin levantar
 * PowerShell/.NET en operaciones normales, evitando System.OutOfMemoryException
 * en equipos congelados con memoria limitada.
 */
'use strict';

var _opBusy = {};
var _pendingStatus = null;

function getMeshAgent() {
    try { return require('MeshAgent'); } catch (e) { return null; }
}

function getAgentInstallDir() {
    try {
        var ep = process.execPath || '';
        var idx = ep.lastIndexOf('\\');
        if (idx > 0) { return ep.substring(0, idx); }
    } catch (e) { }
    return 'C:\\Program Files\\Mesh Agent';
}

function getWinRoot() {
    return process.env['SystemRoot'] || process.env['windir'] || 'C:\\Windows';
}

function findExe(relSys32, relSysnative) {
    var fs = require('fs');
    var root = getWinRoot();
    var pNat = root + '\\Sysnative\\' + relSysnative;
    var pSys = root + '\\System32\\' + relSys32;
    try { if (fs.existsSync(pNat)) { return pNat; } } catch (e) { }
    try { if (fs.existsSync(pSys)) { return pSys; } } catch (e) { }
    return null;
}

function findUwfExe() {
    return findExe('uwfmgr.exe', 'uwfmgr.exe');
}

function findRegExe() {
    return findExe('reg.exe', 'reg.exe') || (getWinRoot() + '\\System32\\reg.exe');
}

function findShutdownExe() {
    return findExe('shutdown.exe', 'shutdown.exe') || (getWinRoot() + '\\System32\\shutdown.exe');
}

function findPowerShellExe() {
    return findExe('WindowsPowerShell\\v1.0\\powershell.exe', 'WindowsPowerShell\\v1.0\\powershell.exe')
        || (getWinRoot() + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
}

function quoteWinArg(arg) {
    var s = String(arg == null ? '' : arg);
    if (s.length > 0 && !/[\s"]/.test(s)) { return s; }
    return '"' + s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1') + '"';
}

function execNative(exePath, args, cb, timeoutMs) {
    var parts = exePath.split('\\');
    var exeName = parts[parts.length - 1];
    var fullArgs = [exeName];
    var rawArgs = args || [];
    for (var ai = 0; ai < rawArgs.length; ai++) {
        fullArgs.push(quoteWinArg(rawArgs[ai]));
    }

    var child;
    var finished = false;
    var timer = null;
    function finish(code, out) {
        if (finished) return;
        finished = true;
        if (timer) { try { clearTimeout(timer); } catch (e) { } timer = null; }
        cb(code, out);
    }

    try {
        child = require('child_process').execFile(exePath, fullArgs, {});
    } catch (ex) {
        finish(-1, String(ex));
        return;
    }

    try { if (child.stdin && typeof child.stdin.end === 'function') { child.stdin.end(); } } catch (e) { }
    child.stdout.str = '';
    child.stderr.str = '';
    child.stdout.on('data', function (c) { this.str += c.toString(); });
    child.stderr.on('data', function (c) { this.str += c.toString(); });
    child.on('error', function (err) {
        finish(-1, String(err));
    });
    child.on('exit', function (code) {
        var out = ((child.stdout.str || '') + '\n' + (child.stderr.str || '')).replace(/\0/g, '');
        finish((typeof code === 'number') ? code : 0, out);
    });

    var limitMs = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 8000;
    timer = setTimeout(function () {
        try { if (typeof child.kill === 'function') { child.kill(); } } catch (e) { }
        var partial = ((child.stdout.str || '') + '\n' + (child.stderr.str || '')).replace(/\0/g, '');
        finish(-2, 'Timeout (' + Math.round(limitMs / 1000) + 's) ejecutando ' + exeName + (partial ? (': ' + cleanUwfOutput(partial)) : ''));
    }, limitMs);
}

function checkFastStartupDisabled(cb) {
    try {
        var winReg = require('win-registry');
        if (winReg && winReg.HKEY && typeof winReg.QueryKey === 'function') {
            var val = winReg.QueryKey(winReg.HKEY.LocalMachine, 'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power', 'HiberbootEnabled');
            if (typeof val === 'number' || (typeof val === 'string' && /^\d+$/.test(val))) {
                cb(Number(val) === 0);
                return;
            }
        }
    } catch (e) { }

    var regExe = findRegExe();
    execNative(regExe, ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power', '/v', 'HiberbootEnabled'], function (code, out) {
        if (code !== 0) { cb(false); return; }
        var m = out.match(/HiberbootEnabled\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i);
        if (m && parseInt(m[1], 16) === 0) { cb(true); return; }
        cb(false);
    }, 3500);
}

function parseMbFromLine(l) {
    var mm = l.match(/(\d+)\s*(mb|kb|gb)?/);
    if (!mm) return null;
    var val = parseInt(mm[1], 10);
    var unit = mm[2] || 'mb';
    if (unit === 'gb') val = val * 1024;
    else if (unit === 'kb') val = Math.round((val / 1024) * 10) / 10;
    return val;
}

function parseUwfOutputs(rawConfig, rawOverlay, fastDisabled, agentDir) {
    var block = '';
    var section = 'current';
    var curFilter = false;
    var nextFilter = false;
    var curFound = false;
    var nextFound = false;

    var curOvType = 'RAM';
    var nextOvType = 'RAM';
    var nextOvTypeFound = false;
    var curOvMax = 1024;
    var nextOvMax = 1024;
    var nextOvMaxFound = false;
    var curOvWarn = 512;
    var nextOvWarn = 512;
    var nextOvWarnFound = false;
    var curOvCrit = 1024;
    var nextOvCrit = 1024;
    var nextOvCritFound = false;

    var overlayUsedMb = 0;
    var volProtected = false;
    var inTargetVol = false;
    var exclusions = [];
    var exclSeen = {};
    var inExcl = false;

    var lines = String(rawConfig || '').split(/\r?\n/);
    var i;
    for (i = 0; i < lines.length; i++) {
        var t = lines[i].replace(/^\s+|\s+$/g, '');
        var l = t.toLowerCase();

        if (l.indexOf('filter settings') >= 0 || /configuraci.n de filtro/.test(l)) { block = 'filter'; inExcl = false; inTargetVol = false; continue; }
        if (l.indexOf('overlay settings') >= 0 || /configuraci.n de superposici.n/.test(l)) { block = 'overlay'; inExcl = false; inTargetVol = false; continue; }
        if (l.indexOf('volume settings') >= 0 || /configuraci.n de volumen/.test(l)) { block = 'volume'; inExcl = false; inTargetVol = false; continue; }
        if (l.indexOf('file exclusions') >= 0 || /exclusiones de archivo/.test(l)) { block = 'exclusions'; inExcl = true; inTargetVol = false; continue; }
        if (l.indexOf('registry exclusions') >= 0 || /exclusiones del registro/.test(l)) { block = 'registry'; inExcl = false; inTargetVol = false; continue; }

        if (l.indexOf('current session') >= 0 || /sesi.n actual/.test(l)) {
            section = 'current';
            inExcl = (block === 'exclusions');
            inTargetVol = false;
            continue;
        }
        if (l.indexOf('next session') >= 0 || /pr.xima sesi.n/.test(l) || /siguiente sesi.n/.test(l) || /sesi.n siguiente/.test(l)) {
            section = 'next';
            inExcl = (block === 'exclusions');
            inTargetVol = false;
            continue;
        }

        var fm = l.match(/(?:filter state|estado del? filtro)\s*:\s*(on|off|activado|desactivado|habilitado|deshabilitado|enabled|disabled)/);
        if (fm) {
            var isOn = /^(on|activado|habilitado|enabled)$/.test(fm[1]);
            if (section === 'next') { nextFilter = isOn; nextFound = true; }
            else { curFilter = isOn; curFound = true; }
            continue;
        }

        if (/^type\s*:/.test(l) || /^tipo\s*:/.test(l) || l.indexOf('overlay type') >= 0 || /tipo de superposici.n/.test(l)) {
            var ovT = (l.indexOf('disk') >= 0 || l.indexOf('disco') >= 0) ? 'DISK' : 'RAM';
            if (section === 'next') { nextOvType = ovT; nextOvTypeFound = true; }
            else { curOvType = ovT; }
            continue;
        }

        if (l.indexOf('maximum size') >= 0 || l.indexOf('maximum overlay size') >= 0 || /tama.o m.ximo/.test(l)) {
            var maxVal = parseMbFromLine(l);
            if (maxVal !== null) {
                if (section === 'next') { nextOvMax = maxVal; nextOvMaxFound = true; }
                else { curOvMax = maxVal; }
            }
            continue;
        }

        if (l.indexOf('warning threshold') >= 0 || /umbral de advertencia/.test(l)) {
            var warnVal = parseMbFromLine(l);
            if (warnVal !== null) {
                if (section === 'next') { nextOvWarn = warnVal; nextOvWarnFound = true; }
                else { curOvWarn = warnVal; }
            }
            continue;
        }

        if (l.indexOf('critical threshold') >= 0 || /umbral cr.tico/.test(l)) {
            var critVal = parseMbFromLine(l);
            if (critVal !== null) {
                if (section === 'next') { nextOvCrit = critVal; nextOvCritFound = true; }
                else { curOvCrit = critVal; }
            }
            continue;
        }

        if (/volume\b.*\[?c:\]?/.test(l) || /volumen\b.*\[?c:\]?/.test(l)) {
            inTargetVol = true;
            if ((l.indexOf('protected') >= 0 || l.indexOf('protegido') >= 0) &&
                l.indexOf('unprotected') === -1 && l.indexOf('no protegido') === -1 && l.indexOf('sin proteger') === -1) {
                if (section === 'current' || !volProtected) volProtected = true;
            }
            continue;
        }

        if (inTargetVol && (l.indexOf('volume state') >= 0 || l.indexOf('estado del volumen') >= 0)) {
            if (/:\s*(protected|protegido)/.test(l) &&
                l.indexOf('unprotected') === -1 && l.indexOf('no protegido') === -1 && l.indexOf('sin proteger') === -1) {
                if (section === 'current' || !volProtected) volProtected = true;
            }
            continue;
        }

        if (inExcl) {
            if (t === '' || t.charAt(t.length - 1) === ':' || l.indexOf('no file exclusions') >= 0 || l.indexOf('no hay exclusiones') >= 0) {
                if (t !== '' && t.charAt(t.length - 1) === ':') inExcl = false;
                continue;
            }
            if (/^[A-Za-z]:\\/.test(t) || t.charAt(0) === '\\') {
                var key = t.toLowerCase();
                if (!exclSeen[key]) {
                    exclSeen[key] = true;
                    exclusions.push(t);
                }
            }
        }
    }

    if (!nextFound && curFound) nextFilter = curFilter;
    if (!nextOvTypeFound) nextOvType = curOvType;
    if (!nextOvMaxFound) nextOvMax = curOvMax;
    if (!nextOvWarnFound) nextOvWarn = curOvWarn;
    if (!nextOvCritFound) nextOvCrit = curOvCrit;

    var om = String(rawOverlay || '').match(/(?:Overlay consumption|consumption|consumo|uso)[^\d]*(\d+)\s*(MB|KB|GB)?/i);
    if (!om) {
        om = String(rawConfig || '').match(/(?:Overlay consumption|Uso de superposici.n|Consumo de la superposici.n)\s*:\s*(\d+)\s*(MB|KB|GB)?/i);
    }
    if (om) {
        var u = parseFloat(om[1]);
        var uu = (om[2] || 'MB').toUpperCase();
        if (uu === 'KB') overlayUsedMb = Math.round((u / 1024) * 10) / 10;
        else if (uu === 'GB') overlayUsedMb = Math.round(u * 1024 * 10) / 10;
        else overlayUsedMb = Math.round(u * 10) / 10;
    }

    var agentExcl = false;
    var agentNorm = String(agentDir || '').replace(/\\+$/, '').toLowerCase();
    var agentRel = agentNorm.replace(/^[a-z]:/, '');
    for (i = 0; i < exclusions.length; i++) {
        var en = String(exclusions[i]).replace(/\\+$/, '').toLowerCase();
        if (agentNorm && (en === agentNorm || en === agentRel)) {
            agentExcl = true;
            break;
        }
    }

    var needsRestart = (curFilter !== nextFilter)
        || (curOvType !== nextOvType)
        || (curOvMax !== nextOvMax)
        || (curOvWarn !== nextOvWarn)
        || (curOvCrit !== nextOvCrit);

    return {
        available: true,
        filter_enabled: curFilter,
        next_session_state: nextFilter,
        needs_restart: needsRestart,
        overlay_type: curOvType,
        next_overlay_type: nextOvType,
        overlay_used_mb: overlayUsedMb,
        overlay_max_mb: curOvMax,
        next_overlay_max_mb: nextOvMax,
        overlay_warning_mb: curOvWarn,
        next_overlay_warning_mb: nextOvWarn,
        overlay_critical_mb: curOvCrit,
        next_overlay_critical_mb: nextOvCrit,
        volume_protected: volProtected,
        protected_volume: 'C:',
        file_exclusions: exclusions,
        fast_startup_disabled: !!fastDisabled,
        agent_excluded: agentExcl,
        note: ''
    };
}

function toBoolFlag(v) {
    return (v === true || v === -1 || v === 1 || String(v).toLowerCase() === 'true' || v === '1');
}

function parseExclusionsText(rawText, agentDir) {
    var lines = String(rawText || '').split(/\r?\n/);
    var exclusions = [];
    var seen = {};
    var i;
    for (i = 0; i < lines.length; i++) {
        var t = lines[i].replace(/^\s+|\s+$/g, '');
        var l = t.toLowerCase();
        if (!t || t.charAt(t.length - 1) === ':' || l.indexOf('no file exclusions') >= 0 || l.indexOf('no hay exclusiones') >= 0) continue;
        if (/^[A-Za-z]:\\/.test(t) || t.charAt(0) === '\\') {
            var key = t.toLowerCase();
            if (!seen[key]) { seen[key] = true; exclusions.push(t); }
        }
    }
    var agentExcl = false;
    var agentNorm = String(agentDir || '').replace(/\\+$/, '').toLowerCase();
    var agentRel = agentNorm.replace(/^[a-z]:/, '');
    for (i = 0; i < exclusions.length; i++) {
        var en = String(exclusions[i]).replace(/\\+$/, '').toLowerCase();
        if (en === agentNorm || en === agentRel || en.indexOf('mesh agent') >= 0) {
            agentExcl = true;
            break;
        }
    }
    return { list: exclusions, agentExcluded: agentExcl };
}

function queryUwfViaWmi(fastDisabled, agentDir) {
    var wmi = null;
    try { wmi = require('win-wmi-fixed'); } catch (e) { return null; }
    if (!wmi || typeof wmi.query !== 'function') return null;

    var ns = 'ROOT\\standardcimv2\\embedded';
    try {
        var filters = wmi.query(ns, 'SELECT CurrentEnabled, NextEnabled FROM UWF_Filter', ['CurrentEnabled', 'NextEnabled'], false, 2500);
        if (!filters || !filters.length) return null;
        var fRow = filters[0];
        var curFilter = toBoolFlag(fRow.CurrentEnabled);
        var nextFilter = (fRow.NextEnabled !== undefined && fRow.NextEnabled !== null) ? toBoolFlag(fRow.NextEnabled) : curFilter;

        var ovConfigs = wmi.query(ns, 'SELECT CurrentSession, Type, MaximumSize FROM UWF_OverlayConfig', ['CurrentSession', 'Type', 'MaximumSize'], false, 2500);
        if (!ovConfigs || !ovConfigs.length) return null;

        var curOvType = 'RAM';
        var nextOvType = 'RAM';
        var curOvMax = 1024;
        var nextOvMax = 1024;
        var hasNextCfg = false;
        for (var ci = 0; ci < ovConfigs.length; ci++) {
            var cfg = ovConfigs[ci];
            var isCur = toBoolFlag(cfg.CurrentSession);
            var tStr = (Number(cfg.Type) === 1) ? 'DISK' : 'RAM';
            var szMb = Number(cfg.MaximumSize) || 1024;
            if (isCur) { curOvType = tStr; curOvMax = szMb; }
            else { nextOvType = tStr; nextOvMax = szMb; hasNextCfg = true; }
        }
        if (!hasNextCfg) { nextOvType = curOvType; nextOvMax = curOvMax; }

        var ovStats = wmi.query(ns, 'SELECT OverlayConsumption, WarningOverlayThreshold, CriticalOverlayThreshold FROM UWF_Overlay', ['OverlayConsumption', 'WarningOverlayThreshold', 'CriticalOverlayThreshold'], false, 2500);
        var usedMb = 0;
        var warnMb = Math.min(512, Math.max(1, Math.floor(curOvMax / 2)));
        var critMb = Math.max(warnMb, curOvMax - 64);
        if (ovStats && ovStats.length > 0) {
            var st = ovStats[0];
            if (typeof st.OverlayConsumption === 'number') usedMb = Math.round(st.OverlayConsumption * 10) / 10;
            if (typeof st.WarningOverlayThreshold === 'number' && st.WarningOverlayThreshold > 0) warnMb = st.WarningOverlayThreshold;
            if (typeof st.CriticalOverlayThreshold === 'number' && st.CriticalOverlayThreshold > 0) critMb = st.CriticalOverlayThreshold;
        }

        var volProtected = false;
        try {
            var vols = wmi.query(ns, 'SELECT CurrentSession, DriveLetter, Protected FROM UWF_Volume', ['CurrentSession', 'DriveLetter', 'Protected'], false, 2500);
            if (vols && vols.length) {
                for (var vi = 0; vi < vols.length; vi++) {
                    var dl = String(vols[vi].DriveLetter || '').toUpperCase();
                    if (dl.indexOf('C:') >= 0 && toBoolFlag(vols[vi].CurrentSession) && toBoolFlag(vols[vi].Protected)) {
                        volProtected = true;
                    }
                }
            }
        } catch (ve) { }

        return {
            available: true,
            filter_enabled: curFilter,
            next_session_state: nextFilter,
            needs_restart: (curFilter !== nextFilter) || (curOvType !== nextOvType) || (curOvMax !== nextOvMax),
            overlay_type: curOvType,
            next_overlay_type: nextOvType,
            overlay_used_mb: usedMb,
            overlay_max_mb: curOvMax,
            next_overlay_max_mb: nextOvMax,
            overlay_warning_mb: warnMb,
            next_overlay_warning_mb: warnMb,
            overlay_critical_mb: critMb,
            next_overlay_critical_mb: critMb,
            volume_protected: volProtected,
            protected_volume: 'C:',
            file_exclusions: [],
            fast_startup_disabled: !!fastDisabled,
            agent_excluded: false
        };
    } catch (wmiErr) {
        return null;
    }
}

function queryUwfStatus(cb) {
    var uwfExe = findUwfExe();
    var agentDir = getAgentInstallDir();
    checkFastStartupDisabled(function (fastDisabled) {
        if (!uwfExe) {
            cb(true, {
                available: false,
                filter_enabled: false,
                next_session_state: false,
                needs_restart: false,
                overlay_type: 'NONE',
                next_overlay_type: 'NONE',
                overlay_used_mb: 0,
                overlay_max_mb: 0,
                next_overlay_max_mb: 0,
                overlay_warning_mb: 0,
                next_overlay_warning_mb: 0,
                overlay_critical_mb: 0,
                next_overlay_critical_mb: 0,
                volume_protected: false,
                protected_volume: 'C:',
                file_exclusions: [],
                fast_startup_disabled: fastDisabled,
                agent_excluded: false,
                note: 'uwfmgr.exe no encontrado. Requiere Windows Enterprise, IoT Enterprise o Education y habilitar la caracteristica UWF.'
            }, '');
            return;
        }

        var fastObj = queryUwfViaWmi(fastDisabled, agentDir);
        if (fastObj) {
            execNative(uwfExe, ['file', 'get-exclusions'], function (rcEx, rawEx) {
                if (rcEx === 0 && rawEx) {
                    var parsedEx = parseExclusionsText(rawEx, agentDir);
                    fastObj.file_exclusions = parsedEx.list;
                    fastObj.agent_excluded = parsedEx.agentExcluded;
                }
                cb(true, fastObj, '');
            }, 4500);
            return;
        }

        execNative(uwfExe, ['get-config'], function (c1, rawCfg) {
            var lowerCfg = rawCfg.toLowerCase();
            if (c1 !== 0 || lowerCfg.indexOf('command failed') >= 0 || lowerCfg.indexOf('in progress') >= 0) {
                var errLine = rawCfg.replace(/Unified Write Filter Configuration Utility[^\r\n]*/gi, '')
                    .replace(/Copyright[^\r\n]*/gi, '')
                    .replace(/^\s+|\s+$/g, '');
                cb(false, null, errLine || ('uwfmgr get-config devolvio codigo ' + c1));
                return;
            }
            execNative(uwfExe, ['overlay', 'get-consumption'], function (c2, rawOv) {
                var uwfObj = parseUwfOutputs(rawCfg, rawOv, fastDisabled, agentDir);
                cb(true, uwfObj, '');
            }, 5000);
        }, 8000);
    });
}

function cleanUwfOutput(str) {
    return String(str || '')
        .replace(/Unified Write Filter Configuration Utility[^\r\n]*/gi, '')
        .replace(/Copyright[^\r\n]*/gi, '')
        .replace(/\s+/g, ' ')
        .replace(/^\s+|\s+$/g, '');
}

function validateOverlayParams(ov) {
    if (!ov || typeof ov !== 'object') {
        return { ok: false, error: 'Faltan parametros de configuracion del Overlay.' };
    }
    var typeUpper = String(ov.type || '').toUpperCase();
    if (typeUpper !== 'RAM' && typeUpper !== 'DISK') {
        return { ok: false, error: 'El tipo de Overlay debe ser RAM o DISK.' };
    }
    var maxMb = Number(ov.maxMb);
    var warnMb = Number(ov.warningMb);
    var critMb = Number(ov.criticalMb);
    if (isNaN(maxMb) || isNaN(warnMb) || isNaN(critMb) ||
        Math.floor(maxMb) !== maxMb || Math.floor(warnMb) !== warnMb || Math.floor(critMb) !== critMb) {
        return { ok: false, error: 'El limite y los umbrales deben ser numeros enteros en MB.' };
    }
    if (maxMb < 256 || maxMb > 1048576) {
        return { ok: false, error: 'El limite maximo debe estar entre 256 MB y 1048576 MB.' };
    }
    if (warnMb <= 0 || critMb <= 0) {
        return { ok: false, error: 'Los umbrales de advertencia y critico deben ser mayores a 0 MB.' };
    }
    if (warnMb > critMb) {
        return { ok: false, error: 'La advertencia regular no puede ser mayor al umbral critico.' };
    }
    if (critMb >= maxMb) {
        return { ok: false, error: 'El umbral critico debe ser menor al limite maximo (no puede ser igual ni mayor).' };
    }
    return {
        ok: true,
        typeArg: (typeUpper === 'DISK') ? 'Disk' : 'RAM',
        typeNorm: typeUpper,
        maxMb: maxMb,
        warningMb: warnMb,
        criticalMb: critMb
    };
}

function sendResponse(meshObj, payload) {
    var target = (meshObj && typeof meshObj.SendCommand === 'function') ? meshObj : getMeshAgent();
    if (target && typeof target.SendCommand === 'function') {
        try { target.SendCommand(payload); } catch (e) { }
    }
}

function runSequence(steps, idx, results, cb) {
    if (idx >= steps.length) { cb(results); return; }
    var st = steps[idx];
    execNative(st.exe, st.args, function (rc, out) {
        results.push({ label: st.label, rc: rc, out: cleanUwfOutput(out) });
        runSequence(steps, idx + 1, results, cb);
    });
}

function runPrepareWithDisablingFastStartup(op, requestId, meshObj) {
    var regExe = findRegExe();
    var agentDir = getAgentInstallDir();
    var msgs = [];
    var overallSuccess = true;

    execNative(regExe, [
        'add', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power',
        '/v', 'HiberbootEnabled', '/t', 'REG_DWORD', '/d', '0', '/f'
    ], function (rcReg, outReg) {
        if (rcReg === 0) msgs.push('Inicio Rapido (Fast Startup) desactivado.');
        else msgs.push('Aviso HiberbootEnabled: ' + cleanUwfOutput(outReg));

        var uwfAlready = findUwfExe();
        if (uwfAlready) {
            execNative(uwfAlready, ['file', 'add-exclusion', agentDir], function (rcEx, outEx) {
                msgs.push('Caracteristica UWF ya instalada.');
                msgs.push('Exclusion MeshAgent (' + agentDir + '): ' + cleanUwfOutput(outEx));
                queryUwfStatus(function (ok, uwfObj, errTxt) {
                    sendResponse(meshObj, {
                        action: 'plugin',
                        plugin: 'deepfreeze',
                        method: 'agentResult',
                        op: op,
                        requestId: requestId || null,
                        success: overallSuccess && ok,
                        message: msgs.join(' | ') + (errTxt ? (' | ' + errTxt) : ''),
                        uwf: uwfObj
                    });
                });
            });
            return;
        }

        var psExe = findPowerShellExe();
        var fs = require('fs');
        var tmpDir = process.env['TEMP'] || process.env['TMP'] || (getWinRoot() + '\\Temp');
        var tmpScript = tmpDir + '\\mesh_df_prep_' + Date.now() + '.ps1';
        var psCode = [
            '$ErrorActionPreference = "Stop"',
            '$ProgressPreference = "SilentlyContinue"',
            'Enable-WindowsOptionalFeature -Online -FeatureName "Client-UnifiedWriteFilter" -All -NoRestart | Out-Null',
            'Write-Output "UWF_ENABLED_OK"'
        ].join('\r\n');
        try { fs.writeFileSync(tmpScript, psCode); } catch (we) { }

        execNative(psExe, ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpScript], function (rcPs, outPs) {
            try { fs.unlinkSync(tmpScript); } catch (de) { }
            if (rcPs === 0 && outPs.indexOf('UWF_ENABLED_OK') >= 0) {
                msgs.push('Caracteristica UWF habilitada. Reinicie el equipo una vez para completar la instalacion.');
            } else {
                overallSuccess = false;
                msgs.push('No se pudo habilitar UWF (verifique que Windows sea Enterprise, IoT Enterprise o Education): ' + cleanUwfOutput(outPs));
            }
            queryUwfStatus(function (ok, uwfObj) {
                sendResponse(meshObj, {
                    action: 'plugin',
                    plugin: 'deepfreeze',
                    method: 'agentResult',
                    op: op,
                    requestId: requestId || null,
                    success: overallSuccess,
                    message: msgs.join(' | '),
                    uwf: uwfObj
                });
            });
        }, 120000);
    });
}

function runOp(op, targetPath, extraOverlay, requestId, meshObj) {
    if (process.platform !== 'win32') {
        sendResponse(meshObj, {
            action: 'plugin',
            plugin: 'deepfreeze',
            method: 'agentResult',
            op: op,
            requestId: requestId || null,
            success: false,
            message: 'Deep Freeze (UWF) solo es compatible con sistemas Windows.',
            uwf: { available: false }
        });
        return;
    }

    if (op === 'status') {
        var nowTs = Date.now();
        if (_opBusy['status'] && (nowTs - _opBusy['status'] < 15000)) {
            _pendingStatus = { requestId: requestId || null, meshObj: meshObj };
            return;
        }
        _opBusy['status'] = nowTs;
        queryUwfStatus(function (ok, uwfObj, errTxt) {
            _opBusy['status'] = 0;
            var payload = {
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'agentResult',
                op: 'status',
                requestId: requestId || null,
                success: ok,
                message: ok ? 'Estado UWF actualizado.' : ('Error consultando UWF: ' + errTxt),
                uwf: uwfObj
            };
            sendResponse(meshObj, payload);
            if (_pendingStatus) {
                var pend = _pendingStatus;
                _pendingStatus = null;
                if (pend.requestId !== requestId) {
                    payload.requestId = pend.requestId;
                    sendResponse(pend.meshObj || meshObj, payload);
                }
            }
        });
        return;
    }

    if (op === 'prepare') {
        runPrepareWithDisablingFastStartup(op, requestId, meshObj);
        return;
    }

    if (op === 'reboot') {
        var sdExe = findShutdownExe();
        execNative(sdExe, ['/r', '/f', '/t', '3', '/c', 'MeshCentral Deep Freeze: Reinicio solicitado por administrador'], function (rc, out) {
            var ok = (rc === 0);
            sendResponse(meshObj, {
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'agentResult',
                op: 'reboot',
                requestId: requestId || null,
                success: ok,
                message: ok ? 'Reinicio forzado programado en 3 segundos.' : ('Reinicio via API del agente (' + cleanUwfOutput(out) + ')'),
                uwf: null
            });
            if (!ok) {
                var targetMesh = (meshObj && typeof meshObj.ExecPowerState === 'function') ? meshObj : getMeshAgent();
                if (targetMesh && typeof targetMesh.ExecPowerState === 'function') {
                    try { targetMesh.ExecPowerState(3, 1); } catch (pwrErr) { }
                }
            }
        });
        return;
    }

    var uwfExe = findUwfExe();
    if (!uwfExe) {
        queryUwfStatus(function (ok, uwfObj) {
            sendResponse(meshObj, {
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'agentResult',
                op: op,
                requestId: requestId || null,
                success: false,
                message: 'uwfmgr.exe no esta disponible. Ejecute primero Preparar UWF y reinicie el equipo.',
                uwf: uwfObj
            });
        });
        return;
    }

    if (op === 'configure_overlay') {
        var valRes = validateOverlayParams(extraOverlay);
        if (!valRes.ok) {
            sendResponse(meshObj, {
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'agentResult',
                op: 'configure_overlay',
                requestId: requestId || null,
                success: false,
                message: valRes.error,
                uwf: null
            });
            return;
        }
        queryUwfStatus(function (qOk, curUwf) {
            var oldMax = (curUwf && typeof curUwf.next_overlay_max_mb === 'number' && curUwf.next_overlay_max_mb > 0)
                ? curUwf.next_overlay_max_mb
                : ((curUwf && typeof curUwf.overlay_max_mb === 'number' && curUwf.overlay_max_mb > 0) ? curUwf.overlay_max_mb : 1024);
            var oldCrit = (curUwf && typeof curUwf.next_overlay_critical_mb === 'number' && curUwf.next_overlay_critical_mb > 0)
                ? curUwf.next_overlay_critical_mb
                : ((curUwf && typeof curUwf.overlay_critical_mb === 'number' && curUwf.overlay_critical_mb > 0) ? curUwf.overlay_critical_mb : Math.max(1, oldMax - 64));

            var steps = [
                { label: 'Tipo (' + valRes.typeArg + ')', exe: uwfExe, args: ['overlay', 'set-type', valRes.typeArg] }
            ];
            // Orden en 3 fases para que ninguna transicion intermedia viole advertencia <= critico < limite
            if (valRes.maxMb > oldMax) {
                steps.push({ label: 'Limite (' + valRes.maxMb + ' MB)', exe: uwfExe, args: ['overlay', 'set-size', String(valRes.maxMb)] });
            }
            if (valRes.criticalMb >= oldCrit) {
                steps.push({ label: 'Critico (' + valRes.criticalMb + ' MB)', exe: uwfExe, args: ['overlay', 'set-criticalthreshold', String(valRes.criticalMb)] });
                steps.push({ label: 'Advertencia (' + valRes.warningMb + ' MB)', exe: uwfExe, args: ['overlay', 'set-warningthreshold', String(valRes.warningMb)] });
            } else {
                steps.push({ label: 'Advertencia (' + valRes.warningMb + ' MB)', exe: uwfExe, args: ['overlay', 'set-warningthreshold', String(valRes.warningMb)] });
                steps.push({ label: 'Critico (' + valRes.criticalMb + ' MB)', exe: uwfExe, args: ['overlay', 'set-criticalthreshold', String(valRes.criticalMb)] });
            }
            if (valRes.maxMb <= oldMax) {
                steps.push({ label: 'Limite (' + valRes.maxMb + ' MB)', exe: uwfExe, args: ['overlay', 'set-size', String(valRes.maxMb)] });
            }

            runSequence(steps, 0, [], function (resList) {
                var allOk = true;
                var parts = [];
                for (var k = 0; k < resList.length; k++) {
                    var item = resList[k];
                    if (item.rc !== 0) allOk = false;
                    parts.push(item.label + ': ' + (item.rc === 0 ? 'OK' : ('Error (' + item.out + ')')));
                }
                var summary = (allOk ? 'Configuracion del Overlay programada (reinicie para aplicar). ' : 'Algunos ajustes del Overlay devolvieron error (si el equipo esta congelado, descongele y reinicie primero para cambiar tipo o limite). ') + parts.join(' | ');
                queryUwfStatus(function (ok2, uwfAfter) {
                    sendResponse(meshObj, {
                        action: 'plugin',
                        plugin: 'deepfreeze',
                        method: 'agentResult',
                        op: 'configure_overlay',
                        requestId: requestId || null,
                        success: allOk,
                        message: summary,
                        uwf: uwfAfter
                    });
                });
            });
        });
        return;
    }

    if (op === 'freeze') {
        var agentDir = getAgentInstallDir();
        execNative(uwfExe, ['file', 'add-exclusion', agentDir], function () {
            execNative(uwfExe, ['filter', 'enable'], function (rc1, out1) {
                execNative(uwfExe, ['volume', 'protect', 'C:'], function (rc2, out2) {
                    var ok = (rc1 === 0 && rc2 === 0);
                    var msg = 'Congelamiento programado para la proxima sesion. Reinicie para aplicar. ' + cleanUwfOutput(out1 + ' ' + out2);
                    queryUwfStatus(function (qOk, uwfObj) {
                        sendResponse(meshObj, {
                            action: 'plugin',
                            plugin: 'deepfreeze',
                            method: 'agentResult',
                            op: 'freeze',
                            requestId: requestId || null,
                            success: ok,
                            message: msg.replace(/^\s+|\s+$/g, ''),
                            uwf: uwfObj
                        });
                    });
                });
            });
        });
        return;
    }

    if (op === 'unfreeze') {
        execNative(uwfExe, ['filter', 'disable'], function (rc1, out1) {
            var ok = (rc1 === 0);
            var msg = 'Descongelamiento (modo mantenimiento) programado para la proxima sesion. Reinicie para aplicar. ' + cleanUwfOutput(out1);
            queryUwfStatus(function (qOk, uwfObj) {
                sendResponse(meshObj, {
                    action: 'plugin',
                    plugin: 'deepfreeze',
                    method: 'agentResult',
                    op: 'unfreeze',
                    requestId: requestId || null,
                    success: ok,
                    message: msg.replace(/^\s+|\s+$/g, ''),
                    uwf: uwfObj
                });
            });
        });
        return;
    }

    if (op === 'add_exclusion' || op === 'remove_exclusion') {
        var cleanPath = String(targetPath || '').replace(/^\s+|\s+$/g, '');
        if (!cleanPath) {
            sendResponse(meshObj, {
                action: 'plugin',
                plugin: 'deepfreeze',
                method: 'agentResult',
                op: op,
                requestId: requestId || null,
                success: false,
                message: 'Debe indicar una ruta valida.',
                uwf: null
            });
            return;
        }
        var subCmd = (op === 'add_exclusion') ? 'add-exclusion' : 'remove-exclusion';
        execNative(uwfExe, ['file', subCmd, cleanPath], function (rc, out) {
            var ok = (rc === 0);
            var label = (op === 'add_exclusion') ? 'Exclusion agregada' : 'Exclusion removida';
            var msg = label + ' (' + cleanPath + '): ' + cleanUwfOutput(out);
            queryUwfStatus(function (qOk, uwfObj) {
                sendResponse(meshObj, {
                    action: 'plugin',
                    plugin: 'deepfreeze',
                    method: 'agentResult',
                    op: op,
                    requestId: requestId || null,
                    success: ok,
                    message: msg,
                    uwf: uwfObj
                });
            });
        });
        return;
    }

    sendResponse(meshObj, {
        action: 'plugin',
        plugin: 'deepfreeze',
        method: 'agentResult',
        op: op,
        requestId: requestId || null,
        success: false,
        message: 'Operacion no reconocida: ' + op,
        uwf: null
    });
}

function consoleaction(args, rights, sessionid, parent) {
    var op = 'status';
    var targetPath = '';
    var requestId = null;

    if (args && typeof args.op === 'string') {
        op = args.op;
        targetPath = args.path || '';
        requestId = args.requestId || null;
        runOp(op, targetPath, args.overlay || null, requestId, parent);
        return '';
    }

    if (args && args['_'] && args['_'].length > 1) {
        op = String(args['_'][1]).toLowerCase();
        if (args['_'].length > 2) { targetPath = String(args['_'][2]); }
        runOp(op, targetPath, null, null, parent);
        return 'Ejecutando Deep Freeze (' + op + ')...';
    }

    return 'Uso: plugin win-deepfreeze [status|prepare|freeze|unfreeze|add_exclusion|remove_exclusion|reboot]';
}

module.exports = { consoleaction: consoleaction };
