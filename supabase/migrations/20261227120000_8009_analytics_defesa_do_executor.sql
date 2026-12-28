-- 8009 — API Analytics: defesa do banco contra a credencial do executor (ANALYTICS-SEC-01).
--
-- POR QUE EXISTE. A 8008 criou `analytics_executor` NOLOGIN, com limites no
-- papel (`statement_timeout`, `lock_timeout`, somente-leitura, 4 conexões).
-- Esses limites são parâmetros de USUÁRIO: quem tiver a senha do executor os
-- desliga na própria sessão e até os apaga do papel. No laboratório
-- (supabase/postgres 17.12, 10× o volume da produção), uma credencial vazada
-- conseguia: segurar a chave fixa da fila do worker (`pg_advisory_lock(727258)`)
-- e parar o atendimento por IA; encher o disco com tabela temporária ou objeto
-- grande; e, com 4 sessões de `work_mem` alto, fazer o kernel matar um
-- processo do Postgres, que reinicia TODAS as conexões do CRM.
--
-- O QUE FAZ — quatro controles, TODOS restritos ao executor (nenhum muda o
-- comportamento de outro papel nem parâmetro global do servidor):
--
--   C1  limites que o executor NÃO consegue desfazer, gravados no papel:
--       `plan_filter.statement_cost_limit` (só quando a extensão está
--       carregada) e `temp_file_limit` (exige superusuário: veja abaixo).
--   C2  gatilho de evento `ddl_command_start` que recusa QUALQUER DDL cujo
--       `session_user` seja o executor: tabela temporária, `CREATE TABLE AS`,
--       `SELECT INTO`. Para os outros papéis a função só compara um nome.
--   C3  vigia (`analytics_defesa.fn_vigia_executor`), agendado no `pg_cron`
--       a cada 2 s quando a extensão existe. Derruba a sessão do EXECUTOR que
--       segura advisory lock, roda há mais de 4 s, está ociosa em transação,
--       tem transação longa, está presa escrevendo para o cliente ou tem
--       relação temporária; devolve os limites comuns do papel quando alguém
--       os apagou; e chama a limpeza do C4. Limites em
--       `analytics_defesa.vigia_config` (ajustáveis pelo dono do banco).
--       DISJUNTOR: memória de sessão não tem teto no Postgres 17, e um ataque
--       rápido derruba o servidor antes da primeira rodada. O vigia não impede
--       essa primeira queda; impede a repetição: depois de uma queda com o
--       login do executor ligado, ou de derrubadas demais numa janela, ele
--       tira o login do executor (só dele) e a Analytics fica fora do ar até
--       quem opera devolver o login.
--   C4  `analytics_defesa.fn_apagar_objetos_grandes_do_executor`, SECURITY
--       DEFINER de SUPERUSUÁRIO, sem parâmetro, que apaga só objeto grande cujo
--       dono é o executor. Alternativa escopada a revogar `lo_*` de PUBLIC.
--
-- QUEM APLICA. No Supabase o `postgres` não é superusuário. Aplicada por ele
-- (o caminho do `update.sh`/deploy), a migration cria C2, C3 e a parte do C1
-- que ele alcança, e AVISA (notice) o que ficou faltando. Rodar o MESMO
-- arquivo como `supabase_admin`, DEPOIS, completa `temp_file_limit` e o C4 —
-- é idempotente. Num Postgres em que quem aplica é superusuário (o harness de
-- teste), tudo nasce de uma vez.
--
-- O QUE NÃO FAZ. Não liga o login do executor (isso é a R5, com senha que só o
-- operador conhece). Não cria a extensão `pg_cron` (decisão global do
-- servidor): sem ela o vigia não roda, e `fn_defesa_estado()` diz isso — não
-- ligue o login do executor nesse estado. Não protege contra quem já controla
-- o contêiner do app: ele tem a URL do `postgres`, que pode tudo isto e mais.
--
-- COMO CONFERIR. `select analytics_defesa.fn_defesa_estado();` como `postgres`
-- devolve cada controle e se está ativo. `pronto_para_login` só é `true` com
-- C1, C2, C3 (com rodada recente) e C4 ativos.
--
-- Idempotente: `if not exists`, `create or replace`, `cron.schedule` (atualiza
-- pelo nome). Espelho no apêndice do `supabase/baseline.sql`.

