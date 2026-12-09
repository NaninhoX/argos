// Limite de taxa por código de acesso em /api/previsoes (10 por minuto) e /api/mcp (30 por minuto): achado 18 da revisão de 05/12.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { handlePrevisoes, LIMITE_PREVISOES } from '../lib/handlers/previsoes.js';
import { handleMcp, LIMITE_MCP } from '../lib/handlers/mcp.js';
import { snapshotSeries } from '../lib/data/series.js';
import { hashCodigo } from '../lib/acesso.js';
import { createTestDb } from '../lib/db.js';
import { migrate } from '../tools/migrate.mjs';

const offline = async (s, tf) => ({ d: snapshotSeries(s, tf), source: 'snapshot' });
const T0 = Date.parse('2026-10-12T15:04:05.123Z');
const CODE = 'codigo-geral-limite';
const ENV = { ARGOS_ACCESS_CODE: CODE, VERCEL_ENV: 'production' };
const Q = { symbol: 'BTCUSDT', tf: '4h', setupId: 'BULL_ENGULFING' };

let db;
before(async () => { db = await createTestDb(); await migrate(db, { log: () => {} }); });
after(() => db.close());

const post = (over = {}) => handlePrevisoes({ body: Q, code: CODE, env: ENV, deps: { db, now: () => T0, loadSeries: offline, ...over } });
// banco que não responde: o limite cai no balde em memória
const dbCaido = { query: async () => { throw new Error('banco fora'); }, transaction: async () => { throw new Error('banco fora'); } };

test('valores padrão: 10 gravações e 30 chamadas por minuto', () => {
  assert.deepEqual({ ...LIMITE_PREVISOES }, { limit: 10, windowMs: 60_000 });
  assert.deepEqual({ ...LIMITE_MCP }, { limit: 30, windowMs: 60_000 });
});

test('previsões: a 11ª gravação no mesmo minuto recebe 429 com retry-after, e a pergunta repetida também conta', async () => {
  const limiteStore = new Map();
  for (let i = 1; i <= 10; i++) assert.notEqual((await post({ limiteStore })).status, 429, 'chamada ' + i);
  const r = await post({ limiteStore });
  assert.equal(r.status, 429);
  assert.equal(r.body.error.code, 'limite_de_taxa');
  assert.ok(Number(r.headers['retry-after']) >= 1);
  assert.match(r.body.error.message, /Nada foi registrado/);
  assert.doesNotMatch(r.body.error.message, /\b10\b|por minuto/); // sem expor o número do limite
});

test('previsões: outro código de cliente não é afetado, e a janela seguinte libera', async () => {
  const cliente = 'codigo-de-cliente-limite';
  await db.query("insert into acessos (rotulo, codigo_hash) values ('teste limite', $1)", [hashCodigo(cliente)]);
  const limite = { limit: 2, windowMs: 60_000 };
  const t = T0 + 3_600_000; // janela própria, longe das outras chamadas deste arquivo
  const geral = (now) => post({ limite, now: () => now });
  const doCliente = (now) => handlePrevisoes({ body: Q, code: cliente, env: ENV, deps: { db, limite, now: () => now, loadSeries: offline } });
  assert.notEqual((await geral(t)).status, 429);
  assert.notEqual((await geral(t)).status, 429);
  assert.equal((await geral(t)).status, 429);
  assert.notEqual((await doCliente(t)).status, 429); // o cliente tem a própria contagem
  assert.notEqual((await geral(t + 61_000)).status, 429); // janela seguinte
});

test('previsões: GET continua 405 e não consome o limite', async () => {
  const limite = { limit: 1, windowMs: 60_000 };
  const store = new Map();
  const g = await handlePrevisoes({ method: 'GET', code: CODE, env: ENV, deps: { db: dbCaido, limite, limiteStore: store, now: () => T0 } });
  assert.equal(g.status, 405);
  assert.equal(store.size, 0);
});

test('previsões: banco indisponível cai no balde em memória (não libera sem limite)', async () => {
  const limiteStore = new Map();
  const limite = { limit: 2, windowMs: 60_000 };
  const chama = () => handlePrevisoes({ body: Q, code: CODE, env: { ...ENV, DATABASE_URL: '' }, deps: { db: dbCaido, limite, limiteStore, limitePrazoMs: 50, now: () => T0, loadSeries: offline } });
  // autorizar com o código geral não precisa do banco; o limite tenta o banco, falha e conta na memória
  await chama(); await chama();
  const r = await chama();
  assert.equal(r.status, 429);
  assert.ok(limiteStore.size > 0);
});

test('previsões: sem código configurado fora de produção (ref aberto) não é limitado', async () => {
  const limite = { limit: 1, windowMs: 60_000 };
  for (let i = 0; i < 3; i++) assert.notEqual((await handlePrevisoes({ body: Q, env: {}, deps: { db, limite, now: () => T0, loadSeries: offline } })).status, 429);
});

const H = { 'x-argos-code': CODE, 'content-type': 'application/json' };
const ping = (over = {}) => handleMcp({ method: 'POST', headers: H, body: { jsonrpc: '2.0', id: 1, method: 'ping' }, env: ENV, deps: { db, now: () => T0, loadSeries: offline, ...over } });

test('mcp: a 31ª chamada no mesmo minuto recebe 429 em formato JSON-RPC, com retry-after', async () => {
  const limiteStore = new Map();
  const dbOk = { ...{}, query: dbCaido.query }; // força o balde em memória para contar só aqui
  for (let i = 1; i <= 30; i++) assert.notEqual((await ping({ db: dbOk, limiteStore, limitePrazoMs: 50 })).status, 429, 'chamada ' + i);
  const r = await ping({ db: dbOk, limiteStore, limitePrazoMs: 50 });
  assert.equal(r.status, 429);
  assert.equal(r.body.jsonrpc, '2.0');
  assert.equal(r.body.error.data.code, 'limite_de_taxa');
  assert.ok(Number(r.headers['retry-after']) >= 1);
  assert.doesNotMatch(r.body.error.message, /\b30\b/);
});

test('mcp: com banco, o limite vale por código e a janela seguinte libera', async () => {
  const limite = { limit: 3, windowMs: 60_000 };
  for (let i = 0; i < 3; i++) assert.notEqual((await ping({ limite, now: () => T0 + 600_000 })).status, 429);
  assert.equal((await ping({ limite, now: () => T0 + 600_000 })).status, 429);
  assert.notEqual((await ping({ limite, now: () => T0 + 700_000 })).status, 429);
});

test('mcp: banco indisponível cai no balde em memória', async () => {
  const limiteStore = new Map();
  const limite = { limit: 2, windowMs: 60_000 };
  const chama = () => ping({ db: dbCaido, limite, limiteStore, limitePrazoMs: 50 });
  await chama(); await chama();
  assert.equal((await chama()).status, 429);
});
