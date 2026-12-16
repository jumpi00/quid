-- Quid · 010: elimina account
-- Esegui tutto il file in Supabase → SQL Editor, una volta sola, dopo lo 009.
-- Eseguirlo non elimina nulla: aggiunge solo la funzione usata dal pulsante in Impostazioni → Account.
--
--  * Cancella per sempre i dati (anche quelli nell'archivio riservato) e l'account di chi la chiama. Mai quelli di altri.
--  * Con la modalità riservata serve la chiave: senza, non si potrebbe sapere quale archivio cancellare.
--  * L'unico admin non può eliminarsi: resterebbero schede esercente che nessuno può gestire.

begin;

create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_owner uuid;
begin
  v_owner := public.require_aal2();   -- verifica in due passaggi e, se serve, chiave giusta
  perform pg_advisory_xact_lock(hashtextextended('quid-vault', 0));

  if exists (select 1 from public.app_admins where user_id = v_uid)
     and not exists (select 1 from public.app_admins where user_id <> v_uid) then
    raise exception 'Sei l''unico admin di Quid: prima nomina un altro admin da Supabase';
  end if;

  delete from public.owners where id = v_owner;   -- porta via spese, categorie, token, notifiche e tutto il resto
  delete from auth.users where id = v_uid;        -- porta via accessi, verifica in due passaggi e ruolo di admin
  if not found then raise exception 'Account non trovato'; end if;
end $$;

revoke execute on function public.delete_account() from public, anon, authenticated;
grant execute on function public.delete_account() to authenticated;

commit;
