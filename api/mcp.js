// Função da Vercel: POST /api/mcp (servidor MCP de evidência, fechado; item 68). Só adapta requisição e resposta; a lógica
// está no handler. Contrato: docs/api-mcp.md.
import { handleMcp } from '../lib/handlers/mcp.js';
import { observa } from '../lib/observa.js';

async function handler(req, res) {
  // Na Vercel, ler req.body com JSON quebrado lança 400 antes de o código ser conferido: aqui o erro vira corpo inválido,
  // e o handler confere o código primeiro (sem código, 401; com código, -32700).
  let body;
  try { body = req.body; } catch { body = '{'; }
  const out = await handleMcp({ method: req.method, headers: req.headers || {}, body });
  for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
  if (out.body === null) return res.status(out.status).end();
  return res.status(out.status).json(out.body);
}

export default observa('/api/mcp', handler);
