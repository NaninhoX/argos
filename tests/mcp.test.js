// Servidor MCP de evidência (item 68): protocolo JSON-RPC sobre Streamable HTTP nas duas eras da especificação, acesso
// fechado (401/503), as três ferramentas só de leitura e a regra de que nenhum número sai de fora do motor.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcp, PROTOCOL_VERSIONS, TOOLS, TOOL_NAMES, INSTRUCTIONS } from '../lib/handlers/mcp.js';
import { handleAnalyze } from '../lib/handlers/analyze.js';
import { handlePrevisoes } from '../lib/handlers/previsoes.js';
import { handleProof } from '../lib/handlers/proof.js';
import { snapshotSeries } from '../lib/data/series.js';
import { DISCLAIMER_PADRAO, scanText } from '../lib/compliance.js';
import { createTestDb } from '../lib/db.js';
import { migrate } from '../tools/migrate.mjs';
import { insertPrevisao } from '../lib/repo/previsoes.js';
import { insertDesfecho } from '../lib/repo/desfechos.js';
import { handleTermometroStatus } from '../lib/handlers/termometro-status.js';
import apiMcp from '../api/mcp.js';

const offline = async (s, tf) => ({ d: snapshotSeries(s, tf), source: 'snapshot' });
const T0 = Date.parse('2026-10-12T15:04:05.123Z');
const CODE = 'codigo-de-teste-mcp';
const ENV = { ARGOS_ACCESS_CODE: CODE, VERCEL_ENV: 'production' };
const LEGACY_H = { 'x-argos-code': CODE, 'content-type': 'application/json' };
const modernH = (method, name) => ({ ...LEGACY_H, 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) });

let n = 0;
const rpc = (method, params, over = {}) => handleMcp({
  method: 'POST',
  headers: over.headers || LEGACY_H,
  body: { jsonrpc: '2.0', id: ++n, method, ...(params ? { params } : {}) },
  env: over.env || ENV,
  deps: { loadSeries: offline, now: () => T0, limite: { limit: 1e9, windowMs: 60_000 }, ...(over.deps || {}) }
});
const call = (name, args, over) => rpc('tools/call', { name, arguments: args }, over);

/** Todo número que aparece num valor JSON, em qualquer profundidade. */
function numbers(v, out = new Set()) {
  if (typeof v === 'number') out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => numbers(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbers(x, out));
  return out;
}

let analyzeBody;
before(async () => {
  const r = await handleAnalyze({ method: 'POST', body: { symbol: 'ETHUSDT', tf: '1d' }, deps: { loadSeries: offline, now: () => T0 } });
  assert.equal(r.status, 200);
  const { ms: _m, cacheHit: _c, ...rest } = r.body;
  analyzeBody = rest;
});

// ------------------------------------------------------------------------------------------------------------- acesso

test('mcp: código errado ou ausente devolve 401 com erro JSON-RPC, antes de olhar o corpo', async () => {
  for (const headers of [{ 'x-argos-code': 'errado' }, {}]) {
    const r = await handleMcp({ method: 'POST', headers, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, env: ENV });
    assert.equal(r.status, 401);
    assert.equal(r.body.jsonrpc, '2.0');
    assert.equal(r.body.id, null);
    assert.equal(r.body.error.data.code, 'nao_autorizado');
    assert.equal(r.headers['cache-control'], 'no-store');
  }
  // nem corpo inválido passa da porta sem código
  const lixo = await handleMcp({ method: 'POST', headers: { 'x-argos-code': 'errado' }, body: '{nao é json', env: ENV });
  assert.equal(lixo.status, 401);
});

test('mcp: em produção sem código configurado responde 503 (falha fechado), como as outras rotas fechadas', async () => {
  const r = await handleMcp({ method: 'POST', headers: { 'x-argos-code': 'qualquer' }, body: { jsonrpc: '2.0', id: 1, method: 'ping' }, env: { VERCEL_ENV: 'production' } });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.data.code, 'not_configured');
});

test('mcp: código certo passa; GET e DELETE dão 405; Origin estranha dá 403', async () => {
  assert.equal((await rpc('ping')).status, 200);
  for (const method of ['GET', 'DELETE']) {
    const r = await handleMcp({ method, headers: LEGACY_H, env: ENV });
    assert.equal(r.status, 405);
    assert.equal(r.headers.allow, 'POST');
  }
  const fora = await rpc('ping', null, { headers: { ...LEGACY_H, origin: 'https://site-estranho.exemplo', host: 'argossentinel.vercel.app' } });
  assert.equal(fora.status, 403);
  const mesmo = await rpc('ping', null, { headers: { ...LEGACY_H, origin: 'https://argossentinel.vercel.app', host: 'argossentinel.vercel.app' } });
  assert.equal(mesmo.status, 200);
  const listada = await rpc('ping', null, { headers: { ...LEGACY_H, origin: 'https://cliente.exemplo', host: 'argossentinel.vercel.app' }, env: { ...ENV, ARGOS_MCP_ORIGINS: 'https://cliente.exemplo' } });
  assert.equal(listada.status, 200);
});