-- ---------------------------------------------------------------------------
-- Schema próprio: ninguém além do dono (quem aplica) o alcança. Fica fora de
-- `analytics_privado` de propósito — lá a 8008 dá SELECT em toda tabela à
-- dona das funções, e o `update.sh` reaplica esse grant.
-- ---------------------------------------------------------------------------
-- Ordem: no Supabase, o `postgres` (não superusuário) aplica PRIMEIRO e fica
-- dono das peças; o `supabase_admin` só completa depois. Se o superusuário
-- chegasse antes, criaria tudo em nome dele e o `update.sh` seguinte (como
-- `postgres`) não conseguiria mais substituir as funções. Onde o próprio
-- `postgres` é superusuário (harness de teste, Postgres puro) não há ordem.
do $$
begin
  if (select rolsuper from pg_roles where rolname = current_user)
     and current_user <> 'postgres'
     and exists (select 1 from pg_roles where rolname = 'postgres' and not rolsuper)
     and not exists (select 1 from pg_namespace where nspname = 'analytics_defesa') then
    raise exception 'analytics (8009): aplique esta migration primeiro como postgres; o % só completa depois', current_user
      using errcode = '55000';
  end if;
end $$;

create schema if not exists analytics_defesa;
revoke all on schema analytics_defesa from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'analytics_executor', 'analytics_leitor'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on schema analytics_defesa from %I', r);
    end if;
  end loop;
end $$;

create table if not exists analytics_defesa.vigia_config (
  id boolean primary key default true check (id),
  limite_ativa_ms integer not null default 4000 check (limite_ativa_ms between 1000 and 60000),
  limite_ociosa_em_transacao_ms integer not null default 5000
    check (limite_ociosa_em_transacao_ms between 1000 and 60000),
  limite_transacao_ms integer not null default 10000 check (limite_transacao_ms between 2000 and 120000),
  limite_escrita_ao_cliente_ms integer not null default 5000
    check (limite_escrita_ao_cliente_ms between 1000 and 60000),
  -- Idade máxima da última rodada para `fn_defesa_estado` considerar o vigia vivo.
  vigia_vivo_ate_ms integer not null default 10000 check (vigia_vivo_ate_ms between 2000 and 600000)
);
insert into analytics_defesa.vigia_config (id) values (true) on conflict (id) do nothing;

create table if not exists analytics_defesa.vigia_estado (
  id boolean primary key default true check (id),
  ultima_rodada timestamptz,
  rodadas bigint not null default 0,
  sessoes_derrubadas bigint not null default 0,
  ultima_derrubada timestamptz,
  ultimo_motivo text,
  limites_restaurados bigint not null default 0,
  objetos_grandes_apagados bigint not null default 0,
  objetos_grandes_sem_limpeza integer not null default 0,
  ultimo_erro text,
  ultimo_erro_em timestamptz
);
insert into analytics_defesa.vigia_estado (id) values (true) on conflict (id) do nothing;

