// Série ao vivo longe do fim do snapshot, no servidor (lib/data/series.js) e no navegador (web/js/live.js): a busca na
// Binance pagina para trás até encostar no snapshot, e a série montada nunca fica mais curta por histórico incompleto.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../engine/index.js';
import { loadSeries, loadSnapshot, snapshotSeries, SERIES_CAP } from '../lib/data/series.js';

const DT = { '1h': 3600, '4h': 14400, '1d': 86400 };
const AGORA = Date.UTC(2026, 11, 20);
const SNAP_1H = snapshotSeries('BTCUSDT', '1h');
const FIM_SNAP = SNAP_1H.t[SNAP_1H.n - 1];

// candle determinístico: o mesmo instante tem sempre os mesmos preços, em qualquer página
const linha = (t) => { const o = 100 + ((t / 3600) % 50); return [t, o, o + 2, o - 2, o + 1, 5]; };
const linhas = (de, ate, dt = 3600) => Array.from({ length: Math.floor((ate - de) / dt) + 1 }, (_, i) => linha(de + i * dt));
const kline = (t, dt) => { const r = linha(t); return [t * 1000, ...r.slice(1).map(String), (t + dt) * 1000 - 1]; };

/** Binance de mentira: respeita interval, limit e endTime; o candle que contém `now` vem junto, ainda aberto. */
function paginaBinance(url, now) {
  const q = new URL(url).searchParams, dt = DT[q.get('interval')], limit = Number(q.get('limit'));
  const fim = Math.min(Number(q.get('endTime') || now), now);
  const ultimo = Math.floor(fim / (dt * 1000)) * dt;
  return Array.from({ length: limit }, (_, i) => kline(ultimo - (limit - 1 - i) * dt, dt));
}
const resposta = (j) => ({ ok: true, status: 200, json: async () => j });
const ERRO = { ok: false, status: 500, json: async () => ({}) };

/** fetch de mentira com registro das chamadas; `falha(url)` derruba o pedido; `pagina(url)` troca a resposta. */
function binance({ now = AGORA, falha, pagina } = {}) {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (falha && falha(url)) return ERRO;
    return resposta(pagina ? pagina(url) : paginaBinance(url, now));
  };
  return { urls, fetchImpl };
}
const eAnterior = (url) => url.includes('endTime='); // da segunda página em diante

function semBuraco(d) {
  for (let i = 1; i < d.n; i++) assert.equal(d.t[i] - d.t[i - 1], d.dt, `intervalo no índice ${i}`);
}