// ---------------------------------------------------------------------------------------------------------- protocolo

test('mcp: initialize (era 2025) devolve a versão pedida quando suportada, ou a mais nova da era', async () => {
  for (const v of ['2025-11-25', '2025-06-18']) {
    const r = await rpc('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '0' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.result.protocolVersion, v);
    assert.deepEqual(r.body.result.capabilities, { tools: { listChanged: false } });
    assert.equal(r.body.result.serverInfo.name, 'argos-evidencia');
    assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(r.headers['mcp-session-id'], undefined, 'servidor sem sessão');
  }
  const futura = await rpc('initialize', { protocolVersion: '2099-01-01' });
  assert.equal(futura.body.result.protocolVersion, '2025-11-25');
  // 2025-03-26 exigia aceitar lote, que a rota recusa: fica de fora e o cliente recebe a 2025-11-25 para decidir
  const velha = await rpc('initialize', { protocolVersion: '2025-03-26' });
  assert.equal(velha.body.result.protocolVersion, '2025-11-25');
});

test('mcp: falha inesperada dentro da ferramenta volta como isError com disclaimer, não como erro de transporte', async () => {
  const quebrada = async () => ({ d: null, source: 'snapshot' }); // o motor lança ao ler a série
  const r = await call('consultar_analise', { symbol: 'ETHUSDT', timeframe: '1d' }, { deps: { loadSeries: quebrada } });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.isError, true);
  assert.equal(r.body.result.structuredContent.erro.code, 'erro_interno');
  assert.equal(r.body.result.structuredContent.disclaimer, DISCLAIMER_PADRAO);
});

test('mcp: notificação e resposta do cliente recebem 202 sem corpo', async () => {
  const a = await handleMcp({ method: 'POST', headers: LEGACY_H, body: { jsonrpc: '2.0', method: 'notifications/initialized' }, env: ENV });
  assert.equal(a.status, 202);
  assert.equal(a.body, null);
  const b = await handleMcp({ method: 'POST', headers: LEGACY_H, body: { jsonrpc: '2.0', id: 9, result: {} }, env: ENV });
  assert.equal(b.status, 202);
});

test('mcp: server/discover (era 2026-07-28) com cabeçalhos de roteamento', async () => {
  const r = await rpc('server/discover', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }, { headers: modernH('server/discover') });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.resultType, 'complete');
  assert.deepEqual(r.body.result.supportedVersions, [...PROTOCOL_VERSIONS]);
  assert.equal(r.body.result._meta['io.modelcontextprotocol/serverInfo'].name, 'argos-evidencia');
  assert.equal(r.body.result.cacheScope, 'private');
});

test('mcp: versão não suportada (400, -32022) e cabeçalho que diverge do corpo (400, -32020)', async () => {
  const v = await rpc('tools/list', null, { headers: { ...LEGACY_H, 'mcp-protocol-version': '1999-01-01' } });
  assert.equal(v.status, 400);
  assert.equal(v.body.error.code, -32022);
  assert.equal(v.body.error.data.requested, '1999-01-01');

  const semMetodo = await rpc('tools/list', null, { headers: { ...LEGACY_H, 'mcp-protocol-version': '2026-07-28' } });
  assert.equal(semMetodo.status, 400);
  assert.equal(semMetodo.body.error.code, -32020);

  const metodoErrado = await rpc('tools/list', null, { headers: modernH('ping') });
  assert.equal(metodoErrado.body.error.code, -32020);

  const semNome = await call('listar_setups', { symbol: 'ETHUSDT', timeframe: '1d' }, { headers: modernH('tools/call') });
  assert.equal(semNome.status, 400);
  assert.equal(semNome.body.error.code, -32020);

  const nomeErrado = await call('listar_setups', { symbol: 'ETHUSDT', timeframe: '1d' }, { headers: modernH('tools/call', 'consultar_prova') });
  assert.equal(nomeErrado.body.error.code, -32020);

  const meta = await rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2025-11-25' } }, { headers: modernH('tools/list') });
  assert.equal(meta.body.error.code, -32020, '_meta diverge do cabeçalho');
});

