-- Quid · 011: colore dei metodi di pagamento
-- Esegui tutto il file in Supabase → SQL Editor, una volta sola, dopo lo 010.
-- Aggiunge solo una colonna facoltativa: nessuna spesa e nessun metodo esistente cambia.
-- Le regole di accesso della tabella restano le stesse (ognuno vede e modifica solo i propri metodi).

alter table public.payment_methods
  add column if not exists color text
  check (color in ('verde', 'turchese', 'azzurro', 'blu', 'viola', 'rosa', 'arancio', 'grigio'));

-- fa vedere subito la colonna nuova all'app
notify pgrst, 'reload schema';
