// live.js (navegador): a cauda da base é paginada com nextSince e só é colada se continua o snapshot sem buraco.
// O módulo é do navegador e não importa; a função pura paginarCauda é extraída do texto, como em live-nomes-legiveis.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const live = readFileSync(join(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web'), 'js', 'live.js'), 'utf8');
const ini = live.indexOf('async function paginarCauda');
const corpo = live.slice(ini, live.indexOf('\n  }\n', ini) + 4);
const paginarCauda = new Function(corpo + ';return paginarCauda;')();

const DT = 3600, S = 1_000_000 * DT; // fim do snapshot
const rows = (de, n) => Array.from({ length: n }, (_, i) => [S + (de + i) * DT, 1, 2, 0.5, 1.5, 10]);

test('cauda: segue nextSince até truncated false e junta as páginas em ordem', async () => {
  const pedidos = [];
  const out = await paginarCauda(async (cur) => {
    pedidos.push(cur);
    return cur === S ? { rows: rows(1, 3000), truncated: true, nextSince: S + 3000 * DT } : { rows: rows(3001, 100), truncated: false };
  }, S, DT, 10);
  assert.deepEqual(pedidos, [S, S + 3000 * DT]);
  assert.equal(out.length, 3100);
  assert.equal(out[3099][0], S + 3100 * DT);
});

test('cauda: buraco depois do snapshot, falha, página parada e teto de páginas devolvem null', async () => {
  assert.equal(await paginarCauda(async () => ({ rows: rows(2, 5), truncated: false }), S, DT, 10), null, 'primeiro candle não é o seguinte');
  assert.equal(await paginarCauda(async () => null, S, DT, 10), null, 'servidor falhou');
  assert.equal(await paginarCauda(async () => ({ rows: [], truncated: false }), S, DT, 10), null, 'sem candles novos');
  assert.equal(await paginarCauda(async () => ({ rows: rows(1, 3), truncated: true, nextSince: S }), S, DT, 10), null, 'página que não avança');
  let n = 0;
  const infinita = async (cur) => { n++; return { rows: rows(cur === S ? 1 : (cur - S) / DT + 1, 3), truncated: true, nextSince: cur + 3 * DT }; };
  assert.equal(await paginarCauda(infinita, S, DT, 10), null, 'teto');
  assert.equal(n, 10);
});

test('cauda: dbSeries usa o dt do snapshot e o teto é 10 páginas', () => {
  assert.match(live, /fetchServerTail\(sym, tf, snapD\.t\[snapD\.n - 1\], snapD\.dt\)/);
  assert.match(live, /paginarCauda\(page, since, dt, 10\)/);
});
