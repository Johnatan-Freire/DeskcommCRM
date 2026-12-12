-- manifest: **Seis tabelas deixam de pagar a regra de escrita na leitura (porte do upstream #5813, migration 9667, issue #5422).** Em `ai_agent_version_channels`, `automation_rules`, `external_db_connections`, `message_templates`, `voice_calls` e `voip_trunk_settings` a escrita era uma policy `for all` — e `for all` vale também para SELECT. A MESMA expressão de escrita VIGENTE no fork vira três policies por comando (`*_write` no UPDATE com USING+WITH CHECK, mais `*_insert` e `*_delete`). Nas seis a leitura já tem policy de SELECT própria e o USING da `for all` é subconjunto dela, então `select OR all` ≡ `select`: nenhuma policy de leitura é tocada e nenhuma escrita muda. As outras quatro tabelas da 9667 do upstream (`catalog_product_presentations`, `lead_field_proposals`, `message_template_groups`, `proposal_templates`) não existem no fork. Idempotente; espelho no apêndice do `baseline.sql`.

-- 9667 (porte): as SEIS tabelas do fork com escrita `for all` viram um comando por policy
--
-- ─── O defeito ───────────────────────────────────────────────────────────────
--
-- Policy sem `for` (ou `for all`) inclui SELECT. Com duas permissivas valendo
-- para a leitura, o plano soma as duas por OR e pode avaliar o helper da escrita
-- (`fn_role_at_least`, `fn_is_platform_admin_full`) por LINHA. É o defeito que a
-- 0553 consertou em `catalog_products_write` e que a série da #5422 do upstream
-- fechou nas tabelas restantes com a 9667.
--
-- ─── O porte ─────────────────────────────────────────────────────────────────
--
-- O upstream trata dez tabelas; quatro não existem neste fork
-- (`catalog_product_presentations`, `lead_field_proposals`,
-- `message_template_groups`, `proposal_templates`). Ficam as seis:
--
--   ai_agent_version_channels   tenant_isolation_ai_agent_version_channels_write
--   automation_rules            automation_rules_manager_write
--   external_db_connections     tenant_isolation_external_db_connections_write
--   message_templates           message_templates_write
--   voice_calls                 voice_calls_write
--   voip_trunk_settings         voip_trunk_settings_admin_write
--
-- A expressão de cada policy abaixo é a da ÚLTIMA definição da `for all` no
-- `baseline.sql` do fork, copiada sem alteração. Em `message_templates` isso
-- quer dizer `auth.uid()` SEM subselect: o upstream escreveu
-- `(select auth.uid())` porque lá a 9517 já tinha reescrito a policy, e o fork
-- não tem a 9517. A semântica seria a mesma, mas o texto aqui é o vigente para
-- que o invariante compare a expressão pelo parser, byte a byte.
--
-- Nenhuma das seis declarava `to`; continuam sem `to`.
--
-- ─── O que NÃO muda ──────────────────────────────────────────────────────────
--
-- INSERT decide pelo WITH CHECK, UPDATE por USING e WITH CHECK, DELETE pelo
-- USING — exatamente a divisão que o `for all` fazia. A leitura segue a policy
-- de SELECT que já existia (não é tocada): em todas, o USING da `for all` é
-- subconjunto do USING da leitura (o papel mínimo vem sempre com a filiação
-- `organization_id in (select fn_user_org_ids())`, e `_full` implica
-- `fn_is_platform_admin()`), logo `select OR all` ≡ `select`.
-- Provado por
-- `tests/invariants/seis-tabelas-restantes-leitura-nao-avalia-a-regra-de-escrita.test.ts`.

-- (ai_agent_version_channels: o vínculo da versão do agente ao número; leitura: membro da organização; escrita: o mesmo, com papel 'admin')
drop policy if exists tenant_isolation_ai_agent_version_channels_write on public.ai_agent_version_channels;
create policy tenant_isolation_ai_agent_version_channels_write on public.ai_agent_version_channels
  for update
  using (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  ) with check (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

drop policy if exists tenant_isolation_ai_agent_version_channels_insert on public.ai_agent_version_channels;
create policy tenant_isolation_ai_agent_version_channels_insert on public.ai_agent_version_channels
  for insert
  with check (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

drop policy if exists tenant_isolation_ai_agent_version_channels_delete on public.ai_agent_version_channels;
create policy tenant_isolation_ai_agent_version_channels_delete on public.ai_agent_version_channels
  for delete
  using (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

-- (automation_rules: a regra de automação; leitura: membro da organização ou admin de plataforma; escrita: admin de plataforma `_full` ou 'manager' da organização)
drop policy if exists automation_rules_manager_write on public.automation_rules;
create policy automation_rules_manager_write on public.automation_rules
  for update
  using (
    public.fn_is_platform_admin_full()
      or ((organization_id in (select public.fn_user_org_ids()))
          and public.fn_role_at_least(organization_id, 'manager'))
  ) with check (
    public.fn_is_platform_admin_full()
      or ((organization_id in (select public.fn_user_org_ids()))
          and public.fn_role_at_least(organization_id, 'manager'))
  );

drop policy if exists automation_rules_manager_insert on public.automation_rules;
create policy automation_rules_manager_insert on public.automation_rules
  for insert
  with check (
    public.fn_is_platform_admin_full()
      or ((organization_id in (select public.fn_user_org_ids()))
          and public.fn_role_at_least(organization_id, 'manager'))
  );

drop policy if exists automation_rules_manager_delete on public.automation_rules;
create policy automation_rules_manager_delete on public.automation_rules
  for delete
  using (
    public.fn_is_platform_admin_full()
      or ((organization_id in (select public.fn_user_org_ids()))
          and public.fn_role_at_least(organization_id, 'manager'))
  );

-- (external_db_connections: a conexão de banco externo; leitura: membro da organização; escrita: o mesmo, com papel 'admin')
drop policy if exists tenant_isolation_external_db_connections_write on public.external_db_connections;
create policy tenant_isolation_external_db_connections_write on public.external_db_connections
  for update
  using (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  ) with check (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

drop policy if exists tenant_isolation_external_db_connections_insert on public.external_db_connections;
create policy tenant_isolation_external_db_connections_insert on public.external_db_connections
  for insert
  with check (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

drop policy if exists tenant_isolation_external_db_connections_delete on public.external_db_connections;
create policy tenant_isolation_external_db_connections_delete on public.external_db_connections
  for delete
  using (
    organization_id in (select * from public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

-- (message_templates: a resposta rápida; leitura: membro (a compartilhada, de todos; a pessoal, só do dono) ou admin de plataforma; escrita: 'agent' na pessoal própria, 'manager' na compartilhada. Texto da 0060 como está no fork, com `auth.uid()` sem subselect (o fork não tem a 9517))
drop policy if exists message_templates_write on public.message_templates;
create policy message_templates_write on public.message_templates
  for update
  using (
    organization_id in (select fn_user_org_ids())
      and (
        (owner_user_id = auth.uid() and fn_role_at_least(organization_id, 'agent'))
        or (owner_user_id is null and fn_role_at_least(organization_id, 'manager'))
      )
  ) with check (
    organization_id in (select fn_user_org_ids())
      and (
        (owner_user_id = auth.uid() and fn_role_at_least(organization_id, 'agent'))
        or (owner_user_id is null and fn_role_at_least(organization_id, 'manager'))
      )
  );

drop policy if exists message_templates_insert on public.message_templates;
create policy message_templates_insert on public.message_templates
  for insert
  with check (
    organization_id in (select fn_user_org_ids())
      and (
        (owner_user_id = auth.uid() and fn_role_at_least(organization_id, 'agent'))
        or (owner_user_id is null and fn_role_at_least(organization_id, 'manager'))
      )
  );

drop policy if exists message_templates_delete on public.message_templates;
create policy message_templates_delete on public.message_templates
  for delete
  using (
    organization_id in (select fn_user_org_ids())
      and (
        (owner_user_id = auth.uid() and fn_role_at_least(organization_id, 'agent'))
        or (owner_user_id is null and fn_role_at_least(organization_id, 'manager'))
      )
  );

-- (voice_calls: a chamada de voz; leitura: membro da organização; escrita: o mesmo, com papel 'agent')
drop policy if exists voice_calls_write on public.voice_calls;
create policy voice_calls_write on public.voice_calls
  for update
  using (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
  ) with check (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
  );

drop policy if exists voice_calls_insert on public.voice_calls;
create policy voice_calls_insert on public.voice_calls
  for insert
  with check (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
  );

drop policy if exists voice_calls_delete on public.voice_calls;
create policy voice_calls_delete on public.voice_calls
  for delete
  using (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
  );

-- (voip_trunk_settings: a configuração do trunk SIP; leitura: membro da organização; escrita: o mesmo, com papel 'admin')
drop policy if exists voip_trunk_settings_admin_write on public.voip_trunk_settings;
create policy voip_trunk_settings_admin_write on public.voip_trunk_settings
  for update
  using (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  ) with check (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

drop policy if exists voip_trunk_settings_admin_insert on public.voip_trunk_settings;
create policy voip_trunk_settings_admin_insert on public.voip_trunk_settings
  for insert
  with check (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );

drop policy if exists voip_trunk_settings_admin_delete on public.voip_trunk_settings;
create policy voip_trunk_settings_admin_delete on public.voip_trunk_settings
  for delete
  using (
    organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
  );
