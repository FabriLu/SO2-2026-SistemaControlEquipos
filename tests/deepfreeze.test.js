'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const DF_PATH = path.join(PLUGIN_ROOT, 'deepfreeze.js');
const WIN_PATH = path.join(PLUGIN_ROOT, 'modules_meshcore', 'win-deepfreeze.js');
const CONFIG_PATH = path.join(PLUGIN_ROOT, 'config.json');

const winSrc = fs.readFileSync(WIN_PATH, 'utf8');

function createServerContext() {
    const sentCommands = [];
    const dispatchedEvents = [];
    const mockAgent = {
        _id: 'node//win-pc1',
        agentInfo: { agentId: 4, capabilities: 1 },
        agent: { id: 4 },
        dbNodeKey: 'node//win-pc1',
        dbMeshKey: 'mesh//lab301',
        send: (msg) => sentCommands.push(JSON.parse(msg))
    };
    const mockMesh = { _id: 'mesh//lab301', domain: '', name: 'Laboratorio 301', links: {} };
    const webserver = {
        wsagents: { 'node//win-pc1': mockAgent },
        meshes: { 'mesh//lab301': mockMesh },
        GetNodeWithRights: (d, u, nodeid, cb) => cb(mockAgent, 0xffffffff, true),
        GetMeshRights: () => 0xffffffff
    };
    const mockParent = {
        parent: {
            config: { domains: { '': { siteStyle: 3 } } },
            webserver,
            DispatchEvent: (targets, sender, ev) => dispatchedEvents.push({ targets, ev })
        }
    };
    delete require.cache[require.resolve(DF_PATH)];
    const factory = require(DF_PATH);
    const pluginObj = factory.deepfreeze(mockParent);
    return { pluginObj, webserver, sentCommands, dispatchedEvents, mockMesh };
}

