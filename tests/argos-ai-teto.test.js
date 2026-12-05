// Teto de gasto do Argos AI: pedidos por código e por dia, tamanho do pedido e tamanho da conversa acumulada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleArgosAi, DEFAULT_DAILY_LIMIT, LIMITS } from '../lib/handlers/argos-ai.js';
import { hashCodigo, registrarUso } from '../lib/acesso.js';
import { snapshotSeries } from '../lib/data/series.js';
import { createTestDb } from '../lib/db.js';
import { migrate } from '../tools/migrate.mjs';

const ENV = { ARGOS_ACCESS_CODE: 'codigo-geral-teste' };
const CTX = { symbol: 'BTCUSDT', timeframe: '1h' };
const BODY = { messages: [{ role: 'user', content: 'Redija.' }], context: CTX };
const T0 = Date.UTC(2026, 11, 5, 12); // 12h UTC: faltam 12 h para o contador zerar
const DIA = 86_400_000;

/** Provedor falso: responde `reply(n)` e guarda o que recebeu. */
function fakeProvider(reply = () => ({ content: 'Texto sem números.' })) {
  const calls = [];
  return {
    model: 'teste', calls,
    chat: async ({ messages }) => {
      calls.push(JSON.stringify(messages).length);
      return { content: '', toolCalls: [], finishReason: 'stop', ...reply(calls.length, messages) };
    }
  };
}
const loadSeries = async (symbol, timeframe) => ({ d: snapshotSeries(symbol, timeframe), source: 'snapshot' });
/** Um "servidor": memória de taxa e do teto próprias, relógio fixo. `ask` aceita trocar corpo, código, env e dependências. */
function servidor(deps = {}) {
  const provider = deps.provider || fakeProvider();
  const events = [];
  const base = { provider, loadSeries, rateStore: new Map(), rateLimit: { limit: 100_000, windowMs: 60_000 }, dailyStore: new Map(), now: () => T0, audit: (e) => events.push(e), ...deps };
  const ask = (args = {}, extra = {}) => handleArgosAi({ body: BODY, ip: '203.0.113.30', env: ENV, code: ENV.ARGOS_ACCESS_CODE, ...args, deps: { ...base, ...extra } });
  return { ask, provider, events };
}

test('teto diário: o pedido 101 do mesmo código é 429 daily_limit, sem chamar o provedor; o dia seguinte zera', async () => {
  assert.equal(DEFAULT_DAILY_LIMIT, 100);
  const s = servidor();
  for (let i = 1; i <= 100; i++) assert.equal((await s.ask()).status, 200, 'pedido ' + i);
  const r = await s.ask({ body: { ...BODY, stream: true } });
  assert.equal(r.status, 429);
  assert.equal(r.body.code, 'daily_limit');
  assert.match(r.body.error, /100 pedidos por dia.*21h de Brasília \(00h UTC\).*Nenhum texto foi gerado/);
  assert.deepEqual(r.headers, { 'retry-after': String(12 * 3600) });
  assert.equal(r.sse, undefined);
  assert.equal(s.provider.calls.length, 100, 'o provedor não foi chamado no pedido 101');
  const ev = s.events.at(-1);
  assert.deepEqual([ev.type, ev.kind, ev.status, ev.code, ev.acessoRef], ['response', 'error', 429, 'daily_limit', 'geral']);
  // um segundo antes de 00h UTC ainda é o mesmo dia; em 00h UTC o contador zera
  const fim = Date.UTC(2026, 11, 6);
  const quase = await s.ask({}, { now: () => fim - 1000 });
  assert.equal(quase.status, 429);
  assert.deepEqual(quase.headers, { 'retry-after': '1' });
  assert.equal((await s.ask({}, { now: () => fim })).status, 200);
});

test('teto diário: contado no banco por código; outro código não é afetado; vale entre instâncias; dia seguinte zera', async () => {
  const db = await createTestDb();
  try {
    await migrate(db, { log: () => {} });
    for (const c of ['cliente-a', 'cliente-b']) await db.query('insert into acessos (rotulo, codigo_hash) values ($1, $2)', [c, hashCodigo(c)]);
    const um = servidor({ db, dailyLimit: 2 });
    assert.equal((await um.ask({ code: 'cliente-a' })).status, 200);
    assert.equal((await um.ask({ code: 'cliente-a' })).status, 200);
    assert.equal((await um.ask({ code: 'cliente-a' })).body.code, 'daily_limit');
    const outra = servidor({ db, dailyLimit: 2 }); // memória vazia: só o banco sabe do uso
    assert.equal((await outra.ask({ code: 'cliente-a' })).body.code, 'daily_limit');
    assert.equal(outra.provider.calls.length, 0);
    assert.equal((await outra.ask({ code: 'cliente-b' })).status, 200);
    assert.equal((await outra.ask({ code: ENV.ARGOS_ACCESS_CODE })).status, 200);
    assert.equal((await outra.ask({ code: 'cliente-a' }, { now: () => T0 + DIA })).status, 200);
    assert.equal(await registrarUso(db, 'geral', 'argos-ai', T0), 2, 'registrarUso devolve o total do dia');
    assert.equal(await registrarUso(db, 'aberto', 'argos-ai', T0), null);
  } finally { await db.close(); }
});

