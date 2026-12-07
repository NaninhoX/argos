# Argos — repositório de código da Stratum Research

Motor estatístico (`argos-engine`) e serviços do Argos Sentinel / Argos AI. Você atua como arquiteto e engenheiro. O dono do produto é Michel (trate por "Senhor", português do Brasil, direto e seco).

## Limites permanentes (valem para código, textos, testes e saídas de LLM)

- A Stratum vende research e análise estatística. Nunca recomendação: nenhuma saída diz ao usuário o que fazer com o dinheiro (comprar, vender, entrar, sair, tamanho de posição, preço-alvo). "Alvo" e "stop" só aparecem como parâmetros da regra de saída do teste (ex.: "alvo 2×ATR, stop 1×ATR").
- Sem performance fee, sem custódia, sem acesso a conta ou carteira de cliente, sem promessa de retorno.
- O LLM nunca calcula nem inventa número. Todo número exibido vem do motor.
- Nenhum dado de cliente vai ao provedor de LLM. Nenhuma chave no código; segredos só em variáveis de ambiente.
- Toda saída a cliente ou investidor leva o disclaimer padrão (`lib/compliance.js`).
- Não citar "Astra" nem "DeepSeek V4.1" como produto ou benchmark. DeepSeek é só provedor de infraestrutura.

## Arquitetura

- `engine/` — módulo puro (sem rede, sem banco, sem relógio). Entra série de candles + configuração, sai objeto determinístico. Não alterar a lógica estatística sem registrar no `CHANGELOG.md` e subir a versão (SemVer).
- `lib/` — código de servidor reutilizável (hash canônico, Merkle, banco, IA, conformidade). Handlers puros em `lib/handlers/`.
- `api/` — funções da Vercel, finas: só adaptam requisição/resposta para os handlers.
- `db/migrations/` — SQL puro, numerado, só para frente. A tabela `previsoes` é append-only.
- `web/` — front estático. `legacy/` — HTML original da demo v1.1 (referência, não editar).
- `tests/` — `node:test`, sem framework. `tools/` — scripts de linha de comando.
- `docs/adr/` — decisões de arquitetura.

## Convenções

- Node ≥ 22 (como em `package.json`), módulos ES (`"type": "module"`), JavaScript com JSDoc. Sem TypeScript, sem ORM, sem framework web.
- Identificadores em inglês; comentários e textos ao usuário em português. Seguir o estilo do arquivo vizinho.
- Dependências: o mínimo. Não acrescentar pacote sem necessidade clara; registrar o motivo no PR ou no relatório.
- Testes: `npm test` roda tudo; `node --test tests/<arquivo>` roda um. O teste de paridade com o legado é lento (dezenas de segundos).
- Nunca "ajustar" um teste de regressão para passar: diferença de resultado se investiga.

## Comandos

```
npm test                 # todos os testes (~20 s)
npm run lint:compliance  # linter de conformidade
npm run dev              # servidor local (web + api) em http://localhost:3000
npm run build:web        # gera web/js/engine.js e web/data/*.js a partir de engine/ e data/
node tools/versionar-web.mjs  # põe ?v=<hash> nos CSS e JS dos HTML (roda só no deploy; não commitar o resultado)
npm run migrate          # aplica db/migrations (usa DATABASE_URL)
node tools/extract-html.mjs   # regenera legacy/blocks a partir do HTML original
```

## Front

`web/index.html` e `web/js/{nav,live,platform,boot}.js` são fonte editável (saíram do HTML legado por `tools/split-web.mjs`, uma vez). `web/js/engine.js`, `web/data/snapshot/<SIMBOLO>_<tf>.js` (uma série por arquivo) e `web/data/study.js` são gerados: não editar. O front ainda calcula no navegador com o mesmo motor; o servidor expõe `/api/analyze` com resultado idêntico.

