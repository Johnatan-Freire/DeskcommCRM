-- 8010 — API Analytics: o executor só entra com TODOS os controles de pé (ANALYTICS-SEC-02).
--
-- POR QUE EXISTE. A 8009 pôs os controles (C1–C4 e o vigia), mas ligar o login
-- do executor continuava sendo um `alter role ... login` que nada conferia, e
-- três buracos ficaram medidos no laboratório (supabase/postgres 17.12):
--   1. o executor alcançava `net.http_*` e a fila `net.http_request_queue` do
--      `pg_net`, que a imagem do Supabase concede a PUBLIC: com a credencial
--      dele, o banco faria requisições HTTP em nome do atacante;
--   2. com o vigia parado (sem `pg_cron`, job desligado, agendador morto), a
--      sessão do executor entrava e seguia sem supervisão;
--   3. o disjuntor só desliga o login DEPOIS de uma queda: um atacante que
--      reconecta mais rápido que a rodada derrubava o servidor em ciclo
--      (26–69 reinícios em 90 s).
--
-- O QUE FAZ.
--   PENDÊNCIAS. `analytics_defesa.fn_pendencias_do_executor()` lista o que
--     falta para o executor poder entrar: C1 (custo e disco), C2, C4, C5,
--     disjuntor ligado, limite de conexões, executor sem atributo nem papel
--     perigoso (nem papel que vire ele por SET ROLE), executor sem OUTRO
--     BANCO alcançável, executor SEM caminho de rede, e vigia com rodada AGENDADA
--     recente (rodada à mão não conta). Lista vazia = pronto. Só duas
--     pendências podem ser dispensadas (`vigia_config.dispensas`), e só
--     porque dependem do servidor: `c1_custo_indisponivel` (sem `plan_filter`)
--     e `c5_login_indisponivel` (PostgreSQL < 17).
--   PORTÃO NO VIGIA. A cada rodada o vigia recalcula as pendências e as grava;
--     com pendência e login ligado, ele tira o login do executor e derruba as
--     sessões dele (`controles_pendentes`). Se a verificação em si falhar, o
--     login fica, mas as sessões abertas caem e o C5 recusa entrada nova. A
--     sessão do executor em outro banco cai sempre. Também devolve o limite de
--     conexões do papel quando alguém o mudou, e registra QUEM o rodou: o
--     `pg_cron` (`application_name = 'pg_cron'`) ou o agendador reserva
--     (`application_name = 'analytics-vigia-reserva'`).
--   C5, GATILHO DE LOGIN (PostgreSQL 17+). Recusa a conexão do executor
--     quando o vigia não tem rodada agendada recente, quando o servidor caiu e
--     o vigia ainda não avaliou (a marca UNLOGGED sumiu), quando há pendência,
--     ou, se configurado, quando a origem não está em `origens_permitidas`.
--     Para qualquer outro papel a função só compara um nome e volta.
--   REDE. Rodado como superusuário (`supabase_admin`), tira o USAGE de PUBLIC
--     no schema `net` e o concede, explícito, a cada papel que o tinha — menos
--     `analytics_executor` e `analytics_leitor`. Nenhum outro papel perde acesso.
--   OUTROS BANCOS. O gatilho de login, o C2 e o C4 só existem NESTE banco, e
--     o CONNECT vem para PUBLIC por padrão (`template1`, `_supabase`): rodado
--     como superusuário, o CONNECT sai de PUBLIC em cada outro banco que aceita
--     conexão e vai explícito a cada papel que o tinha, menos os da Analytics.
--   ATIVAÇÃO. `analytics_defesa.fn_ligar_executor()` é o único jeito previsto
--     de ligar o login: recusa com a lista de pendências, ou liga e zera o
--     disjuntor. Um `alter role ... login` direto continua possível para o
--     dono do banco, mas o vigia o desfaz na rodada seguinte se faltar algo, e
--     o C5 recusa a entrada.
--   CONEXÕES. O limite do executor cai de 4 para 2, o mesmo do pool do app
--     (`lib/analytics/banco.ts`, `MAX_CONEXOES`): metade da memória e da CPU
--     que uma credencial vazada consegue pedir.
--
-- QUEM APLICA. Como a 8009: `postgres` e `supabase_admin`, o mesmo arquivo,
-- idempotente. Como `postgres`, as partes de rede e de outros bancos só avisam;
-- as pendências `rede` e `outro_banco` ficam de pé até o superusuário rodar. A
-- ORDEM não importa mais: na passada do superusuário as peças da defesa voltam
-- para o `postgres` (o kit pode aplicar o baseline como `supabase_admin`, por
-- `SUPABASE_DB_ADMIN_URL`, e sem `ON_ERROR_STOP` no `update.sh`; uma guarda que
-- só abortasse o próprio bloco deixaria as funções novas com outro dono, e o
-- vigia do `postgres` sem EXECUTE nelas).
--
-- O QUE NÃO FAZ. Não liga o login, não cria `pg_cron`, não instala o agendador
-- reserva e não muda parâmetro global do servidor. O teto de memória por
-- processo (o que de fato impede a queda por memória) é do contêiner, não do
-- banco: fica no plano de implantação.
--
-- EMERGÊNCIA. Se o gatilho de login um dia impedir conexões que não deveria,
-- um superusuário entra com `PGOPTIONS='-c event_triggers=off'` e roda
-- `alter event trigger analytics_login_do_executor disable`.
--
-- Espelho no apêndice do `supabase/baseline.sql`, em duas partes como a 8009.

