/**
 * Herramienta de Diagnóstico y Sniffer de Wake-on-LAN (Fase 2)
 * Permite validar la emisión y recepción de Magic Packets en la máquina local o red
 * SIN necesidad de contar con una máquina virtual física o hardware encendido.
 * 
 * Uso:
 *   node scripts/test-wol-listener.js [puerto=9]
 */

import dgram from 'node:dgram';

const PORT = parseInt(process.argv[2], 10) || 9;
const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

console.log('\n================================================================');
console.log('📡 RECEPTOR / SNIFFER DE MAGIC PACKETS WAKE-ON-LAN (FASE 2)');
console.log('================================================================');
console.log(`🎯 Escuchando paquetes UDP broadcast en el puerto: ${PORT}`);
console.log(`💡 Para probar:`);
console.log(`   1. Abre el Dashboard en http://localhost:8080`);
console.log(`   2. Haz clic en '⚡ WoL' en cualquier estación o abre '⚡ WoL Manual'`);
console.log(`   3. O ejecuta desde PowerShell:`);
console.log(`      Invoke-RestMethod -Method POST http://localhost:8080/api/wol -ContentType "application/json" -Body '{"mac":"00:50:56:C0:00:08","broadcast":"127.0.0.1","port":${PORT}}'`);
console.log('----------------------------------------------------------------');
console.log('⏳ Esperando paquetes Wake-on-LAN en la red...\n');

let packetCounter = 0;

socket.on('error', (err) => {
  console.error(`❌ Error en el socket UDP de escucha: ${err.message}`);
  socket.close();
});

socket.on('message', (msg, rinfo) => {
  packetCounter++;
  const timestamp = new Date().toLocaleTimeString();

  console.log(`\n📦 [${timestamp}] Paquete UDP recibido (#${packetCounter})`);
  console.log(`   📍 Origen: ${rinfo.address}:${rinfo.port}`);
  console.log(`   📏 Tamaño: ${msg.length} bytes`);

  // Validar si cumple el estándar Magic Packet (102 bytes)
  if (msg.length !== 102) {
    console.log(`   ⚠️ Advertencia: El tamaño es de ${msg.length} bytes (se esperaban exactamente 102 bytes para un Magic Packet).`);
    return;
  }

  // Validar primeros 6 bytes (deben ser 0xFF)
  let headerValid = true;
  for (let i = 0; i < 6; i++) {
    if (msg[i] !== 0xFF) {
      headerValid = false;
      break;
    }
  }

  if (!headerValid) {
    console.log('   ❌ Encabezado inválido: Los primeros 6 bytes no son 0xFF.');
    return;
  }

  // Extraer la MAC de los bytes 6 a 11
  const targetMacBytes = msg.subarray(6, 12);
  const targetMac = Array.from(targetMacBytes)
    .map(b => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');

  // Validar las 16 repeticiones
  let repetitionsValid = true;
  for (let rep = 1; rep < 16; rep++) {
    const offset = 6 + rep * 6;
    for (let b = 0; b < 6; b++) {
      if (msg[offset + b] !== targetMacBytes[b]) {
        repetitionsValid = false;
        break;
      }
    }
    if (!repetitionsValid) break;
  }

  if (repetitionsValid) {
    console.log(`   ✅ ¡MAGIC PACKET VÁLIDO DETECTADO!`);
    console.log(`   🎯 MAC de Destino Objetivo: \x1b[32m${targetMac}\x1b[0m`);
    console.log(`   🔒 Estructura: 6x 0xFF + 16x MAC (${targetMac}) verificado byte a byte.`);
    console.log(`   ⚡ Estado: El hardware con esta MAC encendería en este instante.`);
  } else {
    console.log(`   ❌ Estructura corrupta: Las 16 repeticiones de la MAC no coinciden.`);
  }
});

socket.bind(PORT, '0.0.0.0', () => {
  try {
    socket.setBroadcast(true);
  } catch (_) {}
});
