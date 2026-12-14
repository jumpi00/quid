# Quid · Notifiche che aprono l'app

Le notifiche le manda Quid, non Comandi Rapidi: toccandole si apre la spesa o la scheda Conferme. Sono gratuite.

## Attivazione sul server (una volta)

1. Supabase → **SQL Editor** → esegui `sql/006_schede_attesa_notifiche.sql`.
2. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**.
   - Nome: `push` (minuscolo, esattamente così)
   - Cancella il codice di esempio e incolla tutto `supabase/functions/push/index.ts`
   - **Deploy**
3. Nella funzione `push` → **Settings** → disattiva **Verify JWT** → salva.

Verify JWT va disattivato perché a chiamare la funzione è il database, che non ha una sessione utente. La funzione invia solo messaggi già messi in coda dal database, identificati da un codice casuale usabile una volta sola. Non servono chiavi o segreti da copiare: le chiavi delle notifiche si generano da sole al primo avvio.

## Attivazione sull'iPhone

1. Apri Quid **dall'icona sulla schermata Home** (da Safari le notifiche non esistono). Serve iOS 16.4 o successivo.
2. **Impostazioni → Notifiche → Attiva le notifiche** → Consenti.
3. **Manda una prova** e toccala: deve aprirsi Quid su Conferme.
4. Solo dopo che la prova funziona: Comandi Rapidi → Automazione → pagamento Apple Pay → elimina l'azione **Mostra notifica**. Altrimenti ne ricevi due per pagamento.
   L'azione "Ottieni contenuti dell'URL" deve restare: è quella che registra la spesa. La notifica di Comandi Rapidi non può aprire Quid, quella di Quid sì.

L'automazione giornaliera può restare: quando le notifiche di Quid sono attive, il server non le fa mostrare nulla.

## Come funziona

Spesa registrata → il database la mette in coda (`push_outbox`) → `pg_net` chiama la funzione con il solo identificativo → la funzione legge il messaggio, lo cancella dalla coda, lo cifra per il tuo dispositivo e lo consegna ad Apple. Apple non può leggerne il contenuto.

Alle 9 (ora di Roma) `pg_cron` controlla ricorrenti in scadenza e importi veri da inserire.
