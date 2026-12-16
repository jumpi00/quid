# Quid

Gestionale spese personale: registra in automatico i pagamenti Apple Pay (tramite Comandi Rapidi), permette l'aggiunta a mano, categorizza con regole che imparano dalle correzioni, gestisce budget e spese ricorrenti da confermare.

- App: PWA statica (HTML/CSS/JS, nessuna build) su GitHub Pages
- Dati: Supabase (Postgres, regione UE) con RLS e verifica in due passaggi obbligatoria
- Demo con dati finti: aggiungi `?demo` all'indirizzo

## Sicurezza

- Ogni tabella ha Row Level Security: ogni riga appartiene a un utente (o al suo archivio riservato), e l'app legge e scrive solo con una sessione verificata in due passaggi (`aal2`).
- Il ruolo anonimo può chiamare solo `ingest_applepay`, `daily_check` (entrambe richiedono un token personale) e `keepalive`.
- I token dei Comandi Rapidi sono 256 bit casuali. Nel database c'è solo l'hash SHA-256, e si possono revocare dall'app.
- Le schede esercente sono comuni a tutti gli utenti: le legge chi è loggato, le modifica solo un admin (tabella `app_admins`, gestita solo dal SQL Editor).
- Modalità riservata (facoltativa, già selezionata al primo accesso): i dati stanno in un archivio con un codice casuale, senza riferimenti all'account. Si apre con una chiave che resta sul dispositivo; nel database c'è solo la sua impronta. Persi la chiave e il codice di recupero, i dati non si recuperano.
- Ogni utente può eliminare da solo account e dati, archivio riservato compreso (Impostazioni → Account). L'unico admin non può eliminarsi.
- Iscrizioni chiuse: gli account si creano solo dalla dashboard di Supabase.
- Content Security Policy restrittiva: nessuno script esterno, la libreria Supabase è nel repo (`vendor/`).
- Dal telefono arrivano solo importo, esercente e nome della carta: mai numeri di carta o dati bancari.

## Setup Supabase (una volta)

1. Nuovo progetto, regione UE.
2. Authentication → Sign In / Providers → **Allow new users to sign up: OFF**.
3. Authentication → Users → **Add user** → la tua email, "Auto Confirm User". Va fatto prima dell'SQL: il primo utente diventa admin.
4. SQL Editor → esegui tutti i file di `sql/` in ordine di numero, uno alla volta, da `001` all'ultimo (ora `010`).
5. Authentication → Emails → template **Magic Link**: incolla [docs/email-accesso.html](docs/email-accesso.html) (codice + pulsante "Accedi su questo dispositivo").
6. Authentication → URL Configuration → Site URL `https://jumpi00.github.io/quid/`.
7. Project Settings → API: copia Project URL e **publishable key** in `config.js`.

## Notifiche

Vedi [docs/notifiche.md](docs/notifiche.md).

## Comando Rapido

Guida con disegni, in italiano e in inglese: <https://jumpi00.github.io/quid/guida/> (sorgente in `guida/`). L'app la apre da Impostazioni → Apple Pay.

## Sviluppo

```bash
python3 -m http.server 5230
```

Prima di ogni rilascio: `tools/bump.sh` (aggiorna `?v=` per evitare file vecchi in cache).
