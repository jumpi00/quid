-- Quid · 013: segnalazioni, categorie comuni e pannello admin
-- Esegui tutto il file in Supabase → SQL Editor, una volta sola, dopo lo 012.
-- Nessuna spesa e nessuna categoria esistente cambia.
--
--  * common_categories: l'elenco comune da cui nascono le categorie di ogni utente. Lo gestisce solo l'admin.
--  * suggestions: le segnalazioni degli utenti. Appartengono all'ARCHIVIO, come le spese: con la modalità riservata
--    non sono collegate all'account. L'admin vede cosa è stato scritto, mai chi l'ha inviato.
--  * admin_push: i telefoni degli admin che vogliono l'avviso quando arriva una segnalazione.

begin;

-- ================================================================ categorie comuni

create table public.common_categories (
  id uuid primary key default gen_random_uuid(),
  -- nome originale, non cambia mai: è quello usato da schede, dizionario e categorie degli utenti
  base text not null unique check (char_length(btrim(base)) between 1 and 40),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  icon text not null default 'tag' check (icon ~ '^[a-z][a-z-]{1,29}$'),
  color text not null default 'grigio' check (color in ('verde', 'arancio', 'crema', 'lilla', 'marrone', 'giallo', 'viola',
                                                        'turchese', 'rosa', 'lime', 'azzurro', 'corallo', 'grigio')),
  position int not null default 0,
  starter boolean not null default false,   -- la riceve chi apre Quid per la prima volta
  active boolean not null default true      -- si può ancora aggiungere
);
create unique index common_categories_name on public.common_categories (lower(name));
insert into public.common_categories (base, name, icon, color, position, starter) values
  ('Spesa', 'Spesa', 'grocery', 'verde', 1, true), ('Ristoranti e bar', 'Ristoranti e bar', 'restaurant', 'arancio', 2, true),
  ('Trasporti', 'Trasporti', 'transport', 'lilla', 3, true), ('Casa', 'Casa', 'home', 'marrone', 4, true),
  ('Bollette', 'Bollette', 'utilities', 'giallo', 5, true), ('Abbonamenti', 'Abbonamenti', 'subscription', 'viola', 6, true),
  ('Salute', 'Salute', 'health', 'turchese', 7, true), ('Shopping', 'Shopping', 'shopping', 'rosa', 8, true),
  ('Svago', 'Svago', 'leisure', 'lime', 9, true), ('Viaggi', 'Viaggi', 'travel', 'azzurro', 10, true),
  ('Regali', 'Regali', 'gift', 'corallo', 11, true), ('Altro', 'Altro', 'other', 'grigio', 12, true);

alter table public.common_categories enable row level security;
revoke all on public.common_categories from anon, authenticated;
grant select on public.common_categories to authenticated;
create policy read_common on public.common_categories for select to authenticated using ((select public.is_aal2()));

-- chi aggiunge una categoria comune resta collegato al suo nome originale, anche se l'admin l'ha rinominata
create or replace function public.category_base() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.base := case when tg_op = 'INSERT'
    then coalesce((select c.base from public.common_categories c where lower(c.name) = lower(btrim(new.name))), new.name)
    else old.base end;
  return new;
end $$;

-- primo avvio: come prima, ma le categorie arrivano dall'elenco comune
create or replace function public.app_start() returns int
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.require_aal2();
begin
  if v_uid = auth.uid() then
    insert into public.owners (id, account) values (v_uid, v_uid) on conflict do nothing;
  end if;
  if not exists (select 1 from public.categories where user_id = v_uid) then
    insert into public.categories (user_id, name, position)
    select v_uid, c.name, c.position from public.common_categories c where c.starter and c.active;
  end if;
  if not exists (select 1 from public.payment_methods where user_id = v_uid) then
    insert into public.payment_methods (user_id, name, type, position) values (v_uid, 'Contanti', 'cash', 1);
  end if;
  return public.materialize_recurring(v_uid);
end $$;

-- ================================================================ segnalazioni

