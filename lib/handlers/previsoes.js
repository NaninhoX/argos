// POST /api/previsoes — registra uma previsão com hash canônico. Contrato: docs/api-proof.md, seções 1 e 2.
// O cliente envia só a pergunta (ativo, tempo gráfico, regra de saída, setup). O servidor roda o motor
// (handleAnalyze) e monta o registro apenas com a saída do motor: número vindo do corpo nunca entra.
// Handler puro: recebe corpo, código de acesso e ambiente; devolve { status, headers, body }.

import { canonicalize } from '../canonical.js';
import { DISCLAIMER_PADRAO } from '../compliance.js';
import { resolveDb } from '../db.js';
import { autorizar, registrarUso, consumirLimite, takeToken } from '../acesso.js';
import { sliceSeries } from '../../engine/index.js';
import { buildPrevisao, anchorPending, clockMs } from '../previsao.js';
import { findDuplicatePrevisao, getPrevisaoById, insertPrevisao } from '../repo/previsoes.js';
import { defaultSeriesLoader, handleAnalyze, parseAnalyzeInput } from './analyze.js';
import { describeAnchor } from './proof.js';
import { registroDeErro } from '../observa.js';
import { FAMILIA_REGRA, SETUP_ID_REGRA, parseSpec, resumoDeRegra } from '../regra-laboratorio.js';

const NO_STORE = { 'cache-control': 'no-store' };
const failure = (status, code, message, headers = {}) => ({ status, headers: { ...NO_STORE, ...headers }, body: { error: { code, message } } });
const bad = (message) => failure(400, 'requisicao_invalida', message);

/** Gravações por código de acesso por minuto. Cada pergunta nova vira linha permanente na cadeia pública: um código vazado não pode encher o registro. */
export const LIMITE_PREVISOES = Object.freeze({ limit: 10, windowMs: 60_000 });
const STORE_LIMITE = new Map();

/** Limite por código (acessoRef, nunca o IP). No banco quando há banco; se ele falhar ou passar do prazo, conta na memória da instância. */
async function limitarGravacao({ db, ref, limite, store, nowMs, prazoMs }) {
  if (ref === 'aberto') return { ok: true, retryAfterS: 1 }; // desenvolvimento, sem código configurado (mesma regra de limitarPorDia)
  if (db) {
    const r = await consumirLimite(db, 'previsoes:' + ref, limite, nowMs, prazoMs ? { prazoMs } : undefined);
    if (!r.indisponivel) return { ok: r.ok, retryAfterS: r.retryAfterS };
  }
  return takeToken(store, 'previsoes:' + ref, limite, nowMs);
}


/**
 * @param {object} req
 * @param {string} [req.method]
 * @param {unknown} [req.body] corpo JSON (objeto ou texto): { symbol, tf, cfg?, windowDays?, setupId, live? }
 *   ou, para a regra do usuário (Laboratório): { tipo: 'regra', spec, symbol, tf, cfg?, windowDays?, live? }
 * @param {string | string[]} [req.code] cabeçalho x-argos-code; só é exigido se env.ARGOS_ACCESS_CODE existir
 * @param {Record<string, string | undefined>} [req.env]
 * @param {object} [req.deps]
 * @param {import('../db.js').Db} [req.deps.db] padrão: resolveDb(env), que exige DATABASE_URL
 * @param {(() => number) | number} [req.deps.now] relógio em ms
 * @param {Function} [req.deps.loadSeries] fonte de candles (mesma assinatura de lib/data/series.js)
 * @param {{ limit: number, windowMs: number }} [req.deps.limite] gravações por código por janela (padrão LIMITE_PREVISOES)
 * @param {Map} [req.deps.limiteStore] memória do limite quando o banco não responde
 * @param {number} [req.deps.limitePrazoMs] prazo da consulta do limite ao banco (padrão PRAZO_LIMITE_MS, lib/acesso.js)
 */
