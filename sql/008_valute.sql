-- Quid · 008: valute, e rimozione dell'importo provvisorio
-- Esegui tutto il file in Supabase → SQL Editor, una volta sola, dopo lo 007.
--
--  * user_settings.currency: valuta predefinita. Totali, budget e ricorrenti sono sempre in questa valuta.
--  * transactions.amount resta nella valuta predefinita. Se il pagamento era in un'altra valuta,
--    orig_amount e orig_currency conservano la cifra originale.
--  * L'importo provvisorio (ATM) non esiste più. Le spese ancora in attesa passano in Conferme → Da controllare.

begin;

-- ================================================================ via l'importo provvisorio

do $$ begin
  if exists (select 1 from public.transactions where amount = 0) then
    raise exception 'Ci sono spese provvisorie da 0 €: correggi l''importo o eliminale in Quid, poi riesegui';
  end if;
end $$;

update public.transactions set needs_review = true where settle_on is not null and status = 'confirmed' and kind = 'expense';

alter table public.transactions drop constraint transactions_amount_check;
drop index if exists public.transactions_user_inbox;
create index transactions_user_inbox on public.transactions (user_id) where status = 'pending' or needs_review or to_verify;

create or replace function public.tx_watch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'expense' and new.status = 'confirmed' and new.source <> 'manual'
     and (tg_op = 'INSERT' or (new.source = 'applepay' and old.source is distinct from 'applepay'))
     and public.is_watched(new.user_id, new.merchant) then
    new.to_verify := true;
  end if;
  return new;
end $$;

alter table public.transactions drop column settle_on, drop column passes, drop column pass_at;

drop function public.save_merchant(uuid, text, text[], uuid, text, boolean, int, numeric, numeric, boolean, int, boolean);
alter table public.merchants drop column deferred, drop column settle_days, drop column est_amount,
  drop column daily_cap, drop column merge_daily, drop column pass_minutes;

create or replace function public.save_merchant(
  p_id uuid, p_name text, p_aliases text[], p_category uuid default null, p_logo text default null,
  p_apply_past boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.require_aal2();
  v_id uuid; v_label text; v_pattern text; v_other text; v_base text; v_n int := 0;
begin
  if not public.is_admin() then raise exception 'Solo l''admin può modificare le schede' using errcode = '42501'; end if;
  if coalesce(cardinality(p_aliases), 0) > 60 then raise exception 'Massimo 60 nomi per scheda'; end if;
  if p_category is not null then
    select c.base into v_base from public.categories c where c.id = p_category and c.user_id = v_uid;
    if v_base is null then raise exception 'Categoria non trovata'; end if;
  end if;

  if p_id is null then
    insert into public.merchants (name, category, logo)
    values (btrim(p_name), v_base, p_logo)
    returning id into v_id;
  else
    update public.merchants
       set name = btrim(p_name), category = v_base, logo = p_logo
     where id = p_id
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
    where a.pattern = v_pattern and a.merchant_id <> v_id;
    if found then raise exception '"%" è già nella scheda %', v_label, v_other; end if;
    insert into public.merchant_aliases (merchant_id, label, pattern)
    values (v_id, v_label, v_pattern) on conflict (pattern) do nothing;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Aggiungi almeno un nome con cui compare sulla carta'; end if;

  -- per l'admin la scheda che ha appena salvato vince sulle sue scelte precedenti.
  -- Le spese e le scelte degli altri utenti non vengono toccate.
  if p_category is not null then
    delete from public.merchant_prefs where user_id = v_uid and merchant_id = v_id;
    delete from public.rules r where r.user_id = v_uid and public.find_merchant(v_uid, r.pattern) = v_id;
    update public.transactions t set category_id = p_category, needs_review = false
     where t.user_id = v_uid and t.kind = 'expense' and (p_apply_past or t.needs_review)
       and public.find_merchant(v_uid, t.merchant) = v_id;
  end if;
  return v_id;
end $$;

-- ================================================================ valute

create table public.user_settings (
  user_id uuid primary key references auth.users on delete cascade,
  currency text not null default 'EUR' check (currency ~ '^[A-Z]{3}$')
);
alter table public.user_settings enable row level security;
revoke all on public.user_settings from anon, authenticated;
grant select on public.user_settings to authenticated;
create policy own_settings on public.user_settings for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()));

-- limite più alto: in alcune valute (yen, rupie indonesiane) i numeri sono molto più grandi
alter table public.transactions add constraint transactions_amount_check check (amount > 0 and amount < 1000000000);
alter table public.recurring drop constraint recurring_amount_check;
alter table public.recurring add constraint recurring_amount_check check (amount > 0 and amount < 1000000000);
alter table public.categories drop constraint categories_budget_check;
alter table public.categories add constraint categories_budget_check check (budget is null or (budget >= 0 and budget < 1000000000));

