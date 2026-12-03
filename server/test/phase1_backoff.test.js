import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calculateBackoffWithJitter } from '../src/utils/backoff.js';

describe('Fase 1: Algoritmo de Reconexión (Exponential Backoff con Jitter)', () => {
  test('Debe crecer exponencialmente en los primeros intentos', () => {
    const r0 = calculateBackoffWithJitter(0, { initialDelayMs: 1000, maxDelayMs: 60000, jitterRatio: 0 });
    const r1 = calculateBackoffWithJitter(1, { initialDelayMs: 1000, maxDelayMs: 60000, jitterRatio: 0 });
    const r2 = calculateBackoffWithJitter(2, { initialDelayMs: 1000, maxDelayMs: 60000, jitterRatio: 0 });
    const r3 = calculateBackoffWithJitter(3, { initialDelayMs: 1000, maxDelayMs: 60000, jitterRatio: 0 });

    assert.equal(r0.baseBackoff, 1000, 'Intento 0 debe ser 1s');
    assert.equal(r1.baseBackoff, 2000, 'Intento 1 debe ser 2s');
    assert.equal(r2.baseBackoff, 4000, 'Intento 2 debe ser 4s');
    assert.equal(r3.baseBackoff, 8000, 'Intento 3 debe ser 8s');
  });

  test('Debe respetar estrictamente el límite máximo (maxDelayMs)', () => {
    const maxDelay = 30000;
    const r10 = calculateBackoffWithJitter(10, { initialDelayMs: 1000, maxDelayMs: maxDelay, jitterRatio: 0 });
    const r20 = calculateBackoffWithJitter(20, { initialDelayMs: 1000, maxDelayMs: maxDelay, jitterRatio: 0 });

    assert.equal(r10.baseBackoff, maxDelay, 'Intento 10 no debe superar maxDelay');
    assert.equal(r20.baseBackoff, maxDelay, 'Intento 20 no debe superar maxDelay');
  });

  test('El jitter debe variar de forma determinista dentro del rango permitido (25%)', () => {
    const attempts = 100;
    const initial = 2000;
    const jitterRatio = 0.25;

    for (let i = 0; i < attempts; i++) {
      const res = calculateBackoffWithJitter(1, { initialDelayMs: initial, maxDelayMs: 60000, jitterRatio });
      // Para intento 1 con initial 2000, baseBackoff = 4000
      assert.equal(res.baseBackoff, 4000);
      assert.ok(res.jitter >= 0, 'Jitter no debe ser negativo');
      assert.ok(res.jitter <= 4000 * jitterRatio, 'Jitter no debe exceder el 25% del baseBackoff');
      assert.equal(res.totalDelay, res.baseBackoff + res.jitter);
    }
  });
});
