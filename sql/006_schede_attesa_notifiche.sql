-- Quid · 006 schede esercente, importi in attesa dell'addebito, notifiche push
-- Da eseguire una volta nel SQL Editor di Supabase, dopo 001–005.
--
--  A. merchants + merchant_aliases: la scheda di un esercente e tutti i nomi con cui compare sulla carta.
--  B. transactions.settle_on: spesa registrata con un importo provvisorio (es. tornelli ATM). Conta già
--     nel mese; il giorno settle_on Quid chiede l'importo vero. settle_on vuoto = importo definitivo.
--  C. Notifiche push di Quid: coda push_outbox → pg_net → Edge Function "push" → iPhone.
--     Ogni giorno alle 9 (ora di Roma) pg_cron fa il controllo che prima faceva solo l'iPhone.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

begin;

-- ================================================================ A. schede esercente

create table public.merchants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  category_id uuid,
  -- immagine piccola (max 96px) salvata come testo: nessun indirizzo esterno
  logo text check (logo is null or (char_length(logo) <= 40000 and logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$')),
  -- importo provvisorio: la banca addebita la cifra vera qualche giorno dopo
  deferred boolean not null default false,
  settle_days int not null default 2 check (settle_days between 0 and 30),
  est_amount numeric(12,2) check (est_amount is null or (est_amount > 0 and est_amount < 100000)),
  daily_cap numeric(12,2) check (daily_cap is null or (daily_cap > 0 and daily_cap < 100000)),
  merge_daily boolean not null default false,
  pass_minutes int check (pass_minutes is null or pass_minutes between 1 and 1440),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete set null (category_id)
);

create table public.merchant_aliases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  merchant_id uuid not null,
  label text not null check (char_length(label) between 1 and 120),
  pattern text not null check (pattern ~ '^[a-z0-9]+( [a-z0-9]+)*$' and char_length(pattern) <= 120),
  unique (user_id, pattern),
  foreign key (merchant_id, user_id) references public.merchants (id, user_id) on delete cascade
);
create index merchant_aliases_merchant on public.merchant_aliases (merchant_id);

alter table public.merchants enable row level security;
alter table public.merchant_aliases enable row level security;
revoke all on public.merchants, public.merchant_aliases from anon, authenticated;
-- le modifiche passano solo da save_merchant
grant select, delete on public.merchants to authenticated;
grant select on public.merchant_aliases to authenticated;

create policy own_merchants on public.merchants for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()))
  with check (user_id = (select auth.uid()) and (select public.is_aal2()));
create policy own_aliases on public.merchant_aliases for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()));

-- scheda a cui appartiene un nome: contiene una delle nomenclature a parole intere; vince la più lunga
create or replace function public.find_merchant(p_uid uuid, p_merchant text) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.merchant_id
  from public.merchant_aliases a
  where a.user_id = p_uid
    and strpos(' ' || public.normalize_merchant(p_merchant) || ' ', ' ' || a.pattern || ' ') > 0
  order by length(a.pattern) desc, a.pattern
  limit 1
$$;

