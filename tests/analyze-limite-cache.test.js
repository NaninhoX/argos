// /api/analyze: limite de chamadas por IP e cache de série na fiação de produção (sem injetar loadSeries).
// Sem rede: o fetch global é trocado por um que lança. Banco: PGlite em memória ou objeto falso.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../lib/db.js';
import { migrate } from '../tools/migrate.mjs';
import { upsertCandles } from '../lib/repo/candles.js';
import * as acesso from '../lib/acesso.js';
import * as series from '../lib/data/series.js';
import { analyze, sliceSeries, withNet } from '../engine/index.js';
import { summarize, withProvenance } from '../lib/analysis-summary.js';
import { createHandler } from '../api/analyze.js';

const { snapshotSeries, SYMBOLS, TIMEFRAMES } = series;
const offline = { loadSeries: async (s, tf) => ({ d: snapshotSeries(s, tf), source: 'snapshot' }) };
const CHAVE = 'chave-de-teste-limite';
const T0 = Date.UTC(2026, 11, 5, 12);
const fetchOriginal = globalThis.fetch;
before(() => { globalThis.fetch = async () => { throw new Error('rede desligada no teste'); }; });
after(() => { globalThis.fetch = fetchOriginal; });

const req = (query, { method = 'GET', headers = { 'x-real-ip': '203.0.113.10' }, ...extra } = {}) => ({ method, query, headers, ...extra });
async function chamar(handler, r) {
  const res = { headers: {}, setHeader(k, v) { res.headers[k] = v; }, status(s) { res.code = s; return res; }, json(b) { res.body = b; return res; } };
  await handler(r, res);
  return res;
}
async function bancoMigrado() {
  const db = await createTestDb();
  await migrate(db, { log: () => {} });
  return db;
}
/** Embrulha o banco contando as leituras da tabela candles. */
function contandoCandles(db) {
  const c = { leituras: 0, query: (sql, p) => { if (/from candles/i.test(sql)) c.leituras++; return db.query(sql, p); }, exec: (s) => db.exec(s) };
  return c;
}

test('analyze em produção: alvo diferente dentro de 60 s lê a série do banco uma vez; passado o prazo, de novo; snapshot não lê', async () => {
  const base = await bancoMigrado();
  await upsertCandles(base, { symbol: 'ETHUSDT', timeframe: '1d', series: snapshotSeries('ETHUSDT', '1d') });
  const db = contandoCandles(base);
  let t = T0;
  const handler = createHandler({ env: {}, db, now: () => t });
  const q = { symbol: 'ETHUSDT', tf: '1d', hold: '19' };
  const a = await chamar(handler, req({ ...q, tgt: '2' }));
  t += 30_000;
  const b = await chamar(handler, req({ ...q, tgt: '2.5' }));
  assert.equal(a.code, 200);
  assert.equal(b.code, 200);
  assert.equal(a.body.data.source, 'database');
  assert.equal(b.body.data.source, 'database');
  assert.equal(db.leituras, 1);
  const s = await chamar(handler, req({ ...q, source: 'snapshot' }));
  assert.equal(s.code, 200);
  assert.equal(s.body.data.source, 'snapshot');
  assert.equal(db.leituras, 1, 'source=snapshot não lê o banco');
  t += 31_000;
  const c = await chamar(handler, req({ ...q, tgt: '3' }));
  assert.equal(c.code, 200);
  assert.equal(db.leituras, 2, 'passado o prazo, lê de novo');
  await base.close();
});

test('analyze: a 61ª chamada do mesmo IP responde 429 com retry-after e no-store, e a linha 429 vai ao query_log', async () => {
  const db = await bancoMigrado();
  const handler = createHandler({ env: {}, db, ...offline, now: () => T0 });
  const q = { symbol: 'BTCUSDT', tf: '1d', hold: '21', brief: '1' };
  for (let i = 1; i <= 60; i++) assert.equal((await chamar(handler, req(q))).code, 200, 'chamada ' + i);
  const r = await chamar(handler, req(q));
  assert.equal(r.code, 429);
  assert.equal(r.headers['retry-after'], '60');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(r.body, { error: { code: 'limite_de_chamadas', message: 'Muitas consultas seguidas deste endereço. Tente de novo em 60 s.' } });
  const post = await chamar(handler, req({}, { method: 'POST', body: q }));
  assert.equal(post.code, 429, 'POST conta no mesmo limite');
  assert.equal((await chamar(handler, req(q, { headers: { 'x-real-ip': '203.0.113.11' } }))).code, 200, 'outro IP, outra contagem');
  const { rows } = await db.query('select status, cache_hit, engine_version from query_log where status = 429');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].cache_hit, null);
  assert.equal(rows[0].engine_version, null);
  await db.close();
});