describe('servidor: loadSeries pagina até encostar no snapshot', () => {
  test('1h em 20/12/2026: 5200 candles, sem buraco e sem repetido', async () => {
    const b = binance();
    const r = await loadSeries('BTCUSDT', '1h', { fetchImpl: b.fetchImpl, now: AGORA });
    assert.equal(r.source, 'live');
    assert.equal(r.liveError, undefined);
    assert.equal(r.d.n, 5200);
    assert.equal(r.d.t.length, 5200);
    assert.equal(r.d.t[r.d.n - 1], AGORA / 1000 - 3600);
    semBuraco(r.d);
    assert.equal(b.urls.length, 3);
  });

  test('segunda página falhando: devolve o snapshot inteiro e avisa', async () => {
    const b = binance({ falha: eAnterior });
    const r = await loadSeries('BTCUSDT', '1h', { fetchImpl: b.fetchImpl, now: AGORA });
    assert.equal(r.source, 'snapshot');
    assert.match(r.liveError, /histórico recente .*incompleto/);
    assert.equal(r.d.n, SNAP_1H.n);
    assert.deepEqual(r.d, SNAP_1H);
    assert.equal(b.urls.length, 3, 'primeira página e os dois hosts da segunda');
  });

  test('página anterior vazia: para ali e devolve o snapshot', async () => {
    const b = binance({ pagina: (url) => (eAnterior(url) ? [] : paginaBinance(url, AGORA)) });
    const r = await loadSeries('BTCUSDT', '1h', { fetchImpl: b.fetchImpl, now: AGORA });
    assert.equal(r.source, 'snapshot');
    assert.match(r.liveError, /incompleto/);
    assert.equal(r.d.n, SNAP_1H.n);
    assert.equal(b.urls.length, 2);
  });

  test('página que só repete candles já recebidos: para ali, sem insistir', async () => {
    const b = binance({ pagina: (url) => paginaBinance(url.replace(/&endTime=\d+/, ''), AGORA) });
    const r = await loadSeries('BTCUSDT', '1h', { fetchImpl: b.fetchImpl, now: AGORA });
    assert.equal(r.source, 'snapshot');
    assert.equal(r.d.n, SNAP_1H.n);
    assert.equal(b.urls.length, 2);
  });

  test('teto de 8 páginas: alcança na oitava; além disso devolve o snapshot', async () => {
    const naOitava = (FIM_SNAP + 7901 * 3600) * 1000;
    const a = binance({ now: naOitava });
    const ok = await loadSeries('BTCUSDT', '1h', { fetchImpl: a.fetchImpl, now: naOitava });
    assert.equal(a.urls.length, 8);
    assert.equal(ok.source, 'live');
    assert.equal(ok.d.n, 5200);
    semBuraco(ok.d);

    const longe = (FIM_SNAP + 9001 * 3600) * 1000;
    const b = binance({ now: longe });
    const r = await loadSeries('BTCUSDT', '1h', { fetchImpl: b.fetchImpl, now: longe });
    assert.equal(b.urls.length, 8);
    assert.equal(r.source, 'snapshot');
    assert.match(r.liveError, /incompleto/);
    assert.equal(r.d.n, SNAP_1H.n);
  });

  for (const tf of ['4h', '1d']) {
    test(`${tf}: uma página basta e a série é o snapshot mais os candles novos, no teto`, async () => {
      const b = binance();
      const r = await loadSeries('BTCUSDT', tf, { fetchImpl: b.fetchImpl, now: AGORA });
      const snap = snapshotSeries('BTCUSDT', tf);
      const novos = E.fromBinance(paginaBinance(b.urls[0], AGORA), AGORA);
      assert.equal(b.urls.length, 1);
      assert.equal(r.source, 'live');
      assert.deepEqual(r.d, E.sliceSeries(E.mergeSeries(snap, novos, snap.dt), SERIES_CAP[tf]));
    });
  }
});

// ------------------------------------------------------------------ navegador
const live = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'js', 'live.js'), 'utf8');
function trecho(de, ate) {
  const i = live.indexOf(de), f = live.indexOf(ate, i);
  assert.ok(i > 0 && f > i, `trecho "${de}" encontrado em web/js/live.js`);
  return live.slice(i, f);
}

/** Monta os trechos de dados e da linha de fonte de live.js, com Binance, base, relógio, tela e intervalo de mentira. */
function navegador({ now = AGORA } = {}) {
  const codigo = [
    trecho('const key = (sym, tf)', 'function cfgText('),
    trecho('const HOSTS =', '// ------------------------------------------------------------- gráfico'),
    trecho('function renderSource()', '// ------------------------------------------------------------ pipeline')
  ].join('\n');
  const intervalo = live.split('\n').find((l) => l.includes('state.liveTimer = setInterval('));
  const env = { now, falha: null, base: null, urls: [], runs: 0, tick: null };
  const state = { sym: 'BTCUSDT', tf: '1h', series: {}, A: {}, liveTimer: null };
  const el = { lvSrc: { classes: new Set() }, lvSrcText: { innerHTML: '' } };
  el.lvSrc.classList = { add: (c) => el.lvSrc.classes.add(c), remove: (c) => el.lvSrc.classes.delete(c) };
  const fetch = async (url) => {
    if (url.startsWith('/api/candles')) return env.base ? resposta({ rows: env.base }) : ERRO;
    env.urls.push(url);
    if (env.falha && env.falha(url)) return ERRO;
    return resposta(paginaBinance(url, env.now));
  };
  class Relogio extends Date { static now() { return env.now; } }
  const montar = new Function('E', 'SNAP', 'state', 'fetch', 'location', 'run', '$', 'fmtDate', 'document', 'setInterval', 'Date',
    `${codigo}\nconst armar = () => {\n${intervalo}\n};\nreturn { entry, refreshLive, fromBase, renderSource, armar };`);
  const api = montar(E, loadSnapshot(), state, fetch, { protocol: 'https:' }, () => { env.runs++; }, (id) => el[id],
    (ts) => new Date(ts * 1000).toISOString(), { visibilityState: 'visible' }, (fn) => { env.tick = fn; return 1; }, Relogio);
  const serie = () => state.series.BTCUSDT_1h;
  const linhaFonte = () => { api.renderSource(); return el.lvSrcText.innerHTML; };
  const ciclo = async () => { if (!env.tick) api.armar(); env.tick(); for (let i = 0; i < 50; i++) await new Promise((ok) => setImmediate(ok)); };
  return { ...api, env, state, el, serie, linhaFonte, ciclo };
}

