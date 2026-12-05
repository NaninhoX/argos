// Fonte de séries para o motor. Hoje: snapshot versionado + candles recentes da Binance, com a mesma
// regra de junção da demo v1.1 (refreshLive). Quando a base de candles existir, este módulo passa a ler do banco
// e a Binance vira reserva. O motor nunca sabe de onde o dado veio.
import fs from 'node:fs';
import { decodeSnapshot, fromBinance, mergeSeries, sliceSeries } from '../../engine/index.js';
import { fetchKlines } from './binance.js';
import { readCandles } from '../repo/candles.js';

export const SYMBOLS = Object.freeze(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
export const TIMEFRAMES = Object.freeze(['1h', '4h', '1d']);
/** Tamanho máximo da série por tempo gráfico, igual ao da demo. */
export const SERIES_CAP = Object.freeze({ '1h': 5200, '4h': 26000, '1d': 4200 });

const SNAPSHOT_FILE = new URL('../../data/snapshot-v1.1.json', import.meta.url);
let snapshot;

export function loadSnapshot() {
  if (!snapshot) snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
  return snapshot;
}

/** Série do snapshot, já no formato do motor. */
export function snapshotSeries(symbol, timeframe) {
  const s = loadSnapshot().series[`${symbol}_${timeframe}`];
  if (!s) throw new RangeError(`série não disponível: ${symbol} ${timeframe}`);
  return decodeSnapshot(s);
}

/**
 * Série lida da base de candles (fonte única quando o banco existe). Usa todo o histórico gravado:
 * para 1h isso é jan/2022 em diante, a mesma janela do estudo de referência, e não os 5.000 candles do snapshot.
 * @param {import('../db.js').Queryable} db
 */
export async function loadSeriesFromDb(db, symbol, timeframe) {
  const d = await readCandles(db, { symbol, timeframe });
  if (!d.n) throw new Error(`sem candles no banco para ${symbol} ${timeframe}`);
  return { d, source: 'database' };
}

/** Teto de páginas de 1000 candles por busca ao vivo, contando a primeira. */
const MAX_LIVE_PAGES = 8;

/**
 * Série para análise sem banco: snapshot + candles fechados mais recentes, buscados de trás para frente até encostar
 * no fim do snapshot (até 8 páginas de 1000). Se a rede falhar ou o histórico recente vier incompleto, devolve o
 * snapshot e diz isso em `source` e `liveError`; nunca devolve série mais curta nem dado inventado.
 * @param {string} symbol
 * @param {string} timeframe
 * @param {{ live?: boolean, now?: number, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<{ d: object, source: 'live' | 'snapshot', liveError?: string }>}
 */
export async function loadSeries(symbol, timeframe, opts = {}) {
  const { live = true, now = Date.now(), fetchImpl } = opts;
  const snapD = snapshotSeries(symbol, timeframe);
  if (!live) return { d: snapD, source: 'snapshot' };
  try {
    let rows = fromBinance(await fetchKlines(symbol, timeframe, { limit: 1000, fetchImpl }), now);
    if (!rows.length) return { d: snapD, source: 'snapshot', liveError: 'nenhum candle fechado recebido' };
    const dt = snapD.dt, snapEnd = snapD.t[snapD.n - 1];
    for (let pages = 1; pages < MAX_LIVE_PAGES && rows[0][0] > snapEnd + dt; pages++) {
      let older;
      try {
        older = fromBinance(await fetchKlines(symbol, timeframe, { limit: 1000, endTime: rows[0][0] * 1000 - 1, fetchImpl }), now);
      } catch { break; }
      older = older.filter((r) => r[0] < rows[0][0]); // só o que ainda não veio
      if (!older.length) break;
      rows = older.concat(rows);
    }
    if (rows[0][0] > snapEnd + dt) return { d: snapD, source: 'snapshot', liveError: 'histórico recente veio incompleto: os candles recebidos não alcançam o fim do snapshot' };
    return { d: sliceSeries(mergeSeries(snapD, rows, dt), SERIES_CAP[timeframe]), source: 'live' };
  } catch (e) {
    return { d: snapD, source: 'snapshot', liveError: String((e && e.message) || e) };
  }
}

/**
 * Envolve um carregador de séries com um cache curto na instância, por símbolo, tempo gráfico e `live`: dentro do prazo,
 * consultas que mudam só a regra de saída reutilizam os mesmos candles. Guarda a promessa, então chamadas simultâneas
 * dividem uma carga só. Carga rejeitada ou com aviso de fonte (`dbError`, `liveError`) não fica guardada. A série é
 * compartilhada entre chamadas e sai congelada.
 * @param {(symbol: string, timeframe: string, opts?: object) => Promise<{ d: object, source: string, liveError?: string, dbError?: string }>} loader
 * @param {{ ttlMs?: number, now?: () => number }} [opcoes] `now` é o relógio do prazo do cache
 */
export function comCacheDeSerie(loader, { ttlMs = 60000, now = Date.now } = {}) {
  const guardadas = new Map(); // chave -> { ate, promessa }; no máximo uma por símbolo, tempo gráfico e live
  return (symbol, timeframe, opts = {}) => {
    const chave = [symbol, timeframe, opts.live !== false].join('|');
    const t = now();
    const atual = guardadas.get(chave);
    if (atual && t < atual.ate) return atual.promessa;
    const entrada = { ate: t + ttlMs };
    const descartar = () => { if (guardadas.get(chave) === entrada) guardadas.delete(chave); };
    guardadas.set(chave, entrada);
    entrada.promessa = (async () => loader(symbol, timeframe, opts))().then(
      (r) => {
        if (r.dbError || r.liveError) descartar();
        for (const v of Object.values(r.d)) if (Array.isArray(v)) Object.freeze(v);
        Object.freeze(r.d);
        return r;
      },
      (e) => { descartar(); throw e; }
    );
    return entrada.promessa;
  };
}