test('analyze: as 9 séries passam em sequência pelo mesmo endereço', async () => {
  const handler = createHandler({ env: {}, db: null, ...offline });
  for (const symbol of SYMBOLS) {
    for (const tf of TIMEFRAMES) assert.equal((await chamar(handler, req({ symbol, tf, windowDays: '120', brief: '1' }))).code, 200, symbol + ' ' + tf);
  }
});

test('analyze: o endereço vem de x-real-ip, depois do primeiro x-forwarded-for, depois do socket', async () => {
  const handler = createHandler({ env: {}, db: null, ...offline, rateLimit: { limit: 1, windowMs: 60_000 }, now: () => T0 });
  const q = { symbol: 'BTCUSDT', tf: '1d', hold: '22', brief: '1' };
  const com = async (headers, socket) => (await chamar(handler, req(q, { headers, ...(socket ? { socket } : {}) }))).code;
  assert.equal(await com({ 'x-real-ip': '198.51.100.1', 'x-forwarded-for': '192.0.2.1' }), 200);
  assert.equal(await com({ 'x-real-ip': '198.51.100.1', 'x-forwarded-for': '192.0.2.2' }), 429, 'x-real-ip manda');
  assert.equal(await com({ 'x-forwarded-for': '192.0.2.3, 10.0.0.1' }), 200);
  assert.equal(await com({ 'x-forwarded-for': '192.0.2.3, 10.0.0.2' }), 429, 'primeiro item de x-forwarded-for');
  assert.equal(await com({}, { remoteAddress: '192.0.2.4' }), 200);
  assert.equal(await com({}, { remoteAddress: '192.0.2.4' }), 429);
  assert.equal(await com({}, { remoteAddress: '192.0.2.5' }), 200);
});

test('analyze: HEAD e OPTIONS respondem 405 sem contar; depois deles o GET ainda passa', async () => {
  const rateStore = new Map();
  const handler = createHandler({ env: {}, db: null, ...offline, rateStore, rateLimit: { limit: 1, windowMs: 60_000 }, now: () => T0 });
  const q = { symbol: 'BTCUSDT', tf: '1d', hold: '23', brief: '1' };
  for (const method of ['HEAD', 'HEAD', 'OPTIONS', 'DELETE']) assert.equal((await chamar(handler, req(q, { method }))).code, 405, method);
  assert.equal(rateStore.size, 0);
  assert.equal((await chamar(handler, req(q))).code, 200);
  assert.equal((await chamar(handler, req(q))).code, 429);
  assert.equal((await chamar(handler, req(q, { method: 'HEAD' }))).code, 405, 'HEAD segue 405 mesmo com o limite cheio');
  assert.equal(rateStore.size, 1);
});

test('analyze: com banco e chave, a contagem fica em limite_taxa (sem IP) e vale entre instâncias', async () => {
  const db = await bancoMigrado();
  const opcoes = { env: { ARGOS_IP_HASH_KEY: CHAVE }, db, ...offline, rateLimit: { limit: 1, windowMs: 60_000 }, now: () => T0 };
  const q = { symbol: 'BTCUSDT', tf: '1d', hold: '24', brief: '1' };
  assert.equal((await chamar(createHandler(opcoes), req(q))).code, 200);
  assert.equal((await chamar(createHandler(opcoes), req(q))).code, 429);
  const { rows } = await db.query('select chave, contagem from limite_taxa');
  assert.equal(rows.length, 1);
  assert.match(rows[0].chave, /^analyze:[0-9a-f]{32}$/);
  assert.equal(Number(rows[0].contagem), 2);
  await db.close();
});

test('analyze: banco lento no limite cai para a memória, responde e ainda limita', async () => {
  const lento = { query: (sql) => (/limite_taxa/.test(sql) ? new Promise(() => {}) : Promise.resolve({ rows: [], rowCount: 0 })) };
  const handler = createHandler({ env: { ARGOS_IP_HASH_KEY: CHAVE }, db: lento, ...offline, limitePrazoMs: 20, rateLimit: { limit: 1, windowMs: 60_000 }, now: () => T0 });
  const q = { symbol: 'BTCUSDT', tf: '1d', hold: '25', brief: '1' };
  assert.equal((await chamar(handler, req(q))).code, 200);
  assert.equal((await chamar(handler, req(q))).code, 429);
});

