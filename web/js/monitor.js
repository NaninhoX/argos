// Monitor das 9 séries (item 64), tela interna. O código de acesso é conferido pelo servidor em
// GET /api/termometro/status (rota fechada); só depois a tela pede /api/analyze das 9 séries (a mesma rota do Ao vivo)
// e mostra, por série, o regime e os setups que dispararam agora, com o veredito do motor. Nada é calculado aqui.
// O código fica só em memória (variável do módulo); nunca vai para storage, URL ou log.
const $ = (id) => document.getElementById(id);
let code = '';

const SERIES = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].flatMap((s) => ['1h', '4h', '1d'].map((tf) => [s, tf]));
const TF = { '1h': '1h', '4h': '4h', '1d': '1D' };
const TONS = ['good', 'bad', 'warn', 'muted', 'neutral'];
const pct = (x, d = 1) => (Number.isFinite(x) ? (x * 100).toFixed(d).replace('.', ',') + '%' : '—');
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC' : '—');

/** DD/MM HH:mm em UTC (o mesmo fuso do resto da tela). */
function fmtCurto(iso) {
  const t = iso ? new Date(iso) : null;
  if (!t || !Number.isFinite(t.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return p(t.getUTCDate()) + '/' + p(t.getUTCMonth() + 1) + ' ' + p(t.getUTCHours()) + ':' + p(t.getUTCMinutes()) + ' UTC';
}

/** Item 37 v0, só descritivo: desde quando vale o regime e, se mudou há poucos candles, de qual veio. Sem previsão nem alerta. */
function linhaRegime(j) {
  const r = j.regime && j.regime.current, prev = j.regime && j.regime.previous;
  if (!r || !r.since || !Number.isFinite(r.bars)) return null;
  const n = r.bars;
  const base = 'Regime ' + r.label + ' desde ' + fmtCurto(r.since) + ' (' + n + ' candle' + (n === 1 ? '' : 's') + ')';
  const recente = n <= 3 && prev && prev.label;
  return { texto: base, mudou: recente ? 'mudou de ' + prev.label + ' para ' + r.label + ' há ' + n + ' candle' + (n === 1 ? '' : 's') : null };
}

function el(tag, classe, texto) {
  const n = document.createElement(tag);
  if (classe) n.className = classe;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

/** Aviso do limite de chamadas (429): a mensagem do servidor; sem ela, o prazo do cabeçalho retry-after. */
function avisoLimite(r, j) {
  const msg = j && j.error && j.error.message;
  if (msg) return String(msg);
  const s = Number(r.headers && r.headers.get('retry-after'));
  return 'Muitas consultas seguidas; tente de novo em ' + (s > 0 ? s + ' s.' : 'instantes.');
}

/** Cartão vazio da série, preenchido quando a análise chega. */
function cartao(sym, tf) {
  const c = el('section', 'serie');
  c.id = 'm-' + sym + '-' + tf;
  const h = el('h2');
  h.appendChild(el('span', '', sym.replace('USDT', '/USDT') + ' · ' + TF[tf]));
  const a = el('a', '', 'Abrir no Ao vivo');
  a.href = 'index.html?symbol=' + sym + '&tf=' + tf + '#ao-vivo';
  h.appendChild(a);
  c.appendChild(h);
  c.appendChild(el('p', 'dim small', 'Carregando a análise do motor…'));
  return c;
}

/** Preenche o cartão com o resultado de /api/analyze. Ordem dos setups: a do motor, nunca por "melhor". */
function preencher(c, j) {
  while (c.childNodes.length > 1) c.removeChild(c.lastChild);
  const r = j.regime && j.regime.current;
  c.appendChild(el('p', 'regime', r ? r.label : 'Regime indisponível'));
  if (r) c.appendChild(el('p', 'dim small', 'confiança ' + pct(r.confidence, 0) + ' · ADX ' + (Number.isFinite(r.adx) ? r.adx.toFixed(1).replace('.', ',') : '—') + ' · último candle ' + fmtDate(j.data && j.data.to)));
  const lr = linhaRegime(j);
  if (lr) {
    c.appendChild(el('p', 'dim small', lr.texto));
    if (lr.mudou) c.appendChild(el('p', 'regime-mudou small', lr.mudou));
  }
  const ativos = (j.setups || []).filter((s) => s.activeNow);
  if (!ativos.length) { c.appendChild(el('p', 'dim small', 'Nenhum setup do banco disparou agora nesta série.')); return; }
  const ul = el('ul', 'ativos');
  for (const s of ativos) {
    const li = el('li');
    const linha = el('div');
    linha.appendChild(el('b', '', s.nome));
    linha.appendChild(document.createTextNode(' · disparou ' + (s.barsSinceLast === 0 ? 'no último candle' : 'há ' + s.barsSinceLast + ' candle' + (s.barsSinceLast === 1 ? '' : 's'))));
    li.appendChild(linha);
    const tom = TONS.includes(s.verdict && s.verdict.tone) ? s.verdict.tone : 'neutral';
    li.appendChild(el('div', 'v-' + tom, (s.verdict && s.verdict.label) || '—'));
    li.appendChild(el('div', 'dim small', 'no histórico: ' + pct(s.winRate) + ' de acerto contra ' + pct(s.base) + ' ao acaso · IC 95% ' + pct(s.ci && s.ci[0], 0) + ' a ' + pct(s.ci && s.ci[1], 0) + ' · N ' + s.n + ' · q ' + (Number.isFinite(s.q) ? s.q.toFixed(3).replace('.', ',') : '—')));
    ul.appendChild(li);
  }
  c.appendChild(ul);
}

function placar(t) {
  const p = $('placar');
  p.textContent = '';
  if (!t || !t.totals) return;
  const add = (rot, v) => { const s = el('span'); s.appendChild(el('b', '', String(v))); s.appendChild(document.createTextNode(' ' + rot)); p.appendChild(s); };
  add('previsões registradas antes do resultado', t.totals.registered);
  add('com desfecho', t.totals.resolved);
  add('em aberto', t.totals.open);
  const s = el('span', '', 'Termômetro desde ' + fmtDate(t.totals.startedAt) + ' · detalhe em saude.html');
  p.appendChild(s);
}

async function carregarSeries() {
  const grade = $('series');
  grade.textContent = '';
  const cartoes = SERIES.map(([s, tf]) => { const c = cartao(s, tf); grade.appendChild(c); return c; });
  const t0 = Date.now();
  await Promise.all(SERIES.map(async ([s, tf], i) => {
    let aviso = 'Não foi possível carregar esta série agora. Tente Atualizar.';
    try {
      const r = await fetch('/api/analyze?symbol=' + s + '&tf=' + tf, { cache: 'no-store' });
      if (r.status === 429) {
        aviso = avisoLimite(r, await r.json().catch(() => null));
        throw new Error('resposta 429');
      }
      const j = await r.json();
      if (!r.ok || !j || !j.setups) throw new Error('resposta ' + r.status);
      preencher(cartoes[i], j);
    } catch (e) {
      while (cartoes[i].childNodes.length > 1) cartoes[i].removeChild(cartoes[i].lastChild);
      cartoes[i].appendChild(el('p', 'v-bad', aviso));
    }
  }));
  $('rodape').textContent = 'Atualizado em ' + fmtDate(new Date().toISOString()) + ' · 9 séries em ' + ((Date.now() - t0) / 1000).toFixed(1).replace('.', ',') + ' s · motor e candles do servidor (/api/analyze, a mesma consulta do Ao vivo) · somente ferramenta de pesquisa; não é recomendação de investimento.';
}

async function abrir() {
  const msg = $('msg');
  msg.className = 'msg'; msg.textContent = 'Conferindo o código…'; $('out').hidden = true;
  let r;
  try { r = await fetch('/api/termometro/status', { headers: { 'x-argos-code': code }, cache: 'no-store' }); }
  catch { msg.className = 'msg erro'; msg.textContent = 'Sem conexão com o servidor.'; return; }
  let j = null; try { j = await r.json(); } catch { /* corpo sem JSON */ }
  if (r.status === 401) { msg.className = 'msg erro'; msg.textContent = 'Código incorreto.'; code = ''; $('refresh').hidden = true; return; }
  if (!r.ok) { msg.className = 'msg erro'; msg.textContent = (j && j.error && j.error.message) || 'Erro ' + r.status + ' ao conferir o código.'; return; }
  msg.textContent = '';
  $('out').hidden = false; $('refresh').hidden = false;
  placar(j);
  await carregarSeries();
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); code = $('code').value.trim(); $('code').value = ''; if (code) abrir(); });
$('refresh').addEventListener('click', () => { if (code) abrir(); });