alter table analytics_defesa.vigia_config
  -- Faixas de origem aceitas pelo C5 (`inet_client_addr()`); NULL = qualquer.
  add column if not exists origens_permitidas cidr[],
  add column if not exists executor_conexoes integer not null default 2,
  -- Pendências que o administrador dispensa POR ESCRITO, e só as que dependem
  -- do servidor: sem `plan_filter` (Postgres puro) ou sem gatilho de login
  -- (PostgreSQL < 17). Vazia por padrão; na imagem do Supabase 17, fica vazia.
  add column if not exists dispensas text[] not null default '{}';
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'vigia_config_dispensas_check'
                    and conrelid = 'analytics_defesa.vigia_config'::regclass) then
    alter table analytics_defesa.vigia_config
      add constraint vigia_config_dispensas_check
      check (dispensas <@ array['c1_custo_indisponivel', 'c5_login_indisponivel']::text[]);
  end if;
end $$;
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'vigia_config_executor_conexoes_check'
                    and conrelid = 'analytics_defesa.vigia_config'::regclass) then
    alter table analytics_defesa.vigia_config
      add constraint vigia_config_executor_conexoes_check check (executor_conexoes between 1 and 4);
  end if;
end $$;
alter table analytics_defesa.vigia_estado
  add column if not exists pronto boolean not null default false,
  add column if not exists pendencias text[] not null default '{}',
  add column if not exists pendencias_em timestamptz,
  add column if not exists ultima_rodada_cron timestamptz,
  add column if not exists ultima_rodada_reserva timestamptz,
  add column if not exists bloqueios bigint not null default 0;

-- ---------------------------------------------------------------------------
-- Caminhos de rede que o executor alcança. Lista vazia = nenhum.
--   * funções e tabelas de extensão que faz rede, alcançáveis (EXECUTE/INSERT
--     e USAGE no schema);
--   * servidor estrangeiro com USAGE;
--   * função SECURITY DEFINER alheia, executável por ele, que chama a rede
--     (o atalho que contornaria o USAGE). Funções de gatilho ficam fora: não
--     se chamam diretamente.
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_rede_do_executor()
returns text[]
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  exec_oid oid := (select oid from pg_roles where rolname = 'analytics_executor');
  achados text[] := '{}';
begin
  if exec_oid is null then
    return achados;
  end if;
  select achados || coalesce(array_agg(x order by x), '{}') into achados from (
    select 'funcao:' || p.oid::regprocedure::text as x
      from pg_extension e
      join pg_depend d on d.refclassid = 'pg_extension'::regclass and d.refobjid = e.oid
                      and d.classid = 'pg_proc'::regclass and d.deptype = 'e'
      join pg_proc p on p.oid = d.objid
     where e.extname in ('pg_net', 'http', 'dblink', 'postgres_fdw', 'wrappers', 'pg_curl')
       and has_schema_privilege(exec_oid, p.pronamespace, 'USAGE')
       and has_function_privilege(exec_oid, p.oid, 'EXECUTE')
    union all
    select 'tabela:' || c.oid::regclass::text
      from pg_extension e
      join pg_depend d on d.refclassid = 'pg_extension'::regclass and d.refobjid = e.oid
                      and d.classid = 'pg_class'::regclass and d.deptype = 'e'
      join pg_class c on c.oid = d.objid and c.relkind in ('r', 'p', 'v')
     where e.extname in ('pg_net', 'http', 'dblink', 'postgres_fdw', 'wrappers', 'pg_curl')
       and has_schema_privilege(exec_oid, c.relnamespace, 'USAGE')
       and (has_table_privilege(exec_oid, c.oid, 'INSERT') or has_table_privilege(exec_oid, c.oid, 'UPDATE'))
    union all
    select 'servidor:' || s.srvname
      from pg_foreign_server s
     where has_server_privilege(exec_oid, s.oid, 'USAGE')
    union all
    select 'definer:' || p.oid::regprocedure::text
      from pg_proc p
     where p.prosecdef
       and p.proowner <> exec_oid
       and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
       and p.prosrc ~* '\m(net\.http_|net\.http_request_queue|dblink|http_(get|post|put|patch|delete|request))'
       and has_schema_privilege(exec_oid, p.pronamespace, 'USAGE')
       and has_function_privilege(exec_oid, p.oid, 'EXECUTE')
  ) q;
  return achados;
end $$;

-- ---------------------------------------------------------------------------
-- O que falta para o executor poder entrar. `rodada_agendada` = quem chama é
-- uma rodada do agendador (o próprio vigia); sem ela, exige batimento AGENDADO
-- recente gravado — rodada manual não prova que a supervisão continua.
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_pendencias_do_executor(rodada_agendada boolean default false)
returns text[]
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  exec record;
  cfg_papel text[];
  p text[] := '{}';
  rede text[];
  vivo_ate integer := 10000;
  conexoes integer := 2;
  disj boolean := true;
  dispensas text[] := '{}';
  ult_cron timestamptz;
  ult_reserva timestamptz;
  vira_executor boolean;
