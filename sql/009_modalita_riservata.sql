-- Quid · 009: Modalità riservata (facoltativa)
-- Esegui tutto il file in Supabase → SQL Editor, una volta sola, dopo lo 008.
-- Eseguirlo non cambia nulla per nessuno: la modalità si attiva dall'app, utente per utente.
--
--  * owners: il "proprietario" dei dati. È un account (come oggi) oppure un archivio riservato con un codice casuale.
--    Dell'archivio si conosce solo l'impronta della chiave: nessuna email, nessun ID utente, nessuna data.
--  * reserved_accounts: dice solo che un account usa la modalità, non quale archivio è il suo.
--    Serve a chiedere il codice di recupero su un dispositivo nuovo invece di mostrare un Quid vuoto.
--  * La chiave resta sul dispositivo e arriva nell'intestazione x-quid-key. Persa la chiave, i dati non si aprono più.
--  * La colonna user_id di ogni tabella ora contiene l'id del proprietario.

begin;

-- ================================================================ proprietari

create table public.owners (
  id uuid primary key default gen_random_uuid(),
  account uuid unique references auth.users on delete cascade,
  key_hash bytea unique check (octet_length(key_hash) = 32),
  check (num_nonnulls(account, key_hash) = 1),
  check (account is null or account = id)
);
create table public.reserved_accounts (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.owners enable row level security;
alter table public.reserved_accounts enable row level security;
revoke all on public.owners, public.reserved_accounts from anon, authenticated;

insert into public.owners (id, account) select id, id from auth.users;

-- impronta della chiave ricevuta con la richiesta (null se manca o non ha la forma giusta)
create or replace function public.request_key_hash() returns bytea
language plpgsql stable security definer set search_path = '' as $$
declare v_key text := nullif(current_setting('request.headers', true), '')::json ->> 'x-quid-key';
begin
  if v_key is null or v_key !~ '^[A-Z2-7]{32}$' then return null; end if;
  return extensions.digest(v_key, 'sha256');
end $$;

-- di chi sono i dati di questa richiesta. Null = nessuno: non si legge e non si scrive nulla
create or replace function public.owner_id() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_aal2() then return null; end if;
  if not exists (select 1 from public.reserved_accounts where user_id = auth.uid()) then return auth.uid(); end if;
  return (select id from public.owners where key_hash = public.request_key_hash());
end $$;

-- le funzioni dell'app passano tutte da qui. is_admin() continua a guardare l'account
create or replace function public.require_aal2() returns uuid
language plpgsql stable set search_path = '' as $$
declare v_owner uuid;
begin
  if auth.uid() is null or not public.is_aal2() then
    raise exception 'Verifica in due passaggi richiesta' using errcode = '28000';
  end if;
  v_owner := public.owner_id();
  if v_owner is null then
    raise exception 'Modalità riservata: serve il codice di recupero' using errcode = '28000';
  end if;
  return v_owner;
end $$;

-- ================================================================ tabelle: dal collegamento all'account a quello al proprietario

do $$
declare c record; t text;
begin
  -- via il collegamento diretto con auth.users. app_admins e le due tabelle nuove restano legate all'account
  for c in
    select conrelid::regclass as tab, conname from pg_constraint
    where contype = 'f' and confrelid = 'auth.users'::regclass and connamespace = 'public'::regnamespace
      and conrelid not in ('public.app_admins'::regclass, 'public.owners'::regclass, 'public.reserved_accounts'::regclass)
  loop
    execute format('alter table %s drop constraint %I', c.tab, c.conname);
  end loop;

  foreach t in array array['categories', 'recurring', 'transactions', 'rules', 'ingest_tokens', 'payment_methods',
                           'watch_merchants', 'push_subscriptions', 'push_outbox', 'merchant_prefs', 'user_settings'] loop
    execute format('alter table public.%I add constraint %I foreign key (user_id) references public.owners (id) on delete cascade', t, t || '_owner_fk');
  end loop;

  foreach t in array array['categories', 'recurring', 'transactions', 'rules', 'payment_methods', 'watch_merchants', 'push_subscriptions'] loop
    execute format('alter table public.%I alter column user_id set default public.owner_id()', t);
  end loop;

  -- i collegamenti "categoria dello stesso proprietario" si controllano a fine spostamento, non riga per riga
  for c in
    select conrelid::regclass as tab, conname from pg_constraint
    where contype = 'f' and connamespace = 'public'::regnamespace and cardinality(conkey) = 2
  loop
    execute format('alter table %s alter constraint %I deferrable initially immediate', c.tab, c.conname);
  end loop;
end $$;

-- ================================================================ chi legge cosa

do $$
declare p record;
begin
  for p in select * from (values
    ('categories', 'own_categories', true), ('recurring', 'own_recurring', true), ('transactions', 'own_transactions', true),
    ('rules', 'own_rules', true), ('payment_methods', 'own_methods', true), ('watch_merchants', 'own_watch', true),
    ('push_subscriptions', 'own_push', true), ('merchant_prefs', 'own_prefs', true),
    ('ingest_tokens', 'own_tokens_update', true), ('ingest_tokens', 'own_tokens_select', false),
    ('user_settings', 'own_settings', false)) as x(tab, pol, writes)
  loop
    execute format('alter policy %I on public.%I using (user_id = (select public.owner_id()) and (select public.is_aal2()))', p.pol, p.tab)
      || case when p.writes then ' with check (user_id = (select public.owner_id()) and (select public.is_aal2()))' else '' end;
  end loop;

  -- controllo: nessuna regola deve più confrontare i dati con l'account
  if exists (select 1 from pg_policies where schemaname = 'public' and (qual like '%auth.uid()%' or with_check like '%auth.uid()%')) then
    raise exception 'È rimasta una regola di accesso legata all''account: niente è stato modificato';
  end if;
end $$;

-- ================================================================ primo avvio (come prima, in più crea il proprietario)

create or replace function public.app_start() returns int
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.require_aal2();
begin
  if v_uid = auth.uid() then
    insert into public.owners (id, account) values (v_uid, v_uid) on conflict do nothing;
  end if;
  if not exists (select 1 from public.categories where user_id = v_uid) then
    insert into public.categories (user_id, name, position) values
      (v_uid, 'Spesa', 1), (v_uid, 'Ristoranti e bar', 2), (v_uid, 'Trasporti', 3),
      (v_uid, 'Casa', 4), (v_uid, 'Bollette', 5), (v_uid, 'Abbonamenti', 6),
      (v_uid, 'Salute', 7), (v_uid, 'Shopping', 8), (v_uid, 'Svago', 9),
      (v_uid, 'Viaggi', 10), (v_uid, 'Regali', 11), (v_uid, 'Altro', 12);
  end if;
  if not exists (select 1 from public.payment_methods where user_id = v_uid) then
    insert into public.payment_methods (user_id, name, type, position) values (v_uid, 'Contanti', 'cash', 1);
  end if;
  return public.materialize_recurring(v_uid);
end $$;

-- ================================================================ attivare, disattivare

-- sposta tutto da un proprietario all'altro, senza creare né cancellare righe
create or replace function public.move_owner(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  set constraints all deferred;
  -- prima i token: se sta arrivando un pagamento Apple Pay, aspetta che finisca e poi sposta anche quello
  update public.ingest_tokens set user_id = p_to where user_id = p_from;
  update public.user_settings set user_id = p_to where user_id = p_from;
  update public.categories set user_id = p_to where user_id = p_from;
  update public.payment_methods set user_id = p_to where user_id = p_from;
  update public.recurring set user_id = p_to where user_id = p_from;
  update public.transactions set user_id = p_to where user_id = p_from;
  update public.rules set user_id = p_to where user_id = p_from;
  update public.watch_merchants set user_id = p_to where user_id = p_from;
  update public.merchant_prefs set user_id = p_to where user_id = p_from;
  update public.push_subscriptions set user_id = p_to where user_id = p_from;
  update public.push_outbox set user_id = p_to where user_id = p_from;
  set constraints all immediate;
end $$;

-- Postgres segna ogni riga con la transazione che l'ha scritta: attivando la modalità, account e archivio avrebbero
-- lo stesso segno. Riscrivendo tutte le righe insieme, in ordine casuale, il segno diventa uguale per tutti.
create or replace function public.shuffle_owners() returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select user_id as id from public.reserved_accounts order by random() loop
    update public.reserved_accounts set user_id = user_id where user_id = r.id;
  end loop;
  for r in select id from public.owners where key_hash is not null order by random() loop
    update public.owners set key_hash = key_hash where id = r.id;
  end loop;
end $$;

-- off = modalità non attiva · ok = attiva e chiave giusta · locked = attiva, ma la chiave manca o è sbagliata
create or replace function public.vault_status() returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_aal2() then
    raise exception 'Verifica in due passaggi richiesta' using errcode = '28000';
  end if;
  if not exists (select 1 from public.reserved_accounts where user_id = auth.uid()) then return 'off'; end if;
  return case when public.owner_id() is null then 'locked' else 'ok' end;
end $$;

create or replace function public.vault_enable() returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_hash bytea := public.request_key_hash(); v_vault uuid;
begin
  perform public.require_aal2();
  perform pg_advisory_xact_lock(hashtextextended('quid-vault', 0));
  if exists (select 1 from public.reserved_accounts where user_id = v_uid) then
    raise exception 'La modalità riservata è già attiva';
  end if;
  if v_hash is null then raise exception 'Codice di recupero non valido'; end if;
  if exists (select 1 from public.owners where key_hash = v_hash) then raise exception 'Codice già usato: creane un altro'; end if;

  insert into public.owners (key_hash) values (v_hash) returning id into v_vault;
  perform public.move_owner(v_uid, v_vault);
  insert into public.reserved_accounts (user_id) values (v_uid);
  perform public.shuffle_owners();
end $$;

create or replace function public.vault_disable() returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_vault uuid;
begin
  v_vault := public.require_aal2();   -- senza la chiave giusta si ferma qui
  perform pg_advisory_xact_lock(hashtextextended('quid-vault', 0));
  if v_vault = v_uid then raise exception 'La modalità riservata non è attiva'; end if;
  insert into public.owners (id, account) values (v_uid, v_uid) on conflict do nothing;
  perform public.move_owner(v_vault, v_uid);
  delete from public.reserved_accounts where user_id = v_uid;
  delete from public.owners where id = v_vault;
end $$;

-- ================================================================ permessi

revoke execute on function public.request_key_hash(), public.owner_id(), public.move_owner(uuid, uuid), public.shuffle_owners(),
  public.vault_status(), public.vault_enable(), public.vault_disable() from public, anon, authenticated;
-- owner_id serve alle regole di accesso e ai valori predefiniti delle tabelle
grant execute on function public.owner_id(), public.vault_status(), public.vault_enable(), public.vault_disable() to authenticated;

commit;
