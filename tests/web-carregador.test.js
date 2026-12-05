// Carregador da plataforma (web/js/carregador.js): falha de rede em arquivo da plataforma só se resolve recarregando a
// página (os scripts seguintes já rodaram sem o que faltou). O teste roda o arquivo real num DOM mínimo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (rel) => readFileSync(new URL(`../web/${rel}`, import.meta.url), 'utf8');

function elemento(tag) {
  const el = {
    tag, children: [], attrs: {}, listeners: {}, textContent: '', parentNode: null,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(tipo, fn) { (this.listeners[tipo] = this.listeners[tipo] || []).push(fn); },
    appendChild(f) { f.parentNode = this; this.children.push(f); return f; },
    click() { (this.listeners.click || []).forEach((fn) => fn()); }
  };
  return el;
}
const todos = (el) => [el, ...el.children.flatMap(todos)];

/** Roda o carregador; cada endereço em `falham` dá erro de rede uma única vez (a "rede volta" depois). */
function montar(falham = []) {
  const quebrados = new Set(falham);
  const pedidos = [], timers = [];
  const estado = { recargas: 0, inits: 0 };
  const entrega = (el, url) => {
    pedidos.push(url);
    queueMicrotask(() => (quebrados.delete(url) ? el.onerror() : el.onload()));
  };
  const pagina = elemento('div'); pagina.id = 'page-dashboard';
  const body = elemento('body');
  body.appendChild = function (f) { this.children.push(f); f.parentNode = this; if (f.tag === 'script') entrega(f, f.src); return f; };
  body.children.push(pagina);
  const head = elemento('head');
  head.appendChild = function (f) { this.children.push(f); if (f.tag === 'link') entrega(f, f.href); return f; };
  const raiz = () => [...todos(body), ...todos(head)];
  const c = {
    location: { search: '', hash: '', reload() { estado.recargas++; } },
    setTimeout: (f) => { timers.push(f); return timers.length; },
    ArgosLive: { init() { estado.inits++; } },
    document: { head, body, createElement: elemento, querySelector: () => null, getElementById: (id) => raiz().find((e) => e.id === id) || null }
  };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(read('js/carregador.js'), c);
  const avisos = () => raiz().filter((e) => e.className === 'carga-falha');
  return { carga: c.ArgosCarga, pedidos, timers, estado, avisos, pagina };
}
const assenta = () => new Promise((r) => setImmediate(r));

test('carregador: com tudo carregado, a plataforma inicia e nenhum aviso aparece', async () => {
  const m = montar();
  await m.carga.plataforma();
  assert.equal(m.estado.inits, 1);
  assert.equal(m.avisos().length, 0);
});

for (const url of ['js/engine.js', 'js/vendor/lightweight-charts.js', 'js/live.js', 'data/snapshot/BTCUSDT_4h.js', 'css/platform.css']) {
  test(`carregador: falha em ${url} mostra o aviso com botão de recarregar, sem recarregar sozinho`, async () => {
    const m = montar([url]);
    await assert.rejects(m.carga.plataforma(), new RegExp(url.replace(/[.]/g, '\\.')));
    await assenta();
    const [aviso, ...resto] = m.avisos();
    assert.ok(aviso, 'sem aviso na tela');
    assert.equal(resto.length, 0);
    assert.equal(aviso.parentNode, m.pagina, 'o aviso fica na tela da plataforma');
    assert.equal(aviso.attrs.role, 'alert');
    const texto = todos(aviso).map((e) => e.textContent).join(' ');
    assert.match(texto, /não carregou por completo/);
    assert.match(texto, /recarregue a página/i);
    const botao = todos(aviso).find((e) => e.tag === 'button');
    assert.equal(botao.type, 'button');
    assert.equal(botao.textContent, 'Recarregar a página');
    for (const f of m.timers.splice(0)) f();
    assert.equal(m.estado.recargas, 0, 'recarregar é decisão da pessoa');
    botao.click();
    assert.equal(m.estado.recargas, 1);
  });
}

test('carregador: o clique seguinte não finge que a plataforma carregou nem repete o aviso', async () => {
  const m = montar(['js/engine.js']);
  await assert.rejects(m.carga.plataforma());
  await assenta();
  const antes = m.pedidos.length;
  await assert.rejects(m.carga.plataforma(), /js\/engine\.js/);
  await assenta();
  assert.equal(m.pedidos.length, antes, 'nada é pedido de novo: reexecutar não recompõe os scripts que já rodaram');
  assert.equal(m.estado.inits, 0, 'a plataforma pela metade não é iniciada');
  assert.equal(m.avisos().length, 1);
});

test('carregador: série pedida depois, com a plataforma no ar, continua tentando de novo e não mostra o aviso', async () => {
  const m = montar(['data/snapshot/SOLUSDT_1h.js']);
  await m.carga.plataforma();
  await assert.rejects(m.carga.serie('SOLUSDT', '1h'));
  await m.carga.serie('SOLUSDT', '1h');
  assert.equal(m.avisos().length, 0);
});

test('aviso de falha: estilo vem de uma folha que a landing já carrega, com variáveis de tema e botão de toque', () => {
  assert.match(read('index.html'), /<link rel="stylesheet" href="css\/base\.css">/);
  const regras = [...read('css/base.css').matchAll(/^\s*\.carga-falha[^{]*\{([^}]*)\}/gm)].map((m) => m[1]).join('\n');
  assert.match(regras, /position:\s*fixed/);
  assert.match(regras, /min-height:\s*44px/);
  for (const v of ['--bg-elevated', '--ink', '--action-bg', '--action-ink']) assert.ok(regras.includes(`var(${v})`), v);
  assert.doesNotMatch(regras, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'cor fixa no aviso');
  assert.doesNotMatch(read('js/carregador.js'), /\.style\b|innerHTML/);
});
