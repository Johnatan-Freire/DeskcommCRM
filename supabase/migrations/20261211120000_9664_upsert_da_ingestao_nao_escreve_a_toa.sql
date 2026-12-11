-- manifest: o upsert da ingestão deixa de escrever a linha quando o payload não muda nada — `fn_upsert_wa_conversation` lê antes de inserir e `fn_upsert_wa_contact` só atualiza o que mudou. É o que tira duas posições de fila por mensagem da rajada que estourava o `lock_timeout` (`55P03`, issue #5219). Porte do upstream #5695 refeito sobre as funções DO FORK (sem `contact_phones`/`fn_telefone_canonico`).
--
-- ─── O defeito medido (issue #5219 do upstream) ───────────────────────────────
--
-- Num minuto de uso normal do Inbox: 8 × `55P03`, 1 × `57014`, 1 × `40P01`, com
-- cinco processos esperando a MESMA tupla de `contacts` por 1,0–1,6 s e dois
-- esperando a MESMA tupla de `conversations` por até 3,4 s.
--
-- Medido no upstream em Postgres 17, duas sessões, com `lock_timeout = 300ms`
-- e as funções anteriores a esta migration:
--
--     B> ERROR: canceling statement due to lock timeout
--     B> CONTEXT: while locking tuple (0,1) in relation "conversations"
--     B> SQL statement "insert into public.conversations … do update set updated_at = now()"
--
-- A sessão A apenas segurava a linha (`select … for update`) — como a
-- transação da mensagem anterior da rajada. A sessão B não tinha NADA para
-- escrever: a conversa já existia, e a ficha do contato já tinha o mesmo
-- `display_name`, o mesmo `notify_name` e o mesmo telefone. As duas escritas
-- existiam só para carimbar `updated_at`.
--
-- As funções do fork têm exatamente os dois pontos do defeito: a conversa com
-- `on conflict … do update set updated_at = now()` (desde a 0027) e o contato
-- com `select … for update` + UPDATE incondicional (desde a 0744).
--
-- ─── O que muda ────────────────────────────────────────────────────────────
--
--   1. `fn_upsert_wa_conversation`: LEITURA primeiro. Quando a conversa 1:1 do
--      par (organização, contato, sessão) existe, a função devolve o id sem
--      tocar na linha. O ramo de INSERT mantém o MESMO alvo de conflito (o
--      unique parcial `uniq_conversations_1to1_per_contact_session`), agora com
--      `do nothing`, e relê a linha que a outra transação gravou.
--   2. `fn_upsert_wa_contact`: o corpo é o VIGENTE no fork (0744), e o UPDATE
--      do ramo "já existe" ganha a GUARDA de conteúdo no `where`. Se o payload
--      não muda telefone, nome, `waha_lid`, `waha_chat_id`, `notify_name` nem o
--      registro de conflito de telefone, o UPDATE casa ZERO linhas — e o
--      Postgres não pega trava nenhuma. A leitura do telefone "de antes" deixa
--      de travar a linha sempre; só repete com `for update` quando PODE haver
--      transição de vazio para preenchido (#3315), que acontece uma vez por
--      ficha. `contact.phone_added` passa a exigir `found` (a gravação casou).
--
-- ─── O que NÃO muda, e é de propósito ───────────────────────────────────────
--
-- O `fn_service_lock(org, contato)` e o `lock_timeout` de 4 s do papel
-- `authenticator` (0243) ficam como estão. Assinaturas, `search_path` e ACL
-- iguais às da última definição.
--
-- ─── Prova ─────────────────────────────────────────────────────────────────
--
-- `tests/unit/rajada-de-mensagens-nao-trava-a-linha.test.ts` (âncora no fonte)
-- e `tests/invariants/telefone-ganho-nos-caminhos-sql.test.ts` (comportamento
-- do #3315 contra o banco). Reaplicável: `create or replace` nas duas funções,
-- `revoke`/`grant` repetidos.

create or replace function public.fn_upsert_wa_conversation(
  p_org uuid, p_contact uuid, p_session uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  -- Leitura primeiro, e sem trava: a conversa do par já existe em quase toda
  -- mensagem, e é por isso que o `do update` custava uma posição de fila por
  -- entrega sem gravar informação nenhuma.
  select id into v_id from public.conversations
   where organization_id = p_org and contact_id = p_contact
     and channel_session_id = p_session and is_group = false;
  if v_id is not null then return v_id; end if;

  -- Corrida de criação: `do nothing` mantém o MESMO alvo de conflito do
  -- `on conflict` antigo (o unique parcial 1:1), e a releitura devolve a linha
  -- que a outra transação gravou. Não captura `unique_violation` alheia.
  insert into public.conversations (organization_id, contact_id, channel_session_id, channel, status, is_group, unread_count_for_assignee, metadata)
  values (p_org, p_contact, p_session, 'whatsapp', 'open', false, 0, '{}'::jsonb)
  on conflict (organization_id, contact_id, channel_session_id) where is_group = false
  do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.conversations
     where organization_id = p_org and contact_id = p_contact
       and channel_session_id = p_session and is_group = false;
  end if;
  return v_id;
end; $$;

revoke all on function public.fn_upsert_wa_conversation(uuid, uuid, uuid) from public;
revoke execute on function public.fn_upsert_wa_conversation(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_upsert_wa_conversation(uuid, uuid, uuid) to service_role;

create or replace function public.fn_upsert_wa_contact(
  p_org uuid, p_kind text, p_phone text, p_lid text, p_chat_id text, p_notify text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_conflito text;
  v_lid text := nullif(regexp_replace(coalesce(p_lid, ''), '@.*$', ''), '');
  v_phone text := nullif(p_phone, '');
  v_digits text;
  v_alt text;
  v_telefone_antes text;
begin
  -- Celular BR de 12 dígitos (local 6–9) ganha o nono. A grafia sem o 9 fica
  -- em v_alt só para a BUSCA — não se escreve mais.
  if v_phone is not null then
    v_digits := regexp_replace(v_phone, '\D', '', 'g');
    if v_digits ~ '^55[1-9][0-9][6-9][0-9]{7}$' then
      v_alt := '+' || v_digits;
      v_phone := '+55' || substring(v_digits from 3 for 2) || '9' || substring(v_digits from 5);
    elsif v_digits ~ '^55[1-9][0-9]9[6-9][0-9]{7}$' then
      v_phone := '+' || v_digits;
      v_alt := '+55' || substring(v_digits from 3 for 2) || substring(v_digits from 6);
    end if;
  end if;

  if v_lid is not null then
    select id into v_id from public.contacts
     where organization_id = p_org and wa_lid = v_lid and is_merged_into is null
     limit 1;
  end if;

  if v_id is null and v_phone is not null then
    select id into v_id from public.contacts
     where organization_id = p_org and is_merged_into is null
       and phone_number in (v_phone, v_alt)
     order by case when phone_number = v_phone then 0 else 1 end
     limit 1;
  end if;

  if v_id is not null and v_phone is not null and exists (
    select 1 from public.contacts
     where organization_id = p_org and phone_number = v_phone
       and is_merged_into is null and id <> v_id
  ) then
    v_conflito := v_phone;
    v_phone := null;
  end if;

  if v_id is not null then
    -- (#3315) O estado ANTES da gravação decide se houve TRANSIÇÃO de vazio
    -- para preenchido. `phone_number = v_alt` não é transição — é a promoção da
    -- grafia de 12 para a canônica de 13, do MESMO número que já estava na
    -- ficha, e não "um contato ganhou telefone".
    --
    -- A primeira leitura vai SEM `for update`: travar aqui reintroduziria, em
    -- toda mensagem, exatamente a fila que esta migration tira (issue #5219).
    -- Ficha que já tem telefone não volta a ficar vazia por esta função, então
    -- a leitura sem trava basta para decidir que NÃO há transição.
    select phone_number into v_telefone_antes
      from public.contacts where id = v_id;

    -- (#3315) Só quando PODE haver transição — o payload traz telefone e a
    -- ficha parece vazia — a leitura se repete com a linha travada. Sem isso,
    -- dois escritores na mesma ficha vazia liam os dois "vazio": o primeiro
    -- gravava e emitia, e o UPDATE do segundo, reavaliado na versão nova,
    -- passava pela guarda com outro `notify_name`/`waha_chat_id`/`waha_lid` e
    -- emitia de novo. Esta releitura espera o primeiro terminar e enxerga o
    -- telefone já gravado. Não é o caminho da rajada: acontece uma vez por ficha.
    if v_phone is not null and v_telefone_antes is null then
      select phone_number into v_telefone_antes
        from public.contacts where id = v_id for update;
    end if;

    update public.contacts set
      -- Promove 12→13 quando é a MESMA pessoa e o canônico está livre.
      -- Outro número (pessoa diferente) continua intocável.
      phone_number = case
        when v_phone is not null and (phone_number is null or phone_number = v_alt) then v_phone
        else phone_number
      end,
      display_name = coalesce(display_name, nullif(p_notify, '')),
      source_metadata = source_metadata
        || case when v_lid is not null then jsonb_build_object('waha_lid', v_lid) else '{}'::jsonb end
        || case when p_chat_id is not null then jsonb_build_object('waha_chat_id', p_chat_id) else '{}'::jsonb end
        || case when nullif(p_notify, '') is not null then jsonb_build_object('notify_name', p_notify) else '{}'::jsonb end
        || case when v_conflito is not null then jsonb_build_object('telefone_em_conflito', v_conflito) else '{}'::jsonb end,
      updated_at = now()
    -- A GUARDA DO WHERE é o conserto: sem ela, todo webhook reescrevia a ficha
    -- (versão nova + trava exclusiva de tupla) só para carimbar `updated_at`.
    -- As condições repetem, uma a uma, o que o `set` mudaria — se nenhuma for
    -- verdadeira, o UPDATE casa ZERO linhas e não pega trava nenhuma.
    where id = v_id
      and (
           (v_phone is not null and (phone_number is null or phone_number = v_alt))
        or (display_name is null and nullif(p_notify, '') is not null)
        or (v_lid is not null and coalesce(source_metadata->>'waha_lid', '') <> v_lid)
        or (p_chat_id is not null and coalesce(source_metadata->>'waha_chat_id', '') <> p_chat_id)
        or (nullif(p_notify, '') is not null and coalesce(source_metadata->>'notify_name', '') <> p_notify)
        or (v_conflito is not null and coalesce(source_metadata->>'telefone_em_conflito', '') <> v_conflito)
      );

    -- (#3315) `contact.phone_added` sai da MESMA transação da gravação, e só
    -- quando ELA preencheu a ficha que estava vazia — a regra que este gatilho
    -- dispara lê o contato para decidir, e a guarda `no_phone` mata com
    -- `no_phone` quem chega sem número. Emitir antes da gravação entregaria à
    -- regra um contato ainda vazio — e o defeito é MUDO.
    --
    -- `found` confirma a transição: com a guarda, a gravação pode casar zero
    -- linhas, e aí não houve ganho nenhum de telefone.
    --
    -- Sem disparo em dobro: emitiu aqui, o `update` de `lib/channels/zernio/ingest.ts`
    -- (que exige `phone_number is null`) já não casa linha nenhuma e não emite.
    if found and v_phone is not null and v_telefone_antes is null then
      perform public.emit_event(
        'contact.phone_added', 'contact', v_id,
        jsonb_build_object('phone_number', v_phone), '{}'::jsonb, p_org);
    end if;

    return v_id;
  end if;

  begin
    insert into public.contacts (organization_id, phone_number, source, consent, tags, source_metadata, display_name)
    values (p_org, v_phone, 'whatsapp', '{}'::jsonb, '{}'::text[],
      case when v_lid is not null
        then jsonb_build_object('waha_lid', v_lid, 'waha_chat_id', p_chat_id, 'notify_name', nullif(p_notify, ''))
        else jsonb_build_object('waha_chat_id', p_chat_id, 'notify_name', nullif(p_notify, '')) end,
      nullif(p_notify, ''))
    returning id into v_id;
    return v_id;
  exception when unique_violation then
    select id into v_id from public.contacts
     where organization_id = p_org and is_merged_into is null
       and (
         (v_phone is not null and phone_number = v_phone)
         or (v_alt is not null and phone_number = v_alt)
         or (v_lid is not null and wa_lid = v_lid)
       )
     order by case when phone_number = v_phone then 0 else 1 end
     limit 1;
    return v_id;
  end;
end; $$;

revoke all on function public.fn_upsert_wa_contact(uuid, text, text, text, text, text) from public;
revoke execute on function public.fn_upsert_wa_contact(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.fn_upsert_wa_contact(uuid, text, text, text, text, text) to service_role;

notify pgrst, 'reload schema';