create table public.suggestions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.owners (id) on delete cascade,
  kind text not null check (kind in ('category', 'missing', 'name', 'icon')),
  merchant text check (char_length(merchant) <= 120),
  category text check (char_length(category) <= 40),   -- quella di adesso (nome originale)
  target text check (char_length(target) <= 40),       -- categoria giusta, oppure nome proposto
  icon text check (icon ~ '^[a-z][a-z-]{1,29}$'),
  note text check (char_length(note) <= 300),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  reply text check (char_length(reply) <= 200),
  created_at timestamptz not null default now()
);
create index suggestions_user on public.suggestions (user_id, created_at desc);
create index suggestions_pending on public.suggestions (created_at) where status = 'pending';
alter table public.suggestions enable row level security;
revoke all on public.suggestions from anon, authenticated;
grant select on public.suggestions to authenticated;   -- si scrivono solo con le funzioni qui sotto
create policy own_suggestions on public.suggestions for select to authenticated
  using (user_id = (select public.owner_id()) and (select public.is_aal2()));

-- ================================================================ avvisi all'admin

create table public.admin_push (
  endpoint text primary key check (char_length(endpoint) <= 1000 and endpoint ~
    '^https://([a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/'),
  user_id uuid not null default auth.uid() references public.app_admins (user_id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$')
);
alter table public.admin_push enable row level security;
revoke all on public.admin_push from anon, authenticated;
grant select, delete, insert (endpoint, p256dh, auth) on public.admin_push to authenticated;
create policy own_admin_push on public.admin_push for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_admin()))
  with check (user_id = (select auth.uid()) and (select public.is_admin()));

-- un messaggio in coda senza destinatario va agli admin
alter table public.push_outbox alter column user_id drop not null;

create or replace function public.notify_admins(p_title text, p_body text, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.admin_push) then return; end if;
  insert into public.push_outbox (user_id, title, body, path) values (null, p_title, p_body, p_path) returning id into v_id;
  perform net.http_post(
    url := 'https://hfmkuwjnyfnmzosdcbwz.supabase.co/functions/v1/push',
    body := jsonb_build_object('id', v_id),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 15000);
exception when others then
  raise warning 'notify_admins: %', sqlerrm;
end $$;

