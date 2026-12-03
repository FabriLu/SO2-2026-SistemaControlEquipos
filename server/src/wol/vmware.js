import { exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const VMRUN_PATH = 'C:\\Program Files\\VMware\\VMware Workstation\\vmrun.exe';
const DEFAULT_VM_DIR = path.join(process.env.USERPROFILE || 'C:\\Users\\User', 'Documents', 'VMs');

/**
 * Intenta iniciar una máquina virtual de VMware Workstation mediante su CLI (vmrun)
 * si coincide la dirección MAC del adaptador de red con un archivo .vmx local.
 * Se ejecuta de forma asíncrona sin bloquear la respuesta de la API.
 *
 * @param {string} targetMac - Dirección MAC a buscar (ej: 00:0C:29:6D:EF:32)
 * @returns {Promise<{started: boolean, vmxPath?: string}|null>}
 */
export function tryStartVmwareVm(targetMac) {
  if (!fs.existsSync(VMRUN_PATH)) {
    return Promise.resolve(null);
  }

  const cleanMac = targetMac.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (!fs.existsSync(DEFAULT_VM_DIR)) {
    return Promise.resolve(null);
  }

  try {
    const vmxFiles = fs.readdirSync(DEFAULT_VM_DIR)
      .filter(f => f.endsWith('.vmx'))
      .map(f => path.join(DEFAULT_VM_DIR, f));

    for (const vmxPath of vmxFiles) {
      try {
        const content = fs.readFileSync(vmxPath, 'utf8');
        const cleanContent = content.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
        if (cleanContent.includes(cleanMac)) {
          // Despacho no bloqueante
          exec(`"${VMRUN_PATH}" -T ws start "${vmxPath}" gui`, { timeout: 5000 }, (err) => {
            if (err) {
              console.warn(`[VMware] No se pudo arrancar VM vía vmrun: ${err.message}`);
            } else {
              console.log(`[VMware] 🚀 Comando vmrun despachado para: ${path.basename(vmxPath)}`);
            }
          });
          return Promise.resolve({ started: true, vmxPath });
        }
      } catch (_) {}
    }
  } catch (_) {}

  return Promise.resolve(null);
}