-- Disjuntor (parte do C3). Nenhum limite do Postgres 17 segura a MEMÓRIA de
-- uma sessão: medido no laboratório, `string_agg`/`array_agg` sobre CTE
-- recursiva estouram um contêiner de 1 GB com UMA sessão em ~1,2 s, antes de
-- qualquer rodada do vigia, e o Postgres reinicia todas as conexões. O que dá
-- para impedir é a REPETIÇÃO: ao ver que o servidor caiu desde a rodada
-- anterior com o login do executor ligado, ou derrubadas demais do executor
-- numa janela, o vigia tira o login dele e derruba as sessões dele. A API
-- Analytics fica fora do ar (fail-closed); o CRM não. Quem opera devolve o
-- login (`alter role analytics_executor login`) depois de entender o motivo.
-- A detecção de queda usa uma tabela UNLOGGED: o Postgres a esvazia na
-- recuperação de queda e a preserva em parada limpa. A queda não é atribuível a
-- um papel (não há memória por sessão visível em SQL): o disjuntor desarma a
-- Analytics em QUALQUER queda com o login ligado — falso positivo custa a
-- Analytics parada, nunca o CRM.
alter table analytics_defesa.vigia_config
  add column if not exists disjuntor_ligado boolean not null default true,
  add column if not exists disjuntor_derrubadas integer not null default 6,
  add column if not exists disjuntor_janela_s integer not null default 60;
alter table analytics_defesa.vigia_estado
  add column if not exists janela_inicio timestamptz,
  add column if not exists derrubadas_na_janela integer not null default 0,
  add column if not exists disjuntor_disparado_em timestamptz,
  add column if not exists disjuntor_motivo text,
  -- A rodada anterior VIU a marca gravada. Sem isto, uma rodada que falhasse
  -- ao gravar a marca (tabela presa) mas gravasse o batimento faria a próxima
  -- ler "batimento sem marca" como queda — falso disparo, medido no laboratório.
  add column if not exists marca_confirmada boolean not null default false;
create unlogged table if not exists analytics_defesa.vigia_marca (
  id boolean primary key default true check (id)
);

alter table analytics_defesa.vigia_config enable row level security;
alter table analytics_defesa.vigia_estado enable row level security;
alter table analytics_defesa.vigia_marca enable row level security;
-- O default ACL do Supabase concede tabela nova a anon/authenticated/service_role.
revoke all on analytics_defesa.vigia_config, analytics_defesa.vigia_estado, analytics_defesa.vigia_marca
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- C1 — limites que o executor não desfaz. `plan_filter` só existe com a
-- extensão carregada (imagem Supabase); `temp_file_limit` é de superusuário.
-- 10⁷ de custo: as oito funções passam com folga ≥10× no volume de
-- laboratório; `temp_file_limit` de 256 MB corta ordenação/hash que vaza para
-- disco sem tocar consulta legítima (nenhuma usa arquivo temporário).
-- ---------------------------------------------------------------------------
do $$
declare super boolean := (select rolsuper from pg_roles where rolname = current_user);
begin
  if not exists (select 1 from pg_roles where rolname = 'analytics_executor') then
    raise notice 'analytics (8009): papel analytics_executor ausente; aplique a 8008 antes';
    return;
  end if;
  if exists (select 1 from pg_settings where name = 'plan_filter.statement_cost_limit') then
    alter role analytics_executor set plan_filter.statement_cost_limit = 10000000;
  else
    raise notice 'analytics (8009): plan_filter não carregado; C1 fica só com temp_file_limit';
  end if;
  if super then
    alter role analytics_executor set temp_file_limit = '256MB';
  elsif not exists (select 1 from pg_db_role_setting s
                     where s.setrole = 'analytics_executor'::regrole and s.setdatabase = 0
                       and s.setconfig @> array['temp_file_limit=256MB']) then
    raise notice 'analytics (8009): temp_file_limit exige superusuário; rode este arquivo também como supabase_admin';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- C2 — o executor não executa DDL nenhuma.
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_veto_ddl_do_executor()
returns event_trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if session_user = 'analytics_executor' then
    raise exception 'analytics: o executor não executa DDL (%)', tg_tag using errcode = '42501';
  end if;
end $$;
revoke all on function analytics_defesa.fn_veto_ddl_do_executor() from public;

do $$
begin
  if not exists (select 1 from pg_event_trigger where evtname = 'analytics_veto_ddl_do_executor') then
    create event trigger analytics_veto_ddl_do_executor on ddl_command_start
      execute function analytics_defesa.fn_veto_ddl_do_executor();
  end if;
  alter event trigger analytics_veto_ddl_do_executor enable;
