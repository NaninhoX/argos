// Calendário de pregão (ADR 0012, ponto 3): a noção de "próximo candle esperado" por classe de ativo.
// Módulo puro, sem I/O. Vive fora do motor: não muda a versão do `argos-engine`.
//  - 'cripto': exatamente `t + dt` (24h por dia, 7 dias por semana), igual ao comportamento anterior do Termômetro.
//  - 'b3': só candle diário (dt = 86400). Pula sábado, domingo e os dias sem pregão de renda variável de 2026.
//    Fora da cobertura (depois de 31/12/2026) ou com dt intradiário, lança `calendario_fora_da_cobertura`:
//    melhor recusar do que supor um calendário que não foi conferido.
//  - 'forex': lança `calendario_sem_fonte`. A regra do fim de semana aguarda fonte lida; não se implementa de memória.

export const CLASSES = Object.freeze(['cripto', 'b3', 'forex']);

/** Fonte do calendário da B3 (página oficial, lida em 04/12/2026). Cobertura confiável só até 2026-12-31. */
export const FONTE_B3 = Object.freeze({
  url: 'https://www.b3.com.br/pt_br/solucoes/plataformas/puma-trading-system/para-participantes-e-traders/calendario-de-negociacao/feriados/',
  lidaEm: '2026-12-04',
  cobertura: Object.freeze({ ate: '2026-12-31' }),
});

/** Dias sem pregão de renda variável em 2026 (B3). 2026-02-18 abre às 13h, mas há pregão. */
export const FERIADOS_B3_2026 = Object.freeze([
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-04-03', '2026-04-21', '2026-05-01', '2026-06-04',
  '2026-09-07', '2026-10-12', '2026-11-02', '2026-11-20', '2026-12-24', '2026-12-25', '2026-12-31',
]);
const FERIADOS = new Set(FERIADOS_B3_2026);
const DIA = 86400;

const erro = (codigo, msg) => Object.assign(new Error(msg), { code: codigo });

/** Classe de ativo de uma série. Hoje só há dados da Binance (BTCUSDT, ETHUSDT, SOLUSDT): sempre 'cripto'. */
export function classeDaSerie(_symbol) {
  return 'cripto';
}

const isoDia = (tSec) => new Date(tSec * 1000).toISOString().slice(0, 10);

function proximoB3(tSec, dtSec) {
  if (dtSec !== DIA) throw erro('calendario_fora_da_cobertura', 'b3: só candle diário (dt = 86400) nesta versão');
  if (isoDia(tSec) > FONTE_B3.cobertura.ate) throw erro('calendario_fora_da_cobertura', `b3: ${isoDia(tSec)} fora da cobertura (até ${FONTE_B3.cobertura.ate})`);
  let t = tSec;
  for (;;) {
    t += DIA;
    const dia = isoDia(t);
    if (dia > FONTE_B3.cobertura.ate) throw erro('calendario_fora_da_cobertura', `b3: ${dia} fora da cobertura (até ${FONTE_B3.cobertura.ate})`);
    const sem = new Date(t * 1000).getUTCDay();
    if (sem !== 0 && sem !== 6 && !FERIADOS.has(dia)) return t;
  }
}

/** Instante (segundos) de abertura do próximo candle esperado depois do candle que abre em `tSec`. */
export function proximoCandle(classe, tSec, dtSec) {
  if (classe === 'cripto') return tSec + dtSec;
  if (classe === 'b3') return proximoB3(tSec, dtSec);
  if (classe === 'forex') throw erro('calendario_sem_fonte', 'forex: regra do fim de semana aguarda fonte');
  throw erro('calendario_classe_desconhecida', `classe desconhecida: ${String(classe)}`);
}

/** A janela [i, i+hold] de `tArr` tem todos os candles esperados, sem buraco? */
export function janelaContigua(classe, tArr, i, hold, dtSec) {
  for (let j = i; j < i + hold; j++) if (tArr[j + 1] !== proximoCandle(classe, tArr[j], dtSec)) return false;
  return true;
}
