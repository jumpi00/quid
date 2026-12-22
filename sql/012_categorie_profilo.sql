-- Quid · 012: colore e icona delle categorie, nome e foto del profilo
-- Esegui tutto il file in Supabase → SQL Editor, una volta sola, dopo lo 011.
-- Aggiunge solo colonne facoltative e una tabella vuota: nessuna spesa e nessuna categoria esistente cambia.
--
--  * categories.color / icon: vuoti = quelli di sempre, scelti dall'app in base al nome originale.
--  * profiles: nome, foto, colore delle iniziali e "blu o colorate". È legata all'ACCOUNT, mai all'archivio delle spese:
--    con la modalità riservata, un nome o una foto dentro l'archivio direbbero di chi sono le spese.

begin;

alter table public.categories
  add column if not exists color text check (color in ('verde', 'arancio', 'crema', 'lilla', 'marrone', 'giallo', 'viola',
                                                       'turchese', 'rosa', 'lime', 'azzurro', 'corallo', 'grigio')),
  add column if not exists icon text check (icon ~ '^[a-z][a-z-]{1,29}$');

create table public.profiles (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  name text check (char_length(btrim(name)) between 1 and 60),
  -- foto piccola (256px) salvata come testo: nessun indirizzo esterno
  avatar text check (char_length(avatar) <= 80000 and avatar ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$'),
  initials text not null default 'blu' check (initials in ('blu', 'celeste', 'arancio', 'tenue', 'notte')),
  cat_style text not null default 'blu' check (cat_style in ('blu', 'colori'))
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
-- user_id non si può scrivere: è sempre quello di chi ha fatto l'accesso
grant insert (name, avatar, initials, cat_style), update (name, avatar, initials, cat_style) on public.profiles to authenticated;

create policy own_profile on public.profiles for all to authenticated
  using (user_id = (select auth.uid()) and (select public.is_aal2()))
  with check (user_id = (select auth.uid()) and (select public.is_aal2()));

commit;

-- fa vedere subito tabella e colonne nuove all'app
notify pgrst, 'reload schema';
