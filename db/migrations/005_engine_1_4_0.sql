-- 005_engine_1_4_0.sql: registra a versão 1.4.0 do motor (Veredito Líquido v0, aditiva).
--
-- Só insere uma linha. Sem ela, todo registro novo do Termômetro e de POST /api/previsoes falharia por chave
-- estrangeira (engine_version references engine_versions), porque o resumo da análise grava engine: VERSION.
-- As linhas da 1.1.0 (001_init), 1.2.0 (003) e 1.3.0 (004) ficam: previsões antigas continuam válidas.

insert into engine_versions (version, notes)
values ('argos-engine 1.4.0', 'Veredito Líquido v0: expectância em R e retorno médio após custo em três níveis (taxa taker), custo de equilíbrio; aditiva, nenhum resultado bruto muda')
on conflict (version) do nothing;
