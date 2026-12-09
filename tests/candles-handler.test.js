// GET /api/candles: candles fechados da base depois de `since`, para o navegador completar o snapshot.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { handleCandles } from '../lib/handlers/candles.js';
import { createTestDb } from '../lib/db.js';
import { upsertCandles } from '../lib/repo/candles.js';
import { migrate } from '../tools/migrate.mjs';

const DT = 3600, T0 = 1_760_000_000 - (1_760_000_000 % 3600); // hora cheia
let db;
before(async () => {
  db = await createTestDb();
  await migrate(db, { log: () => {} });
  const t = Array.from({ length: 10 }, (_, i) => T0 + i * DT);
  await upsertCandles(db, { symbol: 'BTCUSDT', timeframe: '1h', series: { t, o: t.map(() => 1), h: t.map(() => 2), l: t.map(() => 0.5), c: t.map(() => 1.5), v: t.map(() => 10), n: 10, dt: DT } });
});
after(() => db.close());
const call = (query, extra = {}) => handleCandles({ query, deps: { db, now: () => (T0 + 20 * DT) * 1000, ...extra } });

test('candles: devolve só o que vem depois de since, em ordem, no formato de linha do motor', async () => {
  const out = await call({ symbol: 'btcusdt', tf: '1h', since: String(T0 + 4 * DT) });
  assert.equal(out.status, 200);
  assert.equal(out.body.source, 'database');
  assert.deepEqual(out.body.rows.map((r) => r[0]), [5, 6, 7, 8, 9].map((i) => T0 + i * DT));
  assert.deepEqual(out.body.rows[0], [T0 + 5 * DT, 1, 2, 0.5, 1.5, 10]);
  assert.match(out.headers['cache-control'], /max-age=60/);
});

test('candles: candle ainda aberto não sai', async () => {
  const out = await handleCandles({ query: { symbol: 'BTCUSDT', tf: '1h', since: String(T0) }, deps: { db, now: () => (T0 + 9 * DT + 60) * 1000 } });
  assert.equal(out.body.rows.at(-1)[0], T0 + 8 * DT, 'o candle de T0+9h ainda está aberto');
});

test('candles: valida os parâmetros e responde sem banco', async () => {
  for (const q of [{}, { symbol: 'DOGEUSDT', tf: '1h' }, { symbol: 'BTCUSDT', tf: '5m' }, { symbol: 'BTCUSDT', tf: '1h', since: '-1' }, { symbol: 'BTCUSDT', tf: '1h', since: 'abc' }, { symbol: 'BTCUSDT', tf: '1h', since: '1.5' }]) {
    assert.equal((await call(q)).status, 400, JSON.stringify(q));
  }
  assert.equal((await handleCandles({ method: 'POST', query: {} })).status, 405);
  const none = await handleCandles({ query: { symbol: 'BTCUSDT', tf: '1h' }, env: {} });
  assert.equal(none.status, 503);
  assert.equal(none.body.error.code, 'sem_banco');
  const broken = await handleCandles({ query: { symbol: 'BTCUSDT', tf: '1h' }, deps: { db: { query: async () => { throw new Error('boom'); } } } });
  assert.equal(broken.status, 503);
  assert.equal(JSON.stringify(broken.body).includes('boom'), false);
});

// Paginação: com `since` a leitura é crescente (as primeiras 3000); sem `since`, as mais novas, como antes.
test('candles: mais de 3000 depois do since devolve as primeiras 3000, truncated e nextSince; a segunda página fecha', async () => {
  const dbg = await createTestDb();
  await migrate(dbg, { log: () => {} });
  const N = 3100, t = Array.from({ length: N }, (_, i) => T0 + i * DT);
  await upsertCandles(dbg, { symbol: 'ETHUSDT', timeframe: '1h', series: { t, o: t.map(() => 1), h: t.map(() => 2), l: t.map(() => 0.5), c: t.map(() => 1.5), v: t.map(() => 10), n: N, dt: DT } });
  const c = (since) => handleCandles({ query: { symbol: 'ETHUSDT', tf: '1h', ...(since === undefined ? {} : { since: String(since) }) }, deps: { db: dbg, now: () => (T0 + (N + 20) * DT) * 1000 } });
  try {
    const p1 = await c(T0 - DT);
    assert.equal(p1.body.rows.length, 3000);
    assert.equal(p1.body.truncated, true);
    assert.equal(p1.body.rows[0][0], T0);
    assert.equal(p1.body.rows[2999][0], T0 + 2999 * DT);
    assert.equal(p1.body.nextSince, T0 + 2999 * DT);
    const p2 = await c(p1.body.nextSince);
    assert.equal(p2.body.rows.length, 100);
    assert.equal(p2.body.rows[0][0], T0 + 3000 * DT);
    assert.equal(p2.body.truncated, false);
    assert.equal('nextSince' in p2.body, false);
    // sem since: as 3000 mais novas, como antes (campo truncated só informa false)
    const sem = await c();
    assert.equal(sem.body.rows.length, 3000);
    assert.equal(sem.body.rows[0][0], T0 + 100 * DT);
    assert.equal(sem.body.truncated, false);
  } finally { await dbg.close(); }
});

test('candles: exatamente 3000 depois do since não é truncado', async () => {
  const dbg = await createTestDb();
  await migrate(dbg, { log: () => {} });
  const N = 3000, t = Array.from({ length: N }, (_, i) => T0 + i * DT);
  await upsertCandles(dbg, { symbol: 'SOLUSDT', timeframe: '1h', series: { t, o: t.map(() => 1), h: t.map(() => 2), l: t.map(() => 0.5), c: t.map(() => 1.5), v: t.map(() => 10), n: N, dt: DT } });
  try {
    const out = await handleCandles({ query: { symbol: 'SOLUSDT', tf: '1h', since: String(T0 - DT) }, deps: { db: dbg, now: () => (T0 + (N + 20) * DT) * 1000 } });
    assert.equal(out.body.rows.length, 3000);
    assert.equal(out.body.truncated, false);
  } finally { await dbg.close(); }
});