begin
  select r.oid, r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb, r.rolreplication, r.rolconnlimit
    into exec from pg_roles r where r.rolname = 'analytics_executor';
  if exec.oid is null then
    return array['executor_ausente'];
  end if;

  select coalesce(max(c.vigia_vivo_ate_ms), vivo_ate), coalesce(max(c.executor_conexoes), conexoes),
         coalesce(bool_and(c.disjuntor_ligado), false), coalesce(max(c.dispensas), '{}')
    into vivo_ate, conexoes, disj, dispensas
    from analytics_defesa.vigia_config c where c.id;

  select s.setconfig into cfg_papel from pg_db_role_setting s
   where s.setrole = exec.oid and s.setdatabase = 0;
  if exists (select 1 from pg_settings where name = 'plan_filter.statement_cost_limit') then
    if not coalesce(cfg_papel, '{}') @> array['plan_filter.statement_cost_limit=10000000'] then
      p := array_append(p, 'c1_custo');
    end if;
  else
    p := array_append(p, 'c1_custo_indisponivel');
  end if;
  if not coalesce(cfg_papel, '{}') @> array['temp_file_limit=256MB'] then
    p := array_append(p, 'c1_disco');
  end if;
  if not exists (select 1 from pg_event_trigger
                  where evtname = 'analytics_veto_ddl_do_executor' and evtenabled <> 'D'
                    and evtevent = 'ddl_command_start') then
    p := array_append(p, 'c2_veto_de_ddl');
  end if;
  if not exists (select 1 from pg_proc f join pg_namespace n on n.oid = f.pronamespace
                   join pg_roles o on o.oid = f.proowner
                  where n.nspname = 'analytics_defesa' and f.proname = 'fn_apagar_objetos_grandes_do_executor'
                    and f.prosecdef and o.rolsuper) then
    p := array_append(p, 'c4_limpeza');
  end if;
  if current_setting('server_version_num')::int < 170000 then
    p := array_append(p, 'c5_login_indisponivel');
  elsif not exists (select 1 from pg_event_trigger
                     where evtname = 'analytics_login_do_executor' and evtenabled <> 'D' and evtevent = 'login') then
    p := array_append(p, 'c5_login');
  end if;
  if not disj then
    p := array_append(p, 'disjuntor_desligado');
  end if;
  if exec.rolconnlimit < 1 or exec.rolconnlimit > conexoes then
    p := array_append(p, 'conexoes');
  end if;
  if exec.rolsuper or exec.rolbypassrls or exec.rolcreaterole or exec.rolcreatedb or exec.rolreplication
     or exists (select 1 from pg_auth_members m where m.member = exec.oid) then
    p := array_append(p, 'papel_privilegiado');
  end if;
  -- Outro papel que vira o executor (SET ROLE) escapa do C2 e do C5, que olham
  -- `session_user`. A concessão só com ADMIN, que o criador do papel recebe a
  -- partir do 16, não dá SET nem herança e não conta.
  if current_setting('server_version_num')::int >= 160000 then
    execute 'select exists (select 1 from pg_catalog.pg_auth_members m
                             where m.roleid = $1 and (m.set_option or m.inherit_option))'
       into vira_executor using exec.oid;
  else
    select exists (select 1 from pg_auth_members m where m.roleid = exec.oid) into vira_executor;
  end if;
  if vira_executor then
    p := array_append(p, 'papel_vira_executor');
  end if;
  -- Gatilho de evento, C2 e C4 existem só NESTE banco: o executor não pode
  -- alcançar outro (template1, _supabase, banco criado depois).
  if exists (select 1 from pg_database d
              where d.datallowconn and d.datname <> current_database()
                and has_database_privilege(exec.oid, d.oid, 'CONNECT')) then
    p := array_append(p, 'outro_banco');
  end if;
  rede := analytics_defesa.fn_rede_do_executor();
  if cardinality(rede) > 0 then
    p := array_append(p, 'rede');
  end if;
  if not rodada_agendada then
    select e.ultima_rodada_cron, e.ultima_rodada_reserva into ult_cron, ult_reserva
      from analytics_defesa.vigia_estado e where e.id;
    if greatest(ult_cron, ult_reserva) is null
       or clock_timestamp() - greatest(ult_cron, ult_reserva) > make_interval(secs => vivo_ate / 1000.0) then
      p := array_append(p, 'vigia_sem_rodada_agendada');
    end if;
  end if;
  -- Dispensa só tira da lista o que a restrição da tabela permite.
  return array(select x from unnest(p) x where not (x = any(dispensas)));
end $$;

-- ---------------------------------------------------------------------------
-- C3 — o vigia, agora com o PORTÃO (passo 3b). O resto é o da 8009.
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_vigia_executor()
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  -- Escalares, e não variáveis com o tipo das tabelas: o PL/pgSQL resolve um
  -- tipo de linha na COMPILAÇÃO, pedindo lock na tabela, e o pg_cron abre uma
  -- conexão nova (e compila de novo) a cada rodada. Medido: com vigia_estado ou
  -- vigia_config presa, a rodada falhava antes de derrubar qualquer sessão.
  -- Os padrões abaixo são os da tabela vigia_config; valem quando ela não é legível.
  lim_ativa_ms integer := 4000;
  lim_ociosa_ms integer := 5000;
  lim_transacao_ms integer := 10000;
  lim_escrita_ms integer := 5000;
  lim_conexoes integer := 2;
  disj_ligado boolean := true;
  disj_derrubadas integer := 6;
  disj_janela_s integer := 60;
  tem_cfg boolean := false;
  exec_oid oid;
  pode_entrar boolean;
  conexoes_atuais integer;
  cfg_lida boolean := false;
  r record;
  derrubadas integer := 0;
  motivo_final text;
  restaurou boolean := false;
  apagados integer := 0;
  sem_limpeza integer := 0;
  erro text;
  cfg_papel text[];
  limpeza regprocedure;
  rodada bigint;
  est_janela_inicio timestamptz;
  est_na_janela integer := 0;
  est_marca_ok boolean := false;
  marca_ok boolean := false;
  reiniciou boolean := false;
  na_janela integer;
  inicio_janela timestamptz;
  disparo text;
  origem text;
  pend text[];
  bloqueio boolean := false;