Carregamento (ADR 0011): a landing não baixa a plataforma. Ela carrega `tema.js`, `motion.js`, `landing-motion.js`, `platform-motion.js`, `estrutura.js`, `carregador.js`, `nav.js`, `site.js` (matriz do estudo e dicas), `tabela-72.js`, `config.js`, `contato.js` e `boot.js` (só roteia). O resto (gráfico, motor, `live.js`, `heatmap.js`, `platform.js`, `terminal.js` com `css/terminal.css` (paleta Ctrl+K, atalhos Alt+1 a 5 e linha de status, item 59), `ao-vivo-terminal.js` com `css/ao-vivo-terminal.css` (Ao vivo em painéis: séries, abas dos resultados e resumo do setup; não calcula nada), `laboratorio.js` com `css/laboratorio.css` (Laboratório, ex-Sandbox, primeira aba: monta regra sem código como Pine visível, item 63) e as séries) entra pela primeira abertura da plataforma, via `ArgosCarga.plataforma()` em `js/carregador.js`; as séries que faltam vêm em segundo plano, e quem lê uma série espera `ArgosCarga.serie(sym, tf)`. Arquivo novo que a plataforma precise entra na lista do carregador, como literal (o deploy põe `?v=<hash>` nele, `tools/versionar-web.mjs`). Nada de `onclick` nem `<script>` embutido no HTML: a política de conteúdo do `vercel.json` só aceita script do próprio site (`tests/web-static.test.js`); ação de link ou botão vai por `data-acao`, `data-caso` ou `data-tela` (`nav.js`). Cache: CSS, JS e dados com `?v=` ficam um ano no navegador; `/api/analyze` e `/api/candles` ficam 60 s na CDN.

CSS em `web/css/`, nesta ordem (a ordem é a cascata): `fonts.css`, `base.css`, `landing.css` (tudo sob `#page-landing`), `platform.css`, `extras.css`, `heatmap.css`, `brand.css`, `motion.css`, `landing-motion.css`, `platform-motion.css`, `estrutura.css` (menu lateral da plataforma a partir de 1100 px, caminho no topo montado por `js/estrutura.js`, e comandos da tabela dos 72 testes de `js/tabela-72.js`). `index.html` não tem `<style>` embutido (`tests/web-static.test.js`). Fontes em `web/fonts/` (SIL OFL), sem chamada a terceiros. Tema: Papel por padrão (variáveis no `:root` de `base.css`) e escuro em `:root[data-theme="dark"]`, alternado por `web/js/tema.js` (carregado no `<head>`, global `ArgosTema`, evento `argos:tema`). Cor nova entra como variável nos dois blocos, nunca como valor fixo; gráfico que guarda cor em JavaScript lê `ArgosTema.cor('--nome')` e se redesenha no `argos:tema`. Texto em `var(--sans)`; `var(--mono)` só para código, hashes e Pine.

Movimento: `web/js/motion.js` (global `ArgosMotion`, carregado no `<head>`) e `web/css/motion.css`. Regras: três famílias (interface 160 ms, revelação 240–360 ms, crescimento de dado 360–480 ms); só `transform` e `opacity`; estado inicial escondido só sob `html.motion-ok`; número estatístico nunca conta de zero (`data-count` só aceita contagem inteira); sem biblioteca externa e sem acaso. Desliga com `prefers-reduced-motion` e `?motion=off`; `?motion=freeze:<ms>` congela as sequências num instante. `tests/motion.test.js` cobra essas regras em todo arquivo `*motion*`. O movimento da plataforma que não precisa mexer em `live.js` nem em `platform.js` fica em `web/js/platform-motion.js`, pendurado em dois eventos: `argos:screen` (nav.js, uma tela ficou visível) e `argos:result` (platform.js, resultado novo desenhado). Conferir animação no navegador com `?motion=freeze:<ms>` e capturas: o painel de pré-visualização não renderiza em tempo real.

Marca: Stratum Research & Analytics é a casa (desde 25/10/2026; antes Stratum Research), Argos Sentinel é o produto. Guia em `../_layout/marca/`; na web, `css/brand.css`, `img/stratum-simbolo.svg` e `favicon.svg`.

## Verificação que não pode regredir

- `tests/legacy-parity.test.js`: `engine/` é idêntico ao motor do HTML legado (72 combinações + análise completa das 9 séries).
- `tests/study-v1.1.test.js`: o motor reproduz o estudo publicado v1.1 inteiro: 72 células, p ajustado e veredito sobre os 72 testes, contagem 63/3/4/1/1 e calibração agregada (N 42.489, BSS, ECE).

- `tests/prospective.test.js`: a previsão prospectiva devolve os mesmos p e r da calibração do motor.

## Acesso

