// POST /api/mcp — servidor MCP de evidência (item 68), FECHADO: agentes de IA consultam o Argos pelo Model Context Protocol
// e recebem veredito, intervalo e prova. Só leitura. Sem link nem divulgação até haver parecer (item 6). Contrato: docs/api-mcp.md.
//
// Transporte: Streamable HTTP, JSON-RPC 2.0 escrito à mão (o projeto evita pacotes). Resposta sempre application/json, sem SSE.
// Atende as duas eras da especificação:
//  - 2025-11-25 e anteriores: `initialize` negocia a versão; `notifications/initialized`; sem sessão (nenhum Mcp-Session-Id).
//  - 2026-07-28: sem handshake; `server/discover`; cabeçalho MCP-Protocol-Version em toda requisição, Mcp-Method sempre e
//    Mcp-Name em tools/call, conferidos contra o corpo (divergência: 400, -32020).
//
// O LLM do cliente nunca calcula nada aqui: toda ferramenta repassa a saída de um handler que já existe (analyze, proof),
// sem conta, arredondamento nem conversão. Não há ferramenta de recomendação nem de execução. Toda saída leva o disclaimer.
// Handler puro: recebe método, cabeçalhos e corpo já extraídos e devolve { status, headers, body } (body null = sem corpo).

import { resolveDb } from '../db.js';
import { autorizar, registrarUso, consumirLimite, takeToken } from '../acesso.js';
import { DISCLAIMER_PADRAO } from '../compliance.js';
import { SYMBOLS, TIMEFRAMES } from '../data/series.js';
import { handleAnalyze } from './analyze.js';
import { handleProof } from './proof.js';
import { lerPlacar } from './termometro-status.js';
import { VERSION } from '../../engine/index.js';

/** Versão mais nova primeiro. As duas últimas são da era com `initialize`. A 2025-03-26 fica de fora: exigia aceitar lote. */
export const PROTOCOL_VERSIONS = Object.freeze(['2026-07-28', '2025-11-25', '2025-06-18']);
const MODERN = '2026-07-28';
const LEGACY = PROTOCOL_VERSIONS.filter((v) => v !== MODERN);
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';

export const SERVER_INFO = Object.freeze({ name: 'argos-evidencia', title: 'Argos Sentinel: evidência estatística', version: '1.0.0' });

export const INSTRUCTIONS =
  'Argos Sentinel, da Stratum Research & Analytics: research e análise estatística de setups técnicos em séries de cripto. ' +
  'As ferramentas só leem: devolvem o veredito do motor ' + VERSION + ' contra o acaso, o intervalo de confiança, o q (p ajustado ' +
  'por Benjamini-Hochberg) a prova notarizada de uma previsão registrada e o placar (contagens) do registro prospectivo. Todo número vem do motor; não recalcule nem arredonde. ' +
  'Proporções vêm entre 0 e 1. Não há ferramenta de recomendação nem de execução de ordens. ' + DISCLAIMER_PADRAO;

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

// Códigos JSON-RPC: os de -32700 a -32600 são do JSON-RPC 2.0; -32020 e -32022 são da especificação MCP 2026-07-28.
const E = Object.freeze({ PARSE: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, HEADER_MISMATCH: -32020, UNSUPPORTED_VERSION: -32022, UNAUTHORIZED: -32001, RATE_LIMITED: -32002 });

const rpcError = (status, id, code, message, data) => ({
  status,
  headers: JSON_HEADERS,
  body: { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } }
});
const rpcResult = (id, result) => ({ status: 200, headers: JSON_HEADERS, body: { jsonrpc: '2.0', id, result } });

/** Chamadas por código de acesso por minuto. */
export const LIMITE_MCP = Object.freeze({ limit: 30, windowMs: 60_000 });
const STORE_LIMITE = new Map();

/** Limite por código (acessoRef, nunca o IP). No banco quando há banco; se ele falhar ou passar do prazo, conta na memória da instância. */
async function limitarChamada({ db, ref, limite, store, nowMs, prazoMs }) {
  if (ref === 'aberto') return { ok: true, retryAfterS: 1 }; // desenvolvimento, sem código configurado
  if (db) {
    const r = await consumirLimite(db, 'mcp:' + ref, limite, nowMs, prazoMs ? { prazoMs } : undefined);
    if (!r.indisponivel) return { ok: r.ok, retryAfterS: r.retryAfterS };
  }
  return takeToken(store, 'mcp:' + ref, limite, nowMs);
}
const first = (v) => (Array.isArray(v) ? v[0] : v);
const header = (headers, name) => { const v = first(headers[name]); return v === undefined || v === null ? undefined : String(v); };

