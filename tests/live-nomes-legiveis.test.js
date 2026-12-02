// O relatório do Argos AI não mostra identificador interno (LOW_VOL_RANGING, BREAKOUT_20): o prompt proíbe e a tela troca
// os conhecidos pelo nome. O debate tem título de critério do motor, sem escolher um lado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const live = readFileSync(join(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web'), 'js', 'live.js'), 'utf8');
const corpo = live.slice(live.indexOf('function nomesLegiveis'), live.indexOf('\n  }', live.indexOf('function nomesLegiveis')) + 4);
const nomesLegiveis = (E, state) => new Function('E', 'state', corpo + ';return nomesLegiveis;')(E, state);

test('relatório da IA: identificadores conhecidos viram nome, o resto fica', () => {
  const fn = nomesLegiveis(
    { REGIMES: { LOW_VOL_RANGING: { label: 'Lateral com baixa volatilidade' }, UNKNOWN: { label: '—' } } },
    { A: { setups: [{ id: 'BREAKOUT_20', nome: 'Rompimento de 20 candles' }, { id: 'MACD_CROSS', nome: 'MACD Bullish Cross' }] } });
  assert.equal(fn('regime LOW_VOL_RANGING, `BREAKOUT_20` e MACD\_CROSS'), 'regime lateral com baixa volatilidade, Rompimento de 20 candles e MACD Bullish Cross');
  assert.equal(fn('BREAKOUT_200 e UNKNOWN ficam'), 'BREAKOUT_200 e UNKNOWN ficam');
  assert.equal(fn(''), '');
});

test('relatório da IA: o prompt proíbe identificador interno e o debate não escolhe lado', () => {
  assert.match(live, /Nunca escreva identificadores internos/);
  assert.match(live, /aiBody\(\) \{[^\n]*nomesLegiveis\(/);
  assert.doesNotMatch(live, /Sustenta a leitura de tendência de alta/);
  assert.match(live, /Critérios do motor a favor de uma leitura de alta/);
});