test('teto diário: banco que lança, sem a tabela ou que não responde não derruba a rota, e a memória aplica o teto', async () => {
  const bancos = {
    quebrado: { query: async () => { throw new Error('banco fora'); } },
    semTabela: { query: async () => { throw Object.assign(new Error('relation does not exist'), { code: '42P01' }); } },
    parado: { query: () => new Promise(() => {}) }
  };
  for (const [nome, db] of Object.entries(bancos)) {
    const s = servidor({ db, dailyLimit: 2 });
    const t0 = Date.now();
    assert.equal((await s.ask()).status, 200, nome);
    assert.equal((await s.ask()).status, 200, nome);
    const r = await s.ask();
    assert.equal(r.status, 429, nome);
    assert.equal(r.body.code, 'daily_limit', nome);
    assert.equal(s.provider.calls.length, 2, nome);
    assert.ok(Date.now() - t0 < 4000, nome + ': o banco não segura a resposta');
  }
});

test('teto diário: quando o banco volta com contagem menor, o que a memória contou não é esquecido', async () => {
  const quebrado = { query: async () => { throw new Error('banco fora'); } };
  const voltou = { query: async () => ({ rows: [{ chamadas: 1 }] }) };
  const s = servidor({ dailyLimit: 2 });
  await s.ask({}, { db: quebrado });
  await s.ask({}, { db: quebrado });
  assert.equal((await s.ask({}, { db: voltou })).body.code, 'daily_limit');
});

test('teto diário: rota aberta (só desenvolvimento) não tem teto', async () => {
  const s = servidor({ dailyLimit: 1 });
  for (let i = 0; i < 3; i++) assert.equal((await s.ask({ env: {}, code: '' })).status, 200);
});

/** O corpo exatamente como web/js/live.js monta: prompt de buildPrompt, mensagem system e recorte da tela. */
function corpoDoSite(symbol = 'BTCUSDT', timeframe = '1h') {
  const live = fs.readFileSync(new URL('../web/js/live.js', import.meta.url), 'utf8');
  const i = live.indexOf('const PROMPT_RULES'), j = live.indexOf('// Conta do provedor sem crédito');
  assert.ok(i > 0 && j > i);
  const prompt = new Function('state', 'PAIR', 'TF_LABEL', live.slice(i, j) + 'return buildPrompt();')({ sym: symbol, tf: timeframe }, (s) => s.replace('USDT', '/USDT'), { '1h': '1h', '4h': '4h', '1d': '1D' });
  const system = live.match(/\{ role: 'system', content: '(Você é o Argos AI[^']*)' \},/)[1];
  return { messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], context: { symbol, timeframe, cfg: { mode: 'atr', tgt: 2, stp: 1, hold: 12 }, windowDays: null }, stream: true };
}

test('tamanho: o pedido do site, com o motor real, ferramentas, texto recusado e nova tentativa, passa com folga de 3x', async () => {
  const body = corpoDoSite();
  assert.ok(JSON.stringify(body).length * 3 < LIMITS.maxBodyChars, 'pedido do site: ' + JSON.stringify(body).length);
  const tc = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  const recusado = 'A taxa foi de 987654,3%. ' + 'palavra '.repeat(620); // tamanho de um relatório (cerca de 5 mil caracteres)
  const provider = fakeProvider((n, messages) => {
    if (n === 1) return { toolCalls: [tc('c1', 'obter_leitura_tecnica'), tc('c2', 'consultar_banco_de_setups')] };
    if (n === 2) return { toolCalls: JSON.parse(messages.at(-1).content).slice(0, 2).map((x, k) => tc('d' + k, 'detalhar_setup', { setup_id: x.id })) };
    return { content: n === 3 ? recusado : 'Texto sem números.' };
  });
  const r = await servidor({ provider }).ask({ body });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  assert.ok(r.sse);
  assert.equal(provider.calls.length, 4);
  assert.ok(Math.max(...provider.calls) * 3 < LIMITS.maxConvoChars, 'conversa medida: ' + provider.calls.join(' '));
});

test('tamanho: pedido acima do teto é 413 sem chamar o provedor', async () => {
  const s = servidor();
  const r = await s.ask({ body: { ...BODY, messages: [{ role: 'user', content: 'x'.repeat(LIMITS.maxBodyChars) }] } });
  assert.equal(r.status, 413);
  assert.equal(r.body.code, 'prompt_too_large');
  assert.ok(LIMITS.maxBodyChars <= 40_000);
  assert.equal(s.provider.calls.length, 0);
});

test('tamanho: conversa acumulada acima do teto para antes da chamada seguinte, sem texto', async () => {
  const gigante = 'r'.repeat(130_000);
  const tool = { id: 'c1', type: 'function', function: { name: 'verificar_vocabulario', arguments: '{"texto":"ok"}' } };
  const casos = {
    'raciocínio junto de ferramenta': () => ({ toolCalls: [tool], reasoning: gigante }),
    'texto recusado antes da correção': () => ({ content: 'A taxa foi de 987654,3%. ' + gigante })
  };
  for (const [nome, reply] of Object.entries(casos)) {
    const s = servidor({ provider: fakeProvider(reply) });
    const r = await s.ask();
    assert.equal(r.status, 413, nome);
    assert.equal(r.body.code, 'prompt_too_large', nome);
    assert.match(r.body.error, /Nenhum texto foi gerado/);
    assert.deepEqual(Object.keys(r.body), ['error', 'code'], nome);
    assert.equal(s.provider.calls.length, 1, nome + ': sem nova chamada ao provedor');
    assert.ok(s.events.at(-1).convoChars > LIMITS.maxConvoChars, nome);
  }
});

test('site: o código daily_limit tem mensagem própria em AI_ERR', () => {
  const live = fs.readFileSync(new URL('../web/js/live.js', import.meta.url), 'utf8');
  const bloco = live.slice(live.indexOf('const AI_ERR'), live.indexOf('function getCode'));
  assert.match(bloco, /daily_limit: 'Teto diário[^']*100 pedidos por dia[^']*21h de Brasília \(00h UTC\)/);
});