Rotas fechadas (`/api/argos-ai`, `POST /api/previsoes`, `/api/termometro/status`, `/api/mcp`) aceitam, no cabeçalho `x-argos-code`, o código geral (`ARGOS_ACCESS_CODE`) ou um código de cliente da tabela `acessos` (migração 002; só o SHA-256 fica no banco), conferidos em `lib/acesso.js`. Michel cria, lista, revoga e vê o uso com `node tools/acesso.mjs criar --rotulo "…" [--dias N] | listar | revogar --id N | uso` (precisa de `DATABASE_URL`; o código aparece uma vez, nunca o copie para chat ou repositório). O limite de chamadas do Argos AI fica no banco (`limite_taxa`) quando há banco e `ARGOS_IP_HASH_KEY`: a chave é HMAC-SHA256 do IP (`hashDoIpParaLimite`, prefixo `limite|`, sem mês). Sem a variável, ou com o banco fora ou lento, cai para a memória da instância (não compartilhada entre instâncias; nunca libera sem limite). Cada requisição ao handler do Argos AI grava uma linha em `query_log`, lida com `node tools/auditoria.mjs requisicao --id <uuid> | periodo --de --ate [--rota] [--linhas N]` (só leitura). Agendador do Termômetro: cron-job.org, configurado por Michel conforme `docs/cron-externo.md`. Servidor MCP de evidência (item 68): `POST /api/mcp`, JSON-RPC à mão nas eras 2025-06-18/2025-11-25 (`initialize`) e 2026-07-28 (`server/discover`), quatro ferramentas só de leitura sobre os handlers de análise, prova e placar do Termômetro, contrato em `docs/api-mcp.md`; fechado e sem link até haver parecer (item 6). São 11 funções em `api/`: o plano gratuito da Vercel aceita 12.

## Prova de previsão

Contrato em `docs/api-proof.md`. Cadeia: registro canônico → hash → caminho de Merkle → raiz do dia → manifesto → OpenTimestamps. O cliente nunca envia número: `POST /api/previsoes` roda o motor no servidor. `previsoes` é append-only; correção é linha nova. O recibo `.ots` sai de `lib/ots.js` (formato conferido contra a implementação de referência; não trocar por dependência). Fichas de pré-registro: `node tools/registrar-ficha.mjs hash|conferir|carimbar <ficha.json> ...` confere e carimba o hash canônico (`docs/registrar-ficha.md`); `carimbar` usa a rede e é decisão de Michel. Estudo v1.2: `node tools/estudo-v12.mjs --saida <arquivo fora do repositório>` roda UMA vez (decisão de Michel de 19/11/2026); `--so-fumaca` só prova que executa, sem taxa; o resultado nunca vai ao Git.

## Desenvolvimento local

Página interna `web/monitor.html` (item 64): regime e setups disparados nas 9 séries, depois de o servidor conferir o código em `/api/termometro/status`; sem link no site. `.env` (fora do Git, modelo em `.env.example`) com `DATABASE_URL=pglite://memory` dá banco em memória ao `npm run dev`: registrar veredito e abrir `verificar.html` funcionam sem conta de banco. A configuração do painel de pré-visualização fica em `../.claude/launch.json`.

## Estado

