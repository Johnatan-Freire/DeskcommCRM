-- 8008 — API Analytics, fase 2: funções agregadoras (decisão D1 do DSK-INT-02).
--
-- O QUE É. As funções `fn_analytics_*` são a ÚNICA porta da API Analytics
-- (`/api/v1/analytics/*`) para o dado da organização. Cada uma recebe a
-- organização como primeiro parâmetro — a organização do TOKEN, resolvida no
-- servidor, nunca vinda do cliente — e devolve SÓ agregados em jsonb: contagens,
-- somas e percentis. Nenhuma devolve nome, telefone, e-mail, texto de mensagem,
-- observação, campo personalizado nem id de contato ou de lead.
--
-- QUEM EXECUTA, E COM QUE PODER (ajuste DSK-INT-03.1). Duas identidades
-- dedicadas, nenhuma dona do banco, nenhuma superusuária:
--
--   * `analytics_executor` — a ÚNICA com que a API conecta
--     (`ANALYTICS_DB_URL`, só no servidor). Não lê tabela nenhuma: o único
--     privilégio é EXECUTE nas oito funções públicas abaixo. Nasce NOLOGIN; quem
--     opera a instalação liga o login com senha própria (o arquivo não carrega
--     credencial). Limite de conexões, `statement_timeout`, `lock_timeout` e
--     transação somente-leitura vêm do próprio papel, além do que o servidor
--     arma por transação.
--   * `analytics_leitor` — NOLOGIN, dona das funções, que são SECURITY DEFINER
--     com `search_path = pg_catalog, public, pg_temp`. Não tem privilégio em
--     tabela NENHUMA: lê só as visões de `analytics_privado`, que expõem só as
--     colunas usadas (nem nome, nem telefone, nem texto de mensagem) e só as
--     linhas da organização armada pela função em `analytics.organizacao`
--     (fail-closed: sem o valor, nenhuma linha). Sem BYPASSRLS, sem escrita.
--
-- Por que DEFINER e não INVOKER: com INVOKER quem conecta precisaria de SELECT
-- nas tabelas, e com SQL livre leria qualquer organização. Com DEFINER quem
-- conecta só alcança as funções; o poder de ler fica num papel sem login, preso
-- a colunas e a uma organização por transação, mesmo que um filtro explícito
-- falte no SQL abaixo (provado em `tests/invariants/analytics-agregadores.test.ts`).
-- O filtro explícito `organization_id = p_org` continua em TODA tabela do FROM,
-- inclusive nas dimensões e nas ligações: são duas cercas, não uma.
--
-- O que este desenho NÃO resolve: a organização ainda é escolhida por quem
-- chama. O banco não confere o token; a API resolve a organização a partir
-- dele e passa o uuid. Quem tiver a credencial do executor lê agregados de
-- qualquer organização — por isso ela mora só no servidor.
--
-- QUEM PODE EXECUTAR. Só `analytics_executor`, e só as oito públicas. As duas
-- origens de EXECUTE (grant a PUBLIC na criação e o default privilege do
-- Supabase a anon/authenticated/service_role) são revogadas; os auxiliares
-- (`__janela`, `__rotulo`) ficam só com a dona.
--
-- O QUE NÃO FAZEM. Não aceitam SQL, nome de tabela, coluna ou expressão do
-- cliente: os parâmetros são datas, um uuid de funil (conferido contra a
-- organização), um inteiro e enums fechados validados aqui e no servidor.
-- Não aplicam a supressão k: devolvem a contagem bruta AO SERVIDOR, que aplica
-- a supressão primária e a complementar num lugar só (`lib/analytics/medida.ts`)
-- antes de qualquer número sair. O cancelamento por tempo também não é daqui:
-- `SET statement_timeout` declarado numa função NÃO rearma o relógio da
-- instrução que já começou (provado em
-- `tests/invariants/analytics-agregadores.test.ts`); quem arma o teto é o
-- servidor, com `SET LOCAL statement_timeout` numa instrução ANTERIOR da mesma
-- transação somente-leitura.
--
-- SEM ÍNDICE NOVO (ajuste DSK-INT-03.1). A primeira versão criava
-- `idx_crm_leads_org_created_at`; no volume sintético o ganho foi pequeno e
-- nenhum no gargalo (`/funil`), e um `create index` sem `concurrently` dentro
-- da transação da atualização trava a escrita em `crm_leads` enquanto dura.
-- Fica para uma migration própria, se a medição numa cópia restaurada provar
-- necessidade (DDL candidata no relatório DSK-INT-03.1).
--
-- Idempotente: papéis e schema criados só se faltarem, `create or replace`
-- de função e de visão, revoke/grant. Funciona com o
-- `postgres` do Supabase, que não é superusuário (provado na imagem
-- supabase/postgres 17). Espelho no apêndice do `supabase/baseline.sql`.

-- ---------------------------------------------------------------------------
-- Janela [de, ate) no fuso da organização.
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics__janela(
  p_org uuid, p_de date, p_ate date, p_max_dias integer
)
returns table (fuso text, aviso text, de date, ate date, ini timestamptz, fim timestamptz)
language plpgsql
stable
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_fuso text;
  v_aviso text;
  v_ate date;
  v_de date;
begin
  select o.timezone into v_fuso from analytics_privado.organizations o where o.id = p_org;
  if not found then
    raise exception 'analytics:organizacao_inexistente' using errcode = '22023';
  end if;
  if v_fuso is null or not exists (select 1 from pg_timezone_names t where t.name = v_fuso) then
    v_fuso := 'America/Sao_Paulo';
    v_aviso := 'fuso_invalido_usado_padrao';
  end if;
  v_ate := coalesce(p_ate, (now() at time zone v_fuso)::date);
  v_de := coalesce(p_de, v_ate - 30);
  if v_de >= v_ate then
    raise exception 'analytics:periodo_invertido' using errcode = '22023';
  end if;
  if v_ate - v_de > p_max_dias then
    raise exception 'analytics:periodo_longo_demais' using errcode = '22023';
  end if;
  return query select v_fuso, v_aviso, v_de, v_ate,
    (v_de::timestamp at time zone v_fuso), (v_ate::timestamp at time zone v_fuso);
end;
$$;

-- Rótulo publicável de um vocabulário aberto (origem do lead). Só passa o que
-- tem cara de código de sistema; texto livre vira 'outra' e nunca sai.
create or replace function public.fn_analytics__rotulo(p text)
returns text
language sql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select case
    when p is null or btrim(p) = '' then 'sem_origem'
    when lower(btrim(p)) ~ '^[a-z0-9_]{1,40}$' then lower(btrim(p))
    else 'outra'
  end