// ----------------------------------------------------------------------------------------------------------- ferramentas

const recorte = {
  type: 'object',
  properties: {
    symbol: { type: 'string', enum: [...SYMBOLS], description: 'Par à vista na Binance.' },
    timeframe: { type: 'string', enum: [...TIMEFRAMES], description: 'Tempo gráfico.' },
    mode: { type: 'string', enum: ['atr', 'pct'], description: "Unidade da regra de saída do teste: 'atr' (múltiplos do ATR) ou 'pct' (percentual). Padrão 'atr'." },
    tgt: { type: 'number', exclusiveMinimum: 0, maximum: 50, description: 'Alvo da regra de saída do teste, na unidade de mode. Padrão 2.' },
    stp: { type: 'number', exclusiveMinimum: 0, maximum: 50, description: 'Stop da regra de saída do teste, na unidade de mode. Padrão 1.' },
    hold: { type: 'integer', minimum: 1, maximum: 200, description: 'Horizonte do teste em candles. Padrão 12.' },
    windowDays: { type: 'integer', minimum: 30, maximum: 5000, description: 'Janela em dias. Omitido: histórico inteiro.' }
  },
  required: ['symbol', 'timeframe'],
  additionalProperties: false
};

const SO_LEITURA = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });

/** Catálogo fechado: as únicas quatro ferramentas. Nenhuma recomenda, nenhuma executa, nenhuma grava. */
export const TOOLS = Object.freeze([
  {
    name: 'consultar_analise',
    title: 'Análise de uma série',
    description: 'Roda o motor Argos Sentinel sobre uma série (ativo e tempo gráfico) e devolve o mesmo resultado de /api/analyze: ' +
      'regime, calibração, leitura técnica e os setups com veredito, intervalo de confiança e q, mais o hash do resultado e dos candles.',
    inputSchema: recorte,
    annotations: { title: 'Análise de uma série', ...SO_LEITURA }
  },
  {
    name: 'listar_setups',
    title: 'Setups com veredito',
    description: 'Lista os setups do banco testados na série pedida, só com o que decide a evidência: veredito, N, N efetivo, ' +
      'taxa de acerto, intervalo de confiança de 95%, taxa-base do acaso, p bicaudal, q (Benjamini-Hochberg) e walk-forward. ' +
      'Valores copiados do motor, sem conta: proporções entre 0 e 1.',
    inputSchema: recorte,
    annotations: { title: 'Setups com veredito', ...SO_LEITURA }
  },
  {
    name: 'consultar_prova',
    title: 'Prova de uma previsão',
    description: 'Devolve a prova de uma previsão registrada, por id (UUID) ou por hash (SHA-256): texto canônico, conferência do hash, ' +
      'caminho de Merkle até a raiz do dia, manifesto e recibo OpenTimestamps quando houver, e o desfecho quando já resolvido.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'UUID da previsão.' },
        hash: { type: 'string', pattern: '^[0-9a-fA-F]{64}$', description: 'SHA-256 do registro canônico, em hexadecimal.' }
      },
      additionalProperties: false
    },
    annotations: { title: 'Prova de uma previsão', ...SO_LEITURA }
  },
  {
    name: 'consultar_placar',
    title: 'Placar do registro prospectivo',
    description: 'Devolve as contagens do registro prospectivo do Termômetro: previsões registradas antes do resultado, resolvidas e em aberto, ' +
      'desfechos por tipo e data do primeiro registro, por série, e a calibração interna do motor (N, ECE, BSS, Brier) com o veredito ' +
      'contra o acaso. Contagens e valores copiados do banco e do motor, sem conta nova; não é desempenho nem projeção. Sem argumentos.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'Placar do registro prospectivo', ...SO_LEITURA }
  }
]);
export const TOOL_NAMES = Object.freeze(TOOLS.map((t) => t.name));

/** Entrada do recorte no formato que parseAnalyzeInput aceita (só os campos informados). */
function analyzeBody(args) {
  const b = { symbol: args.symbol, tf: args.timeframe };
  for (const k of ['mode', 'tgt', 'stp', 'hold', 'windowDays']) if (args[k] !== undefined) b[k] = args[k];
  return b;
}