/** Série da Binance já na tela: 5200 candles fechados até `agora`. */
function aoVivo(now = AGORA) {
  const d = E.sliceSeries(E.mergeSeries(SNAP_1H, linhas(FIM_SNAP + 3600, now / 1000 - 3600), 3600), 5200);
  return { d, source: 'live', updatedAt: now };
}
const ULTIMO = AGORA / 1000 - 3600;

describe('navegador: refreshLive pagina até encostar no snapshot', () => {
  test('1h em 20/12/2026: 5200 candles, sem buraco e sem aviso', async () => {
    const n = navegador();
    assert.equal(await n.refreshLive('BTCUSDT', '1h'), true);
    assert.equal(n.serie().source, 'live');
    assert.equal(n.serie().d.n, 5200);
    assert.equal(n.serie().d.t[5199], ULTIMO);
    semBuraco(n.serie().d);
    assert.equal(n.serie().liveError, undefined);
    assert.equal(n.env.urls.length, 3);
    assert.doesNotMatch(n.linhaFonte(), /última atualização/);
  });

  test('segunda página falhando e base sem resposta: mantém a série ao vivo anterior e diz isso', async () => {
    const n = navegador({ now: AGORA + 3600_000 });
    const antes = aoVivo();
    n.state.series.BTCUSDT_1h = antes;
    n.env.falha = eAnterior;
    assert.equal(await n.refreshLive('BTCUSDT', '1h'), false);
    assert.equal(n.serie().d, antes.d);
    assert.equal(n.serie().d.n, 5200);
    assert.equal(n.serie().updatedAt, AGORA, 'a série mantida não passa por recém-atualizada');
    assert.ok(n.serie().liveError);
    assert.match(n.linhaFonte(), /última atualização incompleta; mantida a série anterior/);
  });

  test('segunda página falhando sem série ao vivo anterior: fica o snapshot, com aviso', async () => {
    const n = navegador();
    n.env.falha = eAnterior;
    assert.equal(await n.refreshLive('BTCUSDT', '1h'), false);
    assert.equal(n.serie().source, 'snapshot');
    assert.equal(n.serie().d.n, SNAP_1H.n);
    assert.match(n.linhaFonte(), /snapshot até .*última atualização incompleta; mostrando o snapshot/);
  });

  test('segunda página falhando e base respondendo: usa a base e diz isso', async () => {
    const n = navegador();
    n.env.falha = eAnterior;
    n.env.base = linhas(FIM_SNAP + 3600, ULTIMO);
    assert.equal(await n.refreshLive('BTCUSDT', '1h'), true);
    assert.equal(n.serie().via, 'base');
    assert.equal(n.serie().d.n, SNAP_1H.n + n.env.base.length);
    semBuraco(n.serie().d);
    assert.match(n.linhaFonte(), /Base de candles.*última atualização incompleta; mostrando a base de candles/);
  });

  test('teto de 8 páginas', async () => {
    const longe = (FIM_SNAP + 9001 * 3600) * 1000;
    const n = navegador({ now: longe });
    await n.refreshLive('BTCUSDT', '1h');
    assert.equal(n.env.urls.length, 8);
    assert.equal(n.serie().source, 'snapshot');
    assert.equal(n.serie().d.n, SNAP_1H.n);
  });

  test('Binance fora e base sem resposta: mantém a série anterior e diz que a atualização falhou', async () => {
    const n = navegador();
    const antes = aoVivo();
    n.state.series.BTCUSDT_1h = antes;
    n.env.falha = () => true;
    await n.refreshLive('BTCUSDT', '1h');
    assert.equal(n.serie().d, antes.d);
    assert.match(n.linhaFonte(), /última atualização falhou; mantida a série anterior/);
    assert.equal(n.el.lvSrc.classes.has('live'), false, 'sem o ponto de ao vivo quando a atualização não veio');
  });

  test('4h e 1d: uma página basta', async () => {
    for (const tf of ['4h', '1d']) {
      const n = navegador();
      await n.refreshLive('BTCUSDT', tf);
      const snap = snapshotSeries('BTCUSDT', tf);
      const novos = E.fromBinance(paginaBinance(n.env.urls[0], AGORA), AGORA);
      assert.equal(n.env.urls.length, 1, tf);
      assert.deepEqual(n.state.series[`BTCUSDT_${tf}`].d, E.sliceSeries(E.mergeSeries(snap, novos, snap.dt), SERIES_CAP[tf]), tf);
    }
  });
});