$$;

-- ---------------------------------------------------------------------------
-- /saude
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_saude(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_ultima timestamptz;
  v_fila_mais_antiga timestamptz;
  v_fila_pendentes bigint;
  v_leads bigint;
  v_com_origem bigint;
  v_meta bigint;
  v_meta_ad bigint;
  v_meta_clid bigint;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  if not exists (select 1 from analytics_privado.organizations o where o.id = p_org) then
    raise exception 'analytics:organizacao_inexistente' using errcode = '22023';
  end if;

  select max(m.sent_at) into v_ultima
  from analytics_privado.messages m
  where m.organization_id = p_org and m.direction = 'inbound' and m.origem = 'ao_vivo';

  select min(e.created_at), count(*) into v_fila_mais_antiga, v_fila_pendentes
  from analytics_privado.event_log e
  where e.organization_id = p_org and e.status = 'pending';

  select
    count(*),
    count(*) filter (where l.source is not null and l.source not in ('', 'manual')),
    count(*) filter (where l.source = 'meta_ads'),
    count(*) filter (where l.source = 'meta_ads' and coalesce(l.source_metadata->>'ad_id', '') <> ''),
    count(*) filter (where l.source = 'meta_ads' and coalesce(l.source_metadata->>'ad_source_id', '') <> '')
  into v_leads, v_com_origem, v_meta, v_meta_ad, v_meta_clid
  from analytics_privado.crm_leads l
  where l.organization_id = p_org and l.created_at >= now() - interval '90 days';

  return jsonb_build_object(
    'medido_em', now(),
    'ultima_mensagem_recebida', v_ultima,
    'fila_de_eventos', jsonb_build_object(
      'pendentes', v_fila_pendentes,
      'atraso_segundos', case when v_fila_mais_antiga is null then 0
                              else floor(extract(epoch from now() - v_fila_mais_antiga))::bigint end
    ),
    'janela_de_cobertura_dias', 90,
    'leads_90d', v_leads,
    'leads_com_origem_90d', v_com_origem,
    'leads_meta_ads_90d', v_meta,
    'leads_meta_ads_com_ad_id_90d', v_meta_ad,
    'leads_meta_ads_com_ctwa_clid_90d', v_meta_clid
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- /leads — coorte por crm_leads.created_at
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_leads(
  p_org uuid, p_de date, p_ate date, p_granularidade text, p_agrupar_por text, p_funil uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  j record;
  v_total jsonb;
  v_serie jsonb := null;
  v_grupos jsonb := null;
  v_contatos bigint := null;
  v_passo interval;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  if p_granularidade not in ('total', 'dia', 'semana', 'mes') then
    raise exception 'analytics:granularidade_invalida' using errcode = '22023';
  end if;
  if p_agrupar_por is not null and p_agrupar_por not in ('origem', 'funil', 'anuncio', 'campanha') then
    raise exception 'analytics:agrupamento_invalido' using errcode = '22023';
  end if;
  select * into j from public.fn_analytics__janela(p_org, p_de, p_ate, 366);
  if p_granularidade = 'dia' and j.ate - j.de > 92 then
    raise exception 'analytics:granularidade_fina_demais' using errcode = '22023';
  end if;
  if p_funil is not null and not exists (
    select 1 from analytics_privado.crm_pipelines p where p.id = p_funil and p.organization_id = p_org
  ) then
    return jsonb_build_object('erro', 'funil_inexistente');
  end if;

  with coorte as (
    select l.created_at, l.status, l.pipeline_id, l.source, l.source_metadata
    from analytics_privado.crm_leads l
    where l.organization_id = p_org
      and l.created_at >= j.ini and l.created_at < j.fim
      and (p_funil is null or l.pipeline_id = p_funil)
  )
  select jsonb_build_object(
    'leads', count(*),
    'ganhos', count(*) filter (where c.status = 'won'),
    'perdidos', count(*) filter (where c.status = 'lost'),
    'abertos', count(*) filter (where c.status = 'open')
  ) into v_total from coorte c;

  if p_funil is null then
    select count(*) into v_contatos
    from analytics_privado.contacts ct
    where ct.organization_id = p_org
      and ct.created_at >= j.ini and ct.created_at < j.fim
      and ct.is_merged_into is null;
  end if;

  if p_granularidade <> 'total' then
    v_passo := case p_granularidade when 'dia' then interval '1 day'
                                    when 'semana' then interval '1 week'
                                    else interval '1 month' end;
    with coorte as (
    select l.created_at, l.status, l.pipeline_id, l.source, l.source_metadata
    from analytics_privado.crm_leads l
    where l.organization_id = p_org
      and l.created_at >= j.ini and l.created_at < j.fim
      and (p_funil is null or l.pipeline_id = p_funil)
  )
  , periodos as (
      select g::date as inicio
      from generate_series(
        date_trunc(case p_granularidade when 'dia' then 'day' when 'semana' then 'week' else 'month' end,
                   j.de::timestamp),
        (j.ate - 1)::timestamp, v_passo) g
    ),
    contados as (
      select date_trunc(case p_granularidade when 'dia' then 'day' when 'semana' then 'week' else 'month' end,
                        c.created_at at time zone j.fuso)::date as inicio,
             count(*) as leads,
             count(*) filter (where c.status = 'won') as ganhos,
             count(*) filter (where c.status = 'lost') as perdidos,
             count(*) filter (where c.status = 'open') as abertos
      from coorte c
      group by 1
    )
    select jsonb_agg(jsonb_build_object(
             'periodo', to_char(p.inicio, 'YYYY-MM-DD'),
             'leads', coalesce(k.leads, 0), 'ganhos', coalesce(k.ganhos, 0),
             'perdidos', coalesce(k.perdidos, 0), 'abertos', coalesce(k.abertos, 0))
           order by p.inicio)
    into v_serie
    from periodos p left join contados k on k.inicio = p.inicio;
  end if;

  if p_agrupar_por is not null then
    with coorte as (
    select l.created_at, l.status, l.pipeline_id, l.source, l.source_metadata
    from analytics_privado.crm_leads l
    where l.organization_id = p_org
      and l.created_at >= j.ini and l.created_at < j.fim
      and (p_funil is null or l.pipeline_id = p_funil)
  )
  , base as (
      select
        case p_agrupar_por
          when 'origem' then public.fn_analytics__rotulo(c.source)
          when 'funil' then c.pipeline_id::text
          when 'anuncio' then case
              when c.source is distinct from 'meta_ads' then '__fora_de_meta_ads__'
              when coalesce(c.source_metadata->>'ad_id', '') = '' then '__sem_ad_id__'
              when c.source_metadata->>'ad_id' ~ '^[0-9]{1,30}$' then c.source_metadata->>'ad_id'
              else '__ad_id_invalido__' end
          else case
              when coalesce(c.source_metadata->>'utm_campaign', '') = '' then '__sem_utm_campaign__'
              when c.source_metadata->>'utm_campaign' ~ '^[A-Za-z0-9_.-]{1,80}$' then c.source_metadata->>'utm_campaign'
              else '__utm_campaign_invalida__' end
        end as chave,
        c.status
      from coorte c
    ),
    agregado as (
      select chave, count(*) as leads,
             count(*) filter (where status = 'won') as ganhos,
             count(*) filter (where status = 'lost') as perdidos,
             count(*) filter (where status = 'open') as abertos,
             row_number() over (order by count(*) desc, chave) as ordem
      from base group by chave
    ),
    cortado as (
      -- Cardinalidade: até 20 grupos; o resto soma em '__outros__'.
      select case when ordem <= 20 then chave else '__outros__' end as chave,
             sum(leads)::bigint as leads, sum(ganhos)::bigint as ganhos,
             sum(perdidos)::bigint as perdidos, sum(abertos)::bigint as abertos,
             min(ordem) as ordem, count(*) as grupos_somados
      from agregado group by 1
    )
    select jsonb_agg(jsonb_build_object(
             'chave', k.chave,
             'rotulo', case when p_agrupar_por = 'funil' and k.chave <> '__outros__'
                            then (select p.name from analytics_privado.crm_pipelines p
                                  where p.organization_id = p_org and p.id::text = k.chave)
                            else null end,
             'grupos_somados', case when k.chave = '__outros__' then k.grupos_somados else 1 end,
             'leads', k.leads, 'ganhos', k.ganhos, 'perdidos', k.perdidos, 'abertos', k.abertos)
           order by k.ordem)
    into v_grupos from cortado k;
  end if;

  return jsonb_build_object(
    'medido_em', now(),
    'janela', jsonb_build_object('de', j.de, 'ate', j.ate, 'fuso', j.fuso, 'aviso', j.aviso),
    'total', v_total,
    'contatos_novos', v_contatos,
    'serie', v_serie,
    'grupos', coalesce(v_grupos, case when p_agrupar_por is null then null else '[]'::jsonb end)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- /funil — passagem entre etapas (movimento, a régua da tela de Funil),
-- coorte por funil, fechamentos no período e tempo em cada etapa.
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_funil(p_org uuid, p_de date, p_ate date, p_funil uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  j record;
  v_etapas jsonb;
  v_coorte jsonb;
  v_movimento jsonb;
  v_tempos jsonb;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  select * into j from public.fn_analytics__janela(p_org, p_de, p_ate, 366);
  if p_funil is not null and not exists (
    select 1 from analytics_privado.crm_pipelines p where p.id = p_funil and p.organization_id = p_org
  ) then
    return jsonb_build_object('erro', 'funil_inexistente');
  end if;

  -- ── Passagem etapa a etapa: a MESMA reconstrução de lib/metrics/funil.ts
  -- (calcularConversao). Transições `stage_changed` da janela; leads criados ou
  -- encerrados na janela; a sequência de cada lead é a etapa de nascimento (se
  -- nasceu na janela) seguida dos destinos, em ordem.
  -- `stage_changed` tem DUAS grafias (rotas de movimento: from_stage_id/to_stage_id;
  -- agente, handoff e agenda: de/para) — lidas as duas, como a tela.
  with
  etapas as (
    select s.id, s.pipeline_id, s.name, s.position, s.is_won, s.is_lost
    from analytics_privado.crm_stages s
    where s.organization_id = p_org
  ),
  transicoes as (
    select a.lead_id, a.performed_at, a.id,
           nullif(coalesce(a.payload->>'from_stage_id', a.payload->>'de'), '') as de,
           nullif(coalesce(a.payload->>'to_stage_id', a.payload->>'para'), '') as para
    from analytics_privado.crm_lead_activities a
    where a.organization_id = p_org
      and a.type = 'stage_changed'
      and a.performed_at >= j.ini and a.performed_at < j.fim
      and nullif(coalesce(a.payload->>'to_stage_id', a.payload->>'para'), '') is not null
  ),
  leads_da_janela as (
    select l.id, l.pipeline_id, l.stage_id, l.created_at
    from analytics_privado.crm_leads l
    where l.organization_id = p_org
      and ((l.created_at >= j.ini and l.created_at < j.fim)
           or (l.closed_at >= j.ini and l.closed_at < j.fim))
  ),
  ordenadas as (
    select t.*, row_number() over (partition by t.lead_id order by t.performed_at, t.id) as ordem
    from transicoes t
  ),
  ids as (
    select id as lead_id from leads_da_janela
    union
    select lead_id from transicoes
  ),
  -- Junção, nunca subconsulta correlacionada sobre CTE: com 150 mil transições
  -- a forma correlacionada é quadrática (medido no laboratório: > 10 min).
  primeira as (
    select o.lead_id, o.de from ordenadas o where o.ordem = 1
  ),
  nascimento as (
    select i.lead_id,
           (l.created_at >= j.ini and l.created_at < j.fim) as nasceu,
           coalesce(pr.de, l.stage_id::text) as etapa_inicial
    from ids i
    left join leads_da_janela l on l.id = i.lead_id
    left join primeira pr on pr.lead_id = i.lead_id
  ),
  sequencia as (
    select n.lead_id, 0 as ordem, n.etapa_inicial as etapa
    from nascimento n where n.nasceu and n.etapa_inicial is not null
    union all
    select o.lead_id, o.ordem, o.para from ordenadas o
  ),
  pares as (
    select s.lead_id, s.etapa as de,
           lead(s.etapa) over (partition by s.lead_id order by s.ordem) as para
    from sequencia s
  ),
  -- distinct por hash e depois count(*): o count(distinct) ordenava 200 mil linhas.
  entradas as (
    select d.etapa, count(*) as n from (select distinct etapa, lead_id from sequencia) d group by d.etapa
  ),
  passagens as (
    select d.de, d.para, count(*) as n
    from (select distinct de, para, lead_id from pares where para is not null) d
    group by d.de, d.para
  ),
  sem_entrada as (
    select o.de as etapa, count(distinct o.lead_id) as n
    from ordenadas o join nascimento n on n.lead_id = o.lead_id
    where o.ordem = 1 and not n.nasceu and o.de is not null
    group by o.de
  ),
  funis_vivos as (
    select pipeline_id from leads_da_janela
    union select e.pipeline_id from etapas e
      where exists (select 1 from entradas x where x.etapa = e.id::text)
         or exists (select 1 from sem_entrada x where x.etapa = e.id::text)
         or exists (select 1 from passagens x where x.de = e.id::text)
  ),
  em_escopo as (
    select p.id, p.name, p.position
    from analytics_privado.crm_pipelines p
    where p.organization_id = p_org
      and p.id in (select pipeline_id from funis_vivos)
      and (p_funil is null or p.id = p_funil)
    order by p.position, p.id
    limit 20
  ),
  com_proxima as (
    select e.*, lead(e.id) over (partition by e.pipeline_id order by e.position, e.id) as proxima
    from etapas e where e.pipeline_id in (select id from em_escopo)
  )
  select jsonb_agg(jsonb_build_object(
           'funil_id', f.id, 'funil', f.name,
           'etapas', (
             select jsonb_agg(jsonb_build_object(
                      'etapa_id', c.id, 'etapa', c.name, 'posicao', c.position,
                      'proxima_etapa_id', c.proxima,
                      'entraram', coalesce((select x.n from entradas x where x.etapa = c.id::text), 0),
                      'passaram', case when c.proxima is null then 0 else coalesce(
                        (select x.n from passagens x where x.de = c.id::text and x.para = c.proxima::text), 0) end,
                      'desvios', coalesce((select sum(x.n) from passagens x
                                           where x.de = c.id::text
                                             and (c.proxima is null or x.para <> c.proxima::text)), 0),
                      'saidas_sem_entrada_na_janela',
                        coalesce((select x.n from sem_entrada x where x.etapa = c.id::text), 0))
                    order by c.position, c.id)
             from (select * from com_proxima cp where cp.pipeline_id = f.id order by cp.position, cp.id limit 60) c))
         order by f.position, f.id)
  into v_etapas
  from em_escopo f;

  -- ── Coorte: leads criados na janela, por funil atual. Qualificação pela
  -- etapa configurada no funil (settings.qualificacao.stage_id), nunca pelo nome.
  with
  coorte as (
    select l.id, l.pipeline_id, l.stage_id, l.status
    from analytics_privado.crm_leads l
    where l.organization_id = p_org
      and l.created_at >= j.ini and l.created_at < j.fim
      and (p_funil is null or l.pipeline_id = p_funil)
  ),
  config as (
    select p.id as pipeline_id, p.name, p.position, q.id as etapa_q, q.position as posicao_q
    from analytics_privado.crm_pipelines p
    left join analytics_privado.crm_stages q
      on q.organization_id = p_org
     and q.pipeline_id = p.id
     and q.id::text = p.settings->'qualificacao'->>'stage_id'
     and not q.is_lost
    where p.organization_id = p_org
      and p.id in (select pipeline_id from coorte)
  ),
  qualificado as (
    select c.id
    from coorte c join config k on k.pipeline_id = c.pipeline_id
    where k.etapa_q is not null and (
      c.status = 'won'
      or exists (select 1 from analytics_privado.crm_stages s
                 where s.organization_id = p_org and s.id = c.stage_id
                   and s.pipeline_id = k.pipeline_id and not s.is_lost and s.position >= k.posicao_q)
      or exists (select 1 from analytics_privado.crm_lead_activities a
                 join analytics_privado.crm_stages s
                   on s.organization_id = p_org and s.pipeline_id = k.pipeline_id and not s.is_lost
                  and s.position >= k.posicao_q
                  and s.id::text in (coalesce(a.payload->>'from_stage_id', a.payload->>'de'), coalesce(a.payload->>'to_stage_id', a.payload->>'para'))
                 where a.organization_id = p_org and a.lead_id = c.id and a.type = 'stage_changed')
    )
  ),
  por_funil as (
    select k.pipeline_id, k.name, k.position, (k.etapa_q is not null) as configurado,
           count(c.id) as leads,
           count(c.id) filter (where c.status = 'won') as ganhos,
           count(c.id) filter (where c.status = 'lost') as perdidos,
           count(c.id) filter (where c.status = 'open') as abertos,
           count(c.id) filter (where c.id in (select id from qualificado)) as qualificados
    from config k join coorte c on c.pipeline_id = k.pipeline_id
    group by k.pipeline_id, k.name, k.position, k.etapa_q
    order by count(c.id) desc, k.pipeline_id
    limit 20
  )
  select jsonb_agg(jsonb_build_object(
           'funil_id', f.pipeline_id, 'funil', f.name,
           'qualificacao_configurada', f.configurado,
           'leads', f.leads, 'ganhos', f.ganhos, 'perdidos', f.perdidos, 'abertos', f.abertos,
           'qualificados', case when f.configurado then f.qualificados else null end)
         order by f.position, f.pipeline_id)
  into v_coorte from por_funil f;

  -- ── Movimento: encerramentos com closed_at na janela.
  select jsonb_agg(jsonb_build_object('funil_id', x.pipeline_id, 'funil', x.name,
                                      'ganhos', x.ganhos, 'perdidos', x.perdidos)
                   order by x.position, x.pipeline_id)
  into v_movimento
  from (
    select l.pipeline_id, p.name, p.position,
           count(*) filter (where l.status = 'won') as ganhos,
           count(*) filter (where l.status = 'lost') as perdidos
    from analytics_privado.crm_leads l
    join analytics_privado.crm_pipelines p on p.id = l.pipeline_id and p.organization_id = p_org
    where l.organization_id = p_org
      and l.closed_at >= j.ini and l.closed_at < j.fim
      and (p_funil is null or l.pipeline_id = p_funil)
    group by l.pipeline_id, p.name, p.position
    order by count(*) desc, l.pipeline_id
    limit 20
  ) x;

  -- ── Tempo em cada etapa: SAÍDAS na janela. Entrada = a última passagem PARA
  -- a etapa antes da saída; sem ela, a criação do lead. Quem ainda está na etapa
  -- não entra (censura à direita, declarada em /definicoes).
  -- Sem busca correlacionada por saída (medido: 1,6 milhão de páginas em 150 mil
  -- saídas): entradas e saídas do mesmo lead e da mesma etapa numa só ordenação;
  -- a entrada de cada saída é a maior entrada ANTERIOR (empate de instante: a
  -- saída vem antes, como o `<` estrito da régua).
  with eventos as (
    select a.lead_id, a.performed_at as t, x.etapa, x.saida
    from analytics_privado.crm_lead_activities a
    cross join lateral (values
      (nullif(coalesce(a.payload->>'from_stage_id', a.payload->>'de'), ''), true),
      (nullif(coalesce(a.payload->>'to_stage_id', a.payload->>'para'), ''), false)
    ) as x(etapa, saida)
    where a.organization_id = p_org and a.type = 'stage_changed'
      and a.performed_at < j.fim
      and x.etapa is not null
      and a.lead_id in (
        select b.lead_id from analytics_privado.crm_lead_activities b
        where b.organization_id = p_org and b.type = 'stage_changed'
          and b.performed_at >= j.ini and b.performed_at < j.fim)
  ),
  marcados as (
    select e.*, max(e.t) filter (where not e.saida) over (
             partition by e.lead_id, e.etapa order by e.t, (not e.saida)
             rows between unbounded preceding and current row) as entrou
    from eventos e
  ),
  medidas as (
    select m.etapa, extract(epoch from m.t - coalesce(m.entrou, l.created_at)) / 3600.0 as horas
    from marcados m
    join analytics_privado.crm_leads l on l.id = m.lead_id and l.organization_id = p_org
    where m.saida and m.t >= j.ini and m.t < j.fim
  )
  select jsonb_agg(jsonb_build_object(
           'etapa_id', e.id, 'etapa', e.name, 'funil_id', e.pipeline_id,
           'n', x.n, 'mediana_horas', x.p50, 'p90_horas', x.p90)
         order by e.pipeline_id, e.position)
  into v_tempos
  from (
    select m.etapa, count(*) as n,
           round(percentile_cont(0.5) within group (order by m.horas)::numeric, 1) as p50,
           round(percentile_cont(0.9) within group (order by m.horas)::numeric, 1) as p90
    from medidas m where m.horas >= 0
    group by m.etapa
  ) x
  join analytics_privado.crm_stages e on e.id::text = x.etapa and e.organization_id = p_org
  where (p_funil is null or e.pipeline_id = p_funil);

  return jsonb_build_object(
    'medido_em', now(),
    'janela', jsonb_build_object('de', j.de, 'ate', j.ate, 'fuso', j.fuso, 'aviso', j.aviso),
    'passagem', coalesce(v_etapas, '[]'::jsonb),
    'coorte', coalesce(v_coorte, '[]'::jsonb),
    'movimento', coalesce(v_movimento, '[]'::jsonb),
    'tempo_na_etapa', coalesce(v_tempos, '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- /perdas — perdidos com closed_at na janela. O motivo só sai se for um rótulo
-- CADASTRADO no funil ou um motivo canônico do produto (lista do servidor);
-- texto livre vira '__outro__' aqui dentro e nunca deixa a função.
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_perdas(
  p_org uuid, p_de date, p_ate date, p_funil uuid, p_motivos_canonicos text[]
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  j record;
  v_linhas jsonb;
  v_funis jsonb;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  select * into j from public.fn_analytics__janela(p_org, p_de, p_ate, 366);
  if p_funil is not null and not exists (
    select 1 from analytics_privado.crm_pipelines p where p.id = p_funil and p.organization_id = p_org
  ) then
    return jsonb_build_object('erro', 'funil_inexistente');
  end if;

  with perdidos as (
    select l.pipeline_id, btrim(l.lost_reason) as motivo, l.lost_from_stage_id,
           coalesce(l.currency, '') as moeda, l.value_cents
    from analytics_privado.crm_leads l
    where l.organization_id = p_org and l.status = 'lost'
      and l.closed_at >= j.ini and l.closed_at < j.fim
      and (p_funil is null or l.pipeline_id = p_funil)
  ),
  rotulos as (
    select p.id as pipeline_id,
           coalesce(array_agg(btrim(coalesce(r->>'label', r #>> '{}'))) filter (where r is not null), '{}') as lista
    from analytics_privado.crm_pipelines p
    left join lateral jsonb_array_elements(
      case when jsonb_typeof(p.settings->'lost_reasons') = 'array' then p.settings->'lost_reasons' else '[]'::jsonb end
    ) r on true
    where p.organization_id = p_org and p.id in (select pipeline_id from perdidos)
    group by p.id
  ),
  publicaveis as (
    select x.pipeline_id,
           case when x.motivo = any(coalesce(p_motivos_canonicos, '{}')) then x.motivo
                when x.motivo = any(r.lista) then x.motivo
                else '__outro__' end as motivo,
           x.lost_from_stage_id, x.moeda, x.value_cents
    from perdidos x left join rotulos r on r.pipeline_id = x.pipeline_id
  )
  select jsonb_agg(jsonb_build_object(
           'funil_id', g.pipeline_id, 'motivo', g.motivo,
           'etapa_de_origem_id', g.lost_from_stage_id,
           'etapa_de_origem', (select s.name from analytics_privado.crm_stages s
                               where s.organization_id = p_org and s.id = g.lost_from_stage_id),
           'moeda', nullif(g.moeda, ''), 'n', g.n, 'valor_cents', g.valor)
         order by g.n desc, g.motivo)
  into v_linhas
  from (
    select pipeline_id, motivo, lost_from_stage_id, moeda, count(*) as n,
           sum(coalesce(value_cents, 0))::bigint as valor
    from publicaveis
    group by pipeline_id, motivo, lost_from_stage_id, moeda
    order by count(*) desc
    limit 500
  ) g;

  select jsonb_agg(jsonb_build_object('funil_id', p.id, 'funil', p.name,
                                      'lost_reasons', coalesce(p.settings->'lost_reasons', '[]'::jsonb)))
  into v_funis
  from analytics_privado.crm_pipelines p
  where p.organization_id = p_org
    and p.id in (select (x->>'funil_id')::uuid from jsonb_array_elements(coalesce(v_linhas, '[]'::jsonb)) x);

  return jsonb_build_object(
    'medido_em', now(),
    'janela', jsonb_build_object('de', j.de, 'ate', j.ate, 'fuso', j.fuso, 'aviso', j.aviso),
    'linhas', coalesce(v_linhas, '[]'::jsonb),
    'funis', coalesce(v_funis, '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- /atendimento/tempos — coorte de conversas pela 1ª mensagem recebida.
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_atendimento_tempos(p_org uuid, p_de date, p_ate date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  j record;
  v_resp jsonb;
  v_horas jsonb;
  v_total bigint;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  select * into j from public.fn_analytics__janela(p_org, p_de, p_ate, 366);

  with candidatas as (
    select distinct m.conversation_id
    from analytics_privado.messages m
    where m.organization_id = p_org and m.direction = 'inbound' and m.origem = 'ao_vivo'
      and m.sent_at >= j.ini and m.sent_at < j.fim
  ),
  primeiras as (
    select c.id,
           (select min(m.sent_at) from analytics_privado.messages m
            where m.organization_id = p_org and m.conversation_id = c.id
              and m.direction = 'inbound' and m.origem = 'ao_vivo') as entrada
    from analytics_privado.conversations c
    join candidatas k on k.conversation_id = c.id
    where c.organization_id = p_org and c.is_group is not true
  ),
  conversas as (
    select p.entrada as primeira_entrada,
           case r.sent_via when 'ai' then 'ia'
                           when 'external_device' then 'celular'
                           when 'automation' then 'automacao'
                           when 'crm' then 'humano'
                           when 'user' then 'humano'
                           else 'sem_resposta' end as respondente,
           case when r.sent_at is null then null else extract(epoch from r.sent_at - p.entrada) end as segundos
    from primeiras p
    left join lateral (
      select m.sent_via, m.sent_at
      from analytics_privado.messages m
      where m.organization_id = p_org and m.conversation_id = p.id
        and m.direction = 'outbound' and m.origem = 'ao_vivo'
        and coalesce(m.sent_via, '') <> 'system'
        and m.sent_at >= p.entrada
      order by m.sent_at, m.id
      limit 1
    ) r on true
    where p.entrada >= j.ini and p.entrada < j.fim
  )
  select
    (select count(*) from conversas),
    (select jsonb_agg(jsonb_build_object('respondente', x.respondente, 'n', x.n,
                                         'mediana_segundos', x.p50, 'p90_segundos', x.p90)
                      order by x.respondente)
     from (select respondente, count(*) as n,
                  round(percentile_cont(0.5) within group (order by segundos)::numeric) as p50,
                  round(percentile_cont(0.9) within group (order by segundos)::numeric) as p90
           from conversas group by respondente) x),
    (select jsonb_agg(jsonb_build_object('hora', h.hora, 'conversas', coalesce(x.n, 0),
                                         'respondidas', coalesce(x.respondidas, 0),
                                         'mediana_segundos', x.p50)
                      order by h.hora)
     from generate_series(0, 23) h(hora)
     left join (select extract(hour from primeira_entrada at time zone j.fuso)::int as hora,
                       count(*) as n, count(segundos) as respondidas,
                       round(percentile_cont(0.5) within group (order by segundos)::numeric) as p50
                from conversas group by 1) x on x.hora = h.hora)
  into v_total, v_resp, v_horas;

  return jsonb_build_object(
    'medido_em', now(),
    'janela', jsonb_build_object('de', j.de, 'ate', j.ate, 'fuso', j.fuso, 'aviso', j.aviso),
    'conversas', v_total,
    'por_respondente', coalesce(v_resp, '[]'::jsonb),
    'por_hora', v_horas
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- /followup — coorte de inscrições por started_at.
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_followup(p_org uuid, p_de date, p_ate date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  j record;
  v_fluxos jsonb;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  select * into j from public.fn_analytics__janela(p_org, p_de, p_ate, 366);

  with base as (
    select e.pointer_id, e.status, e.outcome
    from analytics_privado.followup_enrollments e
    where e.organization_id = p_org
      and e.started_at >= j.ini and e.started_at < j.fim
  ),
  agregado as (
    select b.pointer_id, count(*) as inscricoes,
      count(*) filter (where b.status in ('active','waiting_reply','dormente','paused_handoff','paused_manual','coletando')) as em_andamento,
      count(*) filter (where b.status = 'completed') as concluidas,
      count(*) filter (where b.status = 'cancelled') as canceladas,
      count(*) filter (where b.status = 'dead') as com_falha,
      count(*) filter (where b.outcome = 'converted') as convertidas,
      count(*) filter (where b.outcome = 'replied') as responderam,
      count(*) filter (where b.outcome = 'exhausted') as esgotadas,
      count(*) filter (where b.outcome = 'opted_out') as pediram_para_sair,
      count(*) filter (where b.outcome = 'handoff') as passaram_para_humano,
      row_number() over (order by count(*) desc, b.pointer_id) as ordem
    from base b group by b.pointer_id
  )
  select jsonb_agg(jsonb_build_object(
           'fluxo_id', a.pointer_id,
           'fluxo', (select p.name from analytics_privado.followup_flow_pointers p
                     where p.organization_id = p_org and p.id = a.pointer_id),
           'inscricoes', a.inscricoes, 'em_andamento', a.em_andamento, 'concluidas', a.concluidas,
           'canceladas', a.canceladas, 'com_falha', a.com_falha,
           'desfechos', jsonb_build_object('convertidas', a.convertidas, 'responderam', a.responderam,
                                           'esgotadas', a.esgotadas, 'pediram_para_sair', a.pediram_para_sair,
                                           'passaram_para_humano', a.passaram_para_humano))
         order by a.ordem)
  into v_fluxos
  from agregado a where a.ordem <= 30;

  return jsonb_build_object(
    'medido_em', now(),
    'janela', jsonb_build_object('de', j.de, 'ate', j.ate, 'fuso', j.fuso, 'aviso', j.aviso),
    'fluxos', coalesce(v_fluxos, '[]'::jsonb),
    'fluxos_omitidos', (select greatest(count(distinct e.pointer_id) - 30, 0)
                        from analytics_privado.followup_enrollments e
                        where e.organization_id = p_org
                          and e.started_at >= j.ini and e.started_at < j.fim)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- /pendencias — fotografia do instante da consulta.
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_pendencias(p_org uuid, p_dias_parado integer, p_funil uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_conversas jsonb;
  v_etapas jsonb;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  if not exists (select 1 from analytics_privado.organizations o where o.id = p_org) then
    raise exception 'analytics:organizacao_inexistente' using errcode = '22023';
  end if;
  if p_dias_parado is null or p_dias_parado < 1 or p_dias_parado > 90 then
    raise exception 'analytics:dias_parado_invalido' using errcode = '22023';
  end if;
  if p_funil is not null and not exists (
    select 1 from analytics_privado.crm_pipelines p where p.id = p_funil and p.organization_id = p_org
  ) then
    return jsonb_build_object('erro', 'funil_inexistente');
  end if;

  select jsonb_build_object(
    'abertas', count(*),
    'aguardando_resposta', count(*) filter (where espera is not null),
    'ate_1h', count(*) filter (where espera < interval '1 hour'),
    'de_1h_a_4h', count(*) filter (where espera >= interval '1 hour' and espera < interval '4 hours'),
    'de_4h_a_24h', count(*) filter (where espera >= interval '4 hours' and espera < interval '24 hours'),
    'mais_de_24h', count(*) filter (where espera >= interval '24 hours'))
  into v_conversas
  from (
    select case when c.last_inbound_at is not null
                 and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
                then greatest(now() - c.last_inbound_at, interval '0') end as espera
    from analytics_privado.conversations c
    where c.organization_id = p_org
      and c.is_group is not true
      and c.status in ('open', 'pending', 'claimed', 'ai_handling')
  ) x;

  with abertos as (
    select l.stage_id, coalesce(l.stage_changed_at, l.created_at) as desde
    from analytics_privado.crm_leads l
    where l.organization_id = p_org and l.status = 'open'
      and (p_funil is null or l.pipeline_id = p_funil)
  )
  select jsonb_agg(jsonb_build_object(
           'funil_id', s.pipeline_id, 'etapa_id', s.id, 'etapa', s.name,
           'abertos', x.abertos, 'parados', x.parados,
           'prazo_da_etapa_horas', s.expected_duration_hours,
           'acima_do_prazo', case when s.expected_duration_hours is null then null else x.acima end)
         order by s.pipeline_id, s.position, s.id)
  into v_etapas
  from (
    select a.stage_id, count(*) as abertos,
           count(*) filter (where a.desde < now() - make_interval(days => p_dias_parado)) as parados,
           count(*) filter (where a.desde < now() - make_interval(hours => (
              select coalesce(st.expected_duration_hours, 0)::int from analytics_privado.crm_stages st
              where st.id = a.stage_id and st.organization_id = p_org))) as acima
    from abertos a group by a.stage_id
    order by count(*) desc
    limit 200
  ) x
  join analytics_privado.crm_stages s on s.id = x.stage_id and s.organization_id = p_org;

  return jsonb_build_object(
    'medido_em', now(),
    'dias_parado', p_dias_parado,
    'conversas', v_conversas,
    'leads_por_etapa', coalesce(v_etapas, '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- /matriculas — coorte de pré-matrículas por created_at. "matriculado" é o
-- status que a EQUIPE marca à mão na tela: matrícula REGISTRADA, não paga.
-- ---------------------------------------------------------------------------
create or replace function public.fn_analytics_matriculas(p_org uuid, p_de date, p_ate date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  j record;
  v_total jsonb;
  v_por_origem jsonb;
begin
  -- A organização que a RLS do dono destas funções enxerga (defesa em
  -- profundidade: o filtro explícito por p_org continua em toda tabela).
  perform set_config('analytics.organizacao', coalesce(p_org::text, ''), true);
  select * into j from public.fn_analytics__janela(p_org, p_de, p_ate, 366);

  with base as (
    select pm.status, pm.origem as origem_do_registro,
           case when pm.lead_id is null then 'sem_lead'
                when l.id is null then 'lead_indisponivel'
                else public.fn_analytics__rotulo(l.source) end as origem_do_lead
    from analytics_privado.pre_matriculas pm
    left join analytics_privado.crm_leads l on l.id = pm.lead_id and l.organization_id = p_org
    where pm.organization_id = p_org
      and pm.created_at >= j.ini and pm.created_at < j.fim
  )
  select jsonb_build_object(
           'pre_matriculas', count(*),
           'novas', count(*) filter (where status = 'nova'),
           'em_atendimento', count(*) filter (where status = 'em_atendimento'),
           'matriculas_registradas', count(*) filter (where status = 'matriculado'),
           'desistencias', count(*) filter (where status = 'desistiu'),
           'registradas_pelo_agente', count(*) filter (where origem_do_registro = 'agente_ia'),
           'registradas_pela_equipe', count(*) filter (where origem_do_registro = 'equipe')),
         (select jsonb_agg(jsonb_build_object('origem_do_lead', g.origem_do_lead,
                                              'pre_matriculas', g.n,
                                              'matriculas_registradas', g.registradas)
                           order by g.n desc, g.origem_do_lead)
          from (select origem_do_lead, count(*) as n,
                       count(*) filter (where status = 'matriculado') as registradas
                from base group by origem_do_lead order by count(*) desc limit 20) g)
  into v_total, v_por_origem
  from base;

  return jsonb_build_object(
    'medido_em', now(),
    'janela', jsonb_build_object('de', j.de, 'ate', j.ate, 'fuso', j.fuso, 'aviso', j.aviso),
    'total', v_total,
    'por_origem_do_lead', coalesce(v_por_origem, '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- As duas origens de EXECUTE (grant a PUBLIC na criação e o default privilege
-- do Supabase a anon/authenticated/service_role) são revogadas.
-- ---------------------------------------------------------------------------
revoke execute on function public.fn_analytics__janela(uuid, date, date, integer) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics__rotulo(text) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_saude(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_leads(uuid, date, date, text, text, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_funil(uuid, date, date, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_perdas(uuid, date, date, uuid, text[]) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_atendimento_tempos(uuid, date, date) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_followup(uuid, date, date) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_pendencias(uuid, integer, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.fn_analytics_matriculas(uuid, date, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Identidades dedicadas (ajuste DSK-INT-03.1).
--
-- Papéis são do CLUSTER, não do banco: criados só se faltarem, sem senha e sem
-- login. SUPERUSER, BYPASSRLS, CREATEROLE, CREATEDB e REPLICATION ficam negados
-- na criação; o teste de banco confere os atributos efetivos.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'analytics_leitor') then
    create role analytics_leitor nologin nosuperuser nocreatedb nocreaterole
      noinherit noreplication nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'analytics_executor') then
    create role analytics_executor nologin nosuperuser nocreatedb nocreaterole
      noinherit noreplication nobypassrls connection limit 4;
  end if;
end
$$;

-- Limites do executor, no PAPEL (valem em toda conexão dele, antes de qualquer
-- instrução). O servidor ainda arma `set local statement_timeout` por
-- transação — é ele que cancela de verdade; estes são o piso se algo chamar
-- fora do caminho de `lib/analytics/banco.ts`.
alter role analytics_executor connection limit 4;
alter role analytics_executor set statement_timeout = '5s';
alter role analytics_executor set lock_timeout = '1s';
alter role analytics_executor set idle_in_transaction_session_timeout = '15s';
alter role analytics_executor set default_transaction_read_only = on;

-- O `postgres` do Supabase não é superusuário: para transferir a posse das
-- funções ele precisa poder assumir o papel novo (PG16+ dá ao criador só ADMIN).
-- O nome vai resolvido por `format('%I', current_user)`: a forma literal
-- `grant ... to current_user` derruba o servidor na imagem supabase/postgres
-- 15.8.1.085 (signal 11, medido em 24/12/2026), e `to postgres` erraria o
-- papel quando quem aplica é outro (supabase_admin, por exemplo).
do $$ begin
  execute format('grant analytics_leitor to %I', current_user);
end $$;

-- ---------------------------------------------------------------------------
-- O que a dona das funções enxerga: VISÕES num schema privado, nunca as tabelas.
--
-- Por que visão e não regra de RLS para `analytics_leitor`: as tabelas têm
-- regras `TO public` (fn_user_org_ids, fn_escopo_de_conversas, fn_can_view_lead
-- e outras) que valem para QUALQUER papel sem BYPASSRLS — a dona teria de
-- receber EXECUTE nessas sete funções, USAGE em `auth` e colunas a mais, e cada
-- leitura pagaria um EXISTS por linha. BYPASSRLS também não serve: no Supabase
-- o `postgres` não é superusuário e, até o pg15, não consegue concedê-lo.
--
-- Cada visão: só as colunas que as funções usam (nada de nome, telefone,
-- e-mail, texto de mensagem, CPF) e só as linhas da organização que a função
-- armou em `analytics.organizacao` — sem o valor, nenhuma linha (fail-closed).
-- Dona das visões: o dono das tabelas (quem aplica o baseline), então a leitura
-- não passa pelas regras de RLS do produto, que não fariam sentido sem usuário.
-- Sem `security_barrier`: quem consulta as visões é só o SQL fixo das funções
-- (a dona não tem login), e a barreira impediria o planejador de empurrar os
-- filtros de data e tipo para dentro do índice.
--
-- O schema não é exposto pelo PostgREST (só `public` e `graphql_public` são) e
-- PUBLIC, anon, authenticated e service_role não têm USAGE nele.
-- ---------------------------------------------------------------------------
create schema if not exists analytics_privado;
revoke all on schema analytics_privado from public;

create or replace view analytics_privado.organizations as
  select id, timezone
  from public.organizations
  where id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.crm_pipelines as
  select id, organization_id, name, position, settings
  from public.crm_pipelines
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.crm_stages as
  select id, organization_id, pipeline_id, name, position, is_won, is_lost, expected_duration_hours
  from public.crm_stages
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.crm_leads as
  select id, organization_id, pipeline_id, stage_id, status, source, source_metadata, created_at, closed_at, stage_changed_at, lost_reason, lost_from_stage_id, currency, value_cents
  from public.crm_leads
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.crm_lead_activities as
  select id, organization_id, lead_id, type, performed_at, payload
  from public.crm_lead_activities
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.contacts as
  select organization_id, created_at, is_merged_into
  from public.contacts
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.conversations as
  select id, organization_id, is_group, status, last_inbound_at, last_outbound_at
  from public.conversations
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.messages as
  select id, organization_id, conversation_id, direction, origem, sent_via, sent_at
  from public.messages
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.event_log as
  select organization_id, status, created_at
  from public.event_log
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.followup_enrollments as
  select organization_id, pointer_id, status, outcome, started_at
  from public.followup_enrollments
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.followup_flow_pointers as
  select id, organization_id, name
  from public.followup_flow_pointers
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);
create or replace view analytics_privado.pre_matriculas as
  select organization_id, lead_id, status, origem, created_at
  from public.pre_matriculas
  where organization_id = (select nullif(current_setting('analytics.organizacao', true), '')::uuid);

revoke all on all tables in schema analytics_privado from public, anon, authenticated, service_role;
grant usage on schema analytics_privado to analytics_leitor;
grant select on all tables in schema analytics_privado to analytics_leitor;

-- Posse: a dona precisa de CREATE no schema só no instante da troca (regra do
-- ALTER ... OWNER); o privilégio sai logo em seguida.
grant create on schema public to analytics_leitor;
alter function public.fn_analytics__janela(uuid, date, date, integer) owner to analytics_leitor;
alter function public.fn_analytics__rotulo(text) owner to analytics_leitor;
alter function public.fn_analytics_saude(uuid) owner to analytics_leitor;
alter function public.fn_analytics_leads(uuid, date, date, text, text, uuid) owner to analytics_leitor;
alter function public.fn_analytics_funil(uuid, date, date, uuid) owner to analytics_leitor;
alter function public.fn_analytics_perdas(uuid, date, date, uuid, text[]) owner to analytics_leitor;
alter function public.fn_analytics_atendimento_tempos(uuid, date, date) owner to analytics_leitor;
alter function public.fn_analytics_followup(uuid, date, date) owner to analytics_leitor;
alter function public.fn_analytics_pendencias(uuid, integer, uuid) owner to analytics_leitor;
alter function public.fn_analytics_matriculas(uuid, date, date) owner to analytics_leitor;
revoke create on schema public from analytics_leitor;

-- O executor alcança as oito públicas e nada mais.
grant usage on schema public to analytics_executor;
grant execute on function public.fn_analytics_saude(uuid) to analytics_executor;
grant execute on function public.fn_analytics_leads(uuid, date, date, text, text, uuid) to analytics_executor;
grant execute on function public.fn_analytics_funil(uuid, date, date, uuid) to analytics_executor;
grant execute on function public.fn_analytics_perdas(uuid, date, date, uuid, text[]) to analytics_executor;
grant execute on function public.fn_analytics_atendimento_tempos(uuid, date, date) to analytics_executor;
grant execute on function public.fn_analytics_followup(uuid, date, date) to analytics_executor;
grant execute on function public.fn_analytics_pendencias(uuid, integer, uuid) to analytics_executor;
grant execute on function public.fn_analytics_matriculas(uuid, date, date) to analytics_executor;