export async function handlePrevisoes({ method = 'POST', body, code, env = process.env, deps = {} } = {}) {
  if (method !== 'POST') return failure(405, 'metodo_nao_permitido', 'use POST', { allow: 'POST' });
  // Falha fechado: em produção, sem código de acesso válido (geral ou de cliente, lib/acesso.js), nada é gravado
  // (o registro é permanente e append-only).
  const authDb = deps.db || (env.DATABASE_URL ? await resolveDb(env).catch(() => null) : null);
  const auth = await autorizar({ code, env, db: authDb });
  // Banco fora ou lento ao conferir código de cliente: falha fechada, mas a mensagem não pode dizer que falta configuração.
  if (!auth.ok && auth.status === 503 && auth.code === 'indisponivel') return failure(503, 'indisponivel', 'Não foi possível conferir o código de acesso agora. Nada foi registrado. Tente de novo em instantes.');
  if (!auth.ok && auth.status === 503) return failure(503, 'not_configured', 'O servidor não tem o código de acesso configurado.');
  if (!auth.ok) return failure(401, 'nao_autorizado', 'Código de acesso ausente ou incorreto.');
  await registrarUso(authDb, auth.ref, 'previsoes');
  // Só o POST grava (o GET já saiu acima com 405). Limite por código, antes de ler o corpo e de rodar o motor.
  const lim = await limitarGravacao({ db: authDb, ref: auth.ref, limite: deps.limite || LIMITE_PREVISOES, store: deps.limiteStore || STORE_LIMITE, nowMs: clockMs(deps.now), prazoMs: deps.limitePrazoMs });
  if (!lim.ok) return failure(429, 'limite_de_taxa', 'Muitos registros seguidos com este código de acesso. Nada foi registrado. Tente de novo em ' + lim.retryAfterS + ' s.', { 'retry-after': String(lim.retryAfterS) });

  let input = body;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = undefined; } }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return bad('o corpo deve ser um objeto JSON');
  const parsed = parseAnalyzeInput(input);
  if (parsed.error) return bad(parsed.error);
  const { symbol, timeframe, cfg, windowDays, live } = parsed.value;
  const tipo = input.tipo;
  if (tipo !== undefined && tipo !== 'regra') return bad("tipo, se informado, deve ser 'regra'");
  let spec = null;
  if (tipo === 'regra') {
    const ps = parseSpec(input.spec);
    if (ps.error) return bad(ps.error);
    spec = ps.value;
  }
  const setupId = input.setupId;
  if (tipo !== 'regra' && (typeof setupId !== 'string' || !setupId)) return bad('setupId é obrigatório');

  if (!deps.db && !env.DATABASE_URL) return failure(503, 'banco_ausente', 'DATABASE_URL não configurada.');

  try {
    const db = deps.db || (await resolveDb(env));
    if (tipo === 'regra') return await registrarRegra({ db, input, parsed, spec, deps, env });
    // Só os campos validados seguem para a análise; o resto do corpo do cliente é descartado aqui.
    const analysis = await handleAnalyze({
      method: 'POST',
      body: { symbol, tf: timeframe, cfg, windowDays, live },
      deps: { loadSeries: deps.loadSeries || defaultSeriesLoader(env, db), now: () => clockMs(deps.now) }
    });
    if (analysis.status !== 200) return { status: analysis.status, headers: NO_STORE, body: analysis.body };
    const summary = analysis.body;
    if (!summary.setups.some((s) => s.id === setupId)) {
      return bad(`setupId inexistente: ${setupId}. Disponíveis: ${summary.setups.map((s) => s.id).join(', ')}`);
    }

    const built = buildPrevisao({ summary, setupId, origin: 'demo', originRef: null, emittedAt: clockMs(deps.now) });
    return await gravar(db, built, summary.resultHash, deps);
  } catch (e) {
    console.error(JSON.stringify(registroDeErro({ rota: '/api/previsoes', erro: e, env })));
    return failure(500, 'erro_interno', 'Não foi possível concluir o registro agora. Tente de novo em instantes.');
  }
}

/**
 * Mesma pergunta sobre os mesmos dados não gera registro novo (seção 2). A checagem é repetida sob trava,
 * dentro da transação, para que duas chamadas simultâneas não registrem a mesma pergunta duas vezes.
 */
async function gravar(db, built, resultHash, deps) {
  let row = await findDuplicatePrevisao(db, built.row);
  let inserted = false;
  if (!row) {
    const lockKey = ['previsao', built.row.origin, built.row.setup_id, built.row.symbol, built.row.timeframe, built.row.data_cut, canonicalize(built.row.params), resultHash].join('|');
    const res = await db.transaction(async (tx) => {
      await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
      const dup = await findDuplicatePrevisao(tx, built.row);
      if (dup) return { row: dup, inserted: false };
      const ins = await insertPrevisao(tx, built.row);
      return { row: await getPrevisaoById(tx, ins.id), inserted: ins.inserted };
    });
    row = res.row;
    inserted = res.inserted;
  }

  // Recém-registrada: o dia dela ainda não pode estar fechado. Já existente: o dia pode ter sido ancorado.
  const pending = inserted ? anchorPending(row.emitted_at) : (await describeAnchor(db, row)).anchorPending;
  return {
    status: inserted ? 201 : 200,
    headers: NO_STORE,
    body: {
      id: row.id,
      hash: row.hash,
      inserted,
      emittedAt: new Date(row.emitted_at).toISOString(),
      canonical: canonicalize(row.payload),
      verifyUrl: `/verificar.html?id=${row.id}`,
      anchorPending: pending,
      disclaimer: DISCLAIMER_PADRAO
    }
  };
}

/**
 * Regra do usuário (tipo 'regra'): o servidor valida o spec, carrega a série e roda analyzeSpec. Origem 'laboratorio',
 * setup 'CUSTOM'; o spec normalizado entra em input e em params (duplicata = mesma regra, mesmo corte, mesmos dados).
 */
async function registrarRegra({ db, input, parsed, spec, deps, env }) {
  const { symbol, timeframe, cfg, windowDays, live } = parsed.value;
  const now = clockMs(deps.now);
  let series;
  try {
    series = await (deps.loadSeries || defaultSeriesLoader(env, db))(symbol, timeframe, { live, now });
  } catch {
    return failure(503, 'dados_indisponiveis', 'Não foi possível carregar os candles. Nenhum resultado foi calculado.');
  }
  let d = series.d;
  if (windowDays) d = sliceSeries(d, Math.round((windowDays * 86400) / d.dt) + 200); // mesma janela de /api/analyze
  const summary = resumoDeRegra({ d, spec, symbol, timeframe, cfg, windowDays });
  const built = buildPrevisao({ summary, setupId: SETUP_ID_REGRA, origin: 'laboratorio', originRef: null, emittedAt: now, familia: FAMILIA_REGRA });
  return gravar(db, built, summary.resultHash, deps);
}
