-- Quid · 007 schede esercente comuni a tutti, gestite solo dall'admin
-- Da eseguire una volta nel SQL Editor di Supabase, dopo 001–006.
--
--  - app_admins: chi può creare, modificare ed eliminare le schede. Si cambia solo da qui (SQL Editor), mai dall'app.
--  - merchants / merchant_aliases: un solo elenco per tutta la piattaforma, compreso "Importo provvisorio" (ATM).
--  - merchant_prefs: la categoria che un utente preferisce per sé ("Usa sempre"), senza toccare la scheda comune.
--  - categories.base: nome originale della categoria. La scheda dice "Trasporti" e ogni utente ottiene
--    la SUA categoria Trasporti, anche se l'ha rinominata.

begin;

-- ---------------------------------------------------------------- admin

create table public.app_admins (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;

-- l'admin è il primo account creato. Per aggiungerne altri:
--   insert into public.app_admins (user_id) select id from auth.users where email = '…';
insert into public.app_admins (user_id) select id from auth.users order by created_at, id limit 1;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_aal2() and exists (select 1 from public.app_admins where user_id = auth.uid())
$$;

-- ---------------------------------------------------------------- nome originale delle categorie

alter table public.categories add column base text;
update public.categories set base = name;
create or replace function public.category_base() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.base := case when tg_op = 'INSERT' then new.name else old.base end;
  return new;
end $$;
create trigger categories_base before insert or update on public.categories
  for each row execute function public.category_base();

-- la categoria di questo utente che corrisponde a un nome comune (null se non ce l'ha o è archiviata)
create or replace function public.own_category(p_uid uuid, p_base text) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.categories c
  where c.user_id = p_uid and not c.archived and p_base in (c.base, c.name)
  order by (c.name = p_base) desc, c.created_at limit 1
$$;

-- ---------------------------------------------------------------- schede comuni

drop policy own_merchants on public.merchants;
drop policy own_aliases on public.merchant_aliases;

alter table public.merchants add column category text check (category is null or char_length(category) <= 40);
update public.merchants m set category = c.base from public.categories c where c.id = m.category_id;

alter table public.merchant_aliases drop constraint merchant_aliases_merchant_id_user_id_fkey;
alter table public.merchant_aliases drop column user_id;
alter table public.merchant_aliases add constraint merchant_aliases_pattern_key unique (pattern);
alter table public.merchant_aliases add constraint merchant_aliases_merchant_id_fkey
  foreign key (merchant_id) references public.merchants (id) on delete cascade;

-- la scheda non appartiene più a nessuno: resta anche se l'account che l'ha creata viene eliminato
alter table public.merchants drop column category_id;
alter table public.merchants drop column user_id;

create policy read_merchants on public.merchants for select to authenticated using ((select public.is_aal2()));
create policy delete_merchants on public.merchants for delete to authenticated using ((select public.is_admin()));
create policy read_aliases on public.merchant_aliases for select to authenticated using ((select public.is_aal2()));

create table public.merchant_prefs (
  user_id uuid not null references auth.users on delete cascade,
  merchant_id uuid not null references public.merchants on delete cascade,
  category_id uuid not null,
  primary key (user_id, merchant_id),
  foreign key (category_id, user_id) references public.categories (id, user_id) on delete cascade
);
alter table public.merchant_prefs enable row level security;
revoke all on public.merchant_prefs from anon, authenticated;
grant select, delete on public.merchant_prefs to authenticated;
create policy own_prefs on public.merchant_prefs for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()))
  with check (user_id = (select auth.uid()) and (select public.is_aal2()));

-- p_uid non serve più (le schede sono comuni): resta per non cambiare le funzioni che la chiamano
create or replace function public.find_merchant(p_uid uuid, p_merchant text) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.merchant_id
  from public.merchant_aliases a
  where strpos(' ' || public.normalize_merchant(p_merchant) || ' ', ' ' || a.pattern || ' ') > 0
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
  v_id uuid; v_label text; v_pattern text; v_other text; v_base text; v_n int := 0;
begin
  if not public.is_admin() then raise exception 'Solo l''admin può modificare le schede' using errcode = '42501'; end if;
  if coalesce(cardinality(p_aliases), 0) > 60 then raise exception 'Massimo 60 nomi per scheda'; end if;
  if p_category is not null then
    select c.base into v_base from public.categories c where c.id = p_category and c.user_id = v_uid;
    if v_base is null then raise exception 'Categoria non trovata'; end if;
  end if;

  if p_id is null then
    insert into public.merchants (name, category, logo, deferred, settle_days, est_amount, daily_cap, merge_daily, pass_minutes)
    values (btrim(p_name), v_base, p_logo, p_deferred, p_settle_days, p_est, p_cap, p_merge, p_minutes)
    returning id into v_id;
  else
    update public.merchants
       set name = btrim(p_name), category = v_base, logo = p_logo, deferred = p_deferred, settle_days = p_settle_days,
           est_amount = p_est, daily_cap = p_cap, merge_daily = p_merge, pass_minutes = p_minutes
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

-- categoria: scelta personale per la scheda, regole personali, scheda comune, dizionario
create or replace function public.categorize(p_uid uuid, p_merchant text, out category_id uuid, out from_rule boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_norm text := public.normalize_merchant(p_merchant); v_m uuid;
begin
  from_rule := false;
  if v_norm = '' then return; end if;
  v_m := public.find_merchant(p_uid, p_merchant);

  select p.category_id into category_id
  from public.merchant_prefs p where p.user_id = p_uid and p.merchant_id = v_m;
  if category_id is not null then from_rule := true; return; end if;

  select r.category_id into category_id
  from public.rules r
  where r.user_id = p_uid and (v_norm = r.pattern or v_norm like r.pattern || ' %')
  order by length(r.pattern) desc limit 1;
  if category_id is not null then from_rule := true; return; end if;

  select public.own_category(p_uid, m.category) into category_id from public.merchants m where m.id = v_m;
  if category_id is not null then from_rule := true; return; end if;

  select public.own_category(p_uid, d.category) into category_id
  from public.merchant_dictionary d
  where v_norm ~ (case when length(d.keyword) <= 3 then '(^| )' || d.keyword || '( |$)' else '(^| )' || d.keyword end)
    and public.own_category(p_uid, d.category) is not null
  order by length(d.keyword) desc limit 1;
end $$;

-- "Usa sempre questa categoria" vale solo per chi la sceglie: la scheda comune non cambia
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
      insert into public.merchant_prefs (user_id, merchant_id, category_id) values (v_uid, v_m, p_category)
      on conflict (user_id, merchant_id) do update set category_id = excluded.category_id;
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

-- ---------------------------------------------------------------- permessi

revoke execute on function public.is_admin(), public.category_base(), public.own_category(uuid, text) from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;

do $$ begin
  if not exists (select 1 from public.app_admins) then raise exception 'Nessun account: crea prima il tuo utente'; end if;
end $$;

commit;
