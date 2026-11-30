// Terminal Argos, casca (item 59 do Roadmap Unificado v2-30/11): paleta de comandos (Ctrl+K, ⌘K ou /), atalhos
// Alt+1 a Alt+5 para as telas e uma linha de status com a versão do motor e a fonte dos dados.
// Carregado com a plataforma (js/carregador.js, ADR 0011): a landing não baixa este arquivo.
// Não calcula nada e não muda resultado: só abre telas e aciona os controles que já existem (abas, ativo, tempo
// gráfico, Executar análise). Global ArgosTerminal: abrir(), fechar(), comandos() (lista, para testes).
(function (root) {
  'use strict';
  var doc = root.document;
  if (!doc || root.ArgosTerminal) return;

  var MAC = /Mac|iPhone|iPad/.test((root.navigator && root.navigator.platform) || '');
  var ATALHO = MAC ? '⌘K' : 'Ctrl K';
  var ATIVOS = [['BTCUSDT', 'BTC', 'bitcoin'], ['ETHUSDT', 'ETH', 'ethereum'], ['SOLUSDT', 'SOL', 'solana']];
  var TEMPOS = [['1h', '1h', 'hora'], ['4h', '4h', 'quatro horas'], ['1d', '1D', 'diario dia']];

  /** Minúsculas e sem acento, para a busca aceitar "calibracao" e "Calibração". */
  function normal(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }
  function dashboardVisivel() {
    var d = doc.getElementById('page-dashboard');
    return !!(d && d.classList.contains('visible'));
  }
  function abrirTela(screen) {
    var tab = doc.getElementById('tab-' + screen);
    if (tab) tab.click();
  }
  /** Abre o Ao vivo e aperta o botão do segmento (ativo ou tempo gráfico) se ele ainda não estiver marcado. */
  function marcar(grupo, valor) {
    var b = doc.querySelector('#' + grupo + ' button[data-v="' + valor + '"]');
    if (b && b.getAttribute('aria-pressed') !== 'true') b.click();
  }

  function montarComandos() {
    var lista = [];
    var abas = doc.querySelectorAll('.dashboard-page nav.tabs a[data-screen]');
    Array.prototype.forEach.call(abas, function (a, i) {
      var screen = a.getAttribute('data-screen');
      lista.push({
        id: 'tela-' + screen, grupo: 'Telas', rotulo: a.textContent.trim(),
        dica: i < 9 ? 'Alt ' + (i + 1) : '', chaves: 'tela abrir ' + screen,
        run: function () { abrirTela(screen); }
      });
    });
    ATIVOS.forEach(function (at) {
      TEMPOS.forEach(function (tf) {
        lista.push({
          id: 'serie-' + at[0] + '-' + tf[0], grupo: 'Ativo e tempo gráfico', rotulo: at[1] + ' · ' + tf[1],
          dica: 'Ao vivo', chaves: at[0] + ' ' + at[2] + ' ' + tf[2],
          run: function () {
            abrirTela('live');
            // Ativo e tempo numa troca só: dois cliques seguidos corriam, porque o do ativo espera a série carregar e o
            // do tempo gráfico lia o ativo antigo (achado no navegador em 30/11). Sem o Ao vivo carregado, os cliques.
            var L = root.ArgosLive;
            if (L && L.check && typeof L.check.switchTo === 'function') L.check.switchTo(at[0], tf[0]);
            else { marcar('lvAsset', at[0]); marcar('lvTf', tf[0]); }
          }
        });
      });
    });
    lista.push({
      id: 'acao-analise', grupo: 'Ações', rotulo: 'Executar análise', dica: 'Ao vivo', chaves: 'rodar analisar motor',
      run: function () { abrirTela('live'); var b = doc.getElementById('lvRun'); if (b) b.click(); }
    });
    lista.push({
      id: 'acao-tema', grupo: 'Ações', rotulo: 'Alternar tema claro e escuro', dica: '', chaves: 'tema escuro claro papel',
      run: function () { if (root.ArgosTema) root.ArgosTema.alternar(); }
    });
    lista.push({
      id: 'acao-verificar', grupo: 'Ações', rotulo: 'Verificar uma prova', dica: 'Página', chaves: 'hash merkle prova verificar',
      run: function () { root.location.href = 'verificar.html'; }
    });
    lista.push({
      id: 'acao-correcoes', grupo: 'Ações', rotulo: 'Log de Correções', dica: 'Página', chaves: 'correcoes diario bordo log',
      run: function () { root.location.href = 'correcoes.html'; }
    });
    lista.push({
      id: 'acao-site', grupo: 'Ações', rotulo: 'Voltar ao site', dica: '', chaves: 'landing inicio site',
      run: function () { var b = doc.getElementById('nav-landing'); if (b) b.click(); }
    });
    lista.forEach(function (c) { c.busca = normal(c.grupo + ' ' + c.rotulo + ' ' + c.chaves); });
    return lista;
  }

  /** Todas as palavras digitadas precisam aparecer (em qualquer ordem): "eth 1h" acha "ETH · 1h". */
  function filtrar(lista, texto) {
    var termos = normal(texto).split(/\s+/).filter(Boolean);
    if (!termos.length) return lista.slice();
    return lista.filter(function (c) { return termos.every(function (t) { return c.busca.indexOf(t) >= 0; }); });
  }

  var comandos = montarComandos();
  var visiveis = [];
  var ativo = 0;
  var focoAnterior = null;

  // Paleta: fundo, caixa, campo (combobox) e lista (listbox). Tudo montado aqui, sem HTML embutido na página.
  var fundo = doc.createElement('div');
  fundo.className = 'term-fundo';
  fundo.hidden = true;
  var caixa = doc.createElement('div');
  caixa.className = 'term-paleta';
  caixa.setAttribute('role', 'dialog');
  caixa.setAttribute('aria-modal', 'true');
  caixa.setAttribute('aria-label', 'Comandos do Argos');
  var campo = doc.createElement('input');
  campo.type = 'text';
  campo.className = 'term-campo';
  campo.setAttribute('role', 'combobox');
  campo.setAttribute('aria-expanded', 'true');
  campo.setAttribute('aria-controls', 'term-lista');
  campo.setAttribute('aria-autocomplete', 'list');
  campo.setAttribute('autocomplete', 'off');
  campo.setAttribute('spellcheck', 'false');
  campo.setAttribute('aria-label', 'Buscar comando');
  campo.placeholder = 'Tela, ativo, tempo gráfico ou ação';
  var listaEl = doc.createElement('ul');
  listaEl.id = 'term-lista';
  listaEl.className = 'term-lista';
  listaEl.setAttribute('role', 'listbox');
  listaEl.setAttribute('aria-label', 'Comandos');
  var rodape = doc.createElement('div');
  rodape.className = 'term-rodape';
  rodape.textContent = '↑ ↓ para escolher · Enter abre · Esc fecha';
  caixa.appendChild(campo);
  caixa.appendChild(listaEl);
  caixa.appendChild(rodape);
  fundo.appendChild(caixa);
  doc.body.appendChild(fundo);

  function desenhar() {
    visiveis = filtrar(comandos, campo.value);
    if (ativo >= visiveis.length) ativo = Math.max(0, visiveis.length - 1);
    listaEl.textContent = '';
    if (!visiveis.length) {
      var vazio = doc.createElement('li');
      vazio.className = 'term-vazio';
      vazio.textContent = 'Nenhum comando com esse nome.';
      listaEl.appendChild(vazio);
      campo.removeAttribute('aria-activedescendant');
      return;
    }
    var grupoAtual = '';
    visiveis.forEach(function (c, i) {
      if (c.grupo !== grupoAtual) {
        grupoAtual = c.grupo;
        var g = doc.createElement('li');
        g.className = 'term-grupo';
        g.setAttribute('role', 'presentation');
        g.textContent = c.grupo;
        listaEl.appendChild(g);
      }
      var li = doc.createElement('li');
      li.id = 'term-op-' + c.id;
      li.className = 'term-op';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', i === ativo ? 'true' : 'false');
      var r = doc.createElement('span');
      r.className = 'term-rotulo';
      r.textContent = c.rotulo;
      li.appendChild(r);
      if (c.dica) {
        var d = doc.createElement('span');
        d.className = 'term-dica';
        d.textContent = c.dica;
        li.appendChild(d);
      }
      li.addEventListener('mousemove', function () { if (ativo !== i) { ativo = i; marcarAtivo(); } });
      li.addEventListener('click', function () { executar(i); });
      listaEl.appendChild(li);
    });
    marcarAtivo();
  }
  function marcarAtivo() {
    var ops = listaEl.querySelectorAll('.term-op');
    Array.prototype.forEach.call(ops, function (o, i) { o.setAttribute('aria-selected', i === ativo ? 'true' : 'false'); });
    var atual = ops[ativo];
    if (atual) {
      campo.setAttribute('aria-activedescendant', atual.id);
      if (atual.scrollIntoView) { try { atual.scrollIntoView({ block: 'nearest' }); } catch (e) { /* navegador antigo */ } }
    }
  }
  function executar(i) {
    var c = visiveis[i];
    if (!c) return;
    fechar(false);
    c.run();
  }
  function abrir() {
    if (!fundo.hidden) return;
    focoAnterior = doc.activeElement;
    campo.value = '';
    ativo = 0;
    fundo.hidden = false;
    doc.documentElement.classList.add('term-aberto');
    desenhar();
    campo.focus();
  }
  function fechar(devolverFoco) {
    if (fundo.hidden) return;
    fundo.hidden = true;
    doc.documentElement.classList.remove('term-aberto');
    if (devolverFoco !== false && focoAnterior && focoAnterior.focus) { try { focoAnterior.focus(); } catch (e) { /* elemento saiu da página */ } }
  }

  campo.addEventListener('input', function () { ativo = 0; desenhar(); });
  campo.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (visiveis.length) { ativo = (ativo + 1) % visiveis.length; marcarAtivo(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (visiveis.length) { ativo = (ativo - 1 + visiveis.length) % visiveis.length; marcarAtivo(); } }
    else if (e.key === 'Home') { e.preventDefault(); ativo = 0; marcarAtivo(); }
    else if (e.key === 'End') { e.preventDefault(); ativo = Math.max(0, visiveis.length - 1); marcarAtivo(); }
    else if (e.key === 'Enter') { e.preventDefault(); executar(ativo); }
    else if (e.key === 'Escape') { e.preventDefault(); fechar(); }
    else if (e.key === 'Tab') { e.preventDefault(); } // o foco fica na paleta enquanto ela está aberta
  });
  fundo.addEventListener('mousedown', function (e) { if (e.target === fundo) fechar(); });

  /** Campo de texto em uso: "/" e Alt+número não roubam a digitação da pessoa. */
  function editando(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  }
  doc.addEventListener('keydown', function (e) {
    var k = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'k') {
      if (!dashboardVisivel() && fundo.hidden) return;
      e.preventDefault();
      if (fundo.hidden) abrir(); else fechar();
      return;
    }
    if (!fundo.hidden || !dashboardVisivel() || editando(e.target)) return;
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); abrir(); return; }
    // Alt+1 a Alt+9: pelo código da tecla, para funcionar em teclado ABNT e com AltGr fora (ctrlKey vem junto do AltGr).
    var m = /^Digit([1-9])$/.exec(e.code || '');
    if (m && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      var abas = doc.querySelectorAll('.dashboard-page nav.tabs a[data-screen]');
      var alvo = abas[Number(m[1]) - 1];
      if (alvo) { e.preventDefault(); alvo.click(); }
    }
  });

  // Botão "Comandos" na barra da plataforma: quem não usa teclado (celular) também abre a paleta.
  var barra = doc.querySelector('.dashboard-page .topbar-inner');
  if (barra) {
    var botao = doc.createElement('button');
    botao.type = 'button';
    botao.className = 'term-botao';
    botao.setAttribute('aria-haspopup', 'dialog');
    botao.setAttribute('aria-keyshortcuts', MAC ? 'Meta+K' : 'Control+K');
    var bt = doc.createElement('span');
    bt.textContent = 'Comandos';
    var kb = doc.createElement('kbd');
    kb.textContent = ATALHO;
    botao.appendChild(bt);
    botao.appendChild(kb);
    botao.addEventListener('click', abrir);
    barra.appendChild(botao);
  }

  // Linha de status, acima do aviso legal: versão do motor (do próprio motor carregado) e fonte dos dados do Ao vivo.
  var pagina = doc.getElementById('page-dashboard');
  if (pagina) {
    var status = doc.createElement('div');
    status.className = 'term-status';
    status.setAttribute('aria-label', 'Estado da plataforma');
    var motor = doc.createElement('span');
    motor.textContent = 'Motor ' + ((root.ArgosEngine && root.ArgosEngine.VERSION) || 'não carregado');
    var fonte = doc.createElement('span');
    fonte.className = 'term-fonte';
    var dica = doc.createElement('span');
    dica.className = 'term-status-dica';
    dica.textContent = ATALHO + ' abre os comandos · Alt 1 a 5 trocam de tela';
    status.appendChild(motor);
    status.appendChild(fonte);
    status.appendChild(dica);
    var aviso = pagina.querySelector('footer.disclaimer');
    if (aviso) pagina.insertBefore(status, aviso); else pagina.appendChild(status);
    var origem = doc.getElementById('lvSrcText');
    var copiar = function () {
      var t = origem ? origem.textContent.trim() : '';
      fonte.textContent = t ? 'Dados: ' + t : '';
      fonte.hidden = !t;
    };
    copiar();
    if (origem && root.MutationObserver) new root.MutationObserver(copiar).observe(origem, { childList: true, characterData: true, subtree: true });
  }

  root.ArgosTerminal = { abrir: abrir, fechar: fechar, comandos: function () { return comandos.slice(); }, filtrar: filtrar };
})(window);
