// Cinco defeitos de tela da revisão de 05/12/2026 (achados 12, 14, 15, 16 e 17). O front é script clássico do
// navegador: os trechos são recortados do arquivo e executados sem DOM, com o mínimo de dublês.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { handlePrevisoes } from '../lib/handlers/previsoes.js';
import { handleTermometroStatus } from '../lib/handlers/termometro-status.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const LIVE = read('web/js/live.js'), PLAT = read('web/js/platform.js');
const trecho = (src, de, ate) => {
  const ini = src.indexOf(de), fim = src.indexOf(ate, ini);
  assert.ok(ini >= 0 && fim > ini, 'trecho "' + de + '" encontrado');
  return src.slice(ini, fim);
};
const adiada = () => { let ok, falha; const p = new Promise((a, b) => { ok = a; falha = b; }); return { p, ok, falha }; };
const volta = () => new Promise((r) => setImmediate(r));
const PAIR = (s) => s.replace('USDT', '/USDT');
const TF_LABEL = { '1h': '1h', '4h': '4h', '1d': '1D' };

// ---------------------------------------------------------------- 12. troca de série fora de ordem (Ao vivo)
function aoVivo() {
  const pedidos = {}, desenhos = [], paineis = [], caixas = { lvSrc: { classList: { add() {}, remove() {} } }, lvSrcText: { innerHTML: '' } };
  const campos = {};
  const c = {
    state: { sym: 'BTCUSDT', tf: '4h', A: {}, cfg: { mode: 'atr', tgt: 2, stp: 1, hold: 12 } },
    document: { querySelectorAll: () => [], querySelector: () => null },
    $: (id) => caixas[id] || (campos[id] ||= {}),
    entry: () => ({ source: 'live', d: { n: 1, t: [0] } }),
    liveFirst() {}, afterLive() {}, staleOn() {}, staleOff() {}, settle: () => true, drawnSource: () => 'binance',
    refreshLive: async () => false, readCfg() {}, REDUCED: true, setTimeout,
    fmtDate: () => 'data', esc: (x) => String(x), PAIR, TF_LABEL
  };
  c.window = {
    ArgosCarga: { serie: (s, tf) => (c.pendentes.includes(s + ' ' + tf) ? (pedidos[s + ' ' + tf] = adiada()).p : Promise.resolve()) },
    ArgosPaineis: { abrir: (a) => paineis.push(a) }
  };
  c.pendentes = [];
  vm.createContext(c);
  vm.runInContext(trecho(LIVE, '  function renderSource()', '  // ------------------------------------------------------------ pipeline'), c);
  vm.runInContext(trecho(LIVE, '  function setPressed(groupId, v)', '  async function rerun()'), c);
  c.run = async () => { desenhos.push(c.state.sym + ' ' + c.state.tf); c.renderSource(); };
  return { c, pedidos, desenhos, paineis, aviso: () => caixas.lvSrcText.innerHTML };
}

test('12 · ao vivo: a série pedida antes e que chega depois não passa por cima do último clique', async () => {
  const t = aoVivo();
  t.c.pendentes = ['ETHUSDT 1h'];
  const primeiro = t.c.switchTo('ETHUSDT', '1h');
  await t.c.switchTo('BTCUSDT', '1d');
  t.pedidos['ETHUSDT 1h'].ok();
  await primeiro;
  assert.equal(t.c.state.sym + ' ' + t.c.state.tf, 'BTCUSDT 1d');
  assert.deepEqual(t.desenhos, ['BTCUSDT 1d']);
});