/** Resposta de /api/analyze sem o que não é do motor: `ms` (latência desta chamada) e `cacheHit` (estado da instância). */
async function analise(args, deps) {
  const out = await handleAnalyze({ method: 'POST', body: analyzeBody(args), deps: { loadSeries: deps.loadSeries, now: deps.now } });
  if (out.status !== 200) return { erro: out.body.error };
  const { ms: _ms, cacheHit: _c, ...body } = out.body;
  return { ok: body };
}

/** Só o que decide a evidência, copiado campo a campo do resumo do motor (nenhuma conta). */
export function setupsDaAnalise(body) {
  return {
    engine: body.engine,
    input: body.input,
    data: body.data,
    resultHash: body.resultHash,
    base: body.base,
    setups: body.setups.map((s) => ({
      id: s.id,
      nome: s.nome,
      definicao: s.def,
      veredito: { codigo: s.verdict.key, rotulo: s.verdict.label },
      n: s.n,
      nEfetivo: s.nEff,
      taxaAcerto: s.winRate,
      ic95: s.ci,
      metodoIc: s.method,
      taxaBase: s.base,
      pBicaudal: s.pTwo,
      q: s.q,
      testesNaFamilia: s.family,
      walkForwardConsistente: s.wf && s.wf.available ? s.wf.consistent : null
    })),
    disclaimer: body.disclaimer
  };
}

const toolOk = (data) => ({ resultType: 'complete', content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false });
const toolErro = (erro) => {
  const data = { erro, disclaimer: DISCLAIMER_PADRAO };
  return { resultType: 'complete', content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: true };
};

const isoOuNulo = (v) => (v === null || v === undefined ? null : new Date(v).toISOString());

/** Placar do Termômetro para agentes: só contagens, datas e a calibração do motor (sem alertas, limiares nem estado de ingestão). */
export function placarParaAgente({ bySeries, outcomes, calibration }) {
  const registradas = bySeries.reduce((s, r) => s + r.registered, 0);
  const resolvidas = bySeries.reduce((s, r) => s + r.resolved, 0);
  const datas = (campo, pior) => bySeries.reduce((m, r) => (m === null || pior(new Date(r[campo]), new Date(m)) ? r[campo] : m), null);
  const c = calibration;
  return {
    engine: VERSION,
    totais: {
      registradas, resolvidas, emAberto: registradas - resolvidas,
      desfechos: Object.fromEntries(outcomes.map((o) => [o.outcome, o.n])),
      primeiroRegistro: isoOuNulo(datas('first_at', (a, b) => a < b))
    },
    series: bySeries.map((r) => ({
      symbol: r.symbol, timeframe: r.timeframe, registradas: r.registered, resolvidas: r.resolved, emAberto: r.registered - r.resolved,
      primeiroRegistro: isoOuNulo(r.first_at)
    })),
    calibracao: { n: c.n, minimo: c.minimum, veredito: c.verdict, ece: c.ece, bss: c.bss, brier: c.brier, brierReferencia: c.brierRef },
    nota: 'Contagens do registro prospectivo, feito antes do resultado. Não são desempenho nem projeção. Com menos de ' + c.minimum + ' previsões resolvidas, não há leitura de calibração.',
    disclaimer: DISCLAIMER_PADRAO
  };
}

async function callTool(name, args, { env, deps }) {
  if (name === 'consultar_placar') {
    if (Object.keys(args).length) return toolErro({ code: 'entrada_invalida', message: 'consultar_placar não aceita argumentos.' });
    if (!deps.db && !env.DATABASE_URL) return toolErro({ code: 'banco_ausente', message: 'O banco do registro não está configurado.' });
    const db = deps.db || (await resolveDb(env));
    return toolOk(placarParaAgente(await lerPlacar(db)));
  }
  if (name === 'consultar_analise' || name === 'listar_setups') {
    const r = await analise(args, deps);
    if (r.erro) return toolErro(r.erro);
    return toolOk(name === 'listar_setups' ? setupsDaAnalise(r.ok) : r.ok);
  }
  // consultar_prova: só id ou hash (o dia inteiro e o recibo binário ficam em /api/proof)
  const query = {};
  if (args.id !== undefined) query.id = String(args.id);
  if (args.hash !== undefined) query.hash = String(args.hash);
  const out = await handleProof({ method: 'GET', query, env, deps: deps.db ? { db: deps.db } : {} });
  if (out.status !== 200) return toolErro(out.body.error);
  return toolOk(out.body);
}

// ------------------------------------------------------------------------------------------------------------ protocolo