create or replace function public.save_merchant(
  p_id uuid, p_name text, p_aliases text[], p_category uuid default null, p_logo text default null,
  p_deferred boolean default false, p_settle_days int default 2, p_est numeric default null,
  p_cap numeric default null, p_merge boolean default false, p_minutes int default null,
  p_apply_past boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.require_aal2();
  v_id uuid; v_label text; v_pattern text; v_other text; v_n int := 0;
begin
  if coalesce(cardinality(p_aliases), 0) > 60 then raise exception 'Massimo 60 nomi per scheda'; end if;

  if p_id is null then
    insert into public.merchants (user_id, name, category_id, logo, deferred, settle_days, est_amount, daily_cap, merge_daily, pass_minutes)
    values (v_uid, btrim(p_name), p_category, p_logo, p_deferred, p_settle_days, p_est, p_cap, p_merge, p_minutes)
    returning id into v_id;
  else
    update public.merchants
       set name = btrim(p_name), category_id = p_category, logo = p_logo, deferred = p_deferred, settle_days = p_settle_days,
           est_amount = p_est, daily_cap = p_cap, merge_daily = p_merge, pass_minutes = p_minutes
     where id = p_id and user_id = v_uid
    returning id into v_id;
    if v_id is null then raise exception 'Scheda non trovata'; end if;
    delete from public.merchant_aliases where merchant_id = v_id;
  end if;

  foreach v_label in array coalesce(p_aliases, '{}') loop
    v_label := left(btrim(v_label), 120);
    v_pattern := public.normalize_merchant(v_label);
    continue when v_pattern = '';
    select m.name into v_other
    from public.merchant_aliases a join public.merchants m on m.id = a.merchant_id
    where a.user_id = v_uid and a.pattern = v_pattern and a.merchant_id <> v_id;
    if found then raise exception '"%" è già nella scheda %', v_label, v_other; end if;
    insert into public.merchant_aliases (user_id, merchant_id, label, pattern)
    values (v_uid, v_id, v_label, v_pattern) on conflict (user_id, pattern) do nothing;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Aggiungi almeno un nome con cui compare sulla carta'; end if;

  if p_category is not null then
    update public.transactions t set category_id = p_category, needs_review = false
     where t.user_id = v_uid and t.kind = 'expense' and (p_apply_past or t.needs_review)
       and public.find_merchant(v_uid, t.merchant) = v_id;
  end if;
  return v_id;
end $$;

-- categoria: prima quella fissa della scheda, poi le regole personali, poi il dizionario
create or replace function public.categorize(p_uid uuid, p_merchant text, out category_id uuid, out from_rule boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_norm text := public.normalize_merchant(p_merchant);
begin
  from_rule := false;
  if v_norm = '' then return; end if;

  select m.category_id into category_id
  from public.merchants m where m.id = public.find_merchant(p_uid, p_merchant);
  if category_id is not null then from_rule := true; return; end if;

  select r.category_id into category_id
  from public.rules r
  where r.user_id = p_uid and (v_norm = r.pattern or v_norm like r.pattern || ' %')
  order by length(r.pattern) desc limit 1;
  if category_id is not null then from_rule := true; return; end if;

  select c.id into category_id
  from public.merchant_dictionary d
  join public.categories c on c.user_id = p_uid and c.name = d.category and not c.archived
  where v_norm ~ (case when length(d.keyword) <= 3 then '(^| )' || d.keyword || '( |$)' else '(^| )' || d.keyword end)
  order by length(d.keyword) desc limit 1;
end $$;

-- "Usa sempre questa categoria": se l'esercente ha una scheda, la ricorda la scheda (vale per tutti i suoi nomi)
create or replace function public.set_category(p_tx uuid, p_category uuid, p_remember boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.require_aal2(); v_norm text; v_text text; v_m uuid;
begin
  update public.transactions set category_id = p_category, needs_review = false
   where id = p_tx and user_id = v_uid
  returning merchant into v_text;
  if not found then raise exception 'Spesa non trovata'; end if;
  v_norm := public.normalize_merchant(v_text);

  if p_remember and p_category is not null and v_norm <> '' then
    v_m := public.find_merchant(v_uid, v_text);
    if v_m is not null then
      update public.merchants set category_id = p_category where id = v_m and user_id = v_uid;
      update public.transactions set category_id = p_category, needs_review = false
       where user_id = v_uid and needs_review and public.find_merchant(v_uid, merchant) = v_m;
    else
      insert into public.rules (user_id, pattern, category_id) values (v_uid, v_norm, p_category)
      on conflict (user_id, pattern) do update set category_id = excluded.category_id;
      update public.transactions set category_id = p_category, needs_review = false
       where user_id = v_uid and needs_review and public.normalize_merchant(merchant) = v_norm;
    end if;
  end if;
end $$;

-- ================================================================ B. importi in attesa dell'addebito

alter table public.transactions
  add column settle_on date,
  add column passes int not null default 1 check (passes between 1 and 1000),
  add column pass_at timestamptz;
-- la pre-autorizzazione può essere di 0 €: ammesso solo finché l'importo è in attesa
alter table public.transactions drop constraint transactions_amount_check;
alter table public.transactions add constraint transactions_amount_check
  check (amount < 1000000 and (amount > 0 or (amount = 0 and settle_on is not null)));
drop index if exists public.transactions_user_inbox;
create index transactions_user_inbox on public.transactions (user_id)
  where status = 'pending' or needs_review or to_verify or settle_on is not null;

-- una spesa in attesa non va anche in "Da verificare": inserire l'importo vero è già la verifica
create or replace function public.tx_watch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'expense' and new.status = 'confirmed' and new.source <> 'manual' and new.settle_on is null
     and (tg_op = 'INSERT' or (new.source = 'applepay' and old.source is distinct from 'applepay'))
     and public.is_watched(new.user_id, new.merchant) then
    new.to_verify := true;
  end if;
  return new;
end $$;

-- ================================================================ C. notifiche push

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  -- solo i servizi push dei browser: il server non chiamerà mai altri indirizzi
  endpoint text not null unique check (char_length(endpoint) <= 1000 and endpoint ~
    '^https://([a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/'),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, delete on public.push_subscriptions to authenticated;
create policy own_push on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()))
  with check (user_id = (select auth.uid()) and (select public.is_aal2()));

-- chiavi del server (le genera la Edge Function la prima volta) e coda dei messaggi: nessun accesso dai client
create table public.push_config (
  id int primary key default 1 check (id = 1),
  vapid_public text not null,
  vapid_private jsonb not null
);
create table public.push_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  title text not null, body text not null, path text not null,
  created_at timestamptz not null default now()
);
alter table public.push_config enable row level security;
alter table public.push_outbox enable row level security;
revoke all on public.push_config, public.push_outbox from anon, authenticated;