test('12 · ao vivo: falha ao carregar a série vira aviso, sem rejeição, e a tela continua na anterior', async () => {
  const t = aoVivo();
  t.c.pendentes = ['ETHUSDT 1h'];
  const p = t.c.openCase('ETHUSDT', '1h', 'HAMMER');
  t.pedidos['ETHUSDT 1h'].falha(new Error('não carregou'));
  await p; // sem a correção, rejeita
  assert.equal(t.c.state.sym + ' ' + t.c.state.tf, 'BTCUSDT 4h');
  assert.match(t.aviso(), /Não foi possível carregar os candles de ETH\/USDT 1h/);
  assert.deepEqual(t.paineis, [], 'o detalhe de outra série não é aberto');
  t.c.renderSource(); // a atualização de 60 s redesenha a linha da fonte: o aviso continua
  assert.match(t.aviso(), /Não foi possível carregar/);
  await t.c.switchTo('BTCUSDT', '1d');
  assert.doesNotMatch(t.aviso(), /Não foi possível carregar/, 'a troca seguinte limpa o aviso');
});

test('12 · ao vivo: falha de um pedido já superado não avisa nada', async () => {
  const t = aoVivo();
  t.c.pendentes = ['ETHUSDT 1h'];
  const primeiro = t.c.switchTo('ETHUSDT', '1h');
  await t.c.switchTo('BTCUSDT', '1d');
  t.pedidos['ETHUSDT 1h'].falha(new Error('não carregou'));
  await primeiro;
  assert.doesNotMatch(t.aviso(), /Não foi possível carregar/);
});

