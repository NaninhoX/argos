// Regra do usuário (Laboratório) em POST /api/previsoes com { tipo: 'regra', spec }: origem 'laboratorio', setup 'CUSTOM',
// duplicata, validação do spec, acesso, árvore diária e prova verificável depois de ancorar. PGlite, carimbo falso, sem rede.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { VERSION } from '../engine/index.js';
import { handlePrevisoes } from '../lib/handlers/previsoes.js';
import { handleProof } from '../lib/handlers/proof.js';
import { snapshotSeries } from '../lib/data/series.js';
import { canonicalize, sha256Hex } from '../lib/canonical.js';
import { createTestDb } from '../lib/db.js';
import { anchorDays } from '../lib/jobs/anchor-day.js';
import { merkleRoot } from '../lib/merkle.js';
import { FAMILIA_REGRA, parseSpec } from '../lib/regra-laboratorio.js';
import { ORIGINS } from '../lib/previsao.js';
import { getPrevisaoById, listPrevisoesByDay } from '../lib/repo/previsoes.js';
import { getDayLeaves } from '../lib/repo/provas.js';
import { checkProof, overallState } from '../web/js/proof-verify.js';
import { migrate } from '../tools/migrate.mjs';

const offline = async (s, tf) => ({ d: snapshotSeries(s, tf), source: 'snapshot' });
const at = (iso) => Date.parse(iso);
const T0 = at('2026-10-12T15:04:05.123Z');
const SPEC = { type: 'rsi_below', len: 14, level: 30 };
const R = { tipo: 'regra', symbol: 'BTCUSDT', tf: '4h', spec: SPEC };

let shared;
let clock = T0;
before(async () => { shared = await createTestDb(); });
after(() => shared.close());

async function freshDb() {
  await shared.exec('drop schema public cascade; create schema public;');
  await migrate(shared, { log: () => {} });
  clock = T0;
  return shared;
}
const post = (db, body, over = {}) => handlePrevisoes({ body, env: {}, deps: { db, now: () => clock, loadSeries: offline }, ...over });
const get = (db, query) => handleProof({ query, env: {}, deps: { db } });
const count = async (db) => (await db.query('select count(*)::int as n from previsoes')).rows[0].n;
const fakeStamp = () => async (digest) => ({ ots: Buffer.concat([Buffer.from('OTS-FALSO:'), Buffer.from(digest, 'hex')]), calendars: ['https://calendario.teste'], errors: [] });

test('migração 006: o check de origin aceita laboratorio e continua recusando origem desconhecida', async () => {
  const db = await freshDb();
  assert.ok(ORIGINS.includes('laboratorio'));
  const r = await post(db, R);
  assert.equal(r.status, 201);
  const row = await getPrevisaoById(db, r.body.id);
  assert.equal(row.origin, 'laboratorio');
  const c = await db.query("select conname from pg_constraint where conrelid = 'previsoes'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%origin%'");
  assert.deepEqual(c.rows.map((x) => x.conname), ['previsoes_origin_check']);
  await assert.rejects(db.query("update previsoes set origin = 'x' where false; insert into previsoes (params, data_cut, emitted_at, origin, engine_version, payload, hash) select params, data_cut, emitted_at, 'invalida', engine_version, payload, repeat('a', 64) from previsoes"));
  assert.equal(await count(db), 1);
});

test('regra válida: 201 com id e hash, origem laboratorio, setup CUSTOM, spec e família no registro', async () => {
  const db = await freshDb();
  const r = await post(db, R);
  assert.equal(r.status, 201);
  assert.equal(r.body.inserted, true);
  assert.match(r.body.id, /^[0-9a-f-]{36}$/);
  assert.match(r.body.hash, /^[0-9a-f]{64}$/);
  assert.equal(r.body.hash, sha256Hex(r.body.canonical));
  assert.deepEqual(r.body.anchorPending, { day: '2026-10-12', expectedAfter: '2026-10-13T00:10:00.000Z' });

  const rec = JSON.parse(r.body.canonical);
  assert.equal(rec.schema, 'argos.previsao/1');
  assert.equal(rec.origin, 'laboratorio');
  assert.equal(rec.engine, VERSION);
  assert.equal(rec.setup.id, 'CUSTOM');
  assert.deepEqual(rec.input.spec, SPEC);
  assert.equal(rec.input.symbol, 'BTCUSDT');
  assert.deepEqual(rec.familia, FAMILIA_REGRA);
  assert.equal(rec.familia.tamanho, 1);
  assert.equal(rec.emittedAt, '2026-10-12T15:04:05.123Z');

  const row = await getPrevisaoById(db, r.body.id);
  assert.equal(row.origin, 'laboratorio');
  assert.equal(row.setup_id, 'CUSTOM');
  assert.deepEqual(row.params.spec, SPEC);
  assert.equal(row.engine_version, VERSION);
  assert.equal(canonicalize(row.payload), r.body.canonical);
});