Em 19/11/2026 (874 testes no `npm test` e linter limpo depois do ciclo V3 e do ensaio da demo de 25/11, agentes do Relatório Estratégico em `docs/agentes.md`, só ferramenta de linha de comando, nenhum relatório real; antes dele, commit f1413ac com deploy lido READY; motor `argos-engine 1.3.0` em produção, conferido: a 1.2.0 promoveu a confluência e `iters` da cópia experimental e a 1.3.0 acrescenta os 7 setups do estudo v1.2 em funções próprias (`detectSetupsV12`, `analyzeSetupsV12`), sem mudar `analyze()`; o estudo v1.2 foi EXECUTADO em 19/11 com o script `tools/estudo-v12.mjs`, resultado interno e fora do Git, nunca citado fora da empresa; as migrações 003 e 004 foram aplicadas pelo build; `/api/analyze` responde 1.3.0), em produção na Vercel (alias público `argossentinel.vercel.app`, sem login; o endereço longo do projeto, `argos-ramonmichel8-8330s-projects.vercel.app`, fica atrás do login da Vercel): banco real (Neon, `DATABASE_URL`; o build aplica a migração com `tools/migrate.mjs --if-configured`), prova de previsão com ancoragem diária, Termômetro registrando (`docs/termometro.md`; diário pelo cron da Vercel e, desde 16/10 de hora em hora e, desde 19/10, duas vezes por hora (minutos 6 e 26) pelo GitHub Actions para o 1h (diagnóstico de 19/11: na prática o GitHub dispara só 3 a 4 vezes por dia, e pela API pública só passam as execuções que começam até 25 minutos depois da hora; as de 32 minutos em diante falham no passo "Chama o cron", coerente com a trava de atraso de 30 minutos; causa confirmada no log do Actions em 19/11 (execução de 08:42 UTC: HTTP 207, `registro_tardio` em BTC, ETH e SOL 1h); a saída prevista é o cron-job.org de `docs/cron-externo.md`, configurado por Michel), `docs/termometro-por-candle.md`; o 4h segue desligado) e Argos AI com ferramentas no servidor (S5, `lib/ai/tools.js`, contrato em `docs/api-argos-ai.md`). Provedor de LLM: OpenAI por padrão (`ARGOS_LLM_API_KEY`, `OPENAI_API_KEY` ou `DEEPSEEK_API_KEY`; `ARGOS_LLM_MODEL` obrigatório); desde 02/12/2026 o provedor em produção é a River, compatível com a API da OpenAI (`ARGOS_LLM_API_KEY`, `ARGOS_LLM_BASE_URL` e `ARGOS_LLM_MODEL` na Vercel; modelo DeepSeek V4.1-Flash, que é infraestrutura e nunca aparece como produto ou benchmark; o site só mostra `argos-ai`). O primeiro relatório real saiu em 02/12/2026 às 20:09 (Brasília). Dizer "rodando, como rascunho com revisão humana". Plano gratuito da Vercel: só cron diário e no máximo 2 crons. Push automático, autorizado por Michel em 15/10: `git push origin main` só com `npm test` e `npm run lint:compliance` verdes, avisando o commit e dizendo que o deploy não está verificado até ler `READY` na Vercel. Continua pedindo autorização: force-push, mudança na lógica estatística de `engine/` (versão SemVer e CHANGELOG), migração destrutiva e qualquer coisa que envolva segredos. Conferência completa do relatório real: `ARGOS_ACCESS_CODE=… node tools/teste-relatorio-real.mjs` (confere e imprime os textos; Michel lê antes de qualquer uso). Falta: teste no celular real e em 4G, motor em Web Worker (opcional), rodar `tools/teste-relatorio-real.mjs` com o LLM real, ler os termos de retenção de dados da River e decidir o aviso legal do relatório aberto do site (o `DISCLAIMER_PADRAO` de `lib/compliance.js` fala em "CONTRATANTE" e "este Contrato"; mudar o texto é decisão de Michel com o advogado). Pronto em código, com deploy ainda não lido (S5 adiantada, 15/11): limite do Argos AI com HMAC (`ARGOS_IP_HASH_KEY`; sem ela, memória por instância, e criar a chave na Vercel é de Michel e volta a ser prioridade), linha de `query_log` por requisição do Argos AI e `tools/auditoria.mjs`; nada disso foi visto em produção. Em 15/11 entraram: fontes em rem, remoção do caminho legado em `live.js`, `query_log` com `cache_hit` em `/api/analyze` (`lib/query-log.js`; `ip_hash` é HMAC com `ARGOS_IP_HASH_KEY` e fica **nulo enquanto Michel não criar essa variável na Vercel**; retenção de 90 dias; a gravação no banco real ainda não foi conferida), observabilidade de erros (`lib/observa.js` envolve toda rota de `api/`; log JSON sem corpo, IP nem segredo; `dbError` sem texto cru) e o código do backup do Neon (`node tools/backup-neon.mjs backup <arquivo fora do repositório> | verificar | restaurar`, `docs/backup.md`; nunca rodado contra produção, o primeiro backup real é de Michel). Ligar o 4h do Termômetro continua exigindo 24 h limpas do 1h e `ARGOS_POR_CANDLE=1h,4h` na Vercel. Plano completo em `../04_Produto_Argos/Stratum_Arquitetura_Sistemas_Plano_Sprints_v1-11-10.pdf`. A Stratum ainda não tem CNPJ.
