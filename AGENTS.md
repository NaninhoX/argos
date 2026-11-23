# Regras para agentes neste repositório (Antigravity, Codex e outros)

Leia antes de alterar qualquer arquivo. Valem para todo agente que não seja a sessão principal do Claude Code, que revisa e publica.
O mapa completo do projeto está em `CLAUDE.md`. Leia a parte que toca a sua tarefa.

O repositório é **público**, e cada push em `main` vira deploy em produção na Vercel. Por isso a sua entrega para no diff:
quem revisa, commita e publica é a sessão principal, depois da aprovação do Michel.

## 1. Nunca faça

- **Commit, push, merge, deploy**, branch remota, ou qualquer mudança em Vercel, GitHub, segredos e variáveis de ambiente.
- **Editar arquivo protegido** sem o pedido estar escrito, com nome e linha, no plano aprovado:
  - `lib/compliance.js`: o `DISCLAIMER_PADRAO` é texto jurídico e nunca é reescrito. As regras de vocabulário só podem ganhar regra nova, nunca perder ou afrouxar uma.
  - `engine/**`: lógica estatística, versão do motor e paridade 72 de 72.
  - Migrações do banco, `tools/migrate.mjs` e tudo que grava em produção (`api/cron/**`, `lib/jobs/**`).
  - `web/js/config.js` (endereço de contato e modo do LLM), `vercel.json`, `.github/workflows/**` e as dependências do `package.json`.
  - `docs/estudo-*-pre-registro.*`: têm hash publicado, e mudar uma vírgula quebra o pré-registro.
  - ADRs existentes em `docs/adr/`. Uma ADR nova pode ser proposta, marcada como "proposta".
- **Inventar ou trocar endereço** (domínio, e-mail, URL, endpoint). Se o plano pedir a troca, prove que o endereço existe (DNS ou HTTP) e cole a prova no relatório. Sem prova, não troque.
- **Mudar um teste para ele passar.** Teste que protege texto canônico, versão do motor, número de estudo, regra de conformidade ou endereço é contrato. Se ele falhou, a sua mudança é que está errada.
- **Adicionar dependência, CDN, framework ou biblioteca de terceiros** (ADR 0001). Isso inclui WebGL e three.js.
- **Gravar no repositório** resultado de estudo (nem resumido, do tipo "não se sustentou"), valuation, captação, quadro societário, dados pessoais ou e-mail de pessoa.

## 2. Escopo

- Toque só nos arquivos e itens do plano aprovado.
- Achou outro problema? **Não corrija.** Liste em "Achado fora do escopo", no relatório.
- Se uma mudança fora do plano for indispensável para o plano funcionar, ela entra na seção "Feito fora do plano", com o motivo. Nunca em silêncio.

## 3. Arquivos

- UTF-8 sem BOM, quebra de linha **LF** (nunca CRLF; no Windows, confira o editor). Prova: `git diff --stat` e `git diff --ignore-cr-at-eol --stat` têm de dar o mesmo número de linhas.
- HTML sem `style=` inline e sem `<script>` embutido (a política de conteúdo do `vercel.json` bloqueia).
- Movimento só com `transform` e `opacity`, desligando com `prefers-reduced-motion` e `?motion=off` (`web/css/motion.css`).

## 4. Texto que aparece no site, no relatório ou no Argos AI

- Nada de recomendação, ordem, sinal, promessa de retorno, nem alvo ou stop como instrução. Rode `npm run lint:compliance`. Ele precisa terminar sem achado, e o achado não se resolve com `compliance-ignore`.
- O Argos AI está "configurado e integrado". Nunca escreva "rodando" nem "gerando relatórios".
- Aviso legal: use o `DISCLAIMER_PADRAO` como está. Na landing pública vale a variante aprovada em 23/11/2026: "usuário" no lugar de "CONTRATANTE" e sem "sob este Contrato". Nenhuma outra variação.
- Use só os números que já estão no repositório (estudo v1.1, contagens, versões). Não recalcule, não arredonde de outro jeito, não invente número novo.

## 5. Antes de entregar

- `npm test` **completo** (o `test:fast` não basta) e `npm run lint:compliance`. Cole o resumo real (tests, pass, fail).
- Mexeu no front: abra no navegador em desktop e em 375 px, nos temas claro e escuro e com `?motion=off`. O console tem de estar sem erro e a página sem rolagem lateral.
- Cole `git status --short` e `git diff --stat` no relatório.

## 6. Relatório de entrega (obrigatório, nesta ordem)

1. **Todos** os arquivos alterados, iguais ao `git diff --stat`. Arquivo alterado que não aparece no relatório é erro de entrega.
2. Uma linha por arquivo: o que mudou.
3. "Feito fora do plano" e "Achado fora do escopo".
4. "Decisões do Michel": texto jurídico, endereço, preço, número, publicação.
5. A saída real dos testes e do linter.
6. Nada de afirmar sem prova ("alinhado ao canônico", "100%", "zero erros"). Se não conferiu, escreva "não conferido".

## Por que estas regras existem

Na entrega do redesenho da landing, em 23/11/2026, a revisão barrou quatro coisas:
- o e-mail de contato tinha sido trocado para um domínio que não existe, e o formulário perderia os contatos;
- o `DISCLAIMER_PADRAO` tinha sido reescrito, e o teste dele foi ajustado para passar;
- o relatório dizia "alinhado ao canônico", e não estava;
- os 19 arquivos vieram em CRLF, e mudanças em `lib/compliance.js`, `lib/ai/tools.js` e `web/js/live.js` não constavam do relatório.
