// Item 37 v0: regime.previous no resumo (rótulo e chave do regime conhecido anterior ao atual), dentro do resultHash.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../engine/index.js';
import { snapshotSeries } from '../lib/data/series.js';
import { summarize, previousRegime } from '../lib/analysis-summary.js';

const cfg = { mode: 'atr', tgt: 2, stp: 1, hold: 12 };
const ctx = { symbol: 'BTCUSDT', timeframe: '4h', source: 'snapshot' };

test('analysis-summary: regime.previous é o regime da penúltima run, com a chave e o rótulo do motor', () => {
  const A = engine.analyze(snapshotSeries('BTCUSDT', '4h'), { ...cfg }, {});
  const sum = summarize(A, ctx);
  const runs = A.rstats.runs;
  assert.ok(runs.length > 1);
  const prev = runs[runs.length - 2];
  assert.deepEqual(sum.regime.previous, { regime: prev.regime, label: engine.REGIMES[prev.regime].label });
  assert.notEqual(sum.regime.previous.regime, sum.regime.current.regime, 'a run anterior tem regime diferente do atual');
  assert.equal(typeof sum.regime.current.bars, 'number');
});

test('analysis-summary: sem run anterior, regime.previous é null', () => {
  const A = engine.analyze(snapshotSeries('BTCUSDT', '4h'), { ...cfg }, {});
  const so = { ...A, rstats: { ...A.rstats, runs: A.rstats.runs.slice(-1) } };
  assert.equal(summarize(so, ctx).regime.previous, null);
});

test('analysis-summary: regime.previous entra no resultHash, como todo o resumo', () => {
  const A = engine.analyze(snapshotSeries('BTCUSDT', '4h'), { ...cfg }, {});
  const so = { ...A, rstats: { ...A.rstats, runs: A.rstats.runs.slice(-1) } };
  assert.notEqual(summarize(so, ctx).resultHash, summarize(A, ctx).resultHash);
});

test('analysis-summary: com regime atual UNKNOWN (fora das runs), o anterior é a última run conhecida', () => {
  const runs = [{ regime: 'BULL_TREND' }, { regime: 'LOW_VOL_RANGING' }];
  assert.equal(previousRegime(runs, 'UNKNOWN').regime, 'LOW_VOL_RANGING');
  assert.equal(previousRegime(runs, 'LOW_VOL_RANGING').regime, 'BULL_TREND');
  assert.equal(previousRegime([{ regime: 'BULL_TREND' }], 'BULL_TREND'), null);
  assert.equal(previousRegime([], 'BULL_TREND'), null);
});
