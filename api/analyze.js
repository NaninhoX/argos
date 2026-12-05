// Função da Vercel: GET|POST /api/analyze. Só adapta requisição e resposta; a lógica está no handler.
// Com banco (DATABASE_URL), cada chamada vira uma linha em query_log (lib/query-log.js); falha na gravação não muda a resposta.
// O limite de chamadas por IP (GET e POST) e o cache curto de séries vivem aqui: quem usa o handler por dentro (MCP,
// previsões) não passa por eles.
import { defaultSeriesLoader, handleAnalyze, parseAnalyzeInput } from '../lib/handlers/analyze.js';
import { limitarPorIp } from '../lib/acesso.js';
import { comCacheDeSerie } from '../lib/data/series.js';
import { observa } from '../lib/observa.js';
import { bancoDoRegistro, paramsDaConsulta, registrarConsulta } from '../lib/query-log.js';

export const LIMITE_ANALYZE = Object.freeze({ limit: 60, windowMs: 60_000 });

const primeiro = (v) => String(v || '').split(',')[0].trim();

/** Endereço do cliente: x-real-ip, senão o primeiro item de x-forwarded-for, senão o do socket. */
function ipDe(req) {
  const h = req.headers || {};
  return primeiro(h['x-real-ip']) || primeiro(h['x-forwarded-for']) || (req.socket && req.socket.remoteAddress) || '';
}

const excesso = (retryAfterS) => ({
  status: 429,
  headers: { 'retry-after': String(retryAfterS), 'cache-control': 'no-store' },
  body: { error: { code: 'limite_de_chamadas', message: 'Muitas consultas seguidas deste endereço. Tente de novo em ' + retryAfterS + ' s.' } }
});

/**
 * Monta a função com dependências trocáveis: os testes injetam `env`, `db`, o que o handler aceita em `deps` e, para o
 * limite, `rateLimit`, `rateStore`, `limitePrazoMs` e `now`.
 */
export function createHandler({ env = process.env, db, ...deps } = {}) {
  const store = deps.rateStore || new Map();
  const autoLoader = comCacheDeSerie(defaultSeriesLoader(env, db ?? undefined), { now: deps.now });
  return observa('/api/analyze', async function handler(req, res) {
    const t0 = performance.now();
    const method = req.method;
    const query = req.query || {};
    const ip = ipDe(req);
    const banco = db === undefined ? await bancoDoRegistro(env) : db;
    const conta = method === 'GET' || method === 'POST';
    const taxa = conta
      ? await limitarPorIp({ db: banco, chaveHmac: env.ARGOS_IP_HASH_KEY, ip, rota: 'analyze', limite: deps.rateLimit || LIMITE_ANALYZE, store, nowMs: deps.now ? deps.now() : Date.now(), prazoMs: deps.limitePrazoMs })
      : null;
    const out = taxa && !taxa.ok ? excesso(taxa.retryAfterS) : await handleAnalyze({ method, query, body: req.body, deps: { ...deps, autoLoader } });
    // mesmos parâmetros que o handler validou; recusada (405/400), nada do que o cliente mandou é gravado
    const parsed = conta
      ? parseAnalyzeInput(method === 'POST' && req.body && typeof req.body === 'object' ? req.body : query)
      : {};
    await registrarConsulta(banco, {
      route: '/api/analyze',
      params: paramsDaConsulta(parsed.value),
      status: out.status,
      latencyMs: performance.now() - t0,
      cacheHit: out.status === 200 ? out.body.cacheHit : null,
      engineVersion: out.status === 200 ? out.body.engine : null,
      ip,
    });
    for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
    res.status(out.status).json(out.body);
  });
}

export default createHandler();