end $$;

-- ---------------------------------------------------------------------------
-- C4 — limpeza de objeto grande do executor. Só funciona com dono
-- superusuário (`lo_unlink` exige ser dono do objeto, e `lo_compat_privileges`
-- é de superusuário). Criada por quem não é superusuário seria uma função que
-- falha sempre e parece proteção: por isso só nasce no caminho de superusuário.
-- Sem parâmetro e sem seletor: o único alvo é objeto cujo dono é o executor, e
-- a função recusa agir se esse nome um dia apontar para um papel privilegiado.
-- `pg_temp` vai EXPLÍCITO no fim do `search_path` e os catálogos vão
-- qualificados: sem isso o Postgres procura relação temporária ANTES de
-- `pg_catalog`, e quem chama (o `postgres`) criaria um `pg_largeobject_metadata`
-- temporário falso para a função de superusuário apagar objeto de qualquer dono.
-- ---------------------------------------------------------------------------
do $do$
begin
  if not (select rolsuper from pg_roles where rolname = current_user) then
    if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'analytics_defesa' and p.proname = 'fn_apagar_objetos_grandes_do_executor') then
      raise notice 'analytics (8009): a limpeza de objeto grande (C4) exige superusuário; rode este arquivo também como supabase_admin';
    end if;
    return;
  end if;
  execute $f$
    create or replace function analytics_defesa.fn_apagar_objetos_grandes_do_executor()
    returns integer
    language plpgsql
    security definer
    set search_path = pg_catalog, pg_temp
    as $$
    declare
      alvo oid;
      o oid;
      n integer := 0;
    begin
      select r.oid into alvo from pg_catalog.pg_roles r
       where r.rolname = 'analytics_executor'
         and not r.rolsuper and not r.rolbypassrls and not r.rolcreaterole and not r.rolreplication;
      if alvo is null then
        return 0;
      end if;
      for o in select m.oid from pg_catalog.pg_largeobject_metadata m where m.lomowner = alvo loop
        perform pg_catalog.lo_unlink(o);
        n := n + 1;
      end loop;
      return n;
    end $$
  $f$;
  execute 'revoke all on function analytics_defesa.fn_apagar_objetos_grandes_do_executor() from public';
  declare r text;
  begin
    foreach r in array array['anon', 'authenticated', 'service_role', 'analytics_executor', 'analytics_leitor'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on function analytics_defesa.fn_apagar_objetos_grandes_do_executor() from %I', r);
      end if;
    end loop;
  end;
  if exists (select 1 from pg_roles where rolname = 'postgres') then
    execute 'grant execute on function analytics_defesa.fn_apagar_objetos_grandes_do_executor() to postgres';
  end if;
end $do$;

-- ---------------------------------------------------------------------------
-- C3 — o vigia. Roda como quem agenda (o `postgres`), sem SECURITY DEFINER:
-- não concede poder a quem o chama, só usa o de quem o executa. Cada parte é
-- independente: uma falha (lock, permissão) não impede as outras, fica
-- gravada em `vigia_estado.ultimo_erro` e a rodada seguinte tenta de novo.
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
  disj_ligado boolean := true;
  disj_derrubadas integer := 6;
  disj_janela_s integer := 60;
  tem_cfg boolean := false;
  exec_oid oid;
  pode_entrar boolean;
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
begin
  -- O vigia nunca fica na fila atrás de quem ele vigia.
  perform set_config('lock_timeout', '500ms', true);

  -- Configuração: ilegível (presa, apagada) não impede a rodada; valem os padrões.
  begin
    -- Agregado, e não SELECT INTO direto: sem linha, este devolve NULL em tudo
    -- (e com limite NULL o vigia não derrubaria nada); o coalesce cai no padrão.
    select coalesce(max(c.limite_ativa_ms), lim_ativa_ms),
           coalesce(max(c.limite_ociosa_em_transacao_ms), lim_ociosa_ms),
           coalesce(max(c.limite_transacao_ms), lim_transacao_ms),
           coalesce(max(c.limite_escrita_ao_cliente_ms), lim_escrita_ms),
           coalesce(bool_or(c.disjuntor_ligado), disj_ligado),
           coalesce(max(c.disjuntor_derrubadas), disj_derrubadas),
           coalesce(max(c.disjuntor_janela_s), disj_janela_s),
           count(*) > 0
      into lim_ativa_ms, lim_ociosa_ms, lim_transacao_ms, lim_escrita_ms,
           disj_ligado, disj_derrubadas, disj_janela_s, tem_cfg
      from analytics_defesa.vigia_config c where c.id;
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

  select oid, rolcanlogin into exec_oid, pode_entrar from pg_roles where rolname = 'analytics_executor';

  if exec_oid is not null then
    -- 1. Sessões do executor fora do comportamento da API.
    for r in
      select a.pid,
             case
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

    -- 2. Limites comuns do papel (os da 8008) de volta, se alguém os apagou.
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
  end if;

  -- 4. Batimento e contadores (uma linha só, atualizada no lugar). Em bloco
  --    próprio: se a linha estiver presa, a rodada não desfaz o que já fez
  --    (a restauração dos limites); o batimento velho é o sinal de alerta.
  begin
  insert into analytics_defesa.vigia_estado (id) values (true) on conflict (id) do nothing;
  update analytics_defesa.vigia_estado e
     set ultima_rodada = clock_timestamp(),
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
         marca_confirmada = marca_ok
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
    raise warning 'analytics vigia: DISJUNTOR (%): login do analytics_executor desligado; devolva com alter role analytics_executor login', disparo;
  end if;
  if derrubadas > 0 or restaurou or apagados > 0 or sem_limpeza > 0 then
    raise warning 'analytics vigia: derrubadas=% motivo=% limites_restaurados=% objetos_grandes_apagados=% sem_limpeza=%',
      derrubadas, motivo_final, restaurou, apagados, sem_limpeza;
  end if;

  return jsonb_build_object(
    'derrubadas', derrubadas, 'motivo', motivo_final, 'limites_restaurados', restaurou,
    'objetos_grandes_apagados', apagados, 'objetos_grandes_sem_limpeza', sem_limpeza,
    'executor_com_login', coalesce(pode_entrar, false), 'reiniciou', reiniciou, 'disjuntor', disparo, 'erro', erro);
end $$;
revoke all on function analytics_defesa.fn_vigia_executor() from public;

-- ---------------------------------------------------------------------------
-- Estado dos controles, para quem opera conferir ANTES de ligar o login.
-- ---------------------------------------------------------------------------
create or replace function analytics_defesa.fn_defesa_estado()
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  cfg_papel text[];
  c1_custo boolean;
  c1_temp boolean;
  c2 boolean;
  c3_agendado boolean := false;
  c3_intervalo text;
  c3_idade_ms bigint;
  c3_vivo boolean;
  c4 boolean;
  e analytics_defesa.vigia_estado;
  vivo_ate integer;
begin
  select s.setconfig into cfg_papel from pg_db_role_setting s
   where s.setrole = (select oid from pg_roles where rolname = 'analytics_executor') and s.setdatabase = 0;
  c1_custo := coalesce(cfg_papel, '{}') @> array['plan_filter.statement_cost_limit=10000000'];
  c1_temp := coalesce(cfg_papel, '{}') @> array['temp_file_limit=256MB'];
  c2 := exists (select 1 from pg_event_trigger
                 where evtname = 'analytics_veto_ddl_do_executor' and evtenabled <> 'D'
                   and evtevent = 'ddl_command_start');
  if to_regclass('cron.job') is not null then
    execute $q$select bool_or(active), max(schedule) from cron.job where jobname = 'analytics-vigia-executor'$q$
      into c3_agendado, c3_intervalo;
  end if;
  select * into e from analytics_defesa.vigia_estado where id;
  select coalesce(max(vigia_vivo_ate_ms), 10000) into vivo_ate from analytics_defesa.vigia_config;
  c3_idade_ms := (extract(epoch from clock_timestamp() - e.ultima_rodada) * 1000)::bigint;
  c3_vivo := coalesce(c3_agendado, false) and c3_idade_ms is not null and c3_idade_ms <= vivo_ate;
  c4 := exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 join pg_roles o on o.oid = p.proowner
                where n.nspname = 'analytics_defesa' and p.proname = 'fn_apagar_objetos_grandes_do_executor'
                  and p.prosecdef and o.rolsuper);
  return jsonb_build_object(
    'c1_custo_de_consulta', c1_custo,
    'c1_disco_temporario', c1_temp,
    'c2_veto_de_ddl', c2,
    'c3_vigia_agendado', coalesce(c3_agendado, false),
    'c3_intervalo', c3_intervalo,
    'c3_ultima_rodada_ha_ms', c3_idade_ms,
    'c3_vigia_vivo', c3_vivo,
    'c4_limpeza_de_objeto_grande', c4,
    'sessoes_derrubadas', e.sessoes_derrubadas,
    'ultimo_motivo', e.ultimo_motivo,
    'ultimo_erro', e.ultimo_erro,
    'disjuntor_ligado', (select bool_and(disjuntor_ligado) from analytics_defesa.vigia_config),
    'disjuntor_disparado_em', e.disjuntor_disparado_em,
    'disjuntor_motivo', e.disjuntor_motivo,
    'pronto_para_login', c1_custo and c1_temp and c2 and c3_vivo and c4
                         and coalesce((select bool_and(disjuntor_ligado) from analytics_defesa.vigia_config), false));