begin
  -- O vigia nunca fica na fila atrás de quem ele vigia.
  perform set_config('lock_timeout', '500ms', true);
  origem := case current_setting('application_name', true)
              when 'pg_cron' then 'cron'
              when 'analytics-vigia-reserva' then 'reserva'
              else 'manual' end;

  -- Configuração: ilegível (presa, apagada) não impede a rodada; valem os padrões.
  begin
    -- Agregado, e não SELECT INTO direto: sem linha, este devolve NULL em tudo
    -- (e com limite NULL o vigia não derrubaria nada); o coalesce cai no padrão.
    select coalesce(max(c.limite_ativa_ms), lim_ativa_ms),
           coalesce(max(c.limite_ociosa_em_transacao_ms), lim_ociosa_ms),
           coalesce(max(c.limite_transacao_ms), lim_transacao_ms),
           coalesce(max(c.limite_escrita_ao_cliente_ms), lim_escrita_ms),
           coalesce(max(c.executor_conexoes), lim_conexoes),
           coalesce(bool_or(c.disjuntor_ligado), disj_ligado),
           coalesce(max(c.disjuntor_derrubadas), disj_derrubadas),
           coalesce(max(c.disjuntor_janela_s), disj_janela_s),
           count(*) > 0
      into lim_ativa_ms, lim_ociosa_ms, lim_transacao_ms, lim_escrita_ms, lim_conexoes,
           disj_ligado, disj_derrubadas, disj_janela_s, tem_cfg
      from analytics_defesa.vigia_config c where c.id;
    cfg_lida := true;
    if not tem_cfg then
      insert into analytics_defesa.vigia_config (id) values (true) on conflict (id) do nothing;
    end if;
  exception when others then
    erro := 'configuração: ' || sqlerrm;
  end;

  -- 0. O servidor caiu desde a rodada anterior? (marca UNLOGGED sumiu)
  begin
    select e.janela_inicio, e.derrubadas_na_janela, e.marca_confirmada
      into est_janela_inicio, est_na_janela, est_marca_ok
      from analytics_defesa.vigia_estado e where e.id;
    -- Queda = a rodada anterior confirmou a marca e ela sumiu.
    reiniciou := coalesce(est_marca_ok, false) and not exists (select 1 from analytics_defesa.vigia_marca);
    insert into analytics_defesa.vigia_marca (id) values (true) on conflict (id) do nothing;
    marca_ok := true;
  exception when others then
    erro := coalesce(erro || '; ', '') || 'marca: ' || sqlerrm;
  end;

  select oid, rolcanlogin, rolconnlimit into exec_oid, pode_entrar, conexoes_atuais
    from pg_roles where rolname = 'analytics_executor';

  if exec_oid is not null then
    -- 1. Sessões do executor fora do comportamento da API.
    for r in
      select a.pid,
             case
               when a.datid is distinct from (select d.oid from pg_database d where d.datname = current_database())
                 then 'outro_banco'
               when exists (select 1 from pg_locks l where l.pid = a.pid and l.locktype = 'advisory' and l.granted)
                 then 'advisory_lock'
               when a.state = 'active' and now() - a.query_start > make_interval(secs => lim_ativa_ms / 1000.0)
                 then 'consulta_longa'
               when a.state like 'idle in transaction%'
                    and now() - a.state_change > make_interval(secs => lim_ociosa_ms / 1000.0)
                 then 'ociosa_em_transacao'
               when a.xact_start is not null
                    and now() - a.xact_start > make_interval(secs => lim_transacao_ms / 1000.0)
                 then 'transacao_longa'
               when a.wait_event = 'ClientWrite'
                    and now() - a.state_change > make_interval(secs => lim_escrita_ms / 1000.0)
                 then 'escrita_ao_cliente'
               when exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
                             where s.nspname like 'pg\_temp\_%' and c.relowner = exec_oid)
                 then 'relacao_temporaria'
             end as motivo
        from pg_stat_activity a
       where a.usesysid = exec_oid and a.pid <> pg_backend_pid()
    loop
      continue when r.motivo is null;
      begin
        if pg_terminate_backend(r.pid) then
          derrubadas := derrubadas + 1;
          motivo_final := r.motivo;
        end if;
      exception when others then
        erro := 'derrubar: ' || sqlerrm;
      end;
    end loop;

    -- 1b. Disjuntor: queda do servidor com o login ligado, ou derrubadas demais na janela.
    if est_janela_inicio is null or clock_timestamp() - est_janela_inicio > make_interval(secs => disj_janela_s) then
      inicio_janela := clock_timestamp();
      na_janela := derrubadas;
    else
      inicio_janela := est_janela_inicio;
      na_janela := coalesce(est_na_janela, 0) + derrubadas;
    end if;
    if disj_ligado and pode_entrar then
      if reiniciou then
        disparo := 'reinicio_do_servidor';
      elsif na_janela >= disj_derrubadas then
        disparo := 'derrubadas_repetidas';
      end if;
    end if;
    if disparo is not null then
      begin
        alter role analytics_executor nologin;
        perform pg_terminate_backend(a.pid) from pg_stat_activity a
         where a.usesysid = exec_oid and a.pid <> pg_backend_pid();
        pode_entrar := false;
      exception when others then
        erro := coalesce(erro || '; ', '') || 'disjuntor: ' || sqlerrm;
        disparo := null;
      end;
    end if;

    -- 2. Limites comuns do papel (os da 8008) de volta, se alguém os apagou;
    --    e o limite de conexões, que só quem tem CREATEROLE muda.
    begin
      select s.setconfig into cfg_papel from pg_db_role_setting s
       where s.setrole = exec_oid and s.setdatabase = 0;
      if not (coalesce(cfg_papel, '{}') @> array[
                'statement_timeout=5s', 'lock_timeout=1s',
                'idle_in_transaction_session_timeout=15s', 'default_transaction_read_only=on']) then
        alter role analytics_executor set statement_timeout = '5s';
        alter role analytics_executor set lock_timeout = '1s';
        alter role analytics_executor set idle_in_transaction_session_timeout = '15s';
        alter role analytics_executor set default_transaction_read_only = on;
        restaurou := true;
      end if;
      -- Com a configuração ilegível a rodada não sabe o que o operador
      -- escolheu: só corrige o que nenhuma escolha válida produz (sem limite,
      -- zero, ou acima do teto de 4 da restrição) e deixa o resto como está.
      if cfg_lida and conexoes_atuais is distinct from lim_conexoes then
        execute format('alter role analytics_executor connection limit %s', lim_conexoes);
        restaurou := true;
      elsif not cfg_lida and (conexoes_atuais < 1 or conexoes_atuais > 4) then
        execute format('alter role analytics_executor connection limit %s', lim_conexoes);
        restaurou := true;
      end if;
    exception when others then
      erro := coalesce(erro || '; ', '') || 'restaurar limites: ' || sqlerrm;
    end;

    -- 3. Objeto grande do executor: apaga pelo C4; sem ele, conta e acusa.
    begin
      limpeza := to_regprocedure('analytics_defesa.fn_apagar_objetos_grandes_do_executor()');
      if limpeza is not null then
        execute 'select analytics_defesa.fn_apagar_objetos_grandes_do_executor()' into apagados;
      else
        select count(*) into sem_limpeza from pg_largeobject_metadata where lomowner = exec_oid;
      end if;
    exception when others then
      erro := coalesce(erro || '; ', '') || 'objetos grandes: ' || sqlerrm;
    end;

    -- 3b. Portão: com qualquer pendência, o executor não fica com login. Se a
    --     VERIFICAÇÃO falhar (tabela da defesa presa por um instante, como no
    --     `alter table ... if not exists` de uma atualização), o login não é
    --     desligado — senão toda atualização derrubaria a Analytics até alguém
    --     religar —, mas a rodada grava `pronto = false` e o C5 recusa entrada
    --     nova até uma rodada conseguir verificar. Só o dono do banco prende
    --     essas tabelas: o executor não tem acesso a elas.
    begin
      pend := analytics_defesa.fn_pendencias_do_executor(origem <> 'manual');
    exception when others then
      pend := array['verificacao_falhou'];
      erro := coalesce(erro || '; ', '') || 'pendências: ' || sqlerrm;
    end;
    if pode_entrar and cardinality(pend) > 0 and pend <> array['verificacao_falhou'] then
      begin
        alter role analytics_executor nologin;
        perform pg_terminate_backend(a.pid) from pg_stat_activity a
         where a.usesysid = exec_oid and a.pid <> pg_backend_pid();
        pode_entrar := false;
        bloqueio := true;
      exception when others then
        erro := coalesce(erro || '; ', '') || 'portão: ' || sqlerrm;
      end;
    elsif pode_entrar and pend = array['verificacao_falhou'] then
      -- Sem verificar, as sessões abertas não ficam: a entrada nova o C5 já
      -- recusa (`pronto = false`). Não conta para o disjuntor.
      begin
        perform pg_terminate_backend(a.pid) from pg_stat_activity a
         where a.usesysid = exec_oid and a.pid <> pg_backend_pid();
      exception when others then
        erro := coalesce(erro || '; ', '') || 'portão: ' || sqlerrm;
      end;
    end if;
  end if;

  -- 4. Batimento e contadores (uma linha só, atualizada no lugar). Em bloco
  --    próprio: se a linha estiver presa, a rodada não desfaz o que já fez
  --    (a restauração dos limites); o batimento velho é o sinal de alerta.
  begin
  insert into analytics_defesa.vigia_estado (id) values (true) on conflict (id) do nothing;
  update analytics_defesa.vigia_estado e
     set ultima_rodada = clock_timestamp(),
         ultima_rodada_cron = case when origem = 'cron' then clock_timestamp() else e.ultima_rodada_cron end,
         ultima_rodada_reserva = case when origem = 'reserva' then clock_timestamp() else e.ultima_rodada_reserva end,
         rodadas = e.rodadas + 1,
         sessoes_derrubadas = e.sessoes_derrubadas + derrubadas,
         ultima_derrubada = case when derrubadas > 0 then clock_timestamp() else e.ultima_derrubada end,
         ultimo_motivo = coalesce(motivo_final, e.ultimo_motivo),
         limites_restaurados = e.limites_restaurados + case when restaurou then 1 else 0 end,
         objetos_grandes_apagados = e.objetos_grandes_apagados + apagados,
         objetos_grandes_sem_limpeza = sem_limpeza,
         ultimo_erro = coalesce(erro, e.ultimo_erro),
         ultimo_erro_em = case when erro is not null then clock_timestamp() else e.ultimo_erro_em end,
         janela_inicio = coalesce(inicio_janela, e.janela_inicio),
         derrubadas_na_janela = coalesce(na_janela, e.derrubadas_na_janela),
         disjuntor_disparado_em = case when disparo is not null then clock_timestamp() else e.disjuntor_disparado_em end,
         disjuntor_motivo = coalesce(disparo, e.disjuntor_motivo),
         marca_confirmada = marca_ok,
         pronto = coalesce(cardinality(pend) = 0, false),
         pendencias = coalesce(pend, array['executor_ausente']),
         pendencias_em = clock_timestamp(),
         bloqueios = e.bloqueios + case when bloqueio then 1 else 0 end
   where e.id
  returning e.rodadas into rodada;
  exception when others then
    erro := coalesce(erro || '; ', '') || 'batimento: ' || sqlerrm;
  end;

  -- 5. O histórico do pg_cron cresce 43.200 linhas/dia a 2 s: a cada 300
  --    rodadas (~10 min) o vigia apaga as PRÓPRIAS rodadas com mais de 1 hora.
  if coalesce(rodada, 1) % 300 = 0 and to_regclass('cron.job_run_details') is not null then
    begin
      execute $q$
        delete from cron.job_run_details d
         where d.jobid in (select j.jobid from cron.job j where j.jobname = 'analytics-vigia-executor')
           and d.end_time < now() - interval '1 hour'$q$;
    exception when others then
      null;  -- sem permissão no histórico: não é defesa, não acusa
    end;
  end if;

  if disparo is not null then
    raise warning 'analytics vigia: DISJUNTOR (%): login do analytics_executor desligado; religue com select analytics_defesa.fn_ligar_executor()', disparo;
  end if;
  if bloqueio then
    raise warning 'analytics vigia: login do analytics_executor desligado por pendências: %', array_to_string(pend, ', ');
  end if;
  if derrubadas > 0 or restaurou or apagados > 0 or sem_limpeza > 0 then
    raise warning 'analytics vigia: derrubadas=% motivo=% limites_restaurados=% objetos_grandes_apagados=% sem_limpeza=%',
      derrubadas, motivo_final, restaurou, apagados, sem_limpeza;
  end if;

  return jsonb_build_object(
    'derrubadas', derrubadas, 'motivo', motivo_final, 'limites_restaurados', restaurou,
    'objetos_grandes_apagados', apagados, 'objetos_grandes_sem_limpeza', sem_limpeza,
    'executor_com_login', coalesce(pode_entrar, false), 'reiniciou', reiniciou, 'disjuntor', disparo,
    'origem', origem, 'pendencias', to_jsonb(pend), 'bloqueou', bloqueio, 'erro', erro);
