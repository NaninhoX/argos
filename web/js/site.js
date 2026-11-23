// Interações do site que não dependem da plataforma (ADR 0011: a landing não carrega a plataforma):
// detalhe e filtro por legenda da matriz dos 72 testes, etapas interativas de Como funciona,
// navegação acrílica ao rolar, dicas (data-tip) da página inteira e leitura dos gráficos de calibração.
(function () {
  'use strict';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TONE = { EDGE: 'good', EDGE_SENSIVEL: 'warn', ABAIXO: 'bad', SEM_EDGE: 'muted', INSUFICIENTE: 'neutral' };
  const $ = (id) => document.getElementById(id);

  function mxDetail(btn) {
    const host = $('mxDetail'); if (!host || !btn) return;
    document.querySelectorAll('.mx-cell.sel').forEach((x) => x.classList.remove('sel')); btn.classList.add('sel');
    const g = (k) => btn.getAttribute('data-' + k);
    const tone = TONE[g('v')] || 'muted';
    host.innerHTML = '<div class="mxd-h"><span class="mxd-t">' + esc(g('pair')) + ' · ' + esc(g('name')) + '</span><span class="verdict ' + tone + '">' + esc(g('vl')) + '</span></div>' +
      '<div class="mxd-grid"><div><span>Gatilhos com desfecho</span><b>' + esc(g('n')) + '</b></div><div><span>Taxa de acerto</span><b>' + esc(g('wr')) + '</b></div><div><span>IC 95%</span><b>' + esc(g('ci')) + '</b></div><div><span>Entradas aleatórias</span><b>' + esc(g('base')) + '</b></div><div><span>p bruto</span><b>' + esc(g('p')) + '</b></div><div><span>p ajustado (72 testes)</span><b>' + esc(g('q')) + '</b></div></div>' +
      '<div class="mxd-f"><span>' + esc(g('win')) + '</span><a href="#ao-vivo" class="mxd-open">Ver este setup com os dados de hoje →</a></div>';
    host.querySelector('.mxd-open').onclick = (e) => { e.preventDefault(); if (window.openCase) window.openCase(g('sym'), g('tf'), g('id')); };
  }

  function navScrollInit() {
    const nav = $('topNav'), sent = $('top-sentinel');
    if (!nav || !sent || typeof IntersectionObserver === 'undefined') return;
    new IntersectionObserver((entries) => {
      nav.classList.toggle('is-scrolled', !entries[0].isIntersecting);
    }).observe(sent);
  }

  function howStoryInit() {
    const btns = Array.prototype.slice.call(document.querySelectorAll('#como-funciona .step-btn[data-stage]'));
    const panels = Array.prototype.slice.call(document.querySelectorAll('#como-funciona .stage-panel[data-panel]'));
    if (!btns.length || !panels.length) return;
    const activate = (id) => {
      btns.forEach((b) => {
        const on = b.getAttribute('data-stage') === id;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      panels.forEach((p) => { p.classList.toggle('active', p.getAttribute('data-panel') === id); });
    };
    btns.forEach((b) => b.addEventListener('click', () => activate(b.getAttribute('data-stage'))));
  }

  function legendFilterInit(cells) {
    const btns = Array.prototype.slice.call(document.querySelectorAll('#page-landing .mx-legend .lg[data-filter]'));
    if (!btns.length || !cells.length) return;
    let locked = '';
    const apply = (cls) => {
      cells.forEach((c) => c.classList.toggle('dim', !!(cls && !c.classList.contains(cls))));
    };
    btns.forEach((btn) => {
      const f = btn.getAttribute('data-filter');
      btn.addEventListener('mouseenter', () => { if (!locked) apply(f); });
      btn.addEventListener('mouseleave', () => { if (!locked) apply(''); });
      btn.addEventListener('click', () => {
        locked = locked === f ? '' : f;
        btns.forEach((b) => {
          const on = b.getAttribute('data-filter') === locked;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        apply(locked);
      });
    });
  }

  function tipInit() {
    let tip = document.getElementById('vizTip');
    if (!tip) { tip = document.createElement('div'); tip.id = 'vizTip'; tip.className = 'viz-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.appendChild(tip); }
    const show = (el, x, y) => { tip.textContent = el.getAttribute('data-tip'); tip.hidden = false; const r = tip.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x + 12)) + 'px'; tip.style.top = Math.max(8, y - r.height - 12) + 'px'; };
    document.addEventListener('pointermove', (e) => { if (e.target.closest && e.target.closest('.roll-svg')) return; const el = e.target.closest && e.target.closest('[data-tip]'); if (el) show(el, e.clientX, e.clientY); else if (!tip.hidden && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-tip]'))) tip.hidden = true; });
    document.addEventListener('focusin', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el) { const r = el.getBoundingClientRect(); show(el, r.left + r.width / 2, r.top); } });
    document.addEventListener('focusout', () => { tip.hidden = true; });

    // leitura inline dos pontos de calibração na landing
    const relTip = $('relTip');
    if (relTip) {
      document.querySelectorAll('#page-landing .rel-svg .rel-pt').forEach((pt) => {
        const txt = pt.getAttribute('data-tip');
        if (!txt) return;
        pt.addEventListener('mouseenter', () => { relTip.textContent = txt; });
        pt.addEventListener('focus', () => { relTip.textContent = txt; });
      });
    }

    // gráfico móvel (SVG do site): cursor vertical + leitura
    document.querySelectorAll('.roll-svg').forEach((svg) => {
      const data = JSON.parse(svg.getAttribute('data-pts') || '[]'); if (!data.length) return;
      const vb = svg.viewBox.baseVal, cross = svg.querySelector('.cross'), dot = svg.querySelector('.cross-dot');
      const move = (e) => {
        const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * vb.width;
        let best = data[0]; data.forEach((p) => { if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p; });
        cross.setAttribute('x1', best[0]); cross.setAttribute('x2', best[0]); cross.style.opacity = 1; dot.setAttribute('cx', best[0]); dot.setAttribute('cy', best[1]); dot.style.opacity = 1;
        tip.textContent = best[2]; tip.hidden = false; const tr = tip.getBoundingClientRect();
        tip.style.left = Math.max(8, Math.min(window.innerWidth - tr.width - 8, e.clientX + 12)) + 'px'; tip.style.top = Math.max(8, e.clientY - tr.height - 14) + 'px';
      };
      svg.addEventListener('pointermove', move);
      svg.addEventListener('pointerleave', () => { cross.style.opacity = 0; dot.style.opacity = 0; tip.hidden = true; });
    });
  }

  function siteInit() {
    const cells = Array.prototype.slice.call(document.querySelectorAll('.mx-cell'));
    cells.forEach((c) => c.addEventListener('click', () => mxDetail(c)));
    const def = document.querySelector('.mx-cell[data-default="1"]') || cells[0];
    if (def) mxDetail(def);
    legendFilterInit(cells);
    howStoryInit();
    navScrollInit();
  }

  function boot() { siteInit(); tipInit(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
