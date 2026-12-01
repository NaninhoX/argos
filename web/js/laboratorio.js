// Laboratório (item 63): monta uma regra de entrada sem escrever código. A escolha vira Pine Script visível na caixa
// do Sandbox e passa pelo mesmo leitor (js/pine-reader.js) e pelo mesmo teste contra o acaso (platform.js). Nada aqui
// calcula: só escreve o texto da regra. Carregado com a plataforma (js/carregador.js, ADR 0011).
// Global ArgosLaboratorio: TIPOS, pine(tipo, valores), valores(tipo, entrada).
(function (root) {
  'use strict';
  if (root.ArgosLaboratorio) return;

  /** Cada tipo cobre um padrão que o leitor de Pine entende (SUPPORTED_PATTERNS). Limites iguais aos do motor. */
  var TIPOS = [
    { id: 'rsi_up', nome: 'RSI cruza um nível para cima', campos: [['len', 'Período do RSI', 14, 2, 100], ['nivel', 'Nível', 30, 1, 99]] },
    { id: 'rsi_down', nome: 'RSI entra abaixo de um nível', campos: [['len', 'Período do RSI', 14, 2, 100], ['nivel', 'Nível', 70, 1, 99]] },
    { id: 'macd', nome: 'MACD cruza a linha de sinal', campos: [['rapida', 'Média rápida', 12, 2, 100], ['lenta', 'Média lenta', 26, 3, 200], ['sinal', 'Sinal', 9, 2, 50]] },
    { id: 'ema_cross', nome: 'Média curta cruza a longa (EMA)', campos: [['rapida', 'Média curta', 9, 2, 200], ['lenta', 'Média longa', 21, 3, 400]] },
    { id: 'sma_cross', nome: 'Média curta cruza a longa (SMA)', campos: [['rapida', 'Média curta', 50, 2, 200], ['lenta', 'Média longa', 200, 3, 400]] },
    { id: 'preco_media', nome: 'Fechamento cruza a média (SMA)', campos: [['len', 'Período da média', 200, 2, 400]] },
    { id: 'bollinger', nome: 'Fechamento abaixo da Bollinger inferior', campos: [['len', 'Período', 20, 5, 100], ['mult', 'Desvios', 2, 1, 4]] },
    { id: 'rompimento', nome: 'Rompimento da máxima de N candles', campos: [['len', 'Candles', 20, 5, 200]] }
  ];
  var porId = {};
  TIPOS.forEach(function (t) { porId[t.id] = t; });

  /** Lê os valores digitados dentro dos limites do tipo; o que faltar ou vier fora do limite volta ao padrão ou ao limite. */
  function valores(tipo, entrada) {
    var t = porId[tipo];
    if (!t) return null;
    var v = {};
    t.campos.forEach(function (c) {
      var n = Number(entrada && entrada[c[0]]);
      if (!isFinite(n)) n = c[2];
      n = Math.min(c[4], Math.max(c[3], n));
      v[c[0]] = c[0] === 'mult' ? Math.round(n * 10) / 10 : Math.round(n);
    });
    if (v.rapida !== undefined && v.lenta !== undefined && v.rapida >= v.lenta) v.lenta = Math.min(t.campos[1][4], v.rapida + 1);
    return v;
  }

  /** Pine Script da regra, no mesmo formato dos exemplos da galeria (lidos sem recusa, ver tests/web-laboratorio.test.js). */
  function pine(tipo, entrada) {
    var v = valores(tipo, entrada);
    if (!v) return '';
    switch (tipo) {
      case 'rsi_up':
      case 'rsi_down': {
        var f = tipo === 'rsi_up' ? 'crossover' : 'crossunder', sentido = tipo === 'rsi_up' ? 'para cima' : 'para baixo';
        return '//@version=5\nindicator("RSI ' + v.len + ' cruza ' + v.nivel + ' ' + sentido + '", overlay=false)\nr = ta.rsi(close, ' + v.len + ')\n' +
          'sinal = ta.' + f + '(r, ' + v.nivel + ')\nplot(r, "RSI")\nalertcondition(sinal, title="Entrada")';
      }
      case 'macd':
        return '//@version=5\nindicator("MACD ' + v.rapida + '/' + v.lenta + '/' + v.sinal + ' cruza o sinal", overlay=false)\n' +
          '[linha, sinal, hist] = ta.macd(close, ' + v.rapida + ', ' + v.lenta + ', ' + v.sinal + ')\nalertcondition(ta.crossover(linha, sinal), title="Entrada")';
      case 'ema_cross':
      case 'sma_cross': {
        var k = tipo === 'ema_cross' ? 'ema' : 'sma';
        return '//@version=5\nstrategy("' + k.toUpperCase() + ' ' + v.rapida + '/' + v.lenta + '", overlay=true)\nrapida = ta.' + k + '(close, ' + v.rapida + ')\n' +
          'lenta = ta.' + k + '(close, ' + v.lenta + ')\nif ta.crossover(rapida, lenta)\n    strategy.entry("L", strategy.long)';
      }
      case 'preco_media':
        return '//@version=5\nstrategy("Fechamento cruza a SMA ' + v.len + '", overlay=true)\nmedia = ta.sma(close, ' + v.len + ')\n' +
          'if ta.crossover(close, media)\n    strategy.entry("L", strategy.long)';
      case 'bollinger':
        return '//@version=5\nindicator("Bollinger inferior ' + v.len + ', ' + v.mult + '", overlay=true)\n[basis, upper, lower] = ta.bb(close, ' + v.len + ', ' + v.mult.toFixed(1) + ')\n' +
          'toque = close < lower and close[1] >= lower[1]\nplotshape(toque, style=shape.triangleup, location=location.belowbar)';
      case 'rompimento':
        return '//@version=5\nindicator("Rompimento de ' + v.len + '", overlay=true)\ntopo = ta.highest(high, ' + v.len + ')\n' +
          'rompe = ta.crossover(close, topo[1])\nalertcondition(rompe, title="Entrada")';
    }
    return '';
  }

  root.ArgosLaboratorio = { TIPOS: TIPOS, pine: pine, valores: valores };

  // ------------------------------------------------------------ tela (só no navegador, com o Sandbox na página)
  var doc = root.document;
  if (!doc || !doc.getElementById || !doc.getElementById('labMontar')) return;
  var $ = function (id) { return doc.getElementById(id); };
  var sel = $('labTipo'), caixa = $('labCampos');

  TIPOS.forEach(function (t) {
    var o = doc.createElement('option');
    o.value = t.id;
    o.textContent = t.nome;
    sel.appendChild(o);
  });
  function desenharCampos() {
    var t = porId[sel.value];
    caixa.textContent = '';
    t.campos.forEach(function (c) {
      var rotulo = doc.createElement('label'), entrada = doc.createElement('input');
      rotulo.className = 'lab-campo';
      entrada.type = 'number';
      entrada.id = 'lab_' + c[0];
      entrada.min = String(c[3]);
      entrada.max = String(c[4]);
      entrada.step = c[0] === 'mult' ? '0.1' : '1';
      entrada.value = String(c[2]);
      entrada.setAttribute('data-campo', c[0]);
      rotulo.htmlFor = entrada.id;
      rotulo.textContent = c[1];
      caixa.appendChild(rotulo);
      caixa.appendChild(entrada);
    });
  }
  function montar() {
    var entrada = {};
    Array.prototype.forEach.call(caixa.querySelectorAll('input[data-campo]'), function (i) { entrada[i.getAttribute('data-campo')] = i.value; });
    var codigo = $('sbCode');
    codigo.value = pine(sel.value, entrada);
    // O Sandbox lê o script quando a caixa muda (platform.js, sbSchedule); o resultado aparece logo abaixo.
    try { codigo.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* navegador antigo */ }
    var ler = $('sbParse');
    if (ler) ler.click();
    var alvo = $('sbParsed');
    if (alvo && alvo.scrollIntoView) { try { alvo.scrollIntoView({ block: 'nearest' }); } catch (e) { /* navegador antigo */ } }
  }
  sel.addEventListener('change', desenharCampos);
  $('labUsar').addEventListener('click', montar);
  desenharCampos();
})(typeof window !== 'undefined' ? window : globalThis);
