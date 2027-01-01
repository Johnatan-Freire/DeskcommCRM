# Consultas rápidas dentro das regras do CRM

## Organização primeiro

Toda consulta em tabela com `organization_id` filtra por ele, e o índice começa por ele. Depois vêm as colunas de igualdade e, por último, a de intervalo ou ordenação.

```sql
create index if not exists idx_<tabela>_org_status_criado
  on public.<tabela> (organization_id, status, created_at desc);

select id, status, created_at
from public.<tabela>
where organization_id = $1 and status = $2
order by created_at desc, id desc
limit 50;
```

- Em `join`, a organização entra nas duas tabelas: `on c.id = a.contact_id and c.organization_id = a.organization_id`.
- Veja antes se já existe índice que atenda: procure a tabela em `supabase/baseline.sql`.
- Índice também custa: atrasa gravação e ocupa disco. Não crie "por garantia".

## Índice é mudança de schema

Segue a tripla descrita em `deskcomm-doutrina`: migration, apêndice idempotente no baseline e linha no `MANIFEST.md`.

- `create index` comum bloqueia gravação na tabela enquanto roda. Em tabela grande, avise e peça decisão.
- `concurrently` evita esse bloqueio, mas não roda dentro de transação. O projeto não usa hoje: confira como a migration é aplicada e pergunte antes de introduzir.
- Índice único novo exige corrigir os dados repetidos antes, na migration e no baseline.

## Chaves, cursor e busca

- Identificador é UUID v4. Nos exemplos, leia `uuid[]` no lugar de `bigint[]`. UUID v4 não tem ordem de tempo: o cursor usa `(created_at, id)`, nunca só `id`.
- Paginação da API usa o cursor opaco do projeto. Não exponha os valores crus.
- Busca por trecho de texto: o projeto já usa `pg_trgm` com índice GIN. Siga esse caminho antes de propor busca textual.

## Gravação

- Mensagem e evento externo: `unique (organization_id, external_id)`, tratando o erro `23505`. O alvo do `on conflict` inclui `organization_id`.
- Não aplique `on conflict do update` onde a repetição deve ser ignorada.
- Consulta com service role não passa por RLS: o filtro de `organization_id` é obrigatório no código.
