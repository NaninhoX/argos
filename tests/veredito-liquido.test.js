// Veredito Líquido v0 (motor 1.4.0): expectância em R depois do custo, em três níveis, e custo de equilíbrio.
// A tabela de custos é premissa declarada; nada aqui é resultado de operação. analyze() não muda (paridade em legacy-parity).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../engine/index.js';
import { COST_LEVELS } from '../lib/custos.js';
import { loadLegacy, DEFAULT_CFG } from './helpers/legacy.js';

const { snapshot } = loadLegacy();
const keys = Object.keys(snapshot.series);
const stripNet = (A) => ({ ...A, setups: A.setups.map(({ net, ...s }) => s) });
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('tabela de custos: três níveis congelados, com fonte, url, data e o que não inclui', () => {
  assert.deepEqual(Object.keys(COST_LEVELS), ['otimista', 'base', 'pessimista']);
  assert.deepEqual(Object.values(COST_LEVELS).map((x) => x.custo), [0.0015, 0.002, 0.01]);
  for (const n of Object.values(COST_LEVELS)) {
    assert.ok(Object.isFrozen(n) && Object.isFrozen(n.inclui) && Object.isFrozen(n.naoInclui));
    assert.match(n.url, /^https:\/\//);
    assert.equal(n.lidaEm, '2026-12-04');
    assert.deepEqual(n.inclui, ['taxa taker, ida e volta']);
    assert.deepEqual(n.naoInclui, ['spread', 'deslizamento', 'impostos']);
  }
  assert.throws(() => { 'use strict'; COST_LEVELS.base.custo = 0; });
});

test('(a) com custo 0 os campos líquidos batem com o bruto', () => {
  const d = engine.decodeSnapshot(snapshot.series.ETHUSDT_4h);
  const A = engine.analyze(d, { ...DEFAULT_CFG }, {});
  for (const s of A.setups) {
    const idx = s.triggers.filter((i) => A.outs[i]);
    if (!idx.length) continue;
    const net = engine.netOf(s, d, A.ind, A.outs, A.cfg, { zero: { custo: 0 } });
    near(net.expRBruta, mean(idx.map((i) => A.outs[i].rMult)));
    near(net.niveis.zero.expR, net.expRBruta);
    near(net.niveis.zero.meanRet, mean(idx.map((i) => A.outs[i].ret)));
  }
  const vazio = engine.netOf({ triggers: [] }, d, A.ind, A.outs, A.cfg);
  assert.equal(vazio, null);
});

test('(b) nas 9 séries, withNet não altera nenhum campo que já existia', () => {
  for (const key of keys) {
    const d = engine.decodeSnapshot(snapshot.series[key]);
    const A = engine.analyze(d, { ...DEFAULT_CFG }, {});
    const antes = JSON.stringify(A.setups);
    const B = engine.withNet(A);
    assert.equal(JSON.stringify(A.setups), antes, `${key}: withNet mexeu no objeto recebido`);
    assert.ok(A.setups.every((s) => !('net' in s)), 'analyze() não traz net');
    assert.deepEqual(stripNet(B), A, `${key}: campos existentes diferem`);
    for (const s of B.setups) for (const k of ['winRate', 'q', 'verdict', 'meanNet']) assert.deepEqual(s[k], A.setups.find((x) => x.id === s.id)[k]);
    assert.equal(B.setups.length, 8);
  }
});

test('(b) analyzeSpec também aceita withNet, sem tocar no resto', () => {
  const d = engine.decodeSnapshot(snapshot.series.ETHUSDT_1d);
  const A = engine.analyzeSpec(d, { ...DEFAULT_CFG }, { type: 'breakout', len: 20 }, {});
  const { net, ...resto } = engine.withNet(A).setup;
  assert.deepEqual(resto, A.setup);
  assert.equal(net.convencao, 'custo em fração do preço, ida e volta; expectância em R');
});

test('(c) expR cai de otimista para base e para pessimista; meanRet também', () => {
  let vistos = 0;
  for (const key of keys) {
    const d = engine.decodeSnapshot(snapshot.series[key]);
    for (const s of engine.withNet(engine.analyze(d, { ...DEFAULT_CFG }, {})).setups) {
      if (!s.net) { assert.equal(s.n, 0); continue; }
      const { otimista: o, base: b, pessimista: p } = s.net.niveis;
      assert.ok(s.net.expRBruta > o.expR && o.expR > b.expR && b.expR > p.expR, `${key} ${s.id}`);
      assert.ok(o.meanRet > b.meanRet && b.meanRet > p.meanRet);
      near(b.custo, 0.002);
      near(o.meanRet - b.meanRet, 0.0005);
      vistos++;
    }
  }
  assert.ok(vistos >= 60);
});

test('(d) custoEquilibrio zera a expectância em R', () => {
  for (const key of ['BTCUSDT_1d', 'ETHUSDT_4h', 'SOLUSDT_1d']) {
    const d = engine.decodeSnapshot(snapshot.series[key]);
    const A = engine.analyze(d, { ...DEFAULT_CFG }, {});
    for (const s of A.setups) {
      const net = engine.netOf(s, d, A.ind, A.outs, A.cfg);
      if (!net) continue;
      const idx = s.triggers.filter((i) => A.outs[i]);
      const c = net.custoEquilibrio;
      const liq = idx.map((i) => A.outs[i].rMult - c / (1 - (d.c[i] - A.cfg.stp * A.ind.atr[i]) / d.c[i]));
      near(mean(liq), 0, 1e-9);
      assert.equal(Math.sign(c), Math.sign(net.expRBruta));
    }
  }
});

test('regra de saída percentual usa a mesma distância de stop do rMult', () => {
  const cfg = { mode: 'pct', tgt: 3, stp: 1.5, hold: 7 };
  const d = engine.decodeSnapshot(snapshot.series.BTCUSDT_1d);
  const A = engine.withNet(engine.analyze(d, cfg, {}));
  const s = A.setups.find((x) => x.net && x.n > 20);
  // stop fixo de 1,5%: custo c vale c / 0,015 em R para todo desfecho
  near(s.net.niveis.base.expR, s.net.expRBruta - 0.002 / 0.015, 1e-9);
});
