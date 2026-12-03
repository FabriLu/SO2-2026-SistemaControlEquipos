import dgram from 'node:dgram';
import os from 'node:os';

/**
 * Módulo Wake-on-LAN (WoL) - Fase 2
 * Construye el Magic Packet estándar de 102 bytes (6 bytes 0xFF + 16 repeticiones de la MAC)
 * y lo transmite vía broadcast UDP a puertos 9 o 7 con soporte para ráfagas y subredes.
 */

/**
 * Normaliza y valida una dirección MAC en formato estándar 'XX:XX:XX:XX:XX:XX' (mayúsculas)
 * @param {string} macStr - Formato '00:11:22:33:44:55', '00-11-22-33-44-55', '001122334455' o '0011.2233.4455'
 * @returns {string} Dirección MAC normalizada en mayúsculas separada por dos puntos
 */
export function normalizeMac(macStr) {
  const bytes = parseMacAddress(macStr);
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}

/**
 * Normaliza y valida una dirección MAC, convirtiéndola en un Buffer de 6 bytes
 * @param {string} macStr - Formato con delimitadores (: , - , .) o sin delimitadores
 * @returns {Buffer} Buffer de 6 bytes con la dirección física
 */
export function parseMacAddress(macStr) {
  if (!macStr || typeof macStr !== 'string') {
    throw new Error('Dirección MAC inválida: debe ser una cadena de texto no vacía.');
  }

  const trimmed = macStr.trim();

  // Validar que solo contenga caracteres hexadecimales y separadores válidos (: - . y espacios)
  if (!/^[0-9A-Fa-f:\-.\s]+$/.test(trimmed)) {
    throw new Error(`La MAC '${macStr}' contiene caracteres hexadecimales inválidos.`);
  }

  // Eliminar delimitadores permitidos
  const cleanMac = trimmed.replace(/[^0-9A-Fa-f]/g, '');
  if (cleanMac.length !== 12) {
    throw new Error(`La MAC '${macStr}' debe contener exactamente 12 dígitos hexadecimales (se detectaron ${cleanMac.length}).`);
  }

  const macBytes = Buffer.alloc(6);
  for (let i = 0; i < 6; i++) {
    macBytes[i] = parseInt(cleanMac.substring(i * 2, i * 2 + 2), 16);
  }

  return macBytes;
}

/**
 * Construye el Magic Packet estándar de 102 bytes
 * Payload = 6 bytes de 0xFF seguidos de 16 repeticiones de la MAC de 6 bytes
 * @param {string|Buffer} mac - Dirección MAC de destino (cadena o Buffer de 6 bytes)
 * @returns {Buffer} Buffer de exactamente 102 bytes
 */
export function createMagicPacket(mac) {
  let macBuffer;
  if (Buffer.isBuffer(mac)) {
    if (mac.length !== 6) {
      throw new Error(`El buffer de la dirección MAC debe ser de exactamente 6 bytes (se recibieron ${mac.length}).`);
    }
    macBuffer = mac;
  } else {
    macBuffer = parseMacAddress(mac);
  }

  // 6 bytes con 0xFF + 16 repeticiones de la MAC (6 + 16*6 = 102 bytes)
  const magicPacket = Buffer.alloc(102);

  // Llenar primeros 6 bytes con 0xFF
  for (let i = 0; i < 6; i++) {
    magicPacket[i] = 0xFF;
  }

  // Repetir la dirección MAC 16 veces consecutivas
  for (let i = 0; i < 16; i++) {
    macBuffer.copy(magicPacket, 6 + i * 6);
  }

  return magicPacket;
}

/**
 * Obtiene todas las direcciones de difusión (broadcast) IPv4 de los adaptadores de red activos
 * Permite sortear la limitación de Windows donde 255.255.255.255 solo se emite por la interfaz con menor métrica.
 * @returns {string[]} Lista de direcciones broadcast (ej: ['192.168.1.255', '192.168.56.255', '255.255.255.255'])
 */
