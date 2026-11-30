// Terminal Argos, casca (item 59): a paleta entra pelo carregador da plataforma (ADR 0011), cobre todas as telas,
// acha "eth 1h" e "calibracao" sem acento, e não traz cor fixa, HTML montado por texto nem animação fora da regra.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const read = (...p) => readFileSync(join(WEB, ...p), 'utf8');

/** Elemento falso, com o mínimo que terminal.js usa ao montar a paleta. */
function elemento(extra = {}) {
  const attrs = {};
  return Object.assign({
    children: [], hidden: false, textContent: '', className: '', id: '', value: '',
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: (k) => (k in attrs ? attrs[k] : null),
    removeAttribute(k) { delete attrs[k]; }, appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.push(c); return c; }, addEventListener() {}, focus() {}, click() {},
    querySelector: () => null, querySelectorAll: () => []
  }, extra);
}

/** Roda web/js/terminal.js num documento falso com as abas reais do index.html e devolve window.ArgosTerminal. */
function carregarTerminal() {
  const html = read('index.html');
  const abas = [...html.matchAll(/<a role="tab" id="tab-([a-z]+)"[^>]*data-screen="([a-z]+)"[^>]*>([^<]+)<\/a>/g)]
    .map((m) => elemento({ textContent: m[3], getAttribute: (k) => (k === 'data-screen' ? m[2] : null) }));
  const documento = {
    body: elemento(), documentElement: elemento(), activeElement: null,
    createElement: () => elemento(), getElementById: () => null, querySelector: () => null,
    querySelectorAll: (sel) => (sel.indexOf('nav.tabs') >= 0 ? abas : []), addEventListener() {}
  };
  const janela = { document: documento, navigator: { platform: 'Win32' }, location: { href: '' } };
  janela.window = janela;
  vm.runInNewContext(read('js', 'terminal.js'), janela);
  return { T: janela.ArgosTerminal, abas };
}

test('terminal: carregado com a plataforma pelo carregador (ADR 0011), nunca pela landing', () => {
  const carregador = read('js', 'carregador.js');
  assert.match(carregador, /'js\/terminal\.js'/);
  assert.match(carregador, /'css\/terminal\.css'/);
  assert.ok(existsSync(join(WEB, 'js', 'terminal.js')) && existsSync(join(WEB, 'css', 'terminal.css')));
  assert.doesNotMatch(read('index.html'), /terminal\.(js|css)/, 'a landing não baixa o Terminal');
});

test('terminal: um comando por tela da plataforma, com atalho Alt 1 a Alt N na ordem das abas', () => {
  const { T, abas } = carregarTerminal();
  assert.ok(abas.length >= 5, 'o index.html tem as cinco telas');
  const telas = T.comandos().filter((c) => c.grupo === 'Telas');
  assert.equal(telas.length, abas.length);
  telas.forEach((c, i) => assert.equal(c.dica, 'Alt ' + (i + 1)));
  assert.equal(T.comandos().filter((c) => c.grupo === 'Ativo e tempo gráfico').length, 9, '3 ativos × 3 tempos gráficos');
});

test('terminal: a busca aceita palavras em qualquer ordem e sem acento', () => {
  const { T } = carregarTerminal();
  const todos = T.comandos();
  assert.deepEqual(Array.from(T.filtrar(todos, 'eth 1h'), (c) => c.rotulo), ['ETH · 1h']);
  assert.deepEqual(Array.from(T.filtrar(todos, '1h ETH'), (c) => c.rotulo), ['ETH · 1h']);
  assert.deepEqual(Array.from(T.filtrar(todos, 'calibracao'), (c) => c.rotulo), ['Calibração']);
  assert.equal(T.filtrar(todos, '').length, todos.length);
  assert.equal(T.filtrar(todos, 'xyzinexistente').length, 0);
});

test('terminal: sem HTML montado por texto, sem eval e só as ações previstas', () => {
  const js = read('js', 'terminal.js');
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/);
  // Atalhos por código de tecla (teclado ABNT) e sem roubar a digitação em campo de texto.
  assert.match(js, /e\.code/);
  assert.match(js, /function editando\(/);
});

test('terminal.css: só variáveis de tema, sem cor fixa e sem transição fora de transform e opacity', () => {
  const css = read('css', 'terminal.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'cor fixa em hexadecimal');
  assert.doesNotMatch(css, /rgba?\(|hsla?\(/, 'cor fixa em rgb ou hsl');
  for (const m of css.matchAll(/transition(?:-property)?:\s*([^;}]+)/g)) assert.match(m[1], /^(transform|opacity)\b/);
});
