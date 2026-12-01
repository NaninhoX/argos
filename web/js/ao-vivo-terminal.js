// Ao vivo em layout de terminal (item 59, painéis lado a lado): lista de séries, abas dos resultados e resumo do
// setup selecionado. Não calcula análise: usa o estado do Ao vivo (live.js) e aciona os controles que ele já tem.
// Carregado com a plataforma (js/carregador.js, ADR 0011). Global ArgosPaineis: abrir(aba), periodos(A, id).
(function (root) {
  'use strict';
  var doc = root.document;
  if (!doc || root.ArgosPaineis) return;

  var SERIES = [];
  ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].forEach(function (s) {
    ['1h', '4h', '1d'].forEach(function (tf) { SERIES.push([s, tf]); });
  });

  function $(id) { return doc.getElementById(id); }
  function U() { return root.ArgosLive && root.ArgosLive.util; }
  function estado() { return root.ArgosLive && root.ArgosLive.state; }
  function el(tag, classe, texto) {
    var n = doc.createElement(tag);
    if (classe) n.className = classe;
    if (texto !== undefined) n.textContent = texto;
    return n;
  }

  /** Períodos fora da amostra do setup: taxa do teste e referência, com a marca de quando ficou abaixo dela. */
  function periodos(A, id) {
    var s = A.setups.filter(function (x) { return x.id === id; })[0];
    if (!s || !s.wf || !s.wf.available || !s.wf.walks) return [];
    var t = A.d.t, ult = A.d.n - 1;
    return s.wf.walks.map(function (w) {
      return {
        de: t[Math.max(0, Math.min(ult, w.from))], ate: t[Math.max(0, Math.min(ult, w.to))],
        taxa: w.testWR, ref: w.ref, abaixo: w.testWR < w.ref
      };
    });
  }
  function mesAno(ts) {
    var d = new Date(ts * 1000);
    return ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][d.getUTCMonth()] + '/' + String(d.getUTCFullYear()).slice(2);
  }

  // ------------------------------------------------------------ abas
  function abas() { return Array.prototype.slice.call(doc.querySelectorAll('#dash-live .tm-lista [role="tab"]')); }
  function abrir(aba) {
    var achou = false;
    abas().forEach(function (b) { if (b.getAttribute('data-aba') === aba) achou = true; });
    if (!achou) return;
    abas().forEach(function (b) {
      var on = b.getAttribute('data-aba') === aba;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
      var p = $('tmp-' + b.getAttribute('data-aba'));
      if (p) p.hidden = !on;
    });
  }
  function ligarAbas() {
    abas().forEach(function (b, i) {
      b.addEventListener('click', function () { abrir(b.getAttribute('data-aba')); });
      b.addEventListener('keydown', function (e) {
        var lista = abas(), para = -1;
        if (e.key === 'ArrowRight') para = (i + 1) % lista.length;
        else if (e.key === 'ArrowLeft') para = (i - 1 + lista.length) % lista.length;
        else if (e.key === 'Home') para = 0;
        else if (e.key === 'End') para = lista.length - 1;
        if (para < 0) return;
        e.preventDefault();
        abrir(lista[para].getAttribute('data-aba'));
        lista[para].focus();
      });
    });
  }

  // O mapa de calor (heatmap.js) e a lista de registros (live.js) são criados por código, ao lado do banco e do
  // detalhe. Aqui cada um vai para a própria aba; quem os criou continua achando o cartão pelo id.
  function acomodar() {
    var calor = $('lvHeatmap'), pCalor = $('tmp-calor');
    if (calor && pCalor && calor.parentNode !== pCalor) pCalor.appendChild(calor);
    var regs = $('lvRegs'), pRegs = $('tmp-registros');
    if (regs && pRegs && regs.parentNode !== pRegs) pRegs.appendChild(regs);
  }

  // ------------------------------------------------------------ séries
  function desenharSeries() {
    var caixa = $('tmSeries'), u = U(), st = estado();
    if (!caixa || !u || !st) return;
    if (!caixa.children.length) {
      SERIES.forEach(function (par) {
        var b = el('button', 'tm-serie', par[0].replace('USDT', '') + ' ' + u.TF_LABEL[par[1]]);
        b.type = 'button';
        b.setAttribute('data-sym', par[0]);
        b.setAttribute('data-tf', par[1]);
        b.addEventListener('click', function () {
          var L = root.ArgosLive;
          if (L && L.check) L.check.switchTo(par[0], par[1]); // ativo e tempo gráfico numa troca só
          marcarSerie(par[0], par[1]);
        });
        caixa.appendChild(b);
      });
    }
    marcarSerie(st.sym, st.tf);
  }
  function marcarSerie(sym, tf) {
    Array.prototype.forEach.call(doc.querySelectorAll('#tmSeries .tm-serie'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-sym') === sym && b.getAttribute('data-tf') === tf ? 'true' : 'false');
    });
  }

  // ------------------------------------------------------------ resumo do setup selecionado
  function desenharResumo() {
    var u = U(), st = estado(), E = root.ArgosEngine;
    if (!u || !st || !st.A || !E) return;
    var A = st.A, s = A.setups.filter(function (x) { return x.id === st.selected; })[0];
    if (!s) return;
    $('tmNome').textContent = s.nome;

    var reg = $('tmRegimes');
    reg.textContent = '';
    Object.keys(E.REGIMES).forEach(function (k) {
      var c = s.byRegime[k];
      if (!c || !c.n || k === 'UNKNOWN') return;
      var li = el('li');
      li.appendChild(el('span', '', E.REGIMES[k].short));
      var barra = el('span', 'tm-barra'), cheio = el('i');
      cheio.style.width = (c.w / c.n * 100) + '%';
      barra.setAttribute('aria-hidden', 'true');
      barra.appendChild(cheio);
      li.appendChild(barra);
      li.appendChild(el('span', 'num', u.fmtPct(c.w / c.n, 1)));
      li.appendChild(el('span', 'num n', 'n ' + u.fmtInt(c.n)));
      reg.appendChild(li);
    });

    var corpo = $('tmPer'), lista = periodos(A, s.id);
    corpo.textContent = '';
    $('tmPerTab').hidden = !lista.length;
    lista.forEach(function (w) {
      var tr = el('tr', w.abaixo ? 'abaixo' : '');
      tr.appendChild(el('td', '', mesAno(w.de) + ' a ' + mesAno(w.ate)));
      tr.appendChild(el('td', 'num taxa', u.fmtPct(w.taxa, 1)));
      tr.appendChild(el('td', 'num', u.fmtPct(w.ref, 1)));
      corpo.appendChild(tr);
    });
    var k = lista.filter(function (w) { return w.abaixo; }).length;
    $('tmPerNota').textContent = !lista.length ? 'Amostra insuficiente para separar períodos fora da amostra.'
      : k === 0 ? 'Em nenhum dos ' + lista.length + ' períodos a taxa ficou abaixo da referência.'
        : 'Em ' + k + ' dos ' + lista.length + ' períodos a taxa ficou abaixo da referência.';
    espelharRegistro();
  }
  /** O botão de registrar da coluna segue o estado do botão original do detalhe (desligado, registrando). */
  function espelharRegistro() {
    var original = $('lvRegBtn'), copia = doc.querySelector('#tmResumo [data-tm="registrar"]');
    if (!original || !copia) return;
    copia.disabled = original.disabled;
    copia.textContent = original.textContent;
    copia.title = original.title || '';
  }
  function acao(nome) {
    if (nome === 'detalhe') { abrir('detalhe'); rolar($('tmp-detalhe')); return; }
    if (nome === 'pine') { var p = $('lvOpenPine'); if (p) p.click(); return; }
    if (nome === 'registrar') { // o resultado do registro aparece no detalhe, onde a prova e o link já são mostrados
      abrir('detalhe');
      var b = $('lvRegBtn');
      if (b) b.click();
      rolar($('lvRegBox') || $('tmp-detalhe'));
    }
  }
  function rolar(n) { if (n && n.scrollIntoView) { try { n.scrollIntoView({ block: 'nearest' }); } catch (e) { /* navegador antigo */ } } }

  function iniciar() {
    if (!$('dash-live') || !$('tmSeries')) return;
    ligarAbas();
    Array.prototype.forEach.call(doc.querySelectorAll('#tmResumo [data-tm]'), function (b) {
      b.addEventListener('click', function () { acao(b.getAttribute('data-tm')); });
    });
    // Clique no mapa de calor leva ao banco de setups (o caso aberto pelo site leva ao detalhe: live.js, openCase).
    doc.addEventListener('argos:select', function () { abrir('setups'); });
    doc.addEventListener('argos:analysis', function () { desenharSeries(); desenharResumo(); acomodar(); });
    if (root.MutationObserver) {
      var detalhe = $('lvDetail');
      // renderDetail reescreve o #lvDetail a cada seleção: é o sinal de que o setup selecionado mudou.
      if (detalhe) new root.MutationObserver(function () { desenharResumo(); }).observe(detalhe, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      new root.MutationObserver(acomodar).observe($('dash-live'), { childList: true, subtree: true });
    }
    desenharSeries();
    desenharResumo();
    acomodar();
  }

  root.ArgosPaineis = { abrir: abrir, periodos: periodos };
  iniciar();
})(window);
