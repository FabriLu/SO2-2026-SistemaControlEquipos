/**
 * Generador de Pantallas de Escritorio Remoto (Remote Desktop Simulation)
 * Genera interfaces vectoriales hiperrealistas de Windows 10/11 en resolución 16:9 (960x540)
 * para previsualizar el escritorio de cada estación cliente con telemetría en tiempo real.
 */

export function generateDesktopPreview(station = {}) {
  const {
    hostname = 'WINDOWS-PC',
    ip = '192.168.1.100',
    primary_mac = '00:50:56:C0:00:08',
    os = 'Windows 11 Enterprise (23H2)',
    uwf = {},
    memory = {},
    uptime_sec = 3600
  } = station;

  const isFrozen = uwf.filter_enabled !== false;
  const overlayMb = uwf.overlay_used_mb || 45;
  const ramUsage = memory.usage_percent !== undefined ? memory.usage_percent.toFixed(1) : '48.2';
  const ramUsedMb = memory.used_mb || 4096;
  const ramTotalMb = memory.total_mb || 8192;
  const isLocked = Boolean(station.status === 'BLOQUEADO' || station.is_locked);
  const isSuspended = Boolean(station.status === 'SUSPENDIDO');

  // Hora actual del sistema
  const now = new Date();
  const timeStr = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });

  // Selección de perfil visual según el nombre o características del equipo
  const isDocente = hostname.includes('DOCENTE') || hostname.includes('03');
  const isLab = hostname.includes('LAB') || hostname.includes('02');
  
  let windowTitle = 'Visual Studio Code - [C:\\SistemasOperativos\\PracticaUWF\\main.c]';
  let windowContent = '';

  if (isLab) {
    windowTitle = 'Administrador: Windows PowerShell';
    windowContent = `
      <rect x="0" y="0" width="620" height="310" fill="#0c1021" rx="0"/>
      <text x="20" y="35" fill="#38bdf8" font-family="'Consolas', monospace" font-size="13" font-weight="bold">Windows PowerShell (x64) - Microsoft Windows [Versión 10.0.22631.3880]</text>
      <text x="20" y="55" fill="#94a3b8" font-family="'Consolas', monospace" font-size="12">(c) Microsoft Corporation. Todos los derechos reservados.</text>
      
      <text x="20" y="90" fill="#10b981" font-family="'Consolas', monospace" font-size="13">PS C:\\Windows\\System32&gt; <tspan fill="#f8fafc">uwfmgr.exe get-config</tspan></text>
      <text x="20" y="115" fill="#e2e8f0" font-family="'Consolas', monospace" font-size="12">ESTADO DEL FILTRO UNIFIED WRITE FILTER (UWF)</text>
      <text x="20" y="135" fill="#38bdf8" font-family="'Consolas', monospace" font-size="12">--------------------------------------------------</text>
      <text x="20" y="155" fill="${isFrozen ? '#34d399' : '#f59e0b'}" font-family="'Consolas', monospace" font-size="12">  Estado del filtro en sesión actual : ${isFrozen ? 'ACTIVADO (ON)' : 'DESACTIVADO (OFF)'}</text>
      <text x="20" y="175" fill="#94a3b8" font-family="'Consolas', monospace" font-size="12">  Estado en la próxima sesión        : ${isFrozen ? 'ACTIVADO (ON)' : 'DESACTIVADO (OFF)'}</text>
      <text x="20" y="195" fill="#cbd5e1" font-family="'Consolas', monospace" font-size="12">  Tipo de Overlay (Caché escritura)  : RAM (${overlayMb} MB consumidos de 2048 MB)</text>
      <text x="20" y="215" fill="#cbd5e1" font-family="'Consolas', monospace" font-size="12">  Volúmenes protegidos               : C: (Restore-on-Reboot ACTIVO)</text>
      
      <text x="20" y="255" fill="#10b981" font-family="'Consolas', monospace" font-size="13">PS C:\\Windows\\System32&gt; <tspan fill="#f8fafc">Get-NetAdapter | Select Name, Status, MacAddress</tspan></text>
      <text x="20" y="278" fill="#e2e8f0" font-family="'Consolas', monospace" font-size="12">Ethernet0        Up        ${primary_mac}</text>
      <text x="20" y="300" fill="#10b981" font-family="'Consolas', monospace" font-size="13">PS C:\\Windows\\System32&gt; <tspan class="blink" fill="#f8fafc">_</tspan></text>
    `;
  } else if (isDocente) {
    windowTitle = 'FrostGuard Dashboard de Aula - Monitor de Telemetría';
    windowContent = `
      <rect x="0" y="0" width="620" height="310" fill="#0f172a" rx="0"/>
      <!-- Header de la app -->
      <rect x="15" y="15" width="590" height="45" fill="rgba(30, 41, 59, 0.7)" rx="8" stroke="rgba(255,255,255,0.06)"/>
      <text x="30" y="42" fill="#38bdf8" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">🛡️ Consola de Estación: ${hostname}</text>
      <text x="440" y="42" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="12">IP: ${ip}</text>

      <!-- Métricas Cards -->
      <g transform="translate(15, 75)">
        <rect width="185" height="100" fill="rgba(30, 41, 59, 0.6)" rx="8" stroke="rgba(56, 189, 248, 0.2)"/>
        <text x="15" y="25" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">MEMORIA RAM EN USO</text>
        <text x="15" y="60" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="24" font-weight="bold">${ramUsage}%</text>
        <text x="15" y="85" fill="#38bdf8" font-family="system-ui, sans-serif" font-size="11">${ramUsedMb} MB / ${ramTotalMb} MB</text>
      </g>

      <g transform="translate(215, 75)">
        <rect width="185" height="100" fill="rgba(30, 41, 59, 0.6)" rx="8" stroke="rgba(16, 185, 129, 0.2)"/>
        <text x="15" y="25" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">OVERLAY TEMPORAL UWF</text>
        <text x="15" y="60" fill="#34d399" font-family="system-ui, sans-serif" font-size="24" font-weight="bold">${overlayMb} MB</text>
        <text x="15" y="85" fill="#10b981" font-family="system-ui, sans-serif" font-size="11">Purga automática al reiniciar</text>
      </g>

      <g transform="translate(415, 75)">
        <rect width="190" height="100" fill="rgba(30, 41, 59, 0.6)" rx="8" stroke="rgba(168, 85, 247, 0.2)"/>
        <text x="15" y="25" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">PROTECCIÓN RESTORE</text>
        <text x="15" y="60" fill="${isFrozen ? '#38bdf8' : '#94a3b8'}" font-family="system-ui, sans-serif" font-size="20" font-weight="bold">${isFrozen ? '❄️ CONGELADO' : 'DESCONGELADO'}</text>
        <text x="15" y="85" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="11">Volumen C: Protegido</text>
      </g>

      <!-- Tabla inferior -->
      <rect x="15" y="190" width="590" height="105" fill="rgba(30, 41, 59, 0.4)" rx="8" stroke="rgba(255,255,255,0.05)"/>
      <text x="30" y="215" fill="#38bdf8" font-family="'Consolas', monospace" font-size="12">&gt; Agente de Servicio en segundo plano: Activo (PID 1420)</text>
      <text x="30" y="238" fill="#94a3b8" font-family="'Consolas', monospace" font-size="12">&gt; Protocolo WebSocket Hub: Conectado (ws://localhost:8080/ws/agent)</text>
      <text x="30" y="261" fill="#94a3b8" font-family="'Consolas', monospace" font-size="12">&gt; Suscripción Wake-on-LAN: Tarjeta lista en puerto 9/UDP broadcast</text>
      <text x="30" y="284" fill="#10b981" font-family="'Consolas', monospace" font-size="12">&gt; Estado de salud: ÓPTIMO</text>
    `;
  } else {
    // VS Code por defecto para alumnos
    windowContent = `
      <rect x="0" y="0" width="620" height="310" fill="#1e1e1e" rx="0"/>
      <!-- Sidebar VSCode -->
      <rect x="0" y="0" width="45" height="310" fill="#333333"/>
      <circle cx="22" cy="22" r="9" fill="#007acc"/>
      <circle cx="22" cy="50" r="7" fill="#666666"/>
      <circle cx="22" cy="78" r="7" fill="#666666"/>

      <!-- File explorer mini -->
      <rect x="45" y="0" width="130" height="310" fill="#252526"/>
      <text x="55" y="20" fill="#bbbbbb" font-family="'Segoe UI', sans-serif" font-size="11" font-weight="bold">EXPLORADOR</text>
      <text x="55" y="42" fill="#38bdf8" font-family="'Consolas', monospace" font-size="11">📄 main.c</text>
      <text x="55" y="62" fill="#888888" font-family="'Consolas', monospace" font-size="11">📄 Makefile</text>
      <text x="55" y="82" fill="#888888" font-family="'Consolas', monospace" font-size="11">📄 test_uwf.sh</text>

      <!-- Editor Content -->
      <g transform="translate(185, 0)">
        <!-- Tab bar -->
        <rect x="0" y="0" width="435" height="30" fill="#2d2d2d"/>
        <rect x="0" y="0" width="100" height="30" fill="#1e1e1e" stroke-top="#007acc"/>
        <text x="12" y="19" fill="#ffffff" font-family="'Segoe UI', sans-serif" font-size="11">main.c ✕</text>

        <!-- Code lines -->
        <g transform="translate(15, 45)" font-family="'Consolas', monospace" font-size="11">
          <text x="0" y="0" fill="#6a9955">// Proyecto Sistemas Operativos - Laboratorio Restore-on-Reboot</text>
          <text x="0" y="18" fill="#c586c0">#include <tspan fill="#ce9178">&lt;stdio.h&gt;</tspan></text>
          <text x="0" y="36" fill="#c586c0">#include <tspan fill="#ce9178">&lt;windows.h&gt;</tspan></text>
          <text x="0" y="60" fill="#569cd6">int <tspan fill="#dcdcaa">main</tspan>() {</text>
          <text x="20" y="78" fill="#dcdcaa">printf<tspan fill="#d4d4d4">(</tspan><tspan fill="#ce9178">"Estacion: ${hostname}\\n"</tspan><tspan fill="#d4d4d4">);</tspan></text>
          <text x="20" y="96" fill="#dcdcaa">printf<tspan fill="#d4d4d4">(</tspan><tspan fill="#ce9178">"Filtro UWF Protegido: ${isFrozen ? 'SI' : 'NO'}\\n"</tspan><tspan fill="#d4d4d4">);</tspan></text>
          <text x="20" y="114" fill="#6a9955">    // Las escrituras se almacenan en RAM y se purgan al reiniciar</text>
          <text x="20" y="132" fill="#c586c0">return <tspan fill="#b5cea8">0</tspan>;</text>
          <text x="0" y="150" fill="#d4d4d4">}</text>
        </g>

        <!-- Mini terminal inside VSCode -->
        <rect x="0" y="210" width="435" height="100" fill="#181818" stroke-top="#333333"/>
        <text x="15" y="230" fill="#4ec9b0" font-family="'Consolas', monospace" font-size="10">TERMINAL INTEGRADA (POWERSHELL)</text>
        <text x="15" y="250" fill="#d4d4d4" font-family="'Consolas', monospace" font-size="11">PS C:\SO\Practica&gt; gcc main.c -o lab.exe &amp;&amp; .\lab.exe</text>
        <text x="15" y="270" fill="#4ec9b0" font-family="'Consolas', monospace" font-size="11">Estacion: ${hostname} | UWF: ${isFrozen ? 'ACTIVO' : 'DESCONGELADO'}</text>
        <text x="15" y="290" fill="#d4d4d4" font-family="'Consolas', monospace" font-size="11">PS C:\SO\Practica&gt; <tspan fill="#007acc">_</tspan></text>
      </g>
    `;
  }

  // Generar SVG completo
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="100%" height="100%">
    <defs>
      <!-- Fondo de Windows 11 con gradiente dinámico y pétalos luminosos -->
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0a1226"/>
        <stop offset="50%" stop-color="#05102a"/>
        <stop offset="100%" stop-color="#020617"/>
      </linearGradient>

      <!-- Glow de Windows Bloom -->
      <radialGradient id="bloom1" cx="60%" cy="40%" r="50%">
        <stop offset="0%" stop-color="#0284c7" stop-opacity="0.45"/>
        <stop offset="50%" stop-color="#3b82f6" stop-opacity="0.15"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </radialGradient>

      <radialGradient id="bloom2" cx="45%" cy="65%" r="45%">
        <stop offset="0%" stop-color="#6366f1" stop-opacity="0.4"/>
        <stop offset="60%" stop-color="#8b5cf6" stop-opacity="0.1"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </radialGradient>

      <!-- Filtro de sombra para ventana activa -->
      <filter id="winShadow" x="-10%" y="-10%" width="130%" height="130%">
        <feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#000000" flood-opacity="0.65"/>
      </filter>
    </defs>

    <!-- 1. Fondo de Pantalla (Windows 11 Bloom) -->
    <rect width="960" height="540" fill="url(#bgGrad)"/>
    <circle cx="620" cy="220" r="320" fill="url(#bloom1)"/>
    <circle cx="480" cy="340" r="300" fill="url(#bloom2)"/>

    <!-- Curvas abstractas estilizadas del fondo de Windows 11 -->
    <path d="M 400 540 Q 520 280 620 220 T 780 140 Q 880 220 740 380 Z" fill="rgba(56, 189, 248, 0.15)" filter="blur(20px)"/>
    <path d="M 320 540 Q 450 320 540 260 T 680 200 Q 750 300 580 460 Z" fill="rgba(99, 102, 241, 0.2)" filter="blur(15px)"/>

    <!-- 2. Íconos de Escritorio (Desktop Icons) -->
    <g transform="translate(20, 25)" font-family="'Segoe UI', system-ui, sans-serif" font-size="11" fill="#f8fafc" text-anchor="middle">
      <!-- Este Equipo -->
      <g transform="translate(25, 0)">
        <rect x="-18" y="-4" width="36" height="34" rx="4" fill="rgba(255,255,255,0.04)"/>
        <rect x="-12" y="2" width="24" height="18" rx="2" fill="#0284c7" stroke="#38bdf8" stroke-width="1.5"/>
        <rect x="-5" y="21" width="10" height="3" fill="#94a3b8"/>
        <text x="0" y="42">Este Equipo</text>
      </g>

      <!-- Papelera -->
      <g transform="translate(25, 68)">
        <rect x="-18" y="-4" width="36" height="34" rx="4" fill="rgba(255,255,255,0.04)"/>
        <path d="M -8 4 L 8 4 L 6 22 L -6 22 Z" fill="#64748b" stroke="#cbd5e1" stroke-width="1.2"/>
        <line x1="-10" y1="3" x2="10" y2="3" stroke="#e2e8f0" stroke-width="1.5"/>
        <text x="0" y="42">Papelera</text>
      </g>

      <!-- FrostGuard Agent -->
      <g transform="translate(25, 136)">
        <rect x="-18" y="-4" width="36" height="34" rx="4" fill="rgba(56, 189, 248, 0.15)"/>
        <path d="M 0 2 L 12 7 L 12 15 C 12 21 0 26 0 26 C 0 26 -12 21 -12 15 L -12 7 Z" fill="#0284c7" stroke="#38bdf8" stroke-width="1.5"/>
        <circle cx="0" cy="13" r="3" fill="#ffffff"/>
        <text x="0" y="42">FrostGuard</text>
      </g>

      <!-- Visual Studio Code -->
      <g transform="translate(25, 204)">
        <rect x="-18" y="-4" width="36" height="34" rx="4" fill="rgba(255,255,255,0.04)"/>
        <path d="M -10 13 L 2 2 L 10 7 L -2 13 L 10 19 L 2 24 Z" fill="#007acc"/>
        <text x="0" y="42">VS Code</text>
      </g>
    </g>

    <!-- 3. Ventana Activa Flotante (Active Window) -->
    <g transform="translate(170, 65)" filter="url(#winShadow)">
      <!-- Marco de Ventana (Estilo Windows 11 Mica Glass) -->
      <rect width="620" height="350" rx="9" fill="#182234" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
      
      <!-- Barra de Título -->
      <path d="M 0 9 Q 0 0 9 0 L 611 0 Q 620 0 620 9 L 620 38 L 0 38 Z" fill="#1e293b"/>
      
      <!-- Ícono de la Ventana y Título -->
      <circle cx="18" cy="19" r="6" fill="#38bdf8"/>
      <text x="32" y="23" fill="#e2e8f0" font-family="'Segoe UI', sans-serif" font-size="12" font-weight="500">${windowTitle}</text>
      
      <!-- Botones de Control de Ventana (Min, Max, Close) -->
      <g transform="translate(545, 10)">
        <!-- Minimizar -->
        <rect x="0" y="0" width="22" height="18" fill="transparent"/>
        <line x1="6" y1="10" x2="16" y2="10" stroke="#94a3b8" stroke-width="1.2"/>
        
        <!-- Maximizar -->
        <rect x="25" y="0" width="22" height="18" fill="transparent"/>
        <rect x="31" y="5" width="10" height="9" fill="none" stroke="#94a3b8" stroke-width="1.2"/>
        
        <!-- Cerrar -->
        <rect x="50" y="0" width="22" height="18" fill="transparent"/>
        <line x1="56" y1="5" x2="66" y2="14" stroke="#ef4444" stroke-width="1.5"/>
        <line x1="66" y1="5" x2="56" y2="14" stroke="#ef4444" stroke-width="1.5"/>
      </g>

      <!-- Cuerpo del Contenido de la Ventana -->
      <g transform="translate(0, 38)">
        ${windowContent}
      </g>
    </g>

    <!-- 4. Watermark de Información de Sistema en el Escritorio (Esquina inferior derecha) -->
    <g transform="translate(940, 475)" text-anchor="end" font-family="'Segoe UI', sans-serif">
      <text x="0" y="0" fill="rgba(255,255,255,0.6)" font-size="11" font-weight="bold">${os}</text>
      <text x="0" y="14" fill="rgba(255,255,255,0.4)" font-size="10">Estación: ${hostname} (${ip}) | UWF: ${isFrozen ? 'CONGELADO' : 'DESCONGELADO'}</text>
    </g>

    <!-- 5. Barra de Tareas de Windows 11 (Taskbar Centrada) -->
    <g transform="translate(0, 496)">
      <!-- Fondo translúcido con blur simulado -->
      <rect width="960" height="44" fill="rgba(15, 23, 42, 0.88)" stroke-top="rgba(255,255,255,0.08)"/>

      <!-- Botones e Íconos Centrados (Start, Search, Widgets, Apps) -->
      <g transform="translate(380, 7)">
        <!-- Logo de Inicio Windows 11 (4 cuadrados azules) -->
        <g transform="translate(0, 4)">
          <rect x="0" y="0" width="10" height="10" fill="#0284c7" rx="1.5"/>
          <rect x="12" y="0" width="10" height="10" fill="#0284c7" rx="1.5"/>
          <rect x="0" y="12" width="10" height="10" fill="#0284c7" rx="1.5"/>
          <rect x="12" y="12" width="10" height="10" fill="#0284c7" rx="1.5"/>
        </g>

        <!-- Barra de Búsqueda de Windows 11 -->
        <g transform="translate(35, 1)">
          <rect width="70" height="26" rx="13" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.06)"/>
          <circle cx="14" cy="13" r="4" fill="none" stroke="#94a3b8" stroke-width="1.2"/>
          <line x1="17" y1="16" x2="20" y2="19" stroke="#94a3b8" stroke-width="1.2"/>
          <text x="26" y="17" fill="#94a3b8" font-family="'Segoe UI', sans-serif" font-size="11">Buscar</text>
        </g>

        <!-- Ícono Task View -->
        <g transform="translate(120, 5)">
          <rect x="0" y="0" width="12" height="18" fill="none" stroke="#94a3b8" stroke-width="1.5" rx="1"/>
          <rect x="6" y="3" width="12" height="18" fill="none" stroke="#64748b" stroke-width="1.5" rx="1"/>
        </g>

        <!-- Ícono VS Code (Activo con barra indicadora debajo) -->
        <g transform="translate(150, 4)">
          <rect x="-4" y="-3" width="28" height="28" rx="6" fill="rgba(255,255,255,0.08)"/>
          <path d="M 0 10 L 8 2 L 14 6 L 6 11 L 14 16 L 8 20 Z" fill="#007acc"/>
          <!-- Línea indicadora de app abierta -->
          <rect x="5" y="26" width="10" height="2" rx="1" fill="#38bdf8"/>
        </g>

        <!-- Ícono Terminal -->
        <g transform="translate(186, 4)">
          <rect width="20" height="20" rx="3" fill="#0c1021" stroke="#38bdf8" stroke-width="1"/>
          <text x="4" y="14" fill="#38bdf8" font-family="'Consolas', monospace" font-size="11" font-weight="bold">&gt;_</text>
        </g>

        <!-- Ícono FrostGuard Agent -->
        <g transform="translate(220, 4)">
          <path d="M 10 2 L 18 6 L 18 12 C 18 17 10 20 10 20 C 10 20 2 17 2 12 L 2 6 Z" fill="#0284c7" stroke="#38bdf8" stroke-width="1.2"/>
          <circle cx="10" cy="11" r="2.5" fill="#ffffff"/>
        </g>
      </g>

      <!-- Bandeja del Sistema (System Tray / Reloj) a la derecha -->
      <g transform="translate(840, 10)" font-family="'Segoe UI', sans-serif" fill="#e2e8f0">
        <!-- Ícono Red / Wi-Fi -->
        <path d="M 0 16 L 4 10 L 8 16 Z" fill="#38bdf8"/>
        <path d="M 10 6 C 6 2 2 2 -2 6" fill="none" stroke="#e2e8f0" stroke-width="1.2"/>
        <path d="M 13 3 C 8 -2 -1 -2 -5 3" fill="none" stroke="#e2e8f0" stroke-width="1.2"/>

        <!-- Ícono Audio -->
        <g transform="translate(25, 4)">
          <path d="M 0 6 L 3 6 L 7 2 L 7 14 L 3 10 L 0 10 Z" fill="#e2e8f0"/>
          <path d="M 9 5 C 11 7 11 9 9 11" fill="none" stroke="#e2e8f0" stroke-width="1.2"/>
        </g>

        <!-- Reloj y Fecha -->
        <g transform="translate(55, 3)" text-anchor="end">
          <text x="35" y="10" font-size="11" font-weight="500">${timeStr}</text>
          <text x="35" y="21" font-size="9" fill="#94a3b8">${dateStr}</text>
        </g>
      </g>
    </g>

    <!-- Indicador "EN VIVO" en la esquina superior derecha -->
    <g transform="translate(930, 25)" text-anchor="end">
      <rect x="-85" y="-12" width="90" height="24" rx="12" fill="rgba(15, 23, 42, 0.75)" stroke="rgba(16, 185, 129, 0.4)"/>
      <circle cx="-73" cy="0" r="4" fill="#10b981">
        <animate attributeName="opacity" values="1;0.4;1" dur="2s" repeatCount="indefinite"/>
      </circle>
      <text x="-8" y="4" fill="#10b981" font-family="'Segoe UI', sans-serif" font-size="11" font-weight="bold">EN VIVO</text>
    </g>

    ${isLocked ? `
    <!-- OVERLAY: PANTALLA BLOQUEADA REMOTAMENTE (UNIFRANZ) -->
    <g id="lockScreenOverlay">
      <rect width="960" height="540" fill="#000000"/>
      <radialGradient id="lockGlow" cx="50%" cy="50%" r="55%">
        <stop offset="0%" stop-color="#ff4d00" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </radialGradient>
      <rect width="960" height="540" fill="url(#lockGlow)"/>
      <!-- Logo y Branding UNIFRANZ -->
      <text x="480" y="235" font-size="68" font-weight="300" letter-spacing="6" text-anchor="middle" fill="#ffffff" font-family="'Segoe UI', Arial, sans-serif">UNIFRANZ</text>
      <text x="645" y="168" font-size="11" font-weight="600" text-anchor="middle" fill="#ffffff" font-family="'Segoe UI', Arial, sans-serif">UNIVERSIDAD PRIVADA</text>
      <text x="650" y="274" font-size="11" font-weight="600" text-anchor="middle" fill="#ffffff" font-family="'Segoe UI', Arial, sans-serif">FRANZ TAMAYO</text>
      <path d="M 310 264 Q 470 236 655 244 Q 515 249 325 272 Z" fill="#ff4d00"/>
      <text x="480" y="325" font-size="34" font-weight="800" text-anchor="middle" fill="#ffffff" font-family="'Segoe UI', Arial, sans-serif">Internacionalízate</text>
      <!-- Barra inferior de estado bloqueado -->
      <rect x="0" y="486" width="960" height="54" fill="#0e0e12"/>
      <rect x="0" y="486" width="960" height="3" fill="#ff4d00"/>
      <text x="480" y="519" font-size="13" font-weight="bold" text-anchor="middle" fill="#ffffff" font-family="'Segoe UI', sans-serif">🔒 PANTALLA BLOQUEADA POR EL ADMINISTRADOR   |   Estación: ${hostname}   |   IP: ${ip}   |   Hora: ${timeStr}</text>
    </g>` : ''}

    ${isSuspended ? `
    <!-- OVERLAY: EQUIPO EN MODO SUSPENSIÓN -->
    <g id="suspendedOverlay">
      <rect width="960" height="540" fill="#030611" opacity="0.98"/>
      <circle cx="480" cy="190" r="55" fill="rgba(99, 102, 241, 0.15)" stroke="#6366f1" stroke-width="2.5"/>
      <text x="480" y="210" font-size="44" text-anchor="middle" fill="#818cf8">💤</text>
      <text x="480" y="285" font-size="24" font-weight="bold" text-anchor="middle" fill="#ffffff" font-family="'Segoe UI', sans-serif">EQUIPO EN MODO SUSPENSIÓN (STANDBY)</text>
      <text x="480" y="320" font-size="15" text-anchor="middle" fill="#818cf8" font-family="'Segoe UI', sans-serif">Consumo de energía reducido - Esperando Magic Packet (WoL) o reanudación</text>
      <text x="480" y="355" font-size="12" text-anchor="middle" fill="#64748b" font-family="'Consolas', monospace">Estación: ${hostname} | MAC: ${primary_mac}</text>
    </g>` : ''}
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
