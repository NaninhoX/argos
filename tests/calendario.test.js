import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLASSES, FONTE_B3, classeDaSerie, janelaContigua, proximoCandle } from '../lib/calendario.js';

const sec = (iso) => Math.floor(new Date(iso).getTime() / 1000);
const dia = (t) => new Date(t * 1000).toISOString().slice(0, 10);
const TFS = { '1h': 3600, '4h': 14400, '1d': 86400 };

// regra antiga do Termômetro, copiada como referência
const antigaContigua = (t, dt, i, hold) => {
  for (let j = i; j < i + hold; j++) if (t[j + 1] - t[j] !== dt) return false;
  return true;
};

test('CLASSES congelado', () => {
  assert.deepEqual([...CLASSES], ['cripto', 'b3', 'forex']);
  assert.ok(Object.isFrozen(CLASSES));
  assert.equal(classeDaSerie('BTCUSDT'), 'cripto');
});

test('cripto: t + dt nos três tempos gráficos', () => {
  for (const dt of Object.values(TFS)) {
    const t = sec('2026-03-07T00:00:00Z');
    assert.equal(proximoCandle('cripto', t, dt), t + dt);
  }
});

test('cripto: contiguidade idêntica à antiga, com e sem buraco', () => {
  for (const dt of Object.values(TFS)) {
    const base = sec('2026-01-01T00:00:00Z');
    const t = Array.from({ length: 30 }, (_, k) => base + k * dt);
    const furo = t.filter((_, k) => k !== 12);
    for (const arr of [t, furo]) {
      for (let i = 0; i < arr.length; i++) {
        for (const hold of [1, 5, 10]) {
          assert.equal(janelaContigua('cripto', arr, i, hold, dt), antigaContigua(arr, dt, i, hold), `dt=${dt} i=${i} hold=${hold}`);
        }
      }
    }
  }
});

test('b3: pula fim de semana', () => {
  assert.equal(dia(proximoCandle('b3', sec('2026-03-06T00:00:00Z'), 86400)), '2026-03-09'); // sexta -> segunda
  assert.equal(dia(proximoCandle('b3', sec('2026-03-09T00:00:00Z'), 86400)), '2026-03-10');
});

test('b3: Carnaval 2026 (16 e 17/02)', () => {
  assert.equal(dia(proximoCandle('b3', sec('2026-02-13T00:00:00Z'), 86400)), '2026-02-18');
});

test('b3: Sexta-feira Santa (03/04) e Tiradentes (21/04)', () => {
  assert.equal(dia(proximoCandle('b3', sec('2026-04-02T00:00:00Z'), 86400)), '2026-04-06');
  assert.equal(dia(proximoCandle('b3', sec('2026-04-20T00:00:00Z'), 86400)), '2026-04-22');
});

test('b3: 24, 25 e 31/12', () => {
  assert.equal(dia(proximoCandle('b3', sec('2026-12-23T00:00:00Z'), 86400)), '2026-12-28'); // 24 e 25 fechados, 26-27 fim de semana
  assert.equal(dia(proximoCandle('b3', sec('2026-12-29T00:00:00Z'), 86400)), '2026-12-30');
  assert.throws(() => proximoCandle('b3', sec('2026-12-30T00:00:00Z'), 86400), { code: 'calendario_fora_da_cobertura' }); // 31 fechado, 2027 sem fonte
});

test('b3: janela contígua respeita feriado', () => {
  const t = ['2026-02-12', '2026-02-13', '2026-02-18', '2026-02-19'].map((d) => sec(d + 'T00:00:00Z'));
  assert.equal(janelaContigua('b3', t, 0, 3, 86400), true);
  assert.equal(janelaContigua('cripto', t, 0, 3, 86400), false);
  assert.equal(janelaContigua('b3', [t[0], t[2], t[3]], 0, 2, 86400), false); // faltou 13/02
});

test('b3: 2027 e intradiário lançam calendario_fora_da_cobertura', () => {
  assert.equal(FONTE_B3.cobertura.ate, '2026-12-31');
  assert.equal(FONTE_B3.lidaEm, '2026-12-04');
  assert.throws(() => proximoCandle('b3', sec('2027-01-04T00:00:00Z'), 86400), { code: 'calendario_fora_da_cobertura' });
  assert.throws(() => proximoCandle('b3', sec('2026-03-06T00:00:00Z'), 3600), { code: 'calendario_fora_da_cobertura' });
});

test('forex lança calendario_sem_fonte; classe desconhecida lança erro', () => {
  assert.throws(() => proximoCandle('forex', sec('2026-03-06T00:00:00Z'), 3600), { code: 'calendario_sem_fonte' });
  assert.throws(() => proximoCandle('acoes', 0, 3600), /desconhecida/);
});