test('12 · ao vivo: clicar ativo e depois tempo gráfico com a série ainda carregando mantém as duas escolhas', async () => {
  const t = aoVivo();
  t.c.pendentes = ['ETHUSDT 4h'];
  const a = t.c.pickAsset('ETHUSDT');
  await t.c.pickTf('1d');
  t.pedidos['ETHUSDT 4h'].ok();
  await a;
  assert.deepEqual(t.desenhos, ['ETHUSDT 1d']);
  assert.match(LIVE, /#lvAsset button'\)[^\n]*pickAsset\(/);
  assert.match(LIVE, /#lvTf button'\)[^\n]*pickTf\(/);
});

// ---------------------------------------------------------------- 12. Calibração
function calibracao() {
  const pedidos = {}, desenhos = [], clique = {}, el = {}, prontas = new Set(['BTCUSDT_4h']), marcado = {};
  const need = (s, tf) => { const k = s + '_' + tf; if (prontas.has(k)) return Promise.resolve(); const d = adiada(); pedidos[k] = d; return d.p.then(() => { prontas.add(k); }); };
  const U = {
    analysisFor: (s, tf) => { if (!prontas.has(s + '_' + tf)) throw new Error('série ausente'); desenhos.push(s + ' ' + tf); return { calib: { n: 0 }, d: { n: 1, t: [0] } }; },
    entry: () => ({ source: 'snapshot', d: { n: 1 } }), cfgText: () => 'saída'
  };
  const api = new Function('$', 'need', 'U', 'bindSeg', 'setPressed', 'ensureSeries', 'later', 'PAIR', 'TF_LABEL', 'fmtInt', 'fmtDay', 'DEF', 'window', 'document',
    trecho(PLAT, '  const C = { sym:', '  window.ArgosPlatform = {') + '\ncInit(); return { C, onTab, cRender };')(
    (id) => (el[id] ||= {}), need, U, (g, cb) => { clique[g] = cb; }, (g, v) => { marcado[g] = v; }, async () => {}, async (fn) => fn(),
    PAIR, TF_LABEL, String, () => 'dia', {}, {}, {}
  );
  return { api, pedidos, desenhos, clique, el, marcado };
}

test('12 · calibração: dois cliques seguidos desenham só a última série, quando ela chega', async () => {
  const t = calibracao();
  t.clique.cAsset('ETHUSDT');
  t.clique.cTf('1d');
  t.pedidos.ETHUSDT_4h.ok();
  await volta(); await volta(); // sem a correção, o primeiro pedido desenha a série que ainda não chegou e lança
  assert.deepEqual(t.desenhos, []);
  t.pedidos.ETHUSDT_1d.ok();
  await volta(); await volta();
  assert.deepEqual(t.desenhos, ['ETHUSDT 1d']);
});

test('12 · calibração: falha ao carregar vira aviso e a escolha volta à série que está na tela', async () => {
  const t = calibracao();
  t.api.cRender();
  t.clique.cAsset('SOLUSDT');
  t.pedidos.SOLUSDT_4h.falha(new Error('não carregou'));
  await volta(); await volta();
  assert.match(t.el.cSrc.textContent, /Não foi possível carregar os candles de SOL\/USDT 4h/);
  assert.match(t.el.cSrc.textContent, /Os números na tela são de: BTC\/USDT 4h/);
  assert.equal(t.api.C.sym, 'BTCUSDT');
  assert.equal(t.marcado.cAsset, 'BTCUSDT');
});

// ---------------------------------------------------------------- 14. fonte dos candles no Sandbox
test('14 · sandbox: candles vindos da base são nomeados como base na linha de dados', async () => {
  const d = { n: 500, t: new Array(500).fill(0) };
  const en = { source: 'live', via: 'base', updatedAt: Date.now(), d };
  const caixa = {};
  const api = new Function('window', '$', 'pressed', 'U', 'E', 'PAIR', 'TF_LABEL', 'fmtInt', 'fmtDay',
    trecho(PLAT, '  // Candles: o snapshot versionado sempre existe', '  const keptNote') + trecho(PLAT, '  function sbDataLine()', '  function sbCount()') +
    '\nreturn { sbDataLine, ensureSeries, sourceName };')(
    { ARGOS_SNAPSHOT: { series: { BTCUSDT_4h: {} } } }, () => caixa, () => null, { entry: () => en }, {}, PAIR, TF_LABEL, String, () => 'dia'
  );
  api.sbDataLine();
  assert.match(caixa.textContent, /base de candles da Stratum/);
  assert.doesNotMatch(caixa.textContent, /Binance Spot ao vivo/);
  assert.equal((await api.ensureSeries('BTCUSDT', '4h')).source, 'database');
  assert.match(trecho(PLAT, '  function sbRender()', '  function sbLog()'), /sourceName\(x\.source\)/);
});

// ---------------------------------------------------------------- 15. falha do servidor não é código errado
async function registrar(status, code) {
  const x = { sym: 'BTCUSDT', tf: '4h', cfg: {}, spec: {} };
  const sbRegister = new Function('SB', 'SB_CAN_REG', 'U', 'window', 'sbRegRender', 'fetch',
    trecho(PLAT, '  async function sbRegister', '  function sbRender') + '\nreturn sbRegister;')(
    { last: x }, true, { getCode: () => 'codigo-de-teste' }, {}, () => {}, async () => ({ status, json: async () => ({ error: { code, message: 'm' } }) })
  );
  await sbRegister();
  return x.regProva;
}

test('15 · registrar com prova: só o 401 pede o código de novo', async () => {
  assert.equal((await registrar(401, 'nao_autorizado')).phase, 'auth');
  for (const code of ['dados_indisponiveis', 'indisponivel', 'not_configured']) {
    const r = await registrar(503, code);
    assert.equal(r.phase, 'err', code);
    assert.doesNotMatch(r.msg, /código/i, code);
  }
  assert.match((await registrar(503, 'banco_ausente')).msg, /banco não configurado/);
});

test('15 · rotas: banco fora ao conferir código de cliente não vira "código não configurado"', async () => {
  const db = { query: async () => { throw new Error('banco fora'); } };
  const env = { VERCEL_ENV: 'production' };
  for (const [nome, r] of [
    ['previsoes', await handlePrevisoes({ body: {}, code: 'arg_cliente', env, deps: { db } })],
    ['termometro-status', await handleTermometroStatus({ code: 'arg_cliente', env, deps: { db } })]
  ]) {
    assert.equal(r.status, 503, nome);
    assert.equal(r.body.error.code, 'indisponivel', nome);
    assert.match(r.body.error.message, /Não foi possível conferir o código de acesso agora/, nome);
    assert.doesNotMatch(r.body.error.message, /configurad/, nome);
  }
});

// ---------------------------------------------------------------- 16. "Copiar Pine" com o código que foi testado
test('16 · sandbox: o código guardado com a evidência é o do começo do teste, não o editado durante a carga', async () => {
  const els = { sbCode: { value: 'regra A' } };
  const $ = (id) => (els[id] ||= { setAttribute() {} });
  const SB = { spec: { type: 'breakout' }, name: 'Rompimento', running: false };
  const sbRun = new Function('SB', '$', 'pressed', 'sbCfgRead', 'loadingHTML', 'setLoading', 'ensureSeries', 'later', 'E', 'Reg', 'PAIR', 'TF_LABEL', 'fmtInt', 'sbRender', 'sbLog', 'sbDataLine', 'emitResult', 'stateHTML',
    trecho(PLAT, '  async function sbRun', '  const adjustHTML') + '\nreturn sbRun;')(
    SB, $, () => 'x', () => ({}), () => '', () => {},
    async () => { els.sbCode.value = 'regra B'; return { d: { n: 1 }, source: 'snapshot' }; },
    async (fn) => fn(), { analyzeSpec: () => ({ setup: { n: 5 }, d: {}, calib: {}, tech: { regime: {} } }) },
    { record: () => ({}) }, PAIR, TF_LABEL, String, () => {}, () => {}, () => {}, () => {}, () => ''
  );
  await sbRun();
  assert.equal(SB.last.code, 'regra A');
});

// ---------------------------------------------------------------- 17. erros do Argos AI
async function erroDaIa(code, parcial) {
  const log = [];
  const samp = async (prompt, opts) => { if (parcial) opts.onText({ text: parcial }); const e = new Error('x'); e.code = code; throw e; };
  const c = {
    state: { samp, A: {}, tab: 'engine', ai: { running: false } }, $: () => ({}), logAi: (t) => log.push(t), renderAiReport() {}, selectTab() {}, buildPrompt: () => '',
    runKey: () => 'k', getCode: () => '', askCode() {}, SERVER_LLM: false, AbortController, console: { warn() {} }
  };
  vm.createContext(c);
  vm.runInContext(trecho(LIVE, '  const AI_NAO_LIBERADO', '  // ------------------------------------ Argos AI via servidor próprio') +
    trecho(LIVE, '  async function runAi()', '  // --------------------------------------------------------- Pine Script'), c);
  await c.runAi();
  return log[log.length - 1];
}

test('17 · argos ai: erro sem texto não fala em texto parcial; com texto na tela, fala', async () => {
  for (const code of ['unavailable', 'timeout', 'internal_error', 'upstream_error', 'codigo_novo']) assert.doesNotMatch(await erroDaIa(code), /parcial/, code);
  for (const code of ['unavailable', 'timeout', 'internal_error']) assert.doesNotMatch(await erroDaIa(code), /conexão/, code);
  assert.match(await erroDaIa('unavailable'), /conferir o código de acesso/);
  assert.match(await erroDaIa('timeout'), /prazo/);
  assert.match(await erroDaIa('internal_error'), /não foi liberado/);
  assert.match(await erroDaIa('upstream_error', 'começo do relatório'), /texto parcial foi mantido/);
});

test('17 · argos ai: todo código de erro do servidor tem mensagem própria na tela', () => {
  const handler = read('lib/handlers/argos-ai.js');
  const codigos = new Set([...handler.matchAll(/(?:fail\(|\[)\d{3}, '([a-z_]+)'/g)].map((m) => m[1]));
  assert.ok(codigos.has('unavailable') && codigos.has('timeout') && codigos.has('internal_error'));
  const mapa = trecho(LIVE, '  const AI_ERR = {', '  // ------------------------------------ Argos AI via servidor próprio');
  for (const c of codigos) assert.match(mapa, new RegExp('\\b' + c + ':'), c);
});