test('mcp: corpo fora de JSON, lote e mensagem inválida', async () => {
  const send = (body) => handleMcp({ method: 'POST', headers: LEGACY_H, body, env: ENV });
  const parse = await send('{quebrado');
  assert.equal(parse.status, 400);
  assert.equal(parse.body.error.code, -32700);
  const lote = await send([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
  assert.equal(lote.body.error.code, -32600);
  assert.equal((await send({ id: 1, method: 'ping' })).body.error.code, -32600, 'sem jsonrpc 2.0');
  assert.equal((await send({ jsonrpc: '2.0', id: {}, method: 'ping' })).body.error.code, -32600, 'id objeto');
  const texto = await send(JSON.stringify({ jsonrpc: '2.0', id: 'a', method: 'ping' }));
  assert.equal(texto.status, 200, 'corpo em texto é interpretado');
  assert.equal(texto.body.id, 'a');
});

test('mcp: método desconhecido é -32601 (200 na era 2025, 404 na 2026-07-28)', async () => {
  const antigo = await rpc('resources/list');
  assert.equal(antigo.status, 200);
  assert.equal(antigo.body.error.code, -32601);
  const novo = await rpc('resources/list', null, { headers: modernH('resources/list') });
  assert.equal(novo.status, 404);
  assert.equal(novo.body.error.code, -32601);
});

// -------------------------------------------------------------------------------------------------------- ferramentas

test('mcp: tools/list tem exatamente as quatro ferramentas, todas só de leitura, sem recomendação nem execução', async () => {
  const r = await rpc('tools/list');
  assert.equal(r.status, 200);
  const { tools, ttlMs, cacheScope, resultType } = r.body.result;
  assert.equal(resultType, 'complete');
  assert.ok(ttlMs > 0);
  assert.equal(cacheScope, 'private');
  assert.deepEqual(tools.map((t) => t.name), ['consultar_analise', 'listar_setups', 'consultar_prova', 'consultar_placar']);
  assert.deepEqual(TOOL_NAMES, tools.map((t) => t.name));
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.equal(t.inputSchema.type, 'object');
    assert.doesNotMatch(t.name, /recomend|compr|vend|ordem|execut|carteira|posic/i);
    assert.deepEqual(scanText(t.description + ' ' + t.title), [], 'descrição dentro da política: ' + t.name);
  }
  assert.deepEqual(scanText(INSTRUCTIONS), []);
  assert.ok(INSTRUCTIONS.includes(DISCLAIMER_PADRAO), 'instruções levam o disclaimer');
});

test('mcp: consultar_analise devolve o mesmo resultado de /api/analyze, sem latência nem estado do cache', async () => {
  const r = await call('consultar_analise', { symbol: 'ETHUSDT', timeframe: '1d' });
  assert.equal(r.status, 200);
  const res = r.body.result;
  assert.equal(res.isError, false);
  assert.deepEqual(res.structuredContent, analyzeBody);
  assert.equal(res.structuredContent.ms, undefined);
  assert.equal(res.structuredContent.cacheHit, undefined);
  assert.deepEqual(JSON.parse(res.content[0].text), res.structuredContent, 'texto e estrutura são o mesmo JSON');
  assert.equal(res.structuredContent.disclaimer, DISCLAIMER_PADRAO);
});

test('mcp: listar_setups traz veredito, intervalo e q e nenhum número que o motor não tenha produzido', async () => {
  const r = await call('listar_setups', { symbol: 'ETHUSDT', timeframe: '1d' }, { headers: modernH('tools/call', 'listar_setups') });
  assert.equal(r.status, 200);
  const out = r.body.result.structuredContent;
  assert.equal(r.body.result.isError, false);
  assert.equal(out.disclaimer, DISCLAIMER_PADRAO);
  assert.equal(out.resultHash, analyzeBody.resultHash);
  assert.equal(out.setups.length, analyzeBody.setups.length);
  for (const s of out.setups) {
    const motor = analyzeBody.setups.find((x) => x.id === s.id);
    assert.ok(motor, s.id);
    assert.equal(s.veredito.codigo, motor.verdict.key);
    assert.deepEqual(s.ic95, motor.ci);
    assert.equal(s.q, motor.q);
    assert.equal(s.taxaAcerto, motor.winRate);
  }
  const doMotor = numbers(analyzeBody);
  for (const x of numbers(out)) assert.ok(doMotor.has(x), `número ${x} não está na saída do motor`);
});

test('mcp: nenhuma saída de ferramenta tem número fora do motor (consultar_analise e listar_setups, BTC 4h com janela)', async () => {
  const args = { symbol: 'BTCUSDT', timeframe: '4h', mode: 'pct', tgt: 3, stp: 1.5, hold: 24, windowDays: 365 };
  const motor = await handleAnalyze({ method: 'POST', body: { symbol: 'BTCUSDT', tf: '4h', mode: 'pct', tgt: 3, stp: 1.5, hold: 24, windowDays: 365 }, deps: { loadSeries: offline, now: () => T0 } });
  const { ms: _m, cacheHit: _c, ...ref } = motor.body;
  const doMotor = numbers(ref);
  for (const name of ['consultar_analise', 'listar_setups']) {
    const r = await call(name, args);
    for (const x of numbers(r.body.result.structuredContent)) assert.ok(doMotor.has(x), `${name}: número ${x} fora do motor`);
    for (const x of numbers(JSON.parse(r.body.result.content[0].text))) assert.ok(doMotor.has(x), `${name} (texto): ${x}`);
  }
});

test('mcp: entrada inválida volta como erro da ferramenta (isError), sem número calculado', async () => {
  const r = await call('consultar_analise', { symbol: 'DOGEUSDT', timeframe: '1d' });
  assert.equal(r.status, 200);
  assert.equal(r.body.result.isError, true);
  assert.equal(r.body.result.structuredContent.erro.code, 'requisicao_invalida');
  assert.equal(r.body.result.structuredContent.disclaimer, DISCLAIMER_PADRAO);
  const desconhecida = await call('recomendar_entrada', {});
  assert.equal(desconhecida.body.error.code, -32602);
  const argsRuins = await call('listar_setups', [1, 2]);
  assert.equal(argsRuins.body.error.code, -32602);
});

// ------------------------------------------------------------------------------------------------- prova (com banco)

let shared;
before(async () => { shared = await createTestDb(); });
after(() => shared && shared.close());

test('mcp: consultar_prova por id e por hash devolve o mesmo de /api/proof; inexistente é erro da ferramenta', async () => {
  await shared.exec('drop schema public cascade; create schema public;');
  await migrate(shared, { log: () => {} });
  const created = (await handlePrevisoes({ body: { symbol: 'BTCUSDT', tf: '4h', setupId: 'BULL_ENGULFING' }, env: {}, deps: { db: shared, now: () => T0, loadSeries: offline } })).body;
  assert.ok(created.id && created.hash);
  const deps = { db: shared };

  for (const args of [{ id: created.id }, { hash: created.hash }]) {
    const r = await call('consultar_prova', args, { deps });
    assert.equal(r.body.result.isError, false);
    const ref = await handleProof({ query: args, env: {}, deps });
    assert.deepEqual(r.body.result.structuredContent, ref.body);
    assert.equal(r.body.result.structuredContent.hashOk, true);
    assert.equal(r.body.result.structuredContent.disclaimer, DISCLAIMER_PADRAO);
  }
  const nada = await call('consultar_prova', { hash: '0'.repeat(64) }, { deps });
  assert.equal(nada.body.result.isError, true);
  assert.equal(nada.body.result.structuredContent.erro.code, 'nao_encontrado');
  const dois = await call('consultar_prova', { id: created.id, hash: created.hash }, { deps });
  assert.equal(dois.body.result.isError, true, 'exatamente um entre id e hash');
  const vazio = await call('consultar_prova', {}, { deps });
  assert.equal(vazio.body.result.isError, true);
});

test('mcp: consultar_placar traz só contagens e a calibração do motor, igual ao placar do dono, sem alertas nem limiares', async () => {
  await shared.exec('drop schema public cascade; create schema public;');
  await migrate(shared, { log: () => {} });
  const deps = { db: shared };
  const vazio = (await call('consultar_placar', {}, { deps })).body.result;
  assert.equal(vazio.isError, false);
  assert.equal(vazio.structuredContent.totais.registradas, 0);
  assert.equal(vazio.structuredContent.totais.primeiroRegistro, null);
  assert.equal(vazio.structuredContent.calibracao.veredito, 'insuficiente');

  const HEX = (k) => k.toString(16).padStart(64, '0');
  const ids = [];
  for (let k = 1; k <= 3; k++) {
    const t = new Date(T0 + k * 3600_000);
    const r = await insertPrevisao(shared, {
      setup_id: 'RSI_OVERSOLD', symbol: k === 3 ? 'ETHUSDT' : 'BTCUSDT', timeframe: '1h', params: { k }, prob: 0.25, base_rate: 0.25, n: 30, n_eff: 25,
      verdict: 'SEM_EDGE', bar_time: t, data_cut: t, emitted_at: t, origin: 'termometro', origin_ref: 'x:' + k, engine_version: 'argos-engine 1.4.0', payload: { k }, hash: HEX(k)
    });
    ids.push(r.id);
  }
  await insertDesfecho(shared, { previsao_id: ids[0], outcome: 'WIN', ret: 0.02, bars: 5, bar_time: new Date(T0), resolved_at: new Date(T0 + 9 * 3600_000) });

  const out = (await call('consultar_placar', {}, { deps })).body.result;
  assert.equal(out.isError, false);
  const c = out.structuredContent;
  assert.deepEqual([c.totais.registradas, c.totais.resolvidas, c.totais.emAberto], [3, 1, 2]);
  assert.deepEqual(c.totais.desfechos, { WIN: 1 });
  assert.equal(c.totais.primeiroRegistro, new Date(T0 + 3600_000).toISOString());
  assert.equal(c.totais.ultimoRegistro, undefined, 'estado de atraso do registro fica só no painel do dono');
  assert.deepEqual(c.series.map((s) => [s.symbol, s.timeframe, s.registradas, s.resolvidas]), [['BTCUSDT', '1h', 2, 1], ['ETHUSDT', '1h', 1, 0]]);
  assert.equal(c.calibracao.n, 1);
  assert.equal(c.calibracao.veredito, 'insuficiente');
  assert.equal(c.disclaimer, DISCLAIMER_PADRAO);
  assert.deepEqual(Object.keys(c).sort(), ['calibracao', 'disclaimer', 'engine', 'nota', 'series', 'totais']);
  assert.deepEqual(scanText(c.nota), []);

  // mesmos números do placar do dono
  const dono = await handleTermometroStatus({ env: { ARGOS_ACCESS_CODE: 'k' }, code: 'k', deps: { db: shared, now: T0 + 4 * 3600_000 } });
  assert.equal(dono.body.totals.registered, c.totais.registradas);
  assert.equal(dono.body.calibration.n, c.calibracao.n);

  // sem banco configurado: erro da ferramenta, não do transporte
  const semBanco = (await call('consultar_placar', {}, { env: ENV })).body.result;
  assert.equal(semBanco.isError, true);
  assert.equal(semBanco.structuredContent.erro.code, 'banco_ausente');
  // argumento desconhecido é recusado, e falha do banco vira erro genérico sem texto do driver
  const extra = (await call('consultar_placar', { foo: 1 }, { deps })).body.result;
  assert.equal(extra.isError, true);
  assert.equal(extra.structuredContent.erro.code, 'entrada_invalida');
  const quebrado = (await call('consultar_placar', {}, { deps: { db: { query: async () => { throw new Error('segredo-do-driver'); } } } })).body.result;
  assert.equal(quebrado.isError, true);
  assert.equal(quebrado.structuredContent.erro.code, 'erro_interno');
  assert.doesNotMatch(JSON.stringify(quebrado), /segredo-do-driver/);
  assert.equal(TOOLS.find((t) => t.name === 'consultar_placar').inputSchema.additionalProperties, false);
});

// --------------------------------------------------------------------------------------------- adaptador da Vercel

test('api/mcp.js: adapta status, cabeçalhos e corpo (202 sem corpo, 405 em GET)', async () => {
  const fake = () => {
    const res = { statusCode: 0, headers: {}, payload: undefined, ended: false };
    res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (o) => { res.payload = o; res.ended = true; return res; };
    res.end = () => { res.ended = true; return res; };
    return res;
  };
  const get = fake();
  await apiMcp({ method: 'GET', headers: {} }, get);
  assert.equal(get.statusCode, 405);
  assert.equal(get.headers.allow, 'POST');
  // sem ARGOS_ACCESS_CODE e fora de produção (ambiente de teste), a rota fica aberta como as outras rotas fechadas
  if (!process.env.ARGOS_ACCESS_CODE && process.env.VERCEL_ENV !== 'production') {
    const nota = fake();
    await apiMcp({ method: 'POST', headers: {}, body: { jsonrpc: '2.0', method: 'notifications/initialized' } }, nota);
    assert.equal(nota.statusCode, 202);
    assert.equal(nota.payload, undefined);
    assert.equal(nota.ended, true);
    // req.body que lança (JSON quebrado na Vercel) não escapa antes da conferência do código: vira -32700 no handler
    const quebrado = fake();
    const req = { method: 'POST', headers: {} };
    Object.defineProperty(req, 'body', { get() { throw Object.assign(new Error('Invalid JSON'), { statusCode: 400 }); } });
    await apiMcp(req, quebrado);
    assert.equal(quebrado.statusCode, 400);
    assert.equal(quebrado.payload.error.code, -32700);
  }
});