/** Origin presente e diferente do próprio host (nem listado em ARGOS_MCP_ORIGINS): recusa, contra DNS rebinding. */
function origemValida(origin, host, env) {
  if (!origin) return true;
  let o;
  try { o = new URL(origin); } catch { return false; }
  if (host && o.host === host) return true;
  const extra = String(env.ARGOS_MCP_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.includes(o.origin);
}

/**
 * @param {object} req
 * @param {string} [req.method] método HTTP
 * @param {Record<string, string | string[] | undefined>} [req.headers] cabeçalhos em minúsculas
 * @param {unknown} [req.body] corpo já interpretado (objeto) ou texto
 * @param {Record<string, string | undefined>} [req.env]
 * @param {{ db?: object, loadSeries?: Function, now?: () => number, limite?: { limit: number, windowMs: number }, limiteStore?: Map, limitePrazoMs?: number }} [req.deps]
 *   limite: chamadas por código por janela (padrão LIMITE_MCP); limiteStore e limitePrazoMs: memória e prazo do banco do limite
 */
export async function handleMcp({ method = 'POST', headers = {}, body, env = process.env, deps = {} } = {}) {
  // 2026-07-28 tirou o fluxo GET; cliente antigo que abre GET ou DELETE recebe 405.
  if (method !== 'POST') return { status: 405, headers: { ...JSON_HEADERS, allow: 'POST' }, body: { jsonrpc: '2.0', id: null, error: { code: E.INVALID_REQUEST, message: 'use POST' } } };
  if (!origemValida(header(headers, 'origin'), header(headers, 'host'), env)) return rpcError(403, null, E.INVALID_REQUEST, 'Origem não permitida.');

  // Fechada como as outras rotas fechadas: código geral ou código de cliente em x-argos-code (lib/acesso.js).
  const authDb = deps.db || (env.DATABASE_URL ? await resolveDb(env).catch(() => null) : null);
  const auth = await autorizar({ code: headers['x-argos-code'], env, db: authDb });
  if (!auth.ok && auth.status === 503) {
    return auth.code === 'indisponivel'
      ? rpcError(503, null, E.UNAUTHORIZED, 'Não foi possível conferir o código de acesso agora.', { code: 'indisponivel' })
      : rpcError(503, null, E.UNAUTHORIZED, 'O servidor não tem o código de acesso configurado.', { code: 'not_configured' });
  }
  if (!auth.ok) return rpcError(401, null, E.UNAUTHORIZED, 'Código de acesso ausente ou incorreto (cabeçalho x-argos-code).', { code: 'nao_autorizado' });
  await registrarUso(authDb, auth.ref, 'mcp');
  const lim = await limitarChamada({ db: authDb, ref: auth.ref, limite: deps.limite || LIMITE_MCP, store: deps.limiteStore || STORE_LIMITE, nowMs: typeof deps.now === 'function' ? deps.now() : Date.now(), prazoMs: deps.limitePrazoMs });
  if (!lim.ok) return { ...rpcError(429, null, E.RATE_LIMITED, 'Muitas chamadas seguidas com este código de acesso. Tente de novo em ' + lim.retryAfterS + ' s.', { code: 'limite_de_taxa' }), headers: { ...JSON_HEADERS, 'retry-after': String(lim.retryAfterS) } };

  let msg = body;
  if (typeof msg === 'string' || Buffer.isBuffer(msg)) {
    try { msg = JSON.parse(String(msg)); } catch { return rpcError(400, null, E.PARSE, 'Corpo fora de JSON.'); }
  }
  if (msg === undefined || msg === null || msg === '') return rpcError(400, null, E.PARSE, 'Corpo vazio.');
  if (Array.isArray(msg)) return rpcError(400, null, E.INVALID_REQUEST, 'Lote (batch) não é aceito: uma mensagem JSON-RPC por requisição.');
  if (typeof msg !== 'object' || msg.jsonrpc !== '2.0') return rpcError(400, null, E.INVALID_REQUEST, 'Mensagem JSON-RPC 2.0 inválida.');
  const isRequest = Object.prototype.hasOwnProperty.call(msg, 'id');
  const id = isRequest ? msg.id : null;
  if (isRequest && !(typeof msg.id === 'string' || (typeof msg.id === 'number' && Number.isFinite(msg.id)))) return rpcError(400, null, E.INVALID_REQUEST, 'id deve ser texto ou número.');
  // resposta do cliente a um pedido do servidor: este servidor não faz pedidos, então só confirma o recebimento
  if (typeof msg.method !== 'string') {
    if (!isRequest || !('result' in msg || 'error' in msg)) return rpcError(400, id, E.INVALID_REQUEST, 'Falta method.');
    return { status: 202, headers: { 'cache-control': 'no-store' }, body: null };
  }
  const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {};

  // Versão do protocolo: cabeçalho, ou o _meta da 2026-07-28; os dois juntos têm de bater.
  const hv = header(headers, 'mcp-protocol-version');
  const mv = params._meta && typeof params._meta === 'object' ? params._meta[META_VERSION] : undefined;
  if (hv !== undefined && !PROTOCOL_VERSIONS.includes(hv)) return rpcError(400, id, E.UNSUPPORTED_VERSION, 'Versão do protocolo não suportada.', { supported: [...PROTOCOL_VERSIONS], requested: hv });
  if (hv !== undefined && mv !== undefined && hv !== mv) return rpcError(400, id, E.HEADER_MISMATCH, 'MCP-Protocol-Version diverge de _meta.');
  const version = hv ?? (typeof mv === 'string' ? mv : undefined);
  if (version !== undefined && !PROTOCOL_VERSIONS.includes(version)) return rpcError(400, id, E.UNSUPPORTED_VERSION, 'Versão do protocolo não suportada.', { supported: [...PROTOCOL_VERSIONS], requested: version });
  const modern = version === MODERN && msg.method !== 'initialize';

  // Cabeçalhos de roteamento (2026-07-28): presentes, têm de bater com o corpo; na era nova são obrigatórios.
  const hMethod = header(headers, 'mcp-method');
  const hName = header(headers, 'mcp-name');
  if (modern && isRequest && hMethod === undefined) return rpcError(400, id, E.HEADER_MISMATCH, 'Falta o cabeçalho Mcp-Method.');
  if (hMethod !== undefined && hMethod !== msg.method) return rpcError(400, id, E.HEADER_MISMATCH, 'Mcp-Method diverge do corpo.');
  if (msg.method === 'tools/call') {
    if (modern && hName === undefined) return rpcError(400, id, E.HEADER_MISMATCH, 'Falta o cabeçalho Mcp-Name.');
    if (hName !== undefined && hName !== params.name) return rpcError(400, id, E.HEADER_MISMATCH, 'Mcp-Name diverge do corpo.');
  }

  // notificação (sem id): aceita e não responde
  if (!isRequest) return { status: 202, headers: { 'cache-control': 'no-store' }, body: null };

  switch (msg.method) {
    case 'initialize': {
      // Era antiga. Se o cliente pedir uma versão que não temos, respondemos a mais nova da era antiga (o cliente decide).
      const pedida = params.protocolVersion;
      return rpcResult(id, {
        protocolVersion: LEGACY.includes(pedida) ? pedida : LEGACY[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS
      });
    }
    case 'server/discover':
      return rpcResult(id, {
        resultType: 'complete',
        supportedVersions: [...PROTOCOL_VERSIONS],
        capabilities: { tools: { listChanged: false } },
        instructions: INSTRUCTIONS,
        ttlMs: 300000,
        cacheScope: 'private',
        _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO }
      });
    case 'ping':
      return rpcResult(id, modern ? { resultType: 'complete' } : {});
    case 'tools/list':
      return rpcResult(id, { resultType: 'complete', tools: TOOLS, ttlMs: 300000, cacheScope: 'private' });
    case 'tools/call': {
      const name = params.name;
      if (!TOOL_NAMES.includes(name)) return rpcError(200, id, E.INVALID_PARAMS, 'Ferramenta desconhecida. Use uma destas: ' + TOOL_NAMES.join(', ') + '.');
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!args || typeof args !== 'object' || Array.isArray(args)) return rpcError(200, id, E.INVALID_PARAMS, 'arguments deve ser um objeto.');
      try {
        return rpcResult(id, await callTool(name, args, { env, deps }));
      } catch {
        // falha inesperada vira resultado com isError (e disclaimer), não erro de transporte: o agente vê e pode tentar de novo
        return rpcResult(id, toolErro({ code: 'erro_interno', message: 'Não foi possível executar a ferramenta agora.' }));
      }
    }
    default:
      // Na 2026-07-28, método desconhecido é 404. Na era antiga, 404 quer dizer "sessão expirada" e faria o cliente
      // reabrir a conexão em laço: lá o erro vai com 200.
      return rpcError(modern ? 404 : 200, id, E.METHOD_NOT_FOUND, 'Método não suportado: ' + msg.method.slice(0, 60) + '.');
  }
}