function compileBrowserExports(pluginObj, domMap = {}, opts = {}) {
    const exportsObj = {};
    const darkBody = !!opts.darkBody;
    const nightClass = !!opts.nightClass;
    const bodyFg = opts.bodyFg || (darkBody ? 'rgb(226, 232, 240)' : 'rgb(33, 37, 41)');
    const docMock = {
        documentElement: { getAttribute: () => (opts.bsTheme || null) },
        getElementById: (id) => domMap[id] || null,
        body: {
            classList: { contains: (c) => (c === 'night' ? nightClass : false) },
            style: { backgroundColor: darkBody ? 'rgb(15, 29, 50)' : 'rgb(255, 255, 255)', color: bodyFg }
        }
    };
    const winMock = {
        getComputedStyle: (el) => (el && el.style) || { backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(33, 37, 41)' },
        innerHeight: opts.innerHeight || 900
    };
    const globals = {
        pluginHandler: { deepfreeze: exportsObj },
        document: docMock,
        window: winMock,
        currentNode: opts.currentNode || null,
        currentMesh: opts.currentMesh || null,
        nodes: opts.nodes || [],
        meshes: opts.meshes || {},
        GetNodeRights: () => 0xffffffff,
        GetMeshRights: () => 0xffffffff,
        confirm: () => true,
        alert: () => {},
        meshserver: { send: () => {} }
    };
    const names = Object.keys(globals);
    const vals = names.map((k) => globals[k]);
    for (const fnName of pluginObj.exports) {
        const fnStr = pluginObj[fnName].toString();
        const factory = new Function(...names, 'return ' + (fnStr.startsWith('function') ? fnStr : 'function ' + fnStr));
        exportsObj[fnName] = factory(...vals);
    }
    return exportsObj;
}

test('config.json contiene los metadatos requeridos por MeshCentral', () => {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    assert.equal(cfg.shortName, 'deepfreeze');
    assert.ok(cfg.name);
    assert.ok(cfg.version);
});

test('win-deepfreeze.js cumple ASCII estricto y ES5 para Duktape / MeshAgent', () => {
    for (let i = 0; i < winSrc.length; i++) {
        const code = winSrc.charCodeAt(i);
        assert.ok((code >= 32 && code <= 127) || code === 9 || code === 10 || code === 13, `Caracter no ASCII en posicion ${i}: ${code}`);
    }
    assert.equal(/\b(const|let)\s+/.test(winSrc), false, 'No debe usar const/let en Duktape ES5');
    assert.equal(/=>/.test(winSrc), false, 'No debe usar arrow functions en Duktape ES5');
    assert.equal(/`/.test(winSrc), false, 'No debe usar template literals en Duktape ES5');
});

test('deepfreeze.js serializa sus 20 funciones exportadas al navegador sin errores', () => {
    const { pluginObj } = createServerContext();
    assert.equal(pluginObj.exports.length, 20);
    for (const fnName of pluginObj.exports) {
        assert.equal(typeof pluginObj[fnName], 'function');
        const fnStr = pluginObj[fnName].toString();
        const compiled = new Function('return ' + (fnStr.startsWith('function') ? fnStr : 'function ' + fnStr))();
        assert.equal(typeof compiled, 'function');
    }
});

test('Validación en cliente (dfValidateOverlayInputs) hace cumplir 0 < Advertencia <= Crítico < Límite', () => {
    const { pluginObj } = createServerContext();
    const evalInput = (type, max, warn, crit) => {
        const dom = {
            dfDevOvType: { value: type },
            dfDevOvMax: { value: String(max) },
            dfDevOvWarn: { value: String(warn) },
            dfDevOvCrit: { value: String(crit) },
            dfDevOvErr: { style: { display: 'none' }, textContent: '' }
        };
        const be = compileBrowserExports(pluginObj, dom, { darkBody: true });
        return { res: be.dfValidateOverlayInputs('dfDev'), err: dom.dfDevOvErr.textContent };
    };

    assert.deepEqual(evalInput('RAM', 2048, 1024, 1536).res, {
        ok: true,
        overlay: { type: 'RAM', maxMb: 2048, warningMb: 1024, criticalMb: 1536 }
    });
    assert.equal(evalInput('DISK', 1024, 512, 512).res.ok, true);
    assert.equal(evalInput('RAM', 1024, 600, 500).res.ok, false); // warn > crit
    assert.equal(evalInput('RAM', 1024, 500, 1024).res.ok, false); // crit == max
    assert.equal(evalInput('RAM', 1024, 500, 1200).res.ok, false); // crit > max
    assert.equal(evalInput('RAM', 128, 64, 100).res.ok, false); // max < 256
    assert.equal(evalInput('RAM', '1024.5', 500, 900).res.ok, false); // decimal
    assert.equal(evalInput('NVME', 1024, 500, 900).res.ok, false); // tipo invalido
    assert.equal(evalInput('RAM', 1024, 0, 900).res.ok, false); // warn <= 0
});

test('Tema oscuro UNIFRANZ, contenedor con scroll y controles de Overlay en dispositivo y grupo', () => {
    const { pluginObj, mockMesh } = createServerContext();
    const darkTheme = compileBrowserExports(pluginObj, {}, { darkBody: true }).dfGetThemeColors();
    assert.equal(darkTheme.dark, true);
    assert.equal(darkTheme.accent, '#f25c05');

    const lightTheme = compileBrowserExports(pluginObj, {}, { darkBody: false }).dfGetThemeColors();
    assert.equal(lightTheme.dark, false);

    const tabEl = { style: {}, innerHTML: '', getBoundingClientRect: () => ({ top: 180 }) };
    const grpEl = { style: {}, innerHTML: '' };
    const be = compileBrowserExports(
        pluginObj,
        {
            deepfreezeTab: tabEl,
            p19: { style: { backgroundColor: 'rgb(15, 29, 50)' } },
            p19pages: { style: { backgroundColor: 'rgb(15, 29, 50)' } },
            dfGroupPanel: grpEl
        },
        {
            darkBody: true,
            currentNode: { _id: 'node//win-pc1', conn: 1, agent: { id: 4 } },
            currentMesh: mockMesh,
            nodes: [{ _id: 'node//win-pc1', name: 'PC_16', meshid: 'mesh//lab301', conn: 1, agent: { id: 4 } }],
            meshes: { 'mesh//lab301': mockMesh }
        }
    );
    be._cache = {
        'node//win-pc1': {
            uwf: {
                available: true, filter_enabled: true, next_session_state: true,
                overlay_type: 'RAM', next_overlay_type: 'DISK',
                overlay_max_mb: 1024, next_overlay_max_mb: 2048,
                overlay_warning_mb: 512, next_overlay_warning_mb: 1024,
                overlay_critical_mb: 900, next_overlay_critical_mb: 1800,
                overlay_used_mb: 180, needs_restart: true,
                volume_protected: true, protected_volume: 'C:',
                fast_startup_disabled: true, agent_excluded: true,
                file_exclusions: ['C:\\Program Files\\Mesh Agent']
            }
        }
    };

    be.dfRenderDevice('node//win-pc1');
    assert.equal(tabEl.style.overflowY, 'auto');
    assert.equal(tabEl.style.overflowX, 'hidden');
    assert.equal(tabEl.style.maxHeight, 'calc(100vh - 236px)');
    assert.ok(tabEl.innerHTML.includes('dfDevOvType') && tabEl.innerHTML.includes('dfDevOvCrit'));

    be.dfRenderGroup('mesh//lab301');
    assert.ok(grpEl.innerHTML.includes('dfGrpOvType') && grpEl.innerHTML.includes('overflow-x:auto'));
});

test('Validación en servidor (deviceOp y groupOp) bloquea parámetros inválidos y despacha los válidos', () => {
    const { pluginObj, webserver, sentCommands } = createServerContext();
    const replies = [];
    const session = {
        ws: {},
        user: { siteadmin: 0xffffffff, links: {} },
        domain: { id: '' },
        send: (msg) => replies.push(msg)
    };

    pluginObj.serveraction({
        method: 'deviceOp', nodeid: 'node//win-pc1', op: 'configure_overlay',
        overlay: { type: 'RAM', maxMb: 1024, warningMb: 900, criticalMb: 800 }
    }, session, webserver);
    assert.ok(replies.some((r) => r.subAction === 'opFeedback' && r.success === false));
    assert.equal(sentCommands.length, 0);

    pluginObj.serveraction({
        method: 'deviceOp', nodeid: 'node//win-pc1', op: 'configure_overlay',
        overlay: { type: 'DISK', maxMb: 2048, warningMb: 1024, criticalMb: 1536 }
    }, session, webserver);
    assert.equal(sentCommands.length, 1);
    assert.equal(sentCommands[0].op, 'configure_overlay');
    assert.equal(sentCommands[0].overlay.type, 'DISK');

    replies.length = 0;
    pluginObj.serveraction({
        method: 'groupOp', meshid: 'mesh//lab301', op: 'configure_overlay',
        overlay: { type: 'RAM', maxMb: 1024, warningMb: 512, criticalMb: 1024 }
    }, session, webserver);
    assert.ok(replies.some((r) => r.subAction === 'groupFeedback' && r.success === false));

    pluginObj.serveraction({
        method: 'groupOp', meshid: 'mesh//lab301', op: 'configure_overlay',
        overlay: { type: 'RAM', maxMb: 2048, warningMb: 1024, criticalMb: 1800 }
    }, session, webserver);
    assert.equal(sentCommands.length, 2);
});

test('parseUwfOutputs soporta salida UWF en inglés y español', () => {
    const sandbox = {
        module: { exports: {} },
        require: (mod) => {
            if (mod === 'fs') return { existsSync: () => false, readFileSync: () => { throw new Error('enoent'); } };
            if (mod === 'child_process') return { execFile: () => { throw new Error('unused'); } };
            throw new Error(mod);
        },
        process: { cwd: () => 'C:\\Program Files\\Mesh Agent', execPath: 'C:\\Program Files\\Mesh Agent\\MeshAgent.exe', env: { SystemRoot: 'C:\\Windows' } },
        Buffer
    };
    vm.runInNewContext(winSrc + '\n;module.exports._parseUwfOutputs = parseUwfOutputs;', sandbox);
    const parseUwfOutputs = sandbox.module.exports._parseUwfOutputs;

    const esConfig = [
        'CONFIGURACIÓN DE FILTRO',
        '    Configuración de la sesión actual',
        '        Estado de filtro: ACTIVADO',
        '    Configuración de la sesión siguiente',
        '        Estado de filtro: DESACTIVADO',
        'CONFIGURACIÓN DE SUPERPOSICIÓN',
        '    Configuración de la sesión actual',
        '        Tipo: RAM',
        '        Tamaño máximo: 1024 MB',
        '        Umbral de advertencia: 512 MB',
        '        Umbral crítico: 900 MB',
        '    Configuración de la sesión siguiente',
        '        Tipo: DISK',
        '        Tamaño máximo: 4096 MB',
        '        Umbral de advertencia: 2048 MB',
        '        Umbral crítico: 3500 MB',
        'CONFIGURACIÓN DE VOLUMEN',
        '    Configuración de la sesión actual',
        '        Volumen C: [C:]',
        '            Protegido: Sí',
        'EXCLUSIONES DE ARCHIVOS',
        '    Configuración de la sesión actual',
        '        C:\\Program Files\\Mesh Agent'
    ].join('\r\n');

    const parsed = parseUwfOutputs(esConfig, 'Consumo actual: 256 MB', true, 'C:\\Program Files\\Mesh Agent');
    assert.equal(parsed.filter_enabled, true);
    assert.equal(parsed.next_session_state, false);
    assert.equal(parsed.overlay_type, 'RAM');
    assert.equal(parsed.next_overlay_type, 'DISK');
    assert.equal(parsed.overlay_max_mb, 1024);
    assert.equal(parsed.next_overlay_max_mb, 4096);
    assert.equal(parsed.overlay_warning_mb, 512);
    assert.equal(parsed.next_overlay_critical_mb, 3500);
    assert.equal(parsed.needs_restart, true);
    assert.equal(parsed.agent_excluded, true);
});

test('win-deepfreeze.js aplica transiciones de configure_overlay sin violar invariantes de uwfmgr', async () => {
    const state = { type: 'RAM', max: 1024, warn: 512, crit: 900 };
    const sandbox = {
        module: { exports: {} },
        setTimeout,
        clearTimeout,
        require: (mod) => {
            if (mod === 'fs') return {
                existsSync: (p) => /uwfmgr\.exe$/i.test(p) || /reg\.exe$/i.test(p),
                readFileSync: () => { throw new Error('enoent'); }
            };
            if (mod === 'child_process') return {
                execFile: (exePath, fullArgs) => {
                    const child = new EventEmitter();
                    child.stdout = new EventEmitter();
                    child.stderr = new EventEmitter();
                    const args = fullArgs.slice(1);
                    process.nextTick(() => {
                        let out = '';
                        let rc = 0;
                        if (/uwfmgr\.exe$/i.test(exePath)) {
                            if (args[0] === 'get-config') {
                                out = [
                                    'FILTER SETTINGS',
                                    '    Current Session Settings', '        Filter state: OFF',
                                    '    Next Session Settings', '        Filter state: OFF',
                                    'OVERLAY SETTINGS',
                                    '    Current Session Settings',
                                    `        Type: ${state.type}`, `        Maximum size: ${state.max} MB`,
                                    `        Warning threshold: ${state.warn} MB`, `        Critical threshold: ${state.crit} MB`,
                                    '    Next Session Settings',
                                    `        Type: ${state.type}`, `        Maximum size: ${state.max} MB`,
                                    `        Warning threshold: ${state.warn} MB`, `        Critical threshold: ${state.crit} MB`,
                                    'VOLUME SETTINGS', '    Current Session Settings', '        Volume C: [C:]', '            Protected: No',
                                    'FILE EXCLUSIONS', '    Current Session Settings', '        None'
                                ].join('\r\n');
                            } else if (args[0] === 'overlay' && args[1] === 'get-consumption') {
                                out = 'Total bytes: 0';
                            } else if (args[0] === 'overlay') {
                                if (args[1] === 'set-type') state.type = args[2].toUpperCase();
                                else if (args[1] === 'set-size') {
                                    const nv = parseInt(args[2], 10);
                                    if (state.crit >= nv) { rc = 1; out = 'crit >= size'; } else state.max = nv;
                                } else if (args[1] === 'set-criticalthreshold') {
                                    const nv = parseInt(args[2], 10);
                                    if (nv < state.warn || nv >= state.max) { rc = 1; out = 'invalid crit'; } else state.crit = nv;
                                } else if (args[1] === 'set-warningthreshold') {
                                    const nv = parseInt(args[2], 10);
                                    if (nv > state.crit) { rc = 1; out = 'warn > crit'; } else state.warn = nv;
                                }
                                if (rc === 0) out = 'The operation completed successfully.';
                            }
                        } else if (/reg\.exe$/i.test(exePath)) {
                            out = 'HiberbootEnabled REG_DWORD 0x0';
                        }
                        child.stdout.emit('data', Buffer.from(out));
                        child.emit('exit', rc);
                    });
                    return child;
                }
            };
            throw new Error(mod);
        },
        process: {
            platform: 'win32',
            cwd: () => 'C:\\Program Files\\Mesh Agent',
            execPath: 'C:\\Program Files\\Mesh Agent\\MeshAgent.exe',
            env: { SystemRoot: 'C:\\Windows' }
        },
        Buffer
    };
    vm.runInNewContext(winSrc, sandbox);
    const execOverlay = (overlay) => new Promise((resolve) => {
        sandbox.module.exports.consoleaction({ op: 'configure_overlay', overlay }, 0xffffffff, 's1', { SendCommand: resolve });
    });

    const cases = [
        { type: 'DISK', maxMb: 2048, warningMb: 1024, criticalMb: 1536 },
        { type: 'RAM', maxMb: 2048, warningMb: 256, criticalMb: 500 },
        { type: 'DISK', maxMb: 1024, warningMb: 400, criticalMb: 800 },
        { type: 'RAM', maxMb: 1024, warningMb: 600, criticalMb: 900 }
    ];
    for (const c of cases) {
        const res = await execOverlay(c);
        assert.equal(res.success, true, res.message);
        assert.deepEqual(state, { type: c.type, max: c.maxMb, warn: c.warningMb, crit: c.criticalMb });
    }
});

test('status usa vía rápida win-registry + win-wmi-fixed + file get-exclusions sin lanzar reg.exe ni get-config', async () => {
    const spawned = [];
    const sandbox = {
        module: { exports: {} },
        setTimeout,
        clearTimeout,
        require: (mod) => {
            if (mod === 'win-registry') return {
                HKEY: { LocalMachine: 'HKLM' },
                QueryKey: () => 0
            };
            if (mod === 'win-wmi-fixed') return {
                query: (ns, wql) => {
                    if (/UWF_Filter/.test(wql)) return [{ CurrentEnabled: true, NextEnabled: false }];
                    if (/UWF_OverlayConfig/.test(wql)) return [
                        { CurrentSession: true, Type: 0, MaximumSize: 1024 },
                        { CurrentSession: false, Type: 1, MaximumSize: 2048 }
                    ];
                    if (/UWF_Overlay/.test(wql)) return [{ OverlayConsumption: 64, WarningOverlayThreshold: 512, CriticalOverlayThreshold: 900 }];
                    if (/UWF_Volume/.test(wql)) return [{ CurrentSession: true, DriveLetter: 'C:', Protected: true }];
                    return [];
                }
            };
            if (mod === 'fs') return { existsSync: (p) => /uwfmgr\.exe$/i.test(p) };
            if (mod === 'child_process') return {
                execFile: (exePath, fullArgs) => {
                    spawned.push(fullArgs.slice(1).join(' '));
                    const child = new EventEmitter();
                    child.stdin = { end: () => {} };
                    child.stdout = new EventEmitter();
                    child.stderr = new EventEmitter();
                    process.nextTick(() => {
                        child.stdout.emit('data', Buffer.from('FILE EXCLUSIONS\r\nC:\\Program Files\\Mesh Agent\r\n'));
                        child.emit('exit', 0);
                    });
                    return child;
                }
            };
            throw new Error(mod);
        },
        process: {
            platform: 'win32',
            cwd: () => 'C:\\Program Files\\Mesh Agent',
            execPath: 'C:\\Program Files\\Mesh Agent\\MeshAgent.exe',
            env: { SystemRoot: 'C:\\Windows' }
        },
        Buffer
    };
    vm.runInNewContext(winSrc, sandbox);
    const res = await new Promise((resolve) => {
        sandbox.module.exports.consoleaction({ op: 'status', requestId: 'fast1' }, 0xffffffff, 's1', { SendCommand: resolve });
    });
    assert.equal(res.success, true);
    assert.equal(res.uwf.filter_enabled, true);
    assert.equal(res.uwf.next_session_state, false);
    assert.equal(res.uwf.overlay_type, 'RAM');
    assert.equal(res.uwf.next_overlay_type, 'DISK');
    assert.equal(res.uwf.next_overlay_max_mb, 2048);
    assert.equal(res.uwf.fast_startup_disabled, true);
    assert.equal(res.uwf.agent_excluded, true);
    assert.deepEqual(spawned, ['file get-exclusions']);
});

test('execNative corta procesos colgados por timeout y libera el bloqueo _opBusy', async () => {
    let killed = false;
    const sandbox = {
        module: { exports: {} },
        setTimeout,
        clearTimeout,
        require: (mod) => {
            if (mod === 'fs') return { existsSync: (p) => /uwfmgr\.exe$/i.test(p) };
            if (mod === 'child_process') return {
                execFile: () => {
                    const child = new EventEmitter();
                    child.stdin = { end: () => {} };
                    child.stdout = new EventEmitter();
                    child.stderr = new EventEmitter();
                    child.kill = () => { killed = true; };
                    return child;
                }
            };
            throw new Error(mod);
        },
        process: {
            platform: 'win32',
            cwd: () => 'C:\\Program Files\\Mesh Agent',
            execPath: 'C:\\Program Files\\Mesh Agent\\MeshAgent.exe',
            env: { SystemRoot: 'C:\\Windows' }
        },
        Buffer
    };
    vm.runInNewContext(winSrc + '\n;module.exports._execNative = execNative;', sandbox);
    const res = await new Promise((resolve) => {
        sandbox.module.exports._execNative('C:\\Windows\\System32\\uwfmgr.exe', ['get-config'], (rc, out) => resolve({ rc, out }), 50);
    });
    assert.equal(killed, true);
    assert.equal(res.rc, -2);
    assert.match(res.out, /Timeout/);
});
