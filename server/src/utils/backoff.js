/**
 * Calcula el tiempo de espera con backoff exponencial y jitter aleatorio.
 * Evita el problema del "thundering herd" cuando múltiples agentes intentan reconectar.
 * 
 * @param {number} attempt - Número de reintento actual (0, 1, 2...)
 * @param {Object} [options]
 * @param {number} [options.initialDelayMs=1000] - Tiempo base inicial (1s)
 * @param {number} [options.maxDelayMs=60000] - Tiempo máximo permitido (60s)
 * @param {number} [options.jitterRatio=0.25] - Proporción máxima de variación aleatoria (25%)
 * @returns {{ baseBackoff: number, jitter: number, totalDelay: number }}
 */
export function calculateBackoffWithJitter(attempt, options = {}) {
  const {
    initialDelayMs = 1000,
    maxDelayMs = 60000,
    jitterRatio = 0.25
  } = options;

  // Crecimiento exponencial: initial * 2^attempt
  let baseBackoff = initialDelayMs * Math.pow(2, attempt);

  // Acotar al límite máximo
  if (baseBackoff > maxDelayMs || baseBackoff <= 0) {
    baseBackoff = maxDelayMs;
  }

  // Jitter aleatorio uniforme entre 0 y (baseBackoff * jitterRatio)
  const maxJitter = baseBackoff * jitterRatio;
  const jitter = Math.floor(Math.random() * (maxJitter + 1));

  return {
    baseBackoff,
    jitter,
    totalDelay: baseBackoff + jitter
  };
}
