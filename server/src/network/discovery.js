import { exec } from 'node:child_process';
import util from 'node:util';
import dns from 'node:dns/promises';

const execAsync = util.promisify(exec);

// Base de datos de OUIs frecuentes (fabricantes de tarjetas de red)
const OUI_DATABASE = {
  '00:0C:29': 'VMware, Inc.',
  '00:50:56': 'VMware, Inc.',
  '00:05:69': 'VMware, Inc.',
  '08:00:27': 'Oracle VirtualBox',
  '00:15:5D': 'Microsoft Hyper-V',
  'B4:2E:99': 'Intel Corporation',
  'F8:75:A4': 'Intel Corporation',
  '00:1B:21': 'Intel Corporation',
  '00:E0:4C': 'Realtek Semiconductor',
  '54:EE:75': 'Wistron / Dell',
  '18:66:DA': 'Dell Inc.',
  'D8:9E:F3': 'Dell Inc.',
  'B8:85:84': 'HP Inc.',
  '3C:52:82': 'HP Inc.',
  '50:EB:71': 'HP Inc.',
  '30:9C:23': 'Lenovo Mobile',
  'E8:6A:64': 'Lenovo',
  'AC:74:B1': 'Apple, Inc.',
  'F0:18:98': 'Apple, Inc.',
  '04:8D:38': 'Huawei Technologies',
  '48:89:E7': 'Intel Corporation',
  '7C:10:C9': 'ASUSTeK Computer Inc.'
};

/**
 * Normaliza una dirección MAC al formato XX:XX:XX:XX:XX:XX
 */
function normalizeMac(macRaw) {
  if (!macRaw) return null;
  return macRaw.replace(/-/g, ':').toUpperCase();
}

/**
 * Identifica el fabricante a partir del prefijo MAC (OUI de 3 bytes)
 */
export function identifyVendor(mac) {
  if (!mac) return 'Desconocido';
  const prefix = mac.substring(0, 8).toUpperCase();
  return OUI_DATABASE[prefix] || 'Dispositivo de Red Genérico';
}

/**
 * Sondea y autodetecta las propiedades de un equipo en la red a partir de su dirección IP
 * 
 * @param {string} ip - Dirección IPv4 a sondear (ej: '192.168.1.150')
 * @returns {Promise<{success: boolean, ip: string, isAlive: boolean, mac: string|null, hostname: string, vendor: string, osFamily: string, responseTimeMs?: number, error?: string}>}
 */
export async function probeHost(ip) {
  if (!ip || typeof ip !== 'string') {
    throw new Error('Debe proporcionar una dirección IP válida.');
  }

  const cleanIp = ip.trim();
  const ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
  if (!ipv4Regex.test(cleanIp)) {
    throw new Error(`'${cleanIp}' no es una dirección IPv4 válida.`);
  }

  let isAlive = false;
  let responseTimeMs = null;
  let ttl = null;
  let mac = null;
  let hostname = '';

  // 1. Enviar Ping rápido (ICMP) para verificar presencia y poblar la tabla ARP del sistema
  try {
    const isWindows = process.platform === 'win32';
    const pingCmd = isWindows ? `ping -n 1 -w 900 ${cleanIp}` : `ping -c 1 -W 1 ${cleanIp}`;
    const { stdout } = await execAsync(pingCmd, { timeout: 2000 });

    if (stdout.includes('TTL=') || stdout.includes('ttl=')) {
      isAlive = true;
      const ttlMatch = stdout.match(/TTL=(\d+)/i);
      if (ttlMatch) ttl = parseInt(ttlMatch[1], 10);

      const timeMatch = stdout.match(/(?:tiempo|time)[=<](\d+)\s*ms/i);
      if (timeMatch) responseTimeMs = parseInt(timeMatch[1], 10);
    }
  } catch (_) {
    // Si falla el ping, puede ser por firewall ICMP, intentamos igualmente consultar ARP
  }

  // 2. Extraer MAC mediante la tabla ARP local del kernel
  try {
    const { stdout: arpOut } = await execAsync(`arp -a ${cleanIp}`, { timeout: 1500 });
    const macRegex = /([0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2}[:-][0-9a-f]{2})/i;
    const match = arpOut.match(macRegex);
    if (match) {
      mac = normalizeMac(match[1]);
      isAlive = true; // Si está en la tabla ARP, está físicamente en la red
    }
  } catch (_) {}

  // 3. Resolución de Hostname (DNS Inverso + NetBIOS / LLMNR de Windows)
  try {
    const reverseNames = await dns.reverse(cleanIp).catch(() => []);
    if (reverseNames && reverseNames.length > 0) {
      hostname = reverseNames[0];
    }
  } catch (_) {}

  // Si DNS no lo resolvió y estamos en Windows, usar el resolver nativo de .NET / NetBIOS
  if (!hostname && process.platform === 'win32') {
    try {
      const psCmd = `powershell -NoProfile -NonInteractive -Command "try { [System.Net.Dns]::GetHostEntry('${cleanIp}').HostName } catch { '' }"`;
      const { stdout: psOut } = await execAsync(psCmd, { timeout: 4500 });
      const cleanHost = psOut.trim();
      if (cleanHost && !cleanHost.includes('Error') && !cleanHost.includes('Exception')) {
        hostname = cleanHost;
      }
    } catch (_) {}
  }

  // Si aún no hay hostname, generar uno por defecto amigable
  if (!hostname) {
    if (mac) {
      hostname = `HOST-${mac.slice(-5).replace(':', '')}`;
    } else {
      hostname = `HOST-${cleanIp.split('.').pop()}`;
    }
  }

  // 4. Estimación de Familia de Sistema Operativo mediante TTL
  let osFamily = 'Desconocido';
  if (ttl !== null) {
    if (ttl >= 100 && ttl <= 128) {
      osFamily = 'Windows';
    } else if (ttl >= 50 && ttl <= 64) {
      osFamily = 'Linux / macOS';
    } else if (ttl > 200) {
      osFamily = 'Dispositivo de Red (Cisco / Router)';
    }
  } else if (isAlive) {
    osFamily = 'Windows (Estimado)';
  }

  const vendor = identifyVendor(mac);

  return {
    success: true,
    ip: cleanIp,
    isAlive,
    mac,
    hostname,
    vendor,
    osFamily,
    ttl,
    responseTimeMs: responseTimeMs !== null ? `${responseTimeMs} ms` : 'N/A'
  };
}
