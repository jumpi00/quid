-- Quid · 005 esercenti "sempre da verificare"
-- Da eseguire una volta nel SQL Editor di Supabase, dopo 001–004.
--
--  * watch_merchants: gli esercenti che vuoi controllare sempre (es. "Amazon", "Enel").
--  * transactions.to_verify: la spesa è in "Conferme → Da verificare" finché non la segni come verificata.
--  * Vengono segnate da sole le spese registrate SENZA di te: pagamenti Apple Pay e ricorrenti automatiche.
--    Quelle che inserisci a mano no (le hai già sotto gli occhi).
--  * La notifica di Apple Pay aggiunge "· da verificare".

create table public.watch_merchants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 60),
  pattern text not null default '' check (char_length(pattern) <= 120),
  created_at timestamptz not null default now(),
  unique (user_id, pattern)
);

alter table public.watch_merchants enable row level security;
revoke all on public.watch_merchants from anon, authenticated;
grant select, insert, delete on public.watch_merchants to authenticated;

create policy own_watch on public.watch_merchants for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()))
  with check (user_id = (select auth.uid()) and (select public.is_aal2()));

-- il pattern lo calcola sempre il server dal nome scritto dall'utente
create or replace function public.watch_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.label := btrim(new.label);
  new.pattern := public.normalize_merchant(new.label);
  if new.pattern = '' then raise exception 'Scrivi il nome di un esercente' using errcode = '22023'; end if;
  return new;
end $$;

create trigger watch_before_write before insert on public.watch_merchants
  for each row execute function public.watch_before_write();

-- l'esercente è tra quelli da verificare? ("amazon" riconosce "AMZN Amazon EU 123", non "amazonia")
create or replace function public.is_watched(p_uid uuid, p_merchant text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.watch_merchants w
    where w.user_id = p_uid
      and public.normalize_merchant(p_merchant) ~ ('(^| )' || w.pattern || '( |$)')
  )
$$;

alter table public.transactions add column to_verify boolean not null default false;
drop index if exists public.transactions_user_inbox;
create index transactions_user_inbox on public.transactions (user_id) where status = 'pending' or needs_review or to_verify;

-- segna da sola le spese arrivate senza l'utente: nuove Apple Pay / ricorrenti automatiche,
-- oppure una ricorrente in attesa confermata da un pagamento Apple Pay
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

create trigger tx_watch
  before insert or update of source, status on public.transactions
  for each row execute function public.tx_watch();

-- ingest_applepay: identica a prima, la notifica aggiunge "· da verificare"
create or replace function public.ingest_applepay(p_token text, p_amount text, p_merchant text default '', p_card text default '')
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.user_from_token(p_token);
  v_amount numeric := public.parse_amount(p_amount);
  v_merchant text := left(btrim(coalesce(p_merchant, '')), 120);
  v_card text := left(btrim(coalesce(p_card, '')), 60);
  v_norm text := public.normalize_merchant(v_merchant);
  v_cat uuid; v_rule boolean; v_pending uuid; v_name text; v_verify boolean;
  v_today date := public.today_rome();
begin
  if v_amount is null or v_amount <= 0 or v_amount >= 1000000 then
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
         or public.normalize_merchant(r.name) like v_norm || '%')
  order by abs(t.occurred_on - v_today) limit 1;

  if v_pending is not null then
    update public.transactions
       set status = 'confirmed', amount = v_amount, card = v_card, source = 'applepay', occurred_on = v_today
     where id = v_pending
    returning category_id, to_verify into v_cat, v_verify;
    if v_cat is null then
      select c.category_id into v_cat from public.categorize(v_uid, v_merchant) c;
      update public.transactions set category_id = v_cat where id = v_pending;
    end if;
  else
    select c.category_id, c.from_rule into v_cat, v_rule from public.categorize(v_uid, v_merchant) c;
    insert into public.transactions (user_id, amount, merchant, card, category_id, source, needs_review)
    values (v_uid, v_amount, v_merchant, v_card, v_cat, 'applepay', not coalesce(v_rule, false))
    returning to_verify into v_verify;
  end if;

  select name into v_name from public.categories where id = v_cat;
  return 'Quid: ' || public.fmt_eur(v_amount)
         || case when v_merchant <> '' then ' · ' || v_merchant else '' end
         || ' → ' || coalesce(v_name, 'da categorizzare')
         || case when v_verify then ' · da verificare' else '' end;
end $$;

-- le funzioni nuove non sono eseguibili dai client (le usano solo trigger e funzioni del server)
revoke execute on function public.watch_before_write() from public, anon, authenticated;
revoke execute on function public.is_watched(uuid, text) from public, anon, authenticated;
revoke execute on function public.tx_watch() from public, anon, authenticated;