export function getAllBroadcastAddresses() {
  const broadcasts = new Set(['255.255.255.255']);
  try {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name]) {
        if (iface.family === 'IPv4' && !iface.internal) {
          const ipParts = iface.address.split('.').map(Number);
          const maskParts = iface.netmask.split('.').map(Number);
          if (ipParts.length === 4 && maskParts.length === 4) {
            const bcastParts = ipParts.map((b, i) => (b & maskParts[i]) | (~maskParts[i] & 255));
            broadcasts.add(bcastParts.join('.'));
          }
        }
      }
    }
  } catch (_) {}
  return Array.from(broadcasts);
}

/**
 * Envía un paquete mágico Wake-on-LAN a través de un socket UDP en modo broadcast
 * @param {string} macAddress - Dirección MAC del equipo objetivo
 * @param {Object} [options={}] - Opciones de envío
 * @param {string} [options.broadcastAddress='255.255.255.255'] - Dirección broadcast de red, subred o unicast de prueba
 * @param {number} [options.port=9] - Puerto destino (estándar 9 o 7)
 * @param {number} [options.repeat=3] - Cantidad de ráfagas para mitigar pérdidas UDP
 * @param {number} [options.intervalMs=100] - Intervalo entre ráfagas en ms
 * @param {boolean} [options.exactBroadcastOnly=false] - Forzar envío únicamente a broadcastAddress sin expansión multi-interfaz
 * @returns {Promise<{success: boolean, mac: string, broadcastAddress: string, port: number, packetsSent: number, packetSizeBytes: number}>}
 */
export function sendWakeOnLan(macAddress, options = {}) {
  const {
    broadcastAddress = '255.255.255.255',
    port = 9,
    repeat = 3,
    intervalMs = 100,
    exactBroadcastOnly = false
  } = options;

  return new Promise((resolve, reject) => {
    let packet;
    let normalizedMac;
    try {
      packet = createMagicPacket(macAddress);
      normalizedMac = typeof macAddress === 'string' ? normalizeMac(macAddress) : macAddress.toString('hex');
    } catch (err) {
      return reject(err);
    }

    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let closed = false;

    const safeClose = () => {
      if (!closed) {
        closed = true;
        try {
          socket.close();
        } catch (_) {}
      }
    };

    socket.on('error', (err) => {
      safeClose();
      reject(new Error(`Error en socket WoL: ${err.message}`));
    });

    socket.bind(0, () => {
      try {
        socket.setBroadcast(true);
      } catch (err) {
        safeClose();
        return reject(new Error(`No se pudo habilitar broadcast en socket UDP: ${err.message}`));
      }

      // Si se especificó 255.255.255.255 y no se forzó exactBroadcastOnly,
      // emitir por todas las subredes de las tarjetas de red locales
      const targets = (broadcastAddress === '255.255.255.255' && !exactBroadcastOnly)
        ? getAllBroadcastAddresses()
        : [broadcastAddress];

      let sentCount = 0;

      const sendBurst = () => {
        let pending = targets.length;
        let lastErr = null;

        for (const target of targets) {
          socket.send(packet, 0, packet.length, port, target, (err) => {
            if (err) {
              lastErr = err;
            }
            pending--;
            if (pending === 0) {
              if (lastErr && targets.length === 1) {
                safeClose();
                return reject(new Error(`Fallo al enviar paquete WoL: ${lastErr.message}`));
              }

              sentCount++;
              if (sentCount < repeat) {
                setTimeout(sendBurst, intervalMs);
              } else {
                safeClose();
                resolve({
                  success: true,
                  mac: normalizedMac,
                  broadcastAddress: targets.length > 1 ? targets.join(', ') : broadcastAddress,
                  port,
                  packetsSent: sentCount * targets.length,
                  packetSizeBytes: packet.length
                });
              }
            }
          });
        }
      };

      sendBurst();
    });
  });
}