end $$;

-- ---------------------------------------------------------------------------
-- C5 — gatilho de login. SECURITY DEFINER (do `postgres`) porque o executor
-- não lê `analytics_defesa`; para os outros papéis volta antes de ler qualquer
-- tabela. Para o executor, qualquer erro aqui recusa a entrada (fail-closed).
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_login_do_executor()
returns event_trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '200ms'
set statement_timeout = '1s'
as $$
declare
  ult timestamptz;
  pronto_ok boolean;
  pend text[];
  vivo_ate integer;
  origens cidr[];
  origem inet;
begin
  if session_user is distinct from 'analytics_executor' then
    return;
  end if;
  select greatest(e.ultima_rodada_cron, e.ultima_rodada_reserva), e.pronto, e.pendencias
    into ult, pronto_ok, pend
    from analytics_defesa.vigia_estado e where e.id;
  select coalesce(max(c.vigia_vivo_ate_ms), 10000) into vivo_ate
    from analytics_defesa.vigia_config c where c.id;
  select c.origens_permitidas into origens from analytics_defesa.vigia_config c where c.id;
  if ult is null or clock_timestamp() - ult > make_interval(secs => vivo_ate / 1000.0) then
    raise exception 'analytics: o vigia não tem rodada agendada recente; o executor não entra'
      using errcode = '57P03';
  end if;
  if not exists (select 1 from analytics_defesa.vigia_marca) then
    raise exception 'analytics: o servidor reiniciou e o vigia ainda não avaliou; o executor não entra'
      using errcode = '57P03';
  end if;
  if not coalesce(pronto_ok, false) then
    raise exception 'analytics: controles pendentes (%); o executor não entra', array_to_string(pend, ', ')
      using errcode = '57P03';
  end if;
  if origens is not null then
    origem := inet_client_addr();
    if origem is null or not exists (select 1 from unnest(origens) o where origem <<= o) then
      raise exception 'analytics: origem % fora de origens_permitidas; o executor não entra', coalesce(host(origem), 'local')
        using errcode = '28000';
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Ativação: o único caminho previsto para ligar o login do executor.
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_ligar_executor()
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  pend text[];
begin
  -- Uma ativação por vez, e não no meio de uma rodada que grava o estado.
  perform 1 from analytics_defesa.vigia_estado e where e.id for update;
  pend := analytics_defesa.fn_pendencias_do_executor(false);
  if cardinality(pend) > 0 then
    raise exception 'analytics: o login do executor não liga; pendências: %', array_to_string(pend, ', ')
      using errcode = '55000';
  end if;
  -- Sem a marca, o servidor reiniciou e o vigia ainda não avaliou: ligar agora
  -- faria a rodada seguinte ver queda e disparar o disjuntor.
  if not exists (select 1 from analytics_defesa.vigia_marca) then
    raise exception 'analytics: o servidor reiniciou e o vigia ainda não avaliou; ligue depois da próxima rodada'
      using errcode = '55000';
  end if;
  update analytics_defesa.vigia_estado
     set disjuntor_motivo = null, disjuntor_disparado_em = null,
         janela_inicio = null, derrubadas_na_janela = 0, pronto = true, pendencias = '{}'
   where id;
  alter role analytics_executor login;
  return analytics_defesa.fn_defesa_estado();
