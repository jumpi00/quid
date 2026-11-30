-- Quid · 003 entrate e metodi di pagamento
-- Da eseguire una volta nel SQL Editor di Supabase, dopo 001 e 002.
--
--  * transactions.kind: 'expense' (spesa, predefinito) oppure 'income' (entrata, es. stipendio).
--  * payment_methods: carte, conti e contanti salvati SOLO con un nome scelto dall'utente
--    (nessun numero di carta né IBAN). Stesse regole di sicurezza delle altre tabelle.
--  * I pagamenti Apple Pay vengono collegati da soli al metodo il cui nome compare nel nome della carta
--    (es. metodo "Revolut" ↔ carta "Revolut Visa").

create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  type text not null default 'card' check (type in ('card', 'cash', 'account', 'other')),
  position int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, name),
  unique (id, user_id)
);

alter table public.payment_methods enable row level security;
revoke all on public.payment_methods from anon, authenticated;
grant select, insert, update, delete on public.payment_methods to authenticated;

create policy own_methods on public.payment_methods for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()))
  with check (user_id = (select auth.uid()) and (select public.is_aal2()));

alter table public.transactions
  add column kind text not null default 'expense' check (kind in ('expense', 'income')),
  add column method_id uuid,
  add constraint transactions_method_fk foreign key (method_id, user_id)
    references public.payment_methods (id, user_id) on delete set null (method_id);

-- metodo di pagamento il cui nome compare nel nome della carta Apple Pay
create or replace function public.match_method(p_uid uuid, p_card text) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id
  from public.payment_methods m
  where m.user_id = p_uid and not m.archived
    and public.normalize_merchant(m.name) <> ''
    and public.normalize_merchant(p_card) like '%' || public.normalize_merchant(m.name) || '%'
  order by length(public.normalize_merchant(m.name)) desc
  limit 1
$$;

create or replace function public.tx_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.source = 'applepay' and new.method_id is null and coalesce(new.card, '') <> '' then
    new.method_id := public.match_method(new.user_id, new.card);
  end if;
  if new.kind = 'income' then
    new.needs_review := false;   -- le entrate non finiscono mai in "Da controllare"
  end if;
  return new;
end $$;

create trigger tx_before_write
  before insert or update of card, source, kind on public.transactions
  for each row execute function public.tx_before_write();

-- app_start: come prima, in più crea il metodo "Contanti" la prima volta
create or replace function public.app_start() returns int
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public.require_aal2();
begin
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

-- le funzioni nuove non sono eseguibili dai client (le usano solo trigger e funzioni del server)
revoke execute on function public.match_method(uuid, text) from public, anon, authenticated;
revoke execute on function public.tx_before_write() from public, anon, authenticated;
