// Ao vivo em layout de terminal (item 59): cada função da tela antiga continua com o seu id, as abas têm painel,
// o código novo não calcula análise própria e entra pelo carregador da plataforma (ADR 0011).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const read = (...p) => readFileSync(join(WEB, ...p), 'utf8');
const html = read('index.html');
const aoVivo = html.slice(html.indexOf('<div id="dash-live"'), html.indexOf('<div id="dash-sandbox"'));
const js = read('js', 'ao-vivo-terminal.js');

test('ao vivo: todo id que o live.js procura na tela continua no HTML, uma vez só', () => {
  const ids = ['lvAsset', 'lvTf', 'lvMa', 'lvBb', 'lvVol', 'lvExit', 'lvRun', 'lvSrc', 'lvPair', 'lvPx', 'lvChg', 'lvZin', 'lvZout',
    'lvZfit', 'lvChart', 'lvLegend', 'lvFoot', 'lvRead', 'lvRegime', 'lvKv', 'lvPipeCard', 'lvPipe', 'lvBank', 'lvRegFilter',
    'lvDetail', 'lvTabEngine', 'lvTabAi', 'lvAskAi', 'lvCopy', 'lvDown', 'lvPrint', 'lvReport', 'lvScan'];
  for (const id of ids) assert.equal(aoVivo.split(`id="${id}"`).length, 2, id);
});

test('ao vivo: cada aba tem o seu painel, e só a primeira nasce aberta', () => {
  const abas = [...aoVivo.matchAll(/role="tab" id="tma-([a-z]+)" data-aba="([a-z]+)" aria-controls="tmp-([a-z]+)" aria-selected="(true|false)"/g)];
  assert.deepEqual(abas.map((m) => m[2]), ['setups', 'detalhe', 'calor', 'relatorio', 'registros']);
  for (const [, a, b, c, aberta] of abas) {
    assert.ok(a === b && b === c);
    const painel = new RegExp(`id="tmp-${a}" aria-labelledby="tma-${a}"( hidden)?>`).exec(aoVivo);
    assert.ok(painel, a);
    assert.equal(!painel[1], aberta === 'true', a);
  }
});

test('ao vivo: o terminal entra pelo carregador, depois do live.js e do mapa de calor', () => {
  const c = read('js', 'carregador.js');
  assert.match(c, /'css\/ao-vivo-terminal\.css'/);
  assert.ok(c.indexOf("'js/ao-vivo-terminal.js'") > c.indexOf("'js/heatmap.js'"));
  assert.doesNotMatch(html, /ao-vivo-terminal\.(js|css)/, 'a landing não baixa o terminal');
});

test('ao vivo: o código do terminal não roda o motor nem monta HTML por texto, e todo id que procura existe', () => {
  assert.doesNotMatch(js, /\.analyze\(|evaluateSetup|wilson\(|bayesWR/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|eval\(/);
  const criadosPeloLive = new Set(['lvHeatmap', 'lvRegs', 'lvOpenPine', 'lvRegBtn', 'lvRegBox']);
  const live = read('js', 'live.js') + read('js', 'heatmap.js');
  for (const [, id] of js.matchAll(/\$\('((?:tm|lv)[A-Za-z]+)'\)/g)) {
    if (criadosPeloLive.has(id)) assert.ok(live.includes(id), id);
    else assert.ok(html.includes(`id="${id}"`), id);
  }
});

test('ao vivo: período fora da amostra abaixo da referência é marcado, e índice fora da série não quebra', () => {
  const janela = { document: { getElementById: () => null, addEventListener() {} } };
  janela.window = janela;
  vm.runInNewContext(js, janela);
  const A = {
    d: { n: 3, t: [10, 20, 30] },
    setups: [{ id: 'X', wf: { available: true, walks: [{ from: 0, to: 1, testWR: 0.35, ref: 0.24 }, { from: 1, to: 99, testWR: 0.25, ref: 0.265 }] } }]
  };
  const p = Array.from(janela.ArgosPaineis.periodos(A, 'X'));
  assert.deepEqual(p.map((w) => w.abaixo), [false, true]);
  assert.equal(p[1].ate, 30);
  assert.equal(janela.ArgosPaineis.periodos(A, 'OUTRO').length, 0);
});

test('ao-vivo-terminal.css: só variáveis de tema', () => {
  const css = read('css', 'ao-vivo-terminal.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /:\s*#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /rgba?\(|hsla?\(/);
});
