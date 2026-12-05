// Registro da sessão (web/js/platform.js): a janela de dados conta como variação no ajuste de p. O front é script
// clássico do navegador; aqui os trechos do registro são recortados do arquivo e executados sem DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { browserEngineSource } from '../tools/build-web.mjs';

const src = fs.readFileSync(new URL('../web/js/platform.js', import.meta.url), 'utf8');
const trecho = (de, ate) => {
  const ini = src.indexOf(de), fim = src.indexOf(ate, ini);
  assert.ok(ini > 0 && fim > ini, 'trecho "' + de + '" encontrado em web/js/platform.js');
  return src.slice(ini, fim);
};
const win = {};
new Function('window', browserEngineSource())(win);
const E = win.ArgosEngine;

const KEY = 'argos.sandbox.registro.v1';
function memoria(inicial) {
  const m = new Map(inicial ? [[KEY, JSON.stringify(inicial)]] : []);
  return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => { m.set(k, v); return true; }, del: (k) => { m.delete(k); } };
}
function registro(store) {
  const corpo = trecho('const REG_KEY', 'const Saved = {');
  return new Function('E', 'store', 'nz', 'ASSETS', 'TFS', corpo + '\nreturn Reg;')(
    E, store, (x) => (x === null || x === undefined ? NaN : x), ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'], ['1h', '4h', '1d']
  );
}

const SPEC = { type: 'breakout', len: 20 };
const CFG = { mode: 'atr', tgt: 2, stp: 1, hold: 12 };
const stats = (pTwo, extra) => Object.assign({ n: 60, nEff: 50, winRate: 0.5, base: 0.4, alphaPP: 10, pTwo, wf: { available: false } }, extra);
const grava = (Reg, s, janela) => Reg.record(SPEC, 'Rompimento', 'BTCUSDT', '4h', CFG, s, janela);
const JANELAS = [null, 1460, 730, 365, 180];
const PS = [0.01, 0.2, 0.4, 0.6, 0.8];

test('a mesma regra em cinco janelas conta como cinco variações', () => {
  const Reg = registro(memoria());
  JANELAS.forEach((j, i) => grava(Reg, stats(PS[i]), j));
  assert.equal(Reg.tests.length, 5);
  Reg.tests.forEach((t) => assert.equal(t.family, 5));
  assert.deepEqual(Reg.tests.map((t) => t.win), JANELAS);
  assert.ok(Math.abs(Reg.tests[0].q - 0.05) < 1e-12, 'p 0,01 ajustado para 5 variações é 0,05: ' + Reg.tests[0].q);
  assert.notEqual(Reg.tests[0].q, Reg.tests[0].pTwo);
});

test('repetir a mesma janela não conta duas vezes', () => {
  const Reg = registro(memoria());
  grava(Reg, stats(0.01), 365);
  grava(Reg, stats(0.03), 365);
  grava(Reg, stats(0.2), null);
  grava(Reg, stats(0.2), undefined);
  assert.equal(Reg.tests.length, 2);
  assert.equal(Reg.tests[0].pTwo, 0.03, 'a repetição atualiza a estatística');
});

test('registro antigo, sem janela, é lido como "tudo" e repetir sem janela não duplica', () => {
  const antigo = Object.assign({ spec: SPEC, sym: 'BTCUSDT', tf: '4h', cfg: CFG }, stats(0.01));
  const Reg = registro(memoria([antigo]));
  Reg.load();
  assert.equal(Reg.tests.length, 1);
  assert.equal(Reg.tests[0].win, null);
  grava(Reg, stats(0.02), null);
  assert.equal(Reg.tests.length, 1);
  grava(Reg, stats(0.5), 365);
  assert.equal(Reg.tests.length, 2);
});

test('save e load preservam a janela; janela inválida no armazenamento vira "tudo"', () => {
  const store = memoria();
  const Reg = registro(store);
  JANELAS.forEach((j, i) => grava(Reg, stats(PS[i]), j));
  const lido = registro(store);
  lido.load();
  assert.deepEqual(lido.tests.map((t) => t.win), JANELAS);
  assert.deepEqual(lido.tests.map((t) => t.key), Reg.tests.map((t) => t.key));
  assert.deepEqual(lido.tests.map((t) => t.q), Reg.tests.map((t) => t.q));
  grava(lido, stats(0.3), 730);
  assert.equal(lido.tests.length, 5);

  for (const ruim of ['365', 29, 5001, -1, 0, true, {}, [365]]) {
    const r = registro(memoria([Object.assign({ spec: SPEC, sym: 'BTCUSDT', tf: '4h', cfg: CFG, win: ruim }, stats(0.1))]));
    r.load();
    assert.equal(r.tests.length, 1, JSON.stringify(ruim));
    assert.equal(r.tests[0].win, null, JSON.stringify(ruim));
  }
  for (const bom of [30, 5000]) {
    const r = registro(memoria([Object.assign({ spec: SPEC, sym: 'BTCUSDT', tf: '4h', cfg: CFG, win: bom }, stats(0.1))]));
    r.load();
    assert.equal(r.tests[0].win, bom);
  }
});

test('o registro mostrado diz a janela de cada variação', () => {
  const Reg = registro(memoria());
  grava(Reg, stats(0.01), null);
  grava(Reg, stats(0.2), 365);
  const box = { innerHTML: '' }, botao = {};
  const sbLog = new Function('$', 'Reg', 'esc', 'PAIR', 'TF_LABEL', 'U', 'fmtInt', 'fmtPct', 'fmtP', 'TONE', 'pl', 'sbReset', trecho('function sbLog()', '// Zerar pede') + '\nreturn sbLog;')(
    (id) => (id === 'sbLog' ? box : botao), Reg, (x) => String(x), (s) => s, { '4h': '4h' }, { cfgText: () => 'saída' },
    (x) => String(x), (x) => String(x), (x) => String(x), {}, (n, a, b) => (n === 1 ? a : b), () => {}
  );
  sbLog();
  const linhas = box.innerHTML.split('<div class="saved-item">').slice(1);
  assert.equal(linhas.length, 2);
  assert.match(linhas[0], /janela de 365 dias/); // a mais recente vem primeiro
  assert.match(linhas[1], /janela inteira/);
});

test('o Query registra a janela consultada; o Sandbox registra sem janela', async () => {
  const Reg = registro(memoria());
  const motor = { analyzeSpec: () => ({ setup: stats(0.04), cfg: CFG, reg: [] }), regimeStats: () => ({}) };
  const qLocalCustom = new Function('qSeries', 'qWindow', 'later', 'E', 'Reg', 'SUM', trecho('async function qLocalCustom', '// Selo: compara') + '\nreturn qLocalCustom;')(
    async () => ({ d: {}, source: 'snapshot', fallback: '' }), (d) => d, async (fn) => fn(), motor, Reg, { summarize: () => ({}) }
  );
  const custom = { spec: SPEC, name: 'Rompimento' };
  await qLocalCustom(custom, 'BTCUSDT', '4h', CFG, 365, false);
  await qLocalCustom(custom, 'BTCUSDT', '4h', CFG, null, false);
  assert.deepEqual(Reg.tests.map((t) => t.win), [365, null]);
  assert.match(trecho('async function sbRun', 'const adjustHTML'), /Reg\.record\(spec, name, sym, tf, cfg, s, null\)/);
});