alter table public.transactions
  add column orig_amount numeric(14,2) check (orig_amount > 0 and orig_amount < 1000000000),
  add column orig_currency text check (orig_currency ~ '^[A-Z]{3}$'),
  add constraint transactions_orig_check check ((orig_amount is null) = (orig_currency is null));

create or replace function public.currency_of(p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select currency from public.user_settings where user_id = p_uid), 'EUR')
$$;

create or replace function public.fmt_money(a numeric, p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select replace(to_char(a, 'FM999999990.00'), '.', ',') || ' ' || replace(public.currency_of(p_uid), 'EUR', '€')
$$;

-- Cambia la valuta predefinita e converte tutto con il cambio indicato (1 vecchia = p_rate nuova).
-- La cifra originale di ogni movimento resta salvata: tornando alla valuta di prima si ritrova identica.
create or replace function public.set_currency(p_currency text, p_rate numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.require_aal2(); v_old text;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  v_old := public.currency_of(v_uid);
  if p_currency is null or p_currency !~ '^[A-Z]{3}$' then raise exception 'Valuta non valida'; end if;
  if p_currency = v_old then return; end if;
  if p_rate is null or p_rate <= 0 or p_rate > 10000000 then raise exception 'Cambio non valido'; end if;

  update public.transactions set
    amount = case when orig_currency = p_currency then orig_amount else greatest(round(amount * p_rate, 2), 0.01) end,
    orig_amount = case when orig_currency = p_currency then null else coalesce(orig_amount, amount) end,
    orig_currency = case when orig_currency = p_currency then null else coalesce(orig_currency, v_old) end
  where user_id = v_uid;
  update public.recurring set amount = greatest(round(amount * p_rate, 2), 0.01) where user_id = v_uid;
  update public.categories set budget = round(budget * p_rate, 2) where user_id = v_uid and budget is not null;

  insert into public.user_settings (user_id, currency) values (v_uid, p_currency)
  on conflict (user_id) do update set currency = excluded.currency;
end $$;

-- ================================================================ messaggi e Apple Pay

create or replace function public.daily_message(p_uid uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_today date := public.today_rome(); v_rec text; v_old int;
begin
  perform public.materialize_recurring(p_uid);

  select string_agg(coalesce(nullif(merchant, ''), 'Spesa') || ' ' || public.fmt_money(amount, p_uid), ', ' order by created_at) into v_rec
  from public.transactions where user_id = p_uid and status = 'pending' and occurred_on = v_today;
  if v_rec is null then return null; end if;

  select count(*) into v_old from public.transactions
  where user_id = p_uid and status = 'pending' and occurred_on < v_today;

  return 'da confermare oggi: ' || v_rec
         || case when v_old > 0 then ' (+' || v_old || ' ancora in attesa in Conferme)' else '' end;
end $$;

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
  m public.merchants;
  v_title text; v_body text;
begin
  -- due passaggi ravvicinati vengono elaborati uno alla volta
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  select * into m from public.merchants where id = public.find_merchant(v_uid, v_merchant);

  if v_amount is null or v_amount <= 0 or v_amount >= 1000000000 then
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
       set status = 'confirmed', amount = v_amount, orig_amount = null, orig_currency = null, card = v_card, source = 'applepay', occurred_on = v_today
     where id = v_pending
    returning id, category_id, to_verify into v_id, v_cat, v_verify;
    if v_cat is null then
      select c.category_id into v_cat from public.categorize(v_uid, v_merchant) c;
      update public.transactions set category_id = v_cat where id = v_pending;
    end if;

  else
    select c.category_id, c.from_rule into v_cat, v_rule from public.categorize(v_uid, v_merchant) c;
    insert into public.transactions (user_id, amount, merchant, card, category_id, source, needs_review)
    values (v_uid, v_amount, v_merchant, v_card, v_cat, 'applepay', not coalesce(v_rule, false))
    returning id, to_verify into v_id, v_verify;
  end if;

  select name into v_name from public.categories where id = v_cat;
  v_title := public.fmt_money(v_amount, v_uid) || coalesce(' · ' || coalesce(m.name, nullif(v_merchant, '')), '');
  v_body := coalesce(v_name, 'da categorizzare')
         || case when v_verify then ' · da verificare' else '' end;
  perform public.notify_push(v_uid, v_title, v_body, '?open=tx:' || v_id);
  return 'Quid: ' || v_title || ' → ' || v_body;
end $$;

drop function public.fmt_eur(numeric);

-- ================================================================ permessi

revoke execute on function public.currency_of(uuid), public.fmt_money(numeric, uuid), public.set_currency(text, numeric),
  public.save_merchant(uuid, text, text[], uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.set_currency(text, numeric),
  public.save_merchant(uuid, text, text[], uuid, text, boolean) to authenticated;

commit;