end $$;

-- ---------------------------------------------------------------------------
-- Estado dos controles (a da 8009, com C5, rede, conexões e pendências).
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_defesa_estado()
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  cfg_papel text[];
  c3_agendado boolean := false;
  c3_intervalo text;
  e record;
  vivo_ate integer;
  pend text[];
begin
  select s.setconfig into cfg_papel from pg_db_role_setting s
   where s.setrole = (select oid from pg_roles where rolname = 'analytics_executor') and s.setdatabase = 0;
  if to_regclass('cron.job') is not null then
    execute $q$select bool_or(active), max(schedule) from cron.job where jobname = 'analytics-vigia-executor'$q$
      into c3_agendado, c3_intervalo;
  end if;
  select x.ultima_rodada, x.ultima_rodada_cron, x.ultima_rodada_reserva, x.sessoes_derrubadas, x.ultimo_motivo,
         x.ultimo_erro, x.disjuntor_disparado_em, x.disjuntor_motivo, x.bloqueios
    into e from analytics_defesa.vigia_estado x where x.id;
  select coalesce(max(vigia_vivo_ate_ms), 10000) into vivo_ate from analytics_defesa.vigia_config;
  pend := analytics_defesa.fn_pendencias_do_executor(false);
  return jsonb_build_object(
    'c1_custo_de_consulta', coalesce(cfg_papel, '{}') @> array['plan_filter.statement_cost_limit=10000000'],
    'c1_disco_temporario', coalesce(cfg_papel, '{}') @> array['temp_file_limit=256MB'],
    'c2_veto_de_ddl', not ('c2_veto_de_ddl' = any(pend)),
    'c3_vigia_agendado', coalesce(c3_agendado, false),
    'c3_intervalo', c3_intervalo,
    'c3_ultima_rodada_ha_ms', (extract(epoch from clock_timestamp() - e.ultima_rodada) * 1000)::bigint,
    'c3_ultima_rodada_cron_ha_ms', (extract(epoch from clock_timestamp() - e.ultima_rodada_cron) * 1000)::bigint,
    'c3_ultima_rodada_reserva_ha_ms', (extract(epoch from clock_timestamp() - e.ultima_rodada_reserva) * 1000)::bigint,
    'c3_vigia_vivo', not ('vigia_sem_rodada_agendada' = any(pend)),
    'c4_limpeza_de_objeto_grande', not ('c4_limpeza' = any(pend)),
    'c5_login', not ('c5_login' = any(pend)),
    'rede_do_executor', to_jsonb(analytics_defesa.fn_rede_do_executor()),
    'executor_conexoes', (select rolconnlimit from pg_roles where rolname = 'analytics_executor'),
    'executor_com_login', (select rolcanlogin from pg_roles where rolname = 'analytics_executor'),
    'sessoes_derrubadas', e.sessoes_derrubadas,
    'ultimo_motivo', e.ultimo_motivo,
    'ultimo_erro', e.ultimo_erro,
    'bloqueios_por_pendencia', e.bloqueios,
    'disjuntor_ligado', (select bool_and(disjuntor_ligado) from analytics_defesa.vigia_config),
    'disjuntor_disparado_em', e.disjuntor_disparado_em,
    'disjuntor_motivo', e.disjuntor_motivo,
    'pendencias', to_jsonb(pend),
    'dispensadas', (select to_jsonb(dispensas) from analytics_defesa.vigia_config where id),
    'pronto_para_login', cardinality(pend) = 0);