describe('navegador: a base não troca uma série ao vivo por outra pior', () => {
  const comBase = async (rows) => {
    const n = navegador();
    const antes = aoVivo();
    n.state.series.BTCUSDT_1h = antes;
    n.env.base = rows;
    const mudou = await n.fromBase('BTCUSDT', '1h');
    return { n, antes, mudou };
  };

  test('base com cerca de 7000 candles e último candle mais antigo: fica a atual', async () => {
    const { n, antes, mudou } = await comBase(linhas(FIM_SNAP + 3600, ULTIMO - 3600));
    assert.ok(SNAP_1H.n + n.env.base.length > 7000);
    assert.equal(mudou, false);
    assert.equal(n.serie(), antes);
  });

  test('base menor sem candle mais novo: fica a atual', async () => {
    const { n, antes, mudou } = await comBase(linhas(ULTIMO - 2 * 3600, ULTIMO));
    assert.ok(SNAP_1H.n + n.env.base.length < antes.d.n);
    assert.equal(mudou, false);
    assert.equal(n.serie(), antes);
  });

  test('base com cerca de 7000 candles e o mesmo último candle: entra a base', async () => {
    const { n, mudou } = await comBase(linhas(FIM_SNAP + 3600, ULTIMO));
    assert.equal(mudou, true);
    assert.equal(n.serie().via, 'base');
    assert.ok(n.serie().d.n > 7000);
  });

  test('base com candle mais novo: entra a base', async () => {
    const { n, mudou } = await comBase(linhas(FIM_SNAP + 3600, ULTIMO + 3600));
    assert.equal(mudou, true);
    assert.equal(n.serie().via, 'base');
    assert.equal(n.serie().d.t[n.serie().d.n - 1], ULTIMO + 3600);
  });

  test('Binance fora e base atrasada: fica a série ao vivo, com aviso', async () => {
    const n = navegador();
    const antes = aoVivo();
    n.state.series.BTCUSDT_1h = antes;
    n.env.falha = () => true;
    n.env.base = linhas(FIM_SNAP + 3600, ULTIMO - 5 * 3600);
    assert.equal(await n.refreshLive('BTCUSDT', '1h'), false);
    assert.equal(n.serie().d, antes.d);
    assert.match(n.linhaFonte(), /mantida a série anterior/);
  });
});

