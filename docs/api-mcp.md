# Servidor MCP de evidência (`/api/mcp`) — FECHADO

Item 68 do Roadmap Unificado v1-01/12. Agentes de IA consultam o Argos pelo Model Context Protocol (MCP) e recebem veredito,
intervalo e prova. **A rota está fechada até haver parecer jurídico (item 6): sem link no site, sem divulgação, sem plano
nem preço.** Só entra quem tem código de acesso.

## O que é e o que não é

- Quatro ferramentas, todas só de leitura (`readOnlyHint: true`), que repassam a saída de handlers que já existem:

| Ferramenta | Entrada | Devolve | Fonte |
|---|---|---|---|
| `consultar_analise` | `symbol`, `timeframe`, opcionais `mode`, `tgt`, `stp`, `hold`, `windowDays` | o mesmo JSON de `/api/analyze` (sem `ms` e `cacheHit`, que não vêm do motor) | `lib/handlers/analyze.js` |
| `listar_setups` | o mesmo recorte | por setup: veredito, N, N efetivo, taxa de acerto, IC 95%, taxa-base, p bicaudal, q (Benjamini-Hochberg), walk-forward; mais `resultHash` e `data.hash` | o mesmo resumo, campo a campo |
| `consultar_prova` | `id` (UUID) **ou** `hash` (SHA-256) | o mesmo JSON de `/api/proof?id=` ou `?hash=`: texto canônico, `hashOk`, caminho de Merkle, raiz do dia, manifesto, recibo OTS e desfecho | `lib/handlers/proof.js` |
| `consultar_placar` | nenhuma | contagens do registro prospectivo do Termômetro (registradas, resolvidas, em aberto, desfechos, data do primeiro registro, por série) e a calibração interna do motor (N, ECE, BSS, Brier, veredito contra o acaso). Sem alertas, limiares nem estado de ingestão: isso fica no painel do dono. Não é desempenho nem projeção | `lib/handlers/termometro-status.js` (`lerPlacar`, a mesma leitura do painel `/saude`) |

- O cliente (e o LLM do cliente) não calcula nada: todo número vem do motor `argos-engine`, sem conta, arredondamento nem
  conversão no servidor MCP. Proporções vêm entre 0 e 1 (0,523 = 52,3%). `tests/mcp.test.js` confere que todo número das
  saídas existe na saída do motor.
- Não há ferramenta de recomendação, de execução de ordem, de carteira nem de escrita. "Alvo" e "stop" são só parâmetros da
  regra de saída do teste.
- Toda saída de ferramenta leva o `disclaimer` padrão (`lib/compliance.js`); as instruções do servidor também.

## Acesso

Mesmo código das outras rotas fechadas, no cabeçalho `x-argos-code`: o código geral (`ARGOS_ACCESS_CODE`) ou um código de
cliente criado por Michel com `node tools/acesso.mjs criar --rotulo "…" [--dias N]`. O uso aparece em
`node tools/acesso.mjs uso` com a rota `mcp`.

| Situação | Resposta |
|---|---|
| código ausente ou errado | `401`, erro JSON-RPC `-32001`, `data.code = "nao_autorizado"` |
| produção sem código configurado | `503`, `data.code = "not_configured"` |
| banco fora ao conferir código de cliente | `503`, `data.code = "indisponivel"` (nunca libera) |
| `GET` ou `DELETE` | `405`, `allow: POST` |
| cabeçalho `Origin` de outro site | `403` (proteção contra DNS rebinding; origens extras em `ARGOS_MCP_ORIGINS`, separadas por vírgula) |

Nunca escreva o código em arquivo versionado, chat ou print. Nos exemplos abaixo ele vem de uma variável de ambiente.

## Protocolo

Streamable HTTP, uma mensagem JSON-RPC 2.0 por `POST`, resposta sempre `application/json` (sem SSE, sem sessão, sem
`Mcp-Session-Id`). Lote (array) é recusado com `-32600`. Atende as duas eras da especificação:

- **2025-11-25 e 2025-06-18**: `initialize` → `notifications/initialized` (202 sem corpo) → `tools/list` → `tools/call`.
  A versão pedida é devolvida se for uma dessas; senão, `2025-11-25`. A `2025-03-26` fica de fora porque exigia aceitar lote.
- **2026-07-28**: sem handshake. `server/discover` (opcional para o cliente) devolve `supportedVersions`, `capabilities` e
  as instruções. Toda requisição leva `MCP-Protocol-Version: 2026-07-28` e `Mcp-Method`; `tools/call` leva também
  `Mcp-Name`. Cabeçalho ausente ou diferente do corpo: `400` com `-32020`. Versão desconhecida: `400` com `-32022` e
  `data.supported`.

`tools/list` devolve `ttlMs: 300000` e `cacheScope: "private"`. Método desconhecido: `-32601` (HTTP 404 na 2026-07-28; 200
na era anterior, onde 404 significaria sessão expirada). Ferramenta desconhecida ou `arguments` que não é objeto: `-32602`.
Entrada inválida para o motor (ativo fora da lista, regra fora dos limites), prova inexistente ou falha interna volta como
resultado com `isError: true`, o `erro` do handler e o disclaimer, para o agente corrigir ou repetir a chamada. Campo a mais
nos argumentos é ignorado (só os campos do esquema chegam ao handler). O 401 não traz `WWW-Authenticate`: o acesso é por
código fixo no cabeçalho, sem OAuth.

Fontes da especificação, lidas em 02/12/2026:
[Streamable HTTP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http),
[changelog 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog),
[versionamento e compatibilidade](https://modelcontextprotocol.io/specification/2026-07-28/basic/lifecycle),
[server/discover](https://modelcontextprotocol.io/specification/2026-07-28/server/discover),
[ferramentas](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).

## Conectar um cliente MCP

`<host>` é o endereço do Argos que Michel passar junto com o código. O endereço da rota é `https://<host>/api/mcp`.

Claude Code:

```
claude mcp add --transport http argos https://<host>/api/mcp --header "x-argos-code: $ARGOS_CODE"
```

Cliente que lê configuração em JSON (o formato mais comum, com cabeçalho fixo):

```json
{
  "mcpServers": {
    "argos": {
      "type": "http",
      "url": "https://<host>/api/mcp",
      "headers": { "x-argos-code": "${ARGOS_CODE}" }
    }
  }
}
```

Conferência à mão (era 2025):

```
curl -s https://<host>/api/mcp -H "content-type: application/json" -H "accept: application/json, text/event-stream" \
  -H "x-argos-code: $ARGOS_CODE" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"listar_setups","arguments":{"symbol":"BTCUSDT","timeframe":"4h"}}}'
```

Era 2026-07-28: os mesmos corpos, mais `-H "MCP-Protocol-Version: 2026-07-28" -H "Mcp-Method: tools/call" -H "Mcp-Name: listar_setups"`.

## Limites conhecidos

- Limite de 30 chamadas por minuto por código de acesso (chave `mcp:<ref>`, conferida depois da autenticação; o código
  geral é um código só). Passou do limite: HTTP 429 com `retry-after` e erro JSON-RPC com `data.code: "limite_de_taxa"`.
  Banco fora ou lento: o limite cai na memória da instância, nunca libera sem limite. Antes de abrir para qualquer
  cliente externo, rever o valor junto com o parecer.
- `consultar_analise` com `live` padrão completa a série com a Binance, como `/api/analyze`; a fonte usada sai em `data.source`.
- A prova do dia inteiro (`?day=`) e o recibo binário `.ots` continuam só em `/api/proof`.