end $$;

do $$
declare r text;
begin
  foreach r in array array['public', 'anon', 'authenticated', 'service_role', 'analytics_executor', 'analytics_leitor'] loop
    if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function analytics_defesa.fn_rede_do_executor() from %s', case when r = 'public' then 'public' else quote_ident(r) end);
      execute format('revoke all on function analytics_defesa.fn_pendencias_do_executor(boolean) from %s', case when r = 'public' then 'public' else quote_ident(r) end);
      execute format('revoke all on function analytics_defesa.fn_vigia_executor() from %s', case when r = 'public' then 'public' else quote_ident(r) end);
      execute format('revoke all on function analytics_defesa.fn_login_do_executor() from %s', case when r = 'public' then 'public' else quote_ident(r) end);
      execute format('revoke all on function analytics_defesa.fn_ligar_executor() from %s', case when r = 'public' then 'public' else quote_ident(r) end);
      execute format('revoke all on function analytics_defesa.fn_defesa_estado() from %s', case when r = 'public' then 'public' else quote_ident(r) end);
    end if;
  end loop;
end $$;

-- O gatilho de login só existe a partir do PostgreSQL 17. Antes dele, fica a
-- pendência `c5_login_indisponivel`, que só a dispensa escrita tira.
do $$
begin
  if current_setting('server_version_num')::int < 170000 then
    raise notice 'analytics (8010): PostgreSQL < 17 não tem gatilho de login; o executor não poderá entrar (pendência c5_login_indisponivel)';
    return;
  end if;
  if not exists (select 1 from pg_event_trigger where evtname = 'analytics_login_do_executor') then
    execute 'create event trigger analytics_login_do_executor on login execute function analytics_defesa.fn_login_do_executor()';
  end if;
  execute 'alter event trigger analytics_login_do_executor enable';
end $$;

-- Dono: na passada do superusuário, tudo da defesa volta para o `postgres`
-- (quem roda o vigia pelo pg_cron), menos a limpeza C4, que é DEFINER de
-- superusuário de propósito. Onde o `postgres` é superusuário, nada a fazer.
do $$
declare
  pg oid := (select oid from pg_roles where rolname = 'postgres' and not rolsuper);
  r record;
  n integer := 0;