test('regra: o cliente não injeta número nem campo de resultado (extras do corpo são ignorados)', async () => {
  const db = await freshDb();
  const limpa = await post(db, R);
  const db2 = await freshDb();
  const suja = await post(db2, { ...R, prob: 0.99, winRate: 0.99, setup: { winRate: 0.99 }, resultHash: 'f'.repeat(64), origin: 'demo', familia: { tamanho: 99 }, emittedAt: '2000-01-01T00:00:00.000Z' });
  assert.equal(suja.status, 201);
  assert.equal(suja.body.canonical, limpa.body.canonical);
  assert.equal(suja.body.hash, limpa.body.hash);
});

test('regra repetida no mesmo corte é duplicata (200, mesmo id); regra diferente é registro novo', async () => {
  const db = await freshDb();
  const a = await post(db, R);
  clock += 60_000;
  const b = await post(db, { ...R, spec: { level: 30, len: 14, type: 'rsi_below' } }); // ordem das chaves não importa
  assert.equal(b.status, 200);
  assert.equal(b.body.inserted, false);
  assert.equal(b.body.id, a.body.id);
  const c = await post(db, { ...R, spec: { type: 'rsi_below', len: 14, level: 25 } });
  assert.equal(c.status, 201);
  assert.notEqual(c.body.id, a.body.id);
  const d = await post(db, { ...R, spec: { type: 'rsi_cross_up', len: 14, level: 30 } });
  assert.equal(d.status, 201);
  assert.equal(await count(db), 3);
});

test('regra e setup do motor com os mesmos dados não colidem na duplicata', async () => {
  const db = await freshDb();
  const demo = await post(db, { symbol: 'BTCUSDT', tf: '4h', setupId: 'BULL_ENGULFING' });
  const regra = await post(db, R);
  assert.equal(demo.status, 201);
  assert.equal(regra.status, 201);
  assert.notEqual(demo.body.id, regra.body.id);
});

test('spec inválido: 400 requisicao_invalida e nada gravado', async () => {
  const db = await freshDb();
  const ruins = [
    undefined, null, 'rsi', [], {}, { type: 'nao_existe' }, { type: '__proto__' }, { type: 'constructor' },
    { type: 'rsi_below', len: 14 }, // falta level
    { type: 'rsi_below', len: 14, level: 30, extra: 1 }, // campo estranho
    { type: 'rsi_below', len: 14, level: 30, shift: 1 },
    { type: 'rsi_below', len: '14', level: 30 }, // texto no lugar de número
    { type: 'rsi_below', len: 14.5, level: 30 },
    { type: 'rsi_below', len: 1, level: 30 },
    { type: 'rsi_below', len: 100000, level: 30 },
    { type: 'rsi_below', len: 14, level: 101 },
    { type: 'rsi_below', len: 14, level: -1 },
    { type: 'rsi_below', len: 14, level: Number.NaN },
    { type: 'rsi_below', len: 14, level: null },
    { type: 'macd_cross_up', fast: 26, slow: 12, signal: 9 }, // fast >= slow
    { type: 'ma_cross_up', kind: 'wma', fast: 9, slow: 21 },
    { type: 'ma_cross_up', kind: 'ema', fast: 21, slow: 21 },
    { type: 'price_cross_ma_up', kind: 'ema' },
    { type: 'bb_lower', len: 20, mult: 0 },
    { type: 'bb_lower', len: 20, mult: 50 },
    { type: 'breakout', len: 0 }
  ];
  for (const spec of ruins) {
    const r = await post(db, { ...R, spec });
    assert.equal(r.status, 400, JSON.stringify(spec));
    assert.equal(r.body.error.code, 'requisicao_invalida');
  }
  const semSpec = await post(db, { tipo: 'regra', symbol: 'BTCUSDT', tf: '4h' });
  assert.equal(semSpec.status, 400);
  assert.equal((await post(db, { ...R, tipo: 'outra' })).status, 400);
  assert.equal((await post(db, { ...R, symbol: 'XXX' })).status, 400);
  assert.equal((await post(db, { ...R, cfg: { tgt: 999 } })).status, 400);
  assert.equal(await count(db), 0);
});

test('todos os tipos de regra do motor são aceitos', async () => {
  const db = await freshDb();
  const specs = [
    { type: 'rsi_cross_up', len: 14, level: 30 },
    { type: 'rsi_below', len: 14, level: 30 },
    { type: 'macd_cross_up', fast: 12, slow: 26, signal: 9 },
    { type: 'ma_cross_up', kind: 'ema', fast: 9, slow: 21 },
    { type: 'price_cross_ma_up', kind: 'sma', len: 50 },
    { type: 'bb_lower', len: 20, mult: 2 },
    { type: 'breakout', len: 20 }
  ];
  for (const spec of specs) {
    assert.deepEqual(parseSpec(spec), { value: spec });
    const r = await post(db, { ...R, spec });
    assert.equal(r.status, 201, JSON.stringify(spec));
  }
  assert.equal(await count(db), specs.length);
});