test('limitarPorIp: sem banco, sem chave ou com banco fora, vale a memória', async () => {
  const quebrado = { query: async () => { throw new Error('fora'); } };
  for (const args of [{ db: null, chaveHmac: CHAVE }, { db: quebrado, chaveHmac: '' }, { db: quebrado, chaveHmac: CHAVE }]) {
    const base = { ...args, ip: '192.0.2.9', rota: 'analyze', limite: { limit: 1, windowMs: 60_000 }, store: new Map(), nowMs: T0 };
    assert.equal((await acesso.limitarPorIp(base)).ok, true);
    assert.deepEqual(await acesso.limitarPorIp(base), { ok: false, retryAfterS: 60 });
  }
});

test('comCacheDeSerie: guarda a promessa por símbolo, tempo e live, até o prazo; a série sai congelada', async () => {
  let t = T0, n = 0;
  const loader = async (symbol, timeframe) => { n++; return { d: snapshotSeries(symbol, timeframe), source: 'snapshot' }; };
  const cache = series.comCacheDeSerie(loader, { now: () => t });
  const [a, b] = await Promise.all([cache('BTCUSDT', '1d', { live: true, now: t }), cache('BTCUSDT', '1d', { live: true, now: t + 5 })]);
  assert.equal(n, 1, 'chamadas simultâneas dividem a mesma carga');
  assert.equal(a, b);
  await cache('BTCUSDT', '1d', { live: false });
  await cache('ETHUSDT', '1d', { live: true });
  await cache('BTCUSDT', '4h', { live: true });
  assert.equal(n, 4);
  t += 59_999;
  await cache('BTCUSDT', '1d', { live: true });
  assert.equal(n, 4);
  t += 1;
  await cache('BTCUSDT', '1d', { live: true });
  assert.equal(n, 5);
  assert.ok(Object.isFrozen(a.d));
  for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) assert.ok(Array.isArray(a.d[k]) && Object.isFrozen(a.d[k]), k);
});

test('comCacheDeSerie: carga com dbError, com liveError ou que rejeita não fica guardada', async () => {
  for (const campo of ['dbError', 'liveError']) {
    let n = 0;
    const cache = series.comCacheDeSerie(async () => { n++; return { d: snapshotSeries('BTCUSDT', '1d'), source: 'snapshot', [campo]: 'x' }; });
    assert.equal((await cache('BTCUSDT', '1d'))[campo], 'x');
    await cache('BTCUSDT', '1d');
    assert.equal(n, 2, campo);
  }
  let n = 0;
  const cache = series.comCacheDeSerie(async () => { n++; if (n === 1) throw new Error('fora'); return { d: snapshotSeries('BTCUSDT', '1d'), source: 'snapshot' }; });
  await assert.rejects(cache('BTCUSDT', '1d'), /fora/);
  await cache('BTCUSDT', '1d');
  await cache('BTCUSDT', '1d');
  assert.equal(n, 2);
});

test('série congelada: motor, resumo e recorte dão o mesmo resultado que sobre a série solta, nas 9 séries', async () => {
  const cache = series.comCacheDeSerie(offline.loadSeries);
  const resumo = (d, symbol, timeframe) => withProvenance(summarize(withNet(analyze(d, { mode: 'atr', tgt: 2, stp: 1, hold: 12 }, { sym: symbol, tf: timeframe, source: 'snapshot', win: 120 })), { symbol, timeframe, source: 'snapshot', windowDays: 120 }), { source: 'snapshot' });
  for (const symbol of SYMBOLS) {
    for (const tf of TIMEFRAMES) {
      const fria = snapshotSeries(symbol, tf);
      const quente = (await cache(symbol, tf)).d;
      const n = Math.round((120 * 86400) / fria.dt) + 200;
      assert.equal(resumo(sliceSeries(quente, n), symbol, tf).resultHash, resumo(sliceSeries(fria, n), symbol, tf).resultHash, symbol + ' ' + tf);
    }
  }
  // sem recorte, o motor roda direto sobre os vetores congelados
  const d = (await cache('SOLUSDT', '1d')).d;
  assert.equal(sliceSeries(d, d.n), d);
  assert.equal(resumo(d, 'SOLUSDT', '1d').resultHash, resumo(snapshotSeries('SOLUSDT', '1d'), 'SOLUSDT', '1d').resultHash);
});
