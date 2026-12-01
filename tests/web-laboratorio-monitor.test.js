// Sprint da reinvenção: Laboratório como porta de entrada (item 63) e Monitor das 9 séries (item 64).
// O Laboratório monta Pine que o leitor aceita sem recusa; o Monitor só pede dados depois de o servidor conferir o código
// e não calcula nada; o botão Plataforma abre o Laboratório.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const read = (...p) => readFileSync(join(WEB, ...p), 'utf8');

function carregar() {
  const c = {};
  c.window = c; c.globalThis = c;
  vm.createContext(c);
  vm.runInContext(read('js', 'pine-reader.js'), c);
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