begin
  if pg is null or not (select rolsuper from pg_roles where rolname = current_user) then
    return;
  end if;
  if (select nspowner from pg_namespace where nspname = 'analytics_defesa') <> pg then
    alter schema analytics_defesa owner to postgres;
    n := n + 1;
  end if;
  for r in
    select c.oid::regclass as obj from pg_class c
     where c.relnamespace = 'analytics_defesa'::regnamespace and c.relkind in ('r', 'S') and c.relowner <> pg
  loop
    execute format('alter table %s owner to postgres', r.obj);
    n := n + 1;
  end loop;
  for r in
    select f.oid::regprocedure as obj from pg_proc f
     where f.pronamespace = 'analytics_defesa'::regnamespace and f.proowner <> pg
       and f.proname <> 'fn_apagar_objetos_grandes_do_executor'
  loop
    execute format('alter function %s owner to postgres', r.obj);
    n := n + 1;
  end loop;
  if n > 0 then
    raise notice 'analytics (8010): % peças da defesa voltaram para o dono postgres', n;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Segunda parte (no baseline, depois do bloco que cria o papel): conexões e rede.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'analytics_executor') then
    alter role analytics_executor connection limit 2;
  else
    raise notice 'analytics (8010): papel analytics_executor ausente; aplique a 8008 antes';
  end if;
end $$;

-- Rede: o USAGE do schema `net` sai de PUBLIC e vai, explícito, a cada papel
-- que o tinha — menos os dois da Analytics. Só o dono do schema (na imagem do
-- Supabase, o `supabase_admin`) ou um superusuário consegue.
do $$
declare
  dono oid;
  r record;
  concedidos integer := 0;
begin
  select nspowner into dono from pg_namespace where nspname = 'net';
  if dono is null then
    return;  -- sem pg_net: nada a fechar; se ele vier depois, a pendência `rede` acusa
  end if;
  if not ((select rolsuper from pg_roles where rolname = current_user)
          or pg_has_role(current_user, dono, 'USAGE')) then
    if has_schema_privilege('analytics_executor', 'net', 'USAGE') then
      raise notice 'analytics (8010): o executor alcança o schema net; rode este arquivo também como supabase_admin';
    end if;
    return;
  end if;
  -- Concessão direta aos papéis da Analytics, se alguém a fez, também sai.
  revoke usage on schema net from analytics_executor, analytics_leitor;
  revoke all on all functions in schema net from analytics_executor, analytics_leitor;
  revoke all on all tables in schema net from analytics_executor, analytics_leitor;
  revoke all on all sequences in schema net from analytics_executor, analytics_leitor;
  if exists (select 1 from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
              where n.nspname = 'net' and a.grantee = 0 and a.privilege_type = 'USAGE') then
    for r in
      select x.rolname from pg_roles x
       where x.rolname not in ('analytics_executor', 'analytics_leitor')
         and x.oid <> dono and not x.rolsuper
         and has_schema_privilege(x.oid, 'net', 'USAGE')
    loop
      execute format('grant usage on schema net to %I', r.rolname);
      concedidos := concedidos + 1;
    end loop;
    revoke usage on schema net from public;
    raise notice 'analytics (8010): USAGE em net saiu de PUBLIC; % papéis o receberam explícito', concedidos;
  end if;
  -- O revoke só tira a concessão feita pelo dono; se outra continuar, avisa.
  if has_schema_privilege('analytics_executor', 'net', 'USAGE') then
    raise warning 'analytics (8010): o executor ainda alcança o schema net (concessão de outro concedente?); a pendência rede segue';
  end if;
end $$;

-- Outros bancos: o gatilho de login, o veto de DDL e a limpeza existem só
-- neste. O CONNECT sai de PUBLIC em cada outro banco que aceita conexão e vai,
-- explícito, a cada papel que o tinha — menos os dois da Analytics. Banco
-- criado depois nasce com CONNECT para PUBLIC: a pendência `outro_banco` tira
-- o login, e o vigia derruba sessão do executor em outro banco.
do $$
declare
  d record;
  r record;
  concedidos integer := 0;
  fechados integer := 0;
begin
  if not exists (select 1 from pg_roles where rolname = 'analytics_executor') then
    return;
  end if;
  for d in
    select x.oid, x.datname, x.datdba from pg_database x
     where x.datallowconn and x.datname <> current_database()
       and has_database_privilege('analytics_executor', x.oid, 'CONNECT')
  loop
    if not ((select rolsuper from pg_roles where rolname = current_user) or pg_has_role(current_user, d.datdba, 'USAGE')) then
      raise notice 'analytics (8010): o executor conecta no banco %; rode este arquivo também como supabase_admin', d.datname;
      continue;
    end if;
    execute format('revoke connect on database %I from analytics_executor, analytics_leitor', d.datname);
    if exists (select 1 from aclexplode(coalesce((select datacl from pg_database where oid = d.oid), acldefault('d', d.datdba))) a
                where a.grantee = 0 and a.privilege_type = 'CONNECT') then
      for r in
        select x.rolname from pg_roles x
         where x.rolname not in ('analytics_executor', 'analytics_leitor')
           and x.oid <> d.datdba and not x.rolsuper
           and has_database_privilege(x.oid, d.oid, 'CONNECT')
      loop
        execute format('grant connect on database %I to %I', d.datname, r.rolname);
        concedidos := concedidos + 1;
      end loop;
      execute format('revoke connect on database %I from public', d.datname);
    end if;
    fechados := fechados + 1;
    if has_database_privilege('analytics_executor', d.oid, 'CONNECT') then
      raise warning 'analytics (8010): o executor ainda conecta no banco % (concessão de outro concedente?); a pendência outro_banco segue', d.datname;
    end if;
  end loop;
  if fechados > 0 then
    raise notice 'analytics (8010): CONNECT de PUBLIC fechado em % banco(s); % concessões explícitas', fechados, concedidos;
  end if;
end $$;
