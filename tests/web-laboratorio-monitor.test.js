// Sprint da reinvenção: Laboratório como porta de entrada (item 63) e Monitor das 9 séries (item 64).
// O Laboratório monta Pine que o leitor aceita sem recusa; o Monitor só pede dados depois de o servidor conferir o código
// e não calcula nada; o botão Plataforma abre o Laboratório.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';
import { browserPineReaderSource } from '../tools/build-web.mjs';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const read = (...p) => readFileSync(join(WEB, ...p), 'utf8');

function carregar() {
  const c = {};
  c.window = c; c.globalThis = c;
  vm.createContext(c);
  vm.runInContext(browserPineReaderSource(), c); // o mesmo texto que o build grava em web/js/pine-reader.js, sem depender de o build ter rodado antes
  vm.runInContext(read('js', 'laboratorio.js'), c);
  return { L: c.ArgosLaboratorio, P: c.ArgosPineReader };
}

test('laboratório: cada regra montada sem código é lida sem recusa e dá a regra esperada', () => {
  const { L, P } = carregar();
  const esperado = {
    rsi_up: 'rsi_cross_up', rsi_down: 'rsi_below', macd: 'macd_cross_up', ema_cross: 'ma_cross_up', sma_cross: 'ma_cross_up',
    preco_media: 'price_cross_ma_up', bollinger: 'bb_lower', rompimento: 'breakout'
  };
  assert.equal(L.TIPOS.length, Object.keys(esperado).length);
  for (const t of L.TIPOS) {
    const r = P.readPine(L.pine(t.id, {}));
    assert.ok(r.spec, t.id + ' recusado');
    assert.equal(r.spec.type, esperado[t.id], t.id);
  }
  const r = P.readPine(L.pine('ema_cross', { rapida: 12, lenta: 50 }));
  assert.equal(r.spec.fast, 12);
  assert.equal(r.spec.slow, 50);
});

test('laboratório: valores fora do limite voltam ao limite, e a média curta fica menor que a longa', () => {
  const { L } = carregar();
  assert.equal(L.valores('rompimento', { len: 9999 }).len, 200);
  assert.equal(L.valores('rsi_up', { len: 'abc' }).len, 14);
  const v = L.valores('ema_cross', { rapida: 30, lenta: 10 });
  assert.ok(v.rapida < v.lenta);
  assert.equal(L.pine('inexistente', {}), '');
});

