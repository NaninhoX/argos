import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../lib/db.js';
import { migrate } from '../tools/migrate.mjs';
import { ingestCandles } from '../lib/jobs/ingest-candles.js';
import { readCandles } from '../lib/repo/candles.js';
import { snapshotSeries } from '../lib/data/series.js';
import { hashCanonical } from '../lib/canonical.js';

const DAY = 86400;
const snap = snapshotSeries('BTCUSDT', '1d');
const last = snap.t[snap.n - 1];
const kline = (t, c) => [t * 1000, '100', '110', '90', String(c), '5', (t + DAY) * 1000 - 1];
// fonte simulada: três candles depois do snapshot; respeita startTime como a Binance
const source = (calls) => async (url) => {
  calls.push(url);
  const start = Number(new URL(url).searchParams.get('startTime') || 0);
  const all = [kline(last + DAY, 101), kline(last + 2 * DAY, 102), kline(last + 3 * DAY, 103)];
  return { ok: true, json: async () => all.filter((k) => k[0] >= start) };
};
const only = { symbols: ['BTCUSDT'], timeframes: ['1d'], seed: (s, tf) => [snapshotSeries(s, tf)] };

test('ingestão: banco vazio recebe a semente e os candles fechados novos; o aberto fica de fora', async () => {
  const db = await createTestDb();
  await migrate(db, { log: () => {} });
  const calls = [];
  const now = (last + 4 * DAY) * 1000 - 5000; // o terceiro candle novo ainda está aberto
  const r = await ingestCandles(db, { ...only, now, fetchImpl: source(calls) });
  assert.equal(r.errors, 0);
  assert.equal(r.seeded, snap.n);
  assert.equal(r.fetched, 2);
  const d = await readCandles(db, { symbol: 'BTCUSDT', timeframe: '1d' });
  assert.equal(d.n, snap.n + 2);
  assert.equal(d.c[d.n - 1], 102);
  // o que saiu do banco é, candle a candle, o que entrou: o motor recebe a mesma série
  const head = { ...d, t: d.t.slice(0, snap.n), o: d.o.slice(0, snap.n), h: d.h.slice(0, snap.n), l: d.l.slice(0, snap.n), c: d.c.slice(0, snap.n), v: d.v.slice(0, snap.n), n: snap.n };
  assert.equal(hashCanonical([head.dt, head.t, head.o, head.h, head.l, head.c, head.v]), hashCanonical([snap.dt, snap.t, snap.o, snap.h, snap.l, snap.c, snap.v]));
  await db.close();
});

test('ingestão: rodar de novo não grava nada; quando o candle fecha, entra só ele', async () => {
  const db = await createTestDb();
  await migrate(db, { log: () => {} });
  const calls = [];
  const fetchImpl = source(calls);
  await ingestCandles(db, { ...only, now: (last + 4 * DAY) * 1000 - 5000, fetchImpl });
  const again = await ingestCandles(db, { ...only, now: (last + 4 * DAY) * 1000 - 4000, fetchImpl });
  assert.equal(again.seeded, 0);
  assert.equal(again.fetched, 0);
  const later = await ingestCandles(db, { ...only, now: (last + 4 * DAY) * 1000 + 1000, fetchImpl });
  assert.equal(later.fetched, 1);
  assert.equal(later.series[0].last, new Date((last + 3 * DAY) * 1000).toISOString());
  await db.close();
});

test('ingestão: fonte fora do ar é relatada por série e não derruba o job', async () => {
  const db = await createTestDb();
  await migrate(db, { log: () => {} });
  const r = await ingestCandles(db, { ...only, now: (last + 9 * DAY) * 1000, fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(r.errors, 1);
  assert.match(r.series[0].error, /offline/);
  assert.equal(r.seeded, snap.n); // a semente foi gravada antes da falha de rede
  await db.close();
});

test('ingestão com prazo: Binance que nunca responde, 9 séries não passam do prazo e as que sobram saem skipped', async () => {
  const db = await createTestDb();
  await migrate(db, { log: () => {} });
  let t = 0; // relógio injetado: cada chamada à Binance pendurada gasta 4 s por host (2 hosts)
  const clock = () => t;
  const calls = [];
  const hang = async (url, { signal }) => {
    calls.push(url);
    t += 4000;
    signal.throwIfAborted?.();
    throw new Error('tempo esgotado');
  };
  const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
  const timeframes = ['1h', '4h', '1d'];
  const r = await ingestCandles(db, { symbols, timeframes, now: (last + 9 * DAY) * 1000, fetchImpl: hang, seed: () => [], deadline: 20_000, clock, timeoutMs: 4000 });
  assert.equal(r.series.length, 9);
  assert.ok(t <= 20_000 + 8000, 'não passa do prazo mais uma requisição'); // 4 séries x 2 hosts x 4 s = 32 s no máximo
  assert.ok(r.skipped >= 5, 'as séries que sobraram saem skipped');
  assert.equal(r.skipped, r.series.filter((x) => x.skipped).length);
  assert.ok(r.series.filter((x) => x.skipped).every((x) => x.error === null));
  assert.ok(calls.length <= 6); // a última série começada vai até o fim; nenhuma depois do prazo
  await db.close();
});

test('ingestão com prazo: para entre páginas e marca a série skipped, sem erro', async () => {
  const db = await createTestDb();
  await migrate(db, { log: () => {} });
  let t = 0;
  const calls = [];
  const r = await ingestCandles(db, { ...only, now: (last + 3000 * DAY) * 1000, fetchImpl: async (url) => { calls.push(url); t += 10_000; const s0 = Number(new URL(url).searchParams.get('startTime')); return { ok: true, json: async () => Array.from({ length: 1000 }, (_, i) => kline(s0 / 1000 + i * DAY, 100)) }; }, deadline: 5000, clock: () => t });
  assert.equal(r.errors, 0);
  assert.equal(r.skipped, 1);
  assert.equal(r.series[0].skipped, true);
  assert.equal(calls.length, 1);
  await db.close();
});

test('ingestão sem prazo: caso normal igual (skipped 0, nenhuma série pulada)', async () => {
  const db = await createTestDb();
  await migrate(db, { log: () => {} });
  const r = await ingestCandles(db, { ...only, now: (last + 4 * DAY) * 1000 - 5000, fetchImpl: source([]) });
  assert.equal(r.skipped, 0);
  assert.equal(r.fetched, 2);
  assert.equal(r.series[0].skipped, false);
  await db.close();
});