-- mette in coda una notifica. Un problema qui non deve mai bloccare la registrazione di una spesa
create or replace function public.notify_push(p_uid uuid, p_title text, p_body text, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.push_subscriptions where user_id = p_uid) then return; end if;
  insert into public.push_outbox (user_id, title, body, path) values (p_uid, p_title, p_body, p_path) returning id into v_id;
  -- parte solo l'identificativo: il contenuto lo legge la funzione dalla coda, una volta sola
  perform net.http_post(
    url := 'https://hfmkuwjnyfnmzosdcbwz.supabase.co/functions/v1/push',
    body := jsonb_build_object('id', v_id),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 15000);
exception when others then
  raise warning 'notify_push: %', sqlerrm;
end $$;

-- usate solo dalla Edge Function (service_role)
create or replace function public.push_keys(p_public text default null, p_private jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_public is not null and p_private is not null then
    insert into public.push_config (id, vapid_public, vapid_private) values (1, p_public, p_private) on conflict (id) do nothing;
  end if;
  return (select jsonb_build_object('public', vapid_public, 'private', vapid_private) from public.push_config where id = 1);
end $$;

create or replace function public.push_claim(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.push_outbox;
begin
  delete from public.push_outbox where id = p_id returning * into m;
  if m.id is null or m.created_at < now() - interval '1 day' then return null; end if;
  return jsonb_build_object('title', m.title, 'body', m.body, 'path', m.path, 'subs',
    (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
     from public.push_subscriptions s where s.user_id = m.user_id));
end $$;

create or replace function public.push_drop(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint
$$;

create or replace function public.push_test() returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.require_aal2();
begin
  if not exists (select 1 from public.push_subscriptions where user_id = v_uid) then
    raise exception 'Nessun dispositivo con le notifiche attive';
  end if;
  perform public.notify_push(v_uid, 'Le notifiche funzionano', 'Tocca: si apre Quid, su Conferme', '?open=inbox');
end $$;

-- cosa c'è da fare oggi: ricorrenti in scadenza e importi veri da inserire (null = niente)
create or replace function public.daily_message(p_uid uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := public.today_rome();
  v_rec text; v_set text; v_old int;
  v_days text[] := array['lunedì','martedì','mercoledì','giovedì','venerdì','sabato','domenica'];
begin
  perform public.materialize_recurring(p_uid);

  select string_agg(coalesce(nullif(merchant, ''), 'Spesa') || ' ' || public.fmt_eur(amount), ', ' order by created_at) into v_rec
  from public.transactions where user_id = p_uid and status = 'pending' and occurred_on = v_today;

  select string_agg(coalesce(m.name, nullif(t.merchant, ''), 'Spesa') || ' di ' || v_days[extract(isodow from t.occurred_on)::int]
                    || ' ' || to_char(t.occurred_on, 'FMDD/FMMM'), ', ' order by t.occurred_on) into v_set
  from public.transactions t left join public.merchants m on m.id = public.find_merchant(p_uid, t.merchant)
  where t.user_id = p_uid and t.settle_on = v_today;

  if v_rec is null and v_set is null then return null; end if;

  select count(*) into v_old from public.transactions
  where user_id = p_uid and ((status = 'pending' and occurred_on < v_today) or settle_on < v_today);

  return concat_ws(' · ', 'da confermare oggi: ' || v_rec, 'inserisci l''importo vero: ' || v_set)
         || case when v_old > 0 then ' (+' || v_old || ' ancora in attesa in Conferme)' else '' end;
end $$;

-- automazione giornaliera dell'iPhone: resta come riserva, tace se questo utente riceve le notifiche di Quid
create or replace function public.daily_check(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.user_from_token(p_token); v_msg text;
begin
  v_msg := public.daily_message(v_uid);
  if v_msg is null or exists (select 1 from public.push_subscriptions where user_id = v_uid) then return null; end if;
  return 'Quid: ' || v_msg;
end $$;

-- pg_cron lavora in UTC: parte alle 7 e alle 8, e agisce solo quando a Roma sono le 9 (ora legale o solare)
create or replace function public.daily_push() returns void
language plpgsql security definer set search_path = '' as $$
declare u record; v_msg text;
begin
  delete from public.push_outbox where created_at < now() - interval '1 day';
  if extract(hour from now() at time zone 'Europe/Rome') <> 9 then return; end if;
  for u in select distinct user_id from public.push_subscriptions loop
    begin
      v_msg := public.daily_message(u.user_id);
      if v_msg is not null then perform public.notify_push(u.user_id, 'Da fare oggi', upper(left(v_msg, 1)) || substr(v_msg, 2), '?open=inbox'); end if;
    exception when others then raise warning 'daily_push: %', sqlerrm;
    end;
  end loop;
end $$;

-- ================================================================ pagamento Apple Pay

create or replace function public.ingest_applepay(p_token text, p_amount text, p_merchant text default '', p_card text default '')
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.user_from_token(p_token);
  v_amount numeric := public.parse_amount(p_amount);
  v_merchant text := left(btrim(coalesce(p_merchant, '')), 120);
  v_card text := left(btrim(coalesce(p_card, '')), 60);
  v_norm text := public.normalize_merchant(v_merchant);
  v_cat uuid; v_rule boolean; v_pending uuid; v_name text; v_verify boolean; v_id uuid;
  v_today date := public.today_rome();
  m public.merchants; w public.transactions; v_new_pass boolean; v_wait boolean := false;
  v_title text; v_body text;
begin
  -- due passaggi ravvicinati vengono elaborati uno alla volta
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  select * into m from public.merchants where id = public.find_merchant(v_uid, v_merchant);

  if m.deferred then v_amount := coalesce(v_amount, 0); end if;
  if v_amount is null or v_amount < 0 or v_amount >= 1000000 or (v_amount = 0 and not coalesce(m.deferred, false)) then
    raise exception 'Importo non valido' using errcode = '22023';
  end if;
  if (select count(*) from public.transactions
       where user_id = v_uid and source = 'applepay' and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Troppe richieste' using errcode = '54000';
  end if;

  perform public.materialize_recurring(v_uid);

  -- è una ricorrente in attesa? allora la conferma invece di creare un doppione
  select t.id into v_pending
  from public.transactions t join public.recurring r on r.id = t.recurring_id
  where t.user_id = v_uid and t.status = 'pending'
    and abs(t.occurred_on - v_today) <= 3
    and abs(t.amount - v_amount) <= t.amount * 0.10
    and v_norm <> ''
    and (public.normalize_merchant(r.name) = v_norm
         or v_norm like public.normalize_merchant(r.name) || '%'
         or public.normalize_merchant(r.name) like v_norm || '%'
         or public.find_merchant(v_uid, r.name) = m.id)
  order by abs(t.occurred_on - v_today) limit 1;

  if v_pending is not null then
    update public.transactions
       set status = 'confirmed', amount = v_amount, card = v_card, source = 'applepay', occurred_on = v_today
     where id = v_pending
    returning id, category_id, to_verify into v_id, v_cat, v_verify;
    if v_cat is null then
      select c.category_id into v_cat from public.categorize(v_uid, v_merchant) c;
      update public.transactions set category_id = v_cat where id = v_pending;
    end if;

  elsif m.deferred then
    v_wait := true;
    if m.merge_daily then
      select * into w from public.transactions t
      where t.user_id = v_uid and t.settle_on is not null and t.source = 'applepay' and t.card = v_card
        and t.occurred_on = v_today and public.find_merchant(v_uid, t.merchant) = m.id
      order by t.created_at desc limit 1;
    end if;
    if w.id is not null then
      -- stesso biglietto (es. uscita dalla metro o cambio): non è un passaggio in più
      v_new_pass := m.pass_minutes is null or w.pass_at is null or now() >= w.pass_at + make_interval(mins => m.pass_minutes);
      if v_new_pass then
        w.passes := least(w.passes + 1, 1000);
        w.pass_at := now();
        w.amount := least(coalesce(m.est_amount * w.passes, w.amount + v_amount), coalesce(m.daily_cap, 999999));
        update public.transactions set passes = w.passes, pass_at = w.pass_at, amount = w.amount where id = w.id;
      end if;
      v_id := w.id; v_cat := w.category_id; v_amount := w.amount;
    else
      select c.category_id into v_cat from public.categorize(v_uid, v_merchant) c;
      v_amount := least(coalesce(m.est_amount, v_amount), coalesce(m.daily_cap, 999999));
      insert into public.transactions (user_id, amount, merchant, card, category_id, source, settle_on, pass_at)
      values (v_uid, v_amount, v_merchant, v_card, v_cat, 'applepay', v_today + m.settle_days, now())
      returning * into w;
      v_id := w.id;
    end if;

  else
    select c.category_id, c.from_rule into v_cat, v_rule from public.categorize(v_uid, v_merchant) c;
    insert into public.transactions (user_id, amount, merchant, card, category_id, source, needs_review)
    values (v_uid, v_amount, v_merchant, v_card, v_cat, 'applepay', not coalesce(v_rule, false))
    returning id, to_verify into v_id, v_verify;
  end if;

  select name into v_name from public.categories where id = v_cat;
  v_title := public.fmt_eur(v_amount) || coalesce(' · ' || coalesce(m.name, nullif(v_merchant, '')), '');
  v_body := coalesce(v_name, 'da categorizzare')
         || case when v_wait and w.passes > 1 then ' · ' || w.passes || ' passaggi' else '' end
         || case when v_wait then ' · provvisorio, in attesa dell''addebito' when v_verify then ' · da verificare' else '' end;
  perform public.notify_push(v_uid, v_title, v_body, '?open=tx:' || v_id);
  return 'Quid: ' || v_title || ' → ' || v_body;
end $$;

-- ================================================================ permessi

revoke execute on function public.find_merchant(uuid, text), public.notify_push(uuid, text, text, text), public.push_keys(text, jsonb),
  public.push_claim(uuid), public.push_drop(text), public.daily_message(uuid), public.daily_push(), public.push_test(),
  public.save_merchant(uuid, text, text[], uuid, text, boolean, int, numeric, numeric, boolean, int, boolean)
  from public, anon, authenticated;
grant execute on function public.push_test(),
  public.save_merchant(uuid, text, text[], uuid, text, boolean, int, numeric, numeric, boolean, int, boolean) to authenticated;
grant execute on function public.push_keys(text, jsonb), public.push_claim(uuid), public.push_drop(text) to service_role;

select cron.schedule('quid-daily', '0 7,8 * * *', 'select public.daily_push()');

commit;
