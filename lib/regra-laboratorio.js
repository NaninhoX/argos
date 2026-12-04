// Regra do próprio usuário (Laboratório) registrada no servidor: valida o spec contra SPEC_TYPES do motor e monta o resumo
// que buildPrevisao (lib/previsao.js) aceita, com origem 'laboratorio'. Contrato: docs/api-proof.md, seção 2.1.
// Nada do resultado vem do cliente: o servidor roda analyzeSpec sobre a série que ele mesmo carrega.
import { REGIMES, SPEC_TYPES, VERSION, analyzeSpec, regimeStats, withNet } from '../engine/index.js';
import { canonicalize, sha256Hex } from './canonical.js';
import { seriesHash } from './analysis-summary.js';

export const SETUP_ID_REGRA = 'CUSTOM';

/** Família declarada no registro: a regra entra sozinha; o servidor não conhece os testes anteriores da sessão no navegador. */
export const FAMILIA_REGRA = Object.freeze({
  tamanho: 1,
  nota: 'Esta regra foi testada isolada. Testes anteriores da sessão no navegador não entram nesta correção.'
});

const isInt = (x, lo, hi) => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi;
const isNum = (x, lo, hi) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
const isKind = (x) => x === 'sma' || x === 'ema';

// Campos aceitos por tipo, com o teste de cada um. O conjunto de tipos sai de SPEC_TYPES (o motor); aqui só os limites.
const CAMPOS = {
  rsi_cross_up: { len: (x) => isInt(x, 2, 500), level: (x) => isNum(x, 0, 100) },
  rsi_below: { len: (x) => isInt(x, 2, 500), level: (x) => isNum(x, 0, 100) },
  macd_cross_up: { fast: (x) => isInt(x, 1, 500), slow: (x) => isInt(x, 2, 500), signal: (x) => isInt(x, 1, 500) },
  ma_cross_up: { kind: isKind, fast: (x) => isInt(x, 1, 500), slow: (x) => isInt(x, 2, 500) },
  price_cross_ma_up: { kind: isKind, len: (x) => isInt(x, 2, 500) },
  bb_lower: { len: (x) => isInt(x, 2, 500), mult: (x) => isNum(x, 0.1, 10) },
  breakout: { len: (x) => isInt(x, 2, 500) }
};

/**
 * Valida e normaliza o spec. Recusa tipo desconhecido, campo faltando, campo estranho e número fora do limite.
 * @param {unknown} raw
 * @returns {{ value: object } | { error: string }}
 */
export function parseSpec(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'spec deve ser um objeto' };
  const type = raw.type;
  if (typeof type !== 'string' || !Object.hasOwn(SPEC_TYPES, type) || !Object.hasOwn(CAMPOS, type)) {
    return { error: `spec.type deve ser um de: ${Object.keys(SPEC_TYPES).join(', ')}` };
  }
  const regras = CAMPOS[type];
  const extra = Object.keys(raw).filter((k) => k !== 'type' && !Object.hasOwn(regras, k));
  if (extra.length) return { error: `spec com campo não aceito: ${extra.join(', ')}` };
  const value = { type };
  for (const [k, ok] of Object.entries(regras)) {
    if (!ok(raw[k])) return { error: `spec.${k} ausente ou fora do limite para ${type}` };
    value[k] = raw[k];
  }
  if ((type === 'ma_cross_up' || type === 'macd_cross_up') && !(value.fast < value.slow)) return { error: 'spec.fast deve ser menor que spec.slow' };
  return { value };
}

const iso = (unixSec) => (Number.isFinite(unixSec) ? new Date(unixSec * 1000).toISOString() : null);

function setupSummary(s, d) {
  const { triggers, wf, ...rest } = s;
  const walk = wf && wf.available
    ? { ...wf, walks: wf.walks.map(({ from, to, ...w }) => ({ ...w, fromTime: iso(d.t[from]), toTime: iso(d.t[to]) })) }
    : wf;
  return { ...rest, wf: walk, lastTriggerTime: s.lastTrigger >= 0 ? iso(d.t[s.lastTrigger]) : null };
}

/**
 * Roda a regra sobre a série e devolve o resumo no formato que buildPrevisao lê (input, data, regime, base, setups, resultHash).
 * `input.spec` entra no registro e no resultHash: duas regras diferentes nunca compartilham resultado.
 * @param {{ d: object, spec: object, symbol: string, timeframe: string, cfg: object, windowDays: number|null }} args
 */
export function resumoDeRegra({ d, spec, symbol, timeframe, cfg, windowDays }) {
  const A = withNet(analyzeSpec(d, { ...cfg }, spec, { sym: symbol, tf: timeframe, win: windowDays }));
  const cur = regimeStats(A.reg).current;
  const { regime: regimeNow } = A.tech;
  const core = {
    engine: VERSION,
    input: { symbol, timeframe, cfg: A.cfg, windowDays: windowDays ?? null, spec },
    data: { candles: d.n, from: iso(d.t[0]), to: iso(d.t[d.n - 1]), warmupCandles: A.warm, hash: seriesHash(d) },
    regime: { current: { ...regimeNow, label: (REGIMES[regimeNow.regime] || REGIMES.UNKNOWN).label, since: cur ? iso(d.t[cur.start]) : null, bars: cur ? cur.end - cur.start + 1 : null } },
    base: { rate: A.base.rate, n: A.base.n },
    setups: [setupSummary(A.setup, d)]
  };
  const clean = JSON.parse(canonicalize(core, { nonFinite: 'null' }));
  const resultHash = sha256Hex(canonicalize(clean));
  return { ...clean, resultHash };
}