test('laboratório: primeira aba, botão Plataforma abre nele e endereços antigos continuam', () => {
  const html = read('index.html');
  const abas = [...html.matchAll(/<a role="tab" id="tab-([a-z]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(abas[0], ['sandbox', 'Laboratório']);
  assert.match(html, /id="labMontar"/);
  const nav = read('js', 'nav.js');
  assert.match(nav, /a === 'plataforma'\) openTab\('sandbox'\)/);
  assert.match(nav, /laboratorio: 'sandbox'/);
  assert.match(nav, /sandbox: 'sandbox'/, '#sandbox antigo continua abrindo a tela');
  assert.match(nav, /plataforma: 'live'/, '#plataforma antigo continua no Ao vivo');
  const c = read('js', 'carregador.js');
  assert.ok(c.indexOf("'js/laboratorio.js'") > c.indexOf("'js/platform.js'"));
  assert.match(c, /'css\/laboratorio\.css'/);
});

test('monitor: fora dos buscadores, só pede /api/analyze depois de o servidor aceitar o código, e não calcula', () => {
  const html = read('monitor.html');
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /Retrato, não sinal/);
  assert.doesNotMatch(read('index.html'), /monitor\.html/, 'o site não tem link para o Monitor');
  const js = read('js', 'monitor.js');
  assert.ok(js.indexOf("fetch('/api/termometro/status'") > -1);
  assert.match(js, /status === 401/);
  // a carga das séries só acontece dentro de abrir(), depois do teste de r.ok
  const abrir = js.slice(js.indexOf('async function abrir'));
  assert.ok(abrir.indexOf('if (!r.ok)') < abrir.indexOf('carregarSeries()'));
  assert.doesNotMatch(js, /localStorage|sessionStorage|innerHTML|\.analyze\(/);
  assert.doesNotMatch(js, /\.sort\(/, 'nada de ordenar setups por "melhor"');
});

// ---- Registro com prova, custo no detalhe e regime anterior (checagem estática, no padrão acima)
test('laboratório: "Registrar com prova" manda o spec lido ao POST de regra, com código de acesso e estados desenhados', () => {
  const js = read('js', 'platform.js');
  assert.match(js, /id="sbRegProva"[^>]*>Registrar com prova</);
  const f = js.slice(js.indexOf('async function sbRegister'), js.indexOf('function sbRender'));
  assert.match(f, /tipo: 'regra'/);
  assert.match(f, /spec: x\.spec/, 'o spec é o mesmo objeto que foi a E.analyzeSpec');
  assert.match(f, /'x-argos-code': U\.getCode\(\)/);
  assert.match(f, /CFGW\.previsoes \|\| '\/api\/previsoes'/);
  for (const estado of ["phase: 'busy'", "phase: 'auth'", "phase: 'ok'", "phase: 'err'"]) assert.ok(f.includes(estado), estado);
  assert.match(f, /if \(r\.status === 401\) \{ put\(\{ phase: 'auth'/, 'só o 401 pede o código');
  assert.doesNotMatch(f, /r\.status === 401 \|\| r\.status === 503/);
  assert.match(f, /Código de acesso necessário/);
  assert.match(f, /r\.status === 400/);
  assert.match(f, /Sem rede/);
  assert.match(js, /O veredito registrado é o do servidor, com esta regra testada isolada; testes anteriores desta sessão não entram na correção\./);
  // texto do servidor só por textContent / validação; o painel de registro não usa innerHTML
  const painel = js.slice(js.indexOf('function sbRegRender'), js.indexOf('async function sbRegister'));
  assert.doesNotMatch(painel, /innerHTML/);
  // o fluxo de leitura e teste continua
  assert.match(js, /E\.analyzeSpec\(ser\.d, cfg, spec, \{ sym, tf \}\)/);
  const live = read('js', 'live.js');
  assert.match(live, /util: \{[^}]*getCode, askCode, proofUrl/);
});

test('ao vivo: custo depois da taxa no detalhe do setup, com três níveis e fonte, sem palavra proibida', () => {
  const js = read('js', 'live.js');
  const f = js.slice(js.indexOf('function netHTML'), js.indexOf('function renderDetail'));
  assert.match(f, /E\.netOf\(s, A\.d, A\.ind, A\.outs, A\.cfg\)/);
  assert.match(f, /Depois do custo \(premissa base: taxa de/);
  assert.match(f, /sem spread nem deslizamento\): expectância de/);
  assert.match(f, /custo que zera a expectância:/);
  assert.match(f, /<details class="sens" id="lvNetDet">/);
  assert.match(f, /\['otimista', 'base', 'pessimista'\]/);
  assert.match(f, /f\.fonte/);
  assert.match(f, /f\.lidaEm/);
  assert.match(f, /if \(!base \|\| !isFinite\(base\.expR\)\) return ''/, 'net null não mostra nada');
  assert.doesNotMatch(f, /lucro|ganho|garantid|recomend/i);
  assert.match(js, /\+ netHTML\(A, s\) \+/);
});

test('monitor: regime desde quando e, se mudou há até 3 candles, de qual veio; só descritivo', () => {
  const js = read('js', 'monitor.js');
  assert.match(js, /'Regime ' \+ r\.label \+ ' desde ' \+ fmtCurto\(r\.since\)/);
  assert.match(js, /n <= 3 && prev && prev\.label/);
  assert.match(js, /'mudou de ' \+ prev\.label \+ ' para ' \+ r\.label \+ ' há '/);
  assert.match(js, /j\.regime\.previous/);
  assert.match(read('monitor.html'), /\.regime-mudou/);
  assert.doesNotMatch(js, /Notification|Audio|\.play\(|alert\(/);
});

test('navegador: resumos comparados com o servidor passam por E.withNet (o servidor resume withNet(A))', () => {
  assert.match(read('js', 'platform.js'), /sum: SUM\.summarize\(E\.withNet\(A\), \{ symbol: sym/);
  assert.match(read('js', 'live.js'), /S\.summarize\(E\.withNet\(state\.A\),/);
});