end $$;
revoke all on function analytics_defesa.fn_defesa_estado() from public;

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'analytics_executor', 'analytics_leitor'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function analytics_defesa.fn_vigia_executor() from %I', r);
      execute format('revoke all on function analytics_defesa.fn_defesa_estado() from %I', r);
      execute format('revoke all on function analytics_defesa.fn_veto_ddl_do_executor() from %I', r);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Agenda do vigia, só onde o `pg_cron` já existe (não o cria: é decisão do
-- servidor). Um job só, sempre em nome do `postgres` (dono das funções do
-- vigia) — nunca de superusuário: aplicado pelo `supabase_admin`, o arquivo não
-- agenda de novo se o job já existe, e quando é ele quem cria, cria em nome do
-- `postgres`. `cron.schedule` com nome atualiza o job do mesmo usuário em vez
-- de duplicar. Os dois `set local` valem para a rodada inteira: o vigia nunca
-- passa de 1,5 s nem espera lock mais que 0,5 s.
-- ---------------------------------------------------------------------------
do $$
declare
  comando constant text :=
    'set local statement_timeout = ''1500ms''; set local lock_timeout = ''500ms''; select analytics_defesa.fn_vigia_executor()';
  super boolean := (select rolsuper from pg_roles where rolname = current_user);
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if not super then
      perform cron.schedule('analytics-vigia-executor', '2 seconds', comando);
    elsif not exists (select 1 from cron.job where jobname = 'analytics-vigia-executor') then
      if exists (select 1 from pg_roles where rolname = 'postgres' and not rolsuper) then
        perform cron.schedule_in_database('analytics-vigia-executor', '2 seconds', comando,
                                          current_database(), 'postgres', true);
      else
        perform cron.schedule('analytics-vigia-executor', '2 seconds', comando);
      end if;
    end if;
  else
    raise notice 'analytics (8009): pg_cron ausente; o vigia (C3) não foi agendado. Não ligue o login do executor sem ele';
  end if;
end $$;
