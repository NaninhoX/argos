// Auditoria de ferramenta do Argos AI (api/argos-ai.js, dbAudit): a gravação em tool_audit tem o mesmo prazo do
// query_log. Banco lento ou parado não segura a conversa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dbAudit } from '../api/argos-ai.js';
import { LIMITE_GRAVACAO_MS } from '../lib/query-log.js';

const evento = {
  type: 'tool_call',
  at: '2026-12-05T12:00:00.000Z',
  requestId: '00000000-0000-4000-8000-000000000000',
  name: 'detalhar_setup',
  arguments: {},
  context: { symbol: 'BTCUSDT', timeframe: '4h' },
  resultHash: 'abc',
  model: 'm',
  latencyMs: 1,
};
const env = { DATABASE_URL: 'x' };
const nunca = () => new Promise(() => {});

async function medir(resolve) {
  let guarda;
  const t0 = Date.now();
  const r = await Promise.race([
    dbAudit(env, resolve)(evento).then(() => 'voltou'),
    new Promise((res) => { guarda = setTimeout(() => res('preso'), LIMITE_GRAVACAO_MS + 1500); }),
  ]);
  clearTimeout(guarda);
  return { r, ms: Date.now() - t0 };
}

test('tool_audit: insert que não responde não segura a conversa', async () => {
  const { r, ms } = await medir(async () => ({ query: nunca }));
  assert.equal(r, 'voltou', 'esperou ' + ms + ' ms');
});

test('tool_audit: banco que não abre também respeita o prazo', async () => {
  const { r, ms } = await medir(nunca);
  assert.equal(r, 'voltou', 'esperou ' + ms + ' ms');
});

test('tool_audit: banco rápido grava a linha antes de devolver', async () => {
  const consultas = [];
  await dbAudit(env, async () => ({ query: async (sql) => { consultas.push(sql); return { rows: [] }; } }))(evento);
  assert.equal(consultas.length, 1);
  assert.match(consultas[0], /insert into tool_audit/);
});