test('janela e configuração entram na pergunta: mesma regra com outro windowDays ou cfg é outro registro', async () => {
  const db = await freshDb();
  const a = await post(db, R);
  const b = await post(db, { ...R, windowDays: 365 });
  const c = await post(db, { ...R, cfg: { mode: 'atr', tgt: 3, stp: 1, hold: 12 } });
  assert.equal(new Set([a.body.id, b.body.id, c.body.id]).size, 3);
});

test('acesso: sem código em produção é 503, código errado é 401, e nada é gravado; com código, 201', async () => {
  const db = await freshDb();
  const prod = await post(db, R, { env: { VERCEL_ENV: 'production' }, code: 'qualquer' });
  assert.equal(prod.status, 503);
  assert.equal(prod.body.error.code, 'not_configured');
  const env = { ARGOS_ACCESS_CODE: 'codigo-de-teste' };
  assert.equal((await post(db, R, { env })).status, 401);
  assert.equal((await post(db, R, { env, code: 'errado' })).status, 401);
  assert.equal(await count(db), 0);
  assert.equal((await post(db, R, { env, code: 'codigo-de-teste' })).status, 201);
  assert.equal((await post(db, { ...R, spec: {} }, { env, code: 'errado' })).status, 401, 'código antes do spec');
});

test('dados indisponíveis: 503 e nada gravado; erro do banco vira 500 sem vazar', async (t) => {
  const db = await freshDb();
  const r = await handlePrevisoes({ body: R, env: {}, deps: { db, now: () => clock, loadSeries: async () => { throw new Error('rede fora'); } } });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, 'dados_indisponiveis');
  assert.equal(await count(db), 0);
  t.mock.method(console, 'error', () => {});
  const broken = { query: async () => { throw new Error('senha=segredo'); }, transaction: async () => { throw new Error('x'); } };
  const e = await post(broken, R);
  assert.equal(e.status, 500);
  assert.ok(!JSON.stringify(e.body).includes('segredo'));
});

test('caminho antigo com setupId segue igual: origem demo, sem família e sem spec nos params', async () => {
  const db = await freshDb();
  const r = await post(db, { symbol: 'BTCUSDT', tf: '4h', setupId: 'BULL_ENGULFING' });
  assert.equal(r.status, 201);
  const rec = JSON.parse(r.body.canonical);
  assert.equal(rec.origin, 'demo');
  assert.ok(!('familia' in rec));
  assert.ok(!('spec' in rec.input));
  const row = await getPrevisaoById(db, r.body.id);
  assert.deepEqual(Object.keys(row.params).sort(), ['cfg', 'windowDays']);
  assert.equal((await post(db, { symbol: 'BTCUSDT', tf: '4h' })).status, 400, 'sem tipo, setupId continua obrigatório');
  assert.equal((await post(db, { symbol: 'BTCUSDT', tf: '4h', setupId: 'CUSTOM' })).status, 400, 'CUSTOM não existe no motor sem regra');
});

test('a folha da regra entra na árvore do dia e a prova confere depois de ancorar', async () => {
  const db = await freshDb();
  const demo = (await post(db, { symbol: 'BTCUSDT', tf: '4h', setupId: 'HAMMER' })).body;
  clock += 3_600_000;
  const regra = (await post(db, R)).body;
  clock += 3_600_000;
  const regra2 = (await post(db, { ...R, spec: { type: 'breakout', len: 20 } })).body;

  const folhas = await listPrevisoesByDay(db, '2026-10-12');
  assert.deepEqual(folhas.map((f) => f.id), [demo.id, regra.id, regra2.id]);
  assert.ok(folhas.some((f) => f.hash === regra.hash));

  const report = await anchorDays(db, { now: at('2026-10-13T00:10:00.000Z'), stamp: fakeStamp() });
  assert.equal(report.days.length, 1);
  assert.equal(report.days[0].nLeaves, 3);
  assert.equal(report.orphans.length, 0);
  const leaves = await getDayLeaves(db, '2026-10-12');
  assert.equal(leaves.length, 3);

  for (const criada of [regra, regra2]) {
    const p = await get(db, { id: criada.id });
    assert.equal(p.status, 200);
    assert.equal(p.body.previsao.origin, 'laboratorio');
    assert.equal(p.body.previsao.setupId, 'CUSTOM');
    assert.equal(p.body.hashOk, true);
    assert.equal(p.body.anchor.root, merkleRoot(folhas.map((f) => f.hash)));
    const etapas = await checkProof(p.body);
    assert.deepEqual(etapas.map((s) => s.ok), [true, true, true, null], etapas.map((s) => s.detail).join(' | '));
    assert.equal(overallState(etapas), 'confere');
  }
});
