-- 006_previsoes_origem_laboratorio.sql: alarga o check de `previsoes.origin` para aceitar 'laboratorio'
-- (regra do próprio usuário, registrada por POST /api/previsoes com tipo 'regra').
--
-- Só troca o constraint: nenhuma linha é apagada ou alterada, e as origens antigas continuam valendo.
-- O nome previsoes_origin_check é o padrão do Postgres para o check de coluna declarado em 001_init.sql.
-- O runner (tools/migrate.mjs) já roda este arquivo numa transação, junto com o registro em schema_migrations.

-- Sem `if exists` de propósito: se o nome no banco for outro, a migração falha alto em vez de deixar dois checks.
alter table previsoes drop constraint previsoes_origin_check;
alter table previsoes add constraint previsoes_origin_check
  check (origin in ('demo', 'cliente', 'relatorio', 'termometro', 'indice', 'laboratorio'));
