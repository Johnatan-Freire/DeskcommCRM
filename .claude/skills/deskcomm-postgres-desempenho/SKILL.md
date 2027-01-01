---
name: deskcomm-postgres-desempenho
description: 'Lentidão em consultas Postgres do DeskcommCRM (plano, índice, paginação, consulta repetida por item, espera por bloqueio). Use só quando o problema relatado for demora. Criar ou alterar tabela, coluna, policy ou permissão é com a deskcomm-doutrina.'
license: MIT
metadata:
  origem: supabase/agent-skills, supabase-postgres-best-practices, commit c9be0e931b
  adaptacao: ver ORIGEM.md
---

# Desempenho de consultas Postgres no DeskcommCRM

O `CLAUDE.md` e a skill `deskcomm-doutrina` prevalecem. Esta skill só trata de desempenho. RLS, permissão de função e isolamento entre organizações são assunto deles: não mude nada disso para ganhar tempo.

Toda consulta sugerida filtra `organization_id`, inclusive nas tabelas do `join`, e o índice começa por ele. Se a consulta original não filtra, avise: é falha de isolamento, não só de lentidão.

Leia `references/regras-do-crm.md` antes de propor índice ou consulta.

## Como trabalhar

1. Pegue a consulta real, os filtros e o tamanho aproximado da tabela.
2. Peça o plano com `explain` em banco local ou descartável. `explain analyze` **executa** o comando: nunca em escrita fora de `begin … rollback`, e nunca em produção sem autorização do dono.
3. Ache a causa na tabela e abra só a referência dela.
4. Proponha uma mudança, compare os dois planos e relate o que não mediu.

| Sintoma | Referência |
|---|---|
| Ler o plano | `references/monitor-explain-analyze.md` |
| Lê a tabela inteira | `references/query-missing-indexes.md`, `references/schema-foreign-key-indexes.md` |
| Filtro por mais de uma coluna | `references/query-composite-indexes.md` |
| Sempre o mesmo filtro fixo | `references/query-partial-indexes.md` |
| Índice usado, mas ainda busca muitas linhas | `references/query-covering-indexes.md` |
| Uma consulta por item | `references/data-n-plus-one.md` |
| Página distante lenta | `references/data-pagination.md` |
| Consulta e depois grava | `references/data-upsert.md` |
| Workers esperando a mesma linha | `references/lock-skip-locked.md` |
| Filtro dentro de JSONB | `references/advanced-jsonb-indexing.md` |

As referências vieram em inglês e usam `bigint` nos exemplos. No CRM, valem as regras do arquivo acima.

Configuração do servidor (`alter system`, tempos limite, número de conexões, zerar estatísticas) não se altera. Se parecer a causa, relate.