create or replace function public.push_claim(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.push_outbox;
begin
  delete from public.push_outbox where id = p_id returning * into m;
  if m.id is null or m.created_at < now() - interval '1 day' then return null; end if;
  return jsonb_build_object('title', m.title, 'body', m.body, 'path', m.path, 'subs',
    (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
     from (select endpoint, p256dh, auth from public.push_subscriptions where user_id = m.user_id
           union all
           select endpoint, p256dh, auth from public.admin_push where m.user_id is null) s));
end $$;

create or replace function public.push_drop(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint;
  delete from public.admin_push where endpoint = p_endpoint;
$$;

-- ================================================================ inviare una segnalazione

create or replace function public.send_suggestion(
  p_kind text, p_merchant text default null, p_category text default null,
  p_target text default null, p_icon text default null, p_note text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.require_aal2();
  v_merchant text := nullif(btrim(p_merchant), '');
  v_category text := nullif(btrim(p_category), '');
  v_target text := nullif(btrim(p_target), '');
  v_icon text := nullif(p_icon, '');
begin
  perform pg_advisory_xact_lock(hashtextextended('quid-segnalazioni', 0));
  -- per ogni tipo si tiene solo quello che serve
  if p_kind = 'category' then
    if v_merchant is null or public.normalize_merchant(v_merchant) = '' then raise exception 'Scrivi il nome dell''esercente'; end if;
    if not exists (select 1 from public.common_categories where base = v_target and active) then raise exception 'Scegli la categoria giusta'; end if;
    if v_target = v_category then raise exception 'È già in questa categoria'; end if;
    v_icon := null;
  elsif p_kind = 'missing' then
    if v_target is null then raise exception 'Scrivi il nome della categoria'; end if;
    if exists (select 1 from public.common_categories where active and lower(v_target) in (lower(name), lower(base))) then
      raise exception 'Questa categoria c''è già: la trovi in Categorie e budget';
    end if;
    if v_icon is null then raise exception 'Scegli un''icona'; end if;
    v_merchant := null; v_category := null;
  elsif p_kind in ('name', 'icon') then
    if not exists (select 1 from public.common_categories where base = v_category) then raise exception 'Scegli una categoria'; end if;
    v_merchant := null;
    if p_kind = 'name' then
      if v_target is null then raise exception 'Scrivi il nuovo nome'; end if;
      if exists (select 1 from public.common_categories where lower(name) = lower(v_target)) then raise exception 'Questo nome è già usato'; end if;
      v_icon := null;
    else
      if v_icon is null then raise exception 'Scegli un''icona'; end if;
      v_target := null;
    end if;
  else
    raise exception 'Tipo di segnalazione non valido';
  end if;

  if (select count(*) from public.suggestions where user_id = v_uid and status = 'pending') >= 20 then
    raise exception 'Hai già 20 segnalazioni in revisione: aspetta una risposta';
  end if;
  if exists (select 1 from public.suggestions s where s.user_id = v_uid and s.status = 'pending' and s.kind = p_kind
             and lower(s.merchant) is not distinct from lower(v_merchant) and s.category is not distinct from v_category
             and lower(s.target) is not distinct from lower(v_target) and s.icon is not distinct from v_icon) then
    raise exception 'L''hai già segnalato: è in revisione';
  end if;

  insert into public.suggestions (user_id, kind, merchant, category, target, icon, note)
  values (v_uid, p_kind, v_merchant, v_category, v_target, v_icon, nullif(btrim(p_note), ''));

  perform public.notify_admins('Nuova segnalazione',
    case p_kind when 'category' then 'Categoria sbagliata: ' || v_merchant when 'missing' then 'Categoria che manca: ' || v_target
                when 'name' then 'Nome da cambiare: ' || v_category else 'Icona da cambiare: ' || v_category end, '?open=admin');
end $$;

-- ================================================================ funzioni dell'admin (guardano l'account, mai l'archivio)

create or replace function public.require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Solo l''admin può farlo' using errcode = '42501'; end if;
end $$;

create or replace function public.admin_pending() returns int
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return (select count(*)::int from public.suggestions where status = 'pending');
end $$;

-- senza user_id: chi ha inviato la segnalazione non si vede
create or replace function public.admin_suggestions() returns table (
  id uuid, kind text, merchant text, category text, target text, icon text, note text, status text, reply text,
  created_at timestamptz, card uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return query select s.id, s.kind, s.merchant, s.category, s.target, s.icon, s.note, s.status, s.reply, s.created_at,
      case when s.kind = 'category' then public.find_merchant(null, s.merchant) end
    from public.suggestions s order by (s.status = 'pending') desc, s.created_at desc limit 300;
end $$;

create or replace function public.admin_save_category(
  p_id uuid, p_name text, p_icon text, p_color text, p_starter boolean default false, p_active boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_old public.common_categories; v_name text := btrim(p_name); v_id uuid;
begin
  perform public.require_admin();
  perform pg_advisory_xact_lock(hashtextextended('quid-categorie', 0));
  if coalesce(v_name, '') = '' then raise exception 'Scrivi un nome'; end if;
  if exists (select 1 from public.common_categories c where c.id is distinct from p_id and lower(v_name) in (lower(c.name), lower(c.base))) then
    raise exception 'C''è già una categoria con questo nome';
  end if;

  if p_id is null then
    insert into public.common_categories (base, name, icon, color, starter, active, position)
    values (v_name, v_name, p_icon, p_color, p_starter, p_active, (select coalesce(max(position), 0) + 1 from public.common_categories))
    returning id into v_id;
    return v_id;
  end if;

  select * into v_old from public.common_categories where id = p_id for update;
  if v_old.id is null then raise exception 'Categoria non trovata'; end if;
  update public.common_categories set name = v_name, icon = p_icon, color = p_color, starter = p_starter, active = p_active where id = p_id;
  -- il nome nuovo arriva a tutti, tranne a chi l'aveva già cambiato o ne ha un'altra che si chiama così
  if v_name <> v_old.name then
    update public.categories c set name = v_name
     where c.base = v_old.base and c.name = v_old.name
       and not exists (select 1 from public.categories x where x.user_id = c.user_id and x.id <> c.id and lower(x.name) = lower(v_name));
  end if;
  return p_id;
end $$;

-- come save_merchant, ma dal pannello: non legge e non tocca le spese di nessuno, nemmeno quelle dell'admin
create or replace function public.admin_save_merchant(
  p_id uuid, p_name text, p_aliases text[], p_category text default null, p_logo text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_label text; v_pattern text; v_other text; v_n int := 0;
begin
  perform public.require_admin();
  if coalesce(btrim(p_name), '') = '' then raise exception 'Scrivi un nome'; end if;
  if coalesce(cardinality(p_aliases), 0) > 60 then raise exception 'Massimo 60 nomi per scheda'; end if;
  -- una scheda già esistente può tenere la categoria che ha, anche se non è nell'elenco comune
  if p_category is not null and not exists (select 1 from public.common_categories where base = p_category)
     and not exists (select 1 from public.merchants where id = p_id and category = p_category) then
    raise exception 'Categoria non trovata';
  end if;

  if p_id is null then
    insert into public.merchants (name, category, logo) values (btrim(p_name), p_category, p_logo) returning id into v_id;
  else
    update public.merchants set name = btrim(p_name), category = p_category, logo = p_logo where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Scheda non trovata'; end if;
    delete from public.merchant_aliases where merchant_id = v_id;
  end if;

  foreach v_label in array coalesce(p_aliases, '{}') loop
    v_label := left(btrim(v_label), 120);
    v_pattern := public.normalize_merchant(v_label);
    continue when v_pattern = '';
    select m.name into v_other from public.merchant_aliases a join public.merchants m on m.id = a.merchant_id
     where a.pattern = v_pattern and a.merchant_id <> v_id;
    if found then raise exception '"%" è già nella scheda %', v_label, v_other; end if;
    insert into public.merchant_aliases (merchant_id, label, pattern) values (v_id, v_label, v_pattern) on conflict (pattern) do nothing;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Aggiungi almeno un nome con cui compare sulla carta'; end if;
  return v_id;
end $$;

-- accetta (e applica la modifica nello stesso momento) oppure rifiuta. L'admin può correggere i dati prima di accettare
create or replace function public.admin_review(
  p_id uuid, p_accept boolean, p_reply text default null,
  p_name text default null, p_alias text default null, p_category text default null, p_icon text default null, p_color text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.suggestions; c public.common_categories; v_card uuid;
begin
  perform public.require_admin();
  select * into s from public.suggestions where id = p_id for update;
  if s.id is null then raise exception 'Segnalazione non trovata'; end if;
  if s.status <> 'pending' then raise exception 'Questa segnalazione è già stata gestita'; end if;

  if p_accept then
    if s.kind = 'category' then
      if not exists (select 1 from public.common_categories where base = coalesce(p_category, s.target)) then raise exception 'Categoria non trovata'; end if;
      v_card := public.find_merchant(null, s.merchant);
      if v_card is not null then
        update public.merchants set category = coalesce(p_category, s.target) where id = v_card;
      else
        perform public.admin_save_merchant(null, coalesce(p_name, s.merchant), array[coalesce(p_alias, s.merchant)], coalesce(p_category, s.target), null);
      end if;
    elsif s.kind = 'missing' then
      perform public.admin_save_category(null, coalesce(p_name, s.target), coalesce(p_icon, s.icon), coalesce(p_color, 'grigio'), false, true);
    else
      select * into c from public.common_categories where base = s.category;
      if c.id is null then raise exception 'Categoria non trovata'; end if;
      perform public.admin_save_category(c.id,
        case when s.kind = 'name' then coalesce(p_name, s.target) else c.name end,
        case when s.kind = 'icon' then coalesce(p_icon, s.icon) else c.icon end, c.color, c.starter, c.active);
    end if;
  end if;

  update public.suggestions set status = case when p_accept then 'accepted' else 'declined' end, reply = nullif(btrim(p_reply), '') where id = p_id;
  perform public.notify_push(s.user_id, case when p_accept then 'Segnalazione accettata' else 'Segnalazione non accettata' end,
    coalesce(s.merchant, s.target, s.category), '?open=richieste');
end $$;

-- ================================================================ modalità riservata: anche le segnalazioni seguono l'archivio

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
  update public.suggestions set user_id = p_to where user_id = p_from;
  set constraints all immediate;
end $$;

-- ================================================================ permessi

revoke execute on function public.category_base(), public.notify_admins(text, text, text), public.require_admin(),
  public.send_suggestion(text, text, text, text, text, text), public.admin_pending(), public.admin_suggestions(),
  public.admin_save_category(uuid, text, text, text, boolean, boolean), public.admin_save_merchant(uuid, text, text[], text, text),
  public.admin_review(uuid, boolean, text, text, text, text, text, text) from public, anon, authenticated;
-- le funzioni admin_* si possono chiamare solo dopo l'accesso, e controllano da sole che chi chiama sia admin
grant execute on function public.send_suggestion(text, text, text, text, text, text), public.admin_pending(), public.admin_suggestions(),
  public.admin_save_category(uuid, text, text, text, boolean, boolean), public.admin_save_merchant(uuid, text, text[], text, text),
  public.admin_review(uuid, boolean, text, text, text, text, text, text) to authenticated;

commit;

-- fa vedere subito tabelle e funzioni nuove all'app
notify pgrst, 'reload schema';
