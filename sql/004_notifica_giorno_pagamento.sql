-- Quid · 004 notifica solo nel giorno del pagamento
-- Da eseguire una volta nel SQL Editor di Supabase, dopo 001–003.
--
-- Prima: daily_check mandava la notifica ogni mattina finché restava QUALSIASI ricorrente da confermare.
-- Ora: la notifica arriva solo se oggi è il giorno del pagamento di almeno una ricorrente.
-- Le ricorrenti dei giorni passati restano in "Conferme" e vengono solo ricordate nella notifica
-- del prossimo giorno di pagamento ("+2 ancora in attesa"), senza notifiche quotidiane.

create or replace function public.daily_check(p_token text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := public.user_from_token(p_token);
  v_today date := public.today_rome();
  v_n int; v_list text; v_old int;
begin
  perform public.materialize_recurring(v_uid);

  select count(*), string_agg(coalesce(nullif(merchant, ''), 'Spesa') || ' ' || public.fmt_eur(amount), ', ' order by created_at)
    into v_n, v_list
  from public.transactions
  where user_id = v_uid and status = 'pending' and occurred_on = v_today;

  if v_n = 0 then return null; end if;   -- nessun pagamento oggi: nessuna notifica

  select count(*) into v_old
  from public.transactions
  where user_id = v_uid and status = 'pending' and occurred_on < v_today;

  return 'Quid: da confermare oggi: ' || v_list
         || case when v_old = 1 then ' (+1 ancora in attesa in Conferme)'
                 when v_old > 1 then ' (+' || v_old || ' ancora in attesa in Conferme)'
                 else '' end;
end $$;

-- "create or replace" mantiene i permessi: resta eseguibile solo con il token personale
