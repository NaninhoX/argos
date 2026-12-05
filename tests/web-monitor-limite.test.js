// Monitor (web/js/monitor.js): resposta 429 de /api/analyze aparece no cartão com a mensagem do servidor.
// O script roda num DOM mínimo, sem navegador e sem rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const JS = readFileSync(new URL('../web/js/monitor.js', import.meta.url), 'utf8');

function no(tag) {
  const n = {
    tag, childNodes: [], className: '', value: '', hidden: false, eventos: {}, proprio: '',
    get lastChild() { return n.childNodes[n.childNodes.length - 1]; },
    appendChild(f) { n.childNodes.push(f); return f; },
    removeChild(f) { n.childNodes.splice(n.childNodes.indexOf(f), 1); return f; },
    addEventListener(tipo, fn) { n.eventos[tipo] = fn; },
    get textContent() { return n.proprio + n.childNodes.map((f) => f.textContent).join(''); },
    set textContent(v) { n.proprio = String(v); n.childNodes = []; }
  };
  return n;
}

/** Abre o Monitor com o código aceito e devolve os textos dos 9 cartões quando /api/analyze responde `resposta`. */
async function cartoes(resposta) {
  const ids = {};
  const document = {
    getElementById: (id) => (ids[id] ||= no('div')),
    createElement: no,
    createTextNode: (t) => { const n = no('#text'); n.textContent = t; return n; }
  };
  const fetch = async (url) => (url.startsWith('/api/termometro/status') ? { ok: true, status: 200, json: async () => ({}) } : resposta);
  vm.runInContext(JS, vm.createContext({ document, fetch, Date, Number, String, Promise }));
  document.getElementById('code').value = 'codigo-de-teste';
  document.getElementById('form').eventos.submit({ preventDefault() {} });
  for (let i = 0; i < 100 && !document.getElementById('rodape').textContent; i++) await new Promise((r) => setImmediate(r));
  assert.match(document.getElementById('rodape').textContent, /Atualizado em/);
  const grade = document.getElementById('series');
  assert.equal(grade.childNodes.length, 9);
  return grade.childNodes.map((c) => c.childNodes.slice(1).map((f) => f.textContent).join(' '));
}

const resposta = (status, corpo, retryAfter) => ({
  ok: false, status,
  headers: { get: (k) => (k.toLowerCase() === 'retry-after' && retryAfter ? retryAfter : null) },
  json: async () => { if (corpo === undefined) throw new SyntaxError('sem JSON'); return corpo; }
});

test('monitor: 429 mostra no cartão a mensagem do servidor, como texto', async () => {
  const msg = 'Muitas consultas seguidas deste endereço. Tente de novo em 12 s. <b>x</b>';
  for (const t of await cartoes(resposta(429, { error: { code: 'limite_de_chamadas', message: msg } }, '12'))) assert.equal(t, msg);
});

test('monitor: 429 sem mensagem no corpo usa o retry-after', async () => {
  for (const t of await cartoes(resposta(429, undefined, '34'))) assert.equal(t, 'Muitas consultas seguidas; tente de novo em 34 s.');
  for (const t of await cartoes(resposta(429, {}, null))) assert.equal(t, 'Muitas consultas seguidas; tente de novo em instantes.');
});

test('monitor: outros erros continuam com a frase de sempre', async () => {
  for (const t of await cartoes(resposta(503, { error: { message: 'outra coisa' } }))) assert.equal(t, 'Não foi possível carregar esta série agora. Tente Atualizar.');
});