describe('navegador: a linha de fonte acompanha o intervalo de 60 s', () => {
  test('o aviso aparece e some mesmo sem candle novo, sem redesenhar a análise', async () => {
    const n = navegador();
    n.state.series.BTCUSDT_1h = aoVivo();
    n.env.falha = () => true;
    await n.ciclo();
    assert.match(n.el.lvSrcText.innerHTML, /última atualização falhou; mantida a série anterior/);
    assert.equal(n.env.runs, 0);

    n.env.falha = null;
    await n.ciclo();
    assert.match(n.el.lvSrcText.innerHTML, /<b>Ao vivo<\/b>/);
    assert.doesNotMatch(n.el.lvSrcText.innerHTML, /última atualização/);
    assert.equal(n.el.lvSrc.classes.has('live'), true);
    assert.equal(n.env.runs, 0);
  });

  test('candle novo redesenha a análise', async () => {
    const n = navegador();
    n.state.series.BTCUSDT_1h = aoVivo();
    n.env.now = AGORA + 3600_000;
    await n.ciclo();
    assert.equal(n.env.runs, 1);
    assert.equal(n.serie().d.n, 5200);
  });

  test('volta da base para a Binance redesenha a análise, mesmo com o mesmo último candle', async () => {
    const n = navegador();
    n.env.falha = () => true;
    n.env.base = linhas(FIM_SNAP + 3600, ULTIMO);
    await n.refreshLive('BTCUSDT', '1h');
    assert.equal(n.serie().via, 'base');
    n.env.falha = null;
    assert.equal(await n.refreshLive('BTCUSDT', '1h'), true);
    assert.equal(n.serie().via, undefined);
    assert.equal(n.serie().d.n, 5200);
  });
});

test('Laboratório e Query: série no snapshot por histórico incompleto diz o motivo certo', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../web/js/platform.js', import.meta.url), 'utf8');
  const ini = src.indexOf('async function ensureSeries'), fim = src.indexOf('const seriesLine =');
  assert.ok(ini > 0 && fim > ini);
  const motivo = async (en) => {
    const U = { entry: () => en, refreshLive: async () => false };
    const ensureSeries = new Function('need', 'U', src.slice(ini, fim) + '\nreturn ensureSeries;')(async () => {}, U);
    return ensureSeries('BTCUSDT', '1h');
  };
  const falha = async (en) => (await motivo(en)).fallback;
  assert.equal(await falha({ d: {}, source: 'snapshot', liveError: 'x', liveIncomplete: true }), 'o histórico recente da Binance veio incompleto');
  assert.equal(await falha({ d: {}, source: 'snapshot', liveError: 'x', liveIncomplete: false }), 'a Binance não respondeu');
  assert.equal(await falha({ d: {}, source: 'snapshot' }), 'sem resposta da Binance');
  // ao vivo anterior mantido: não é snapshot, e o aviso é outro
  assert.equal((await motivo({ d: {}, source: 'live', liveError: 'x', liveIncomplete: true })).kept, 'veio incompleta');
  assert.equal((await motivo({ d: {}, source: 'live', liveError: 'x', liveIncomplete: false })).kept, 'falhou');
  assert.equal((await motivo({ d: {}, source: 'live' })).kept, '');
  assert.equal((await motivo({ d: {}, source: 'live', via: 'base', liveError: 'x' })).kept, '');
  assert.equal((await motivo({ d: {}, source: 'snapshot', liveError: 'x' })).kept, '');
  // o aviso chega às duas telas
  assert.ok(src.includes('+ keptNote(x) +'));
  assert.ok(src.includes('+ keptNote(local) +'));
  assert.equal(src.split('kept: ser.kept').length - 1, 3);
});

test('Laboratório: o resultado nomeia a fonte certa, também quando os candles vêm da base', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../web/js/platform.js', import.meta.url), 'utf8');
  const linha = src.split(/\r?\n/).find((l) => l.includes('const sourceName ='));
  assert.ok(linha);
  const sourceName = new Function(linha + ';return sourceName;')();
  assert.equal(sourceName('live'), 'Binance Spot ao vivo');
  assert.equal(sourceName('database'), 'base de candles da Stratum (Binance Spot)');
  assert.equal(sourceName('snapshot'), 'snapshot versionado');
  assert.ok(src.includes('+ sourceName(x.source) +'));
});
