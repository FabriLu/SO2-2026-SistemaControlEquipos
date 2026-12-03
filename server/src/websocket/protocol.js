/**
 * Constantes y definiciones de protocolo WebSocket
 */
export const MessageTypes = {
  HANDSHAKE: 'HANDSHAKE',
  HEARTBEAT: 'HEARTBEAT',
  TELEMETRY: 'TELEMETRY',
  COMMAND: 'COMMAND',
  COMMAND_ACK: 'COMMAND_ACK',
  ERROR: 'ERROR'
};

export const CommandActions = {
  FREEZE: 'FREEZE',
  UNFREEZE: 'UNFREEZE',
  REBOOT: 'REBOOT',
  SHUTDOWN: 'SHUTDOWN',
  SUSPEND: 'SUSPEND',
  LOCK: 'LOCK',
  UNLOCK: 'UNLOCK',
  VERIFY: 'VERIFY',
  STATUS: 'STATUS',
  SCREENSHOT: 'SCREENSHOT',
  ADD_EXCLUSION: 'ADD_EXCLUSION'
};

export function createEnvelope(type, agentId, payload) {
  return JSON.stringify({
    type,
    agent_id: agentId,
    timestamp: new Date().toISOString(),
    payload
  });
}
