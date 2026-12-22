// Guida pubblica: nessun dato personale. Il token non passa mai da qui, si copia solo dall'app.
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js?v=202612221127'

const HELP = 'hello@giampaolozirone.com'
const RPC = SUPABASE_URL + '/rest/v1/rpc/'
const embedded = window.self !== window.top          // aperta dentro Quid
const q = new URLSearchParams(location.search)
const load = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const save = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
const pick = (list, ...vals) => vals.find(v => list.includes(v))

let lang = pick(['it', 'en'], q.get('lang'), load('quid-guide-lang')) || (/^it/i.test(navigator.language) ? 'it' : 'en')
let ios = pick(['27', '17'], q.get('ios'), load('quid-guide-ios')) || '27'

const L = (it, en) => lang === 'it' ? it : en
const copy = (label, value) => `<div class="copy"><div><small>${label}</small><code>${value}</code></div><button data-copy="${value}" aria-label="${L('Copia', 'Copy')}: ${label}">${L('Copia', 'Copy')}</button></div>`
const step = (n, title, body) => `<section class="step" id="passo-${n}"><div class="step-head"><span class="num">${n}</span><h2>${title}</h2></div>${body}</section>`
const phone = (body, caption) => `<figure><div class="phone">${body}</div><figcaption>${caption}</figcaption></figure>`
const row = (a, b = '', cls = '') => `<div class="${cls}"><span>${a}</span><span>${b}</span></div>`
const sw = (on) => `<span class="sw${on ? ' on' : ''}" role="img" aria-label="${on ? L('attivo', 'on') : L('disattivo', 'off')}"></span>`
const v = (t) => `<span class="var">${t}</span>`
const icon = (name) => `<span class="ic ${name}" aria-hidden="true"></span>`
const editor = (body, caption) => `<figure><div class="phone"><div class="title">${icon('back')}<b>Quid</b><i></i></div>${body}<div class="drawer"><span>${L('Cerca', 'Search')}</span><span class="info">i</span></div></div><figcaption>${caption}</figcaption></figure>`
const svg = (d) => `<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${d}</svg>`

const flow = () => `<figure><div class="flow">
  <div>${svg('<rect x="4" y="10" width="32" height="21" rx="3"/><path d="M4 17h32M9 25h8"/>')}<strong>${L('Paghi', 'You pay')}</strong>${L('con Apple Pay', 'with Apple Pay')}</div><i></i>
  <div>${svg('<rect x="11" y="3" width="18" height="34" rx="4"/><path d="M17 7h6M16 20l3 3 6-6"/>')}<strong>${L('L’iPhone avvisa', 'iPhone tells')}</strong>${L('Quid da solo', 'Quid by itself')}</div><i></i>
  <div>${svg('<path d="M8 4h24v32l-4-3-4 3-4-3-4 3-4-3-4 3zM14 13h12M14 20h12M14 27h7"/>')}<strong>${L('Spesa salvata', 'Expense saved')}</strong>${L('con la categoria', 'with its category')}</div>
</div><figcaption>${L('Dal telefono partono solo importo, esercente e nome della carta. Mai il numero della carta.', 'Only the amount, merchant and card name are sent. Never your card number.')}</figcaption></figure>`

function automation () {
  if (ios === '27') {
    return `<ol>
      <li>${L('Apri l’app <b>Comandi Rapidi</b> e crea un <b>nuovo comando rapido</b>. Chiamalo “Quid”.', 'Open the <b>Shortcuts</b> app and create a <b>new shortcut</b>. Call it “Quid”.')}</li>
      <li>${L('Nella schermata di modifica tocca <b>Automazione</b> e scegli <b>Wallet</b> (può chiamarsi anche <b>Transazione</b>).', 'In the editor tap <b>Automation</b> and choose <b>Wallet</b> (it may also be called <b>Transaction</b>).')}</li>
      <li>${L('Lascia <b>Qualsiasi carta</b>, <b>Qualsiasi categoria</b> e <b>Qualsiasi esercente</b>.', 'Leave <b>Any Card</b>, <b>Any Category</b> and <b>Any Merchant</b>.')}</li>
      <li>${L('Tocca la freccia accanto alla frase per aprire le opzioni e imposta gli interruttori come nel disegno.', 'Tap the arrow next to the sentence to open the options and set the switches as in the drawing.')}</li>
    </ol>
    ${editor(`<div class="rows">${row(`${L('Quando', 'When')} ${v(L('Qualsiasi carta', 'Any Card'))} ${L('viene avvicinata', 'is tapped')}`, icon('down'), 'head')}
      ${row(L('+ Aggiungi filtro', '+ Add Filter'), '', 'dim')}${row(L('Automazione', 'Enabled'), sw(true), 'here')}${row(L('Avvisa', 'Notify'), sw(false))}</div>`,
      L('Il primo interruttore acceso, “Avvisa” spento. Così parte da sola e senza notifiche doppie.', 'The first switch on, “Notify” off. It runs by itself, with no double notifications.'))}
    <p class="muted">${L('Il nome del primo interruttore cambia con la versione di iOS: con l’iPhone in inglese è “Enabled” o “Automation”. Se vedi anche <b>Conferma prima di eseguire</b>, tienilo spento.', 'The first switch may be called “Enabled” or “Automation”, depending on the iOS version. If you also see <b>Confirm Before Run</b>, keep it off.')}</p>`
  }
  return `<ol>
      <li>${L('Apri l’app <b>Comandi Rapidi</b>, scheda <b>Automazione</b>, e tocca <b>+</b>.', 'Open the <b>Shortcuts</b> app, <b>Automation</b> tab, and tap <b>+</b>.')}</li>
      <li>${L('Scegli <b>Wallet</b> su iOS 26, <b>Transazione</b> su iOS 17 e 18.', 'Choose <b>Wallet</b> on iOS 26, <b>Transaction</b> on iOS 17 and 18.')}</li>
      <li>${L('Seleziona le tue carte. Lascia tutte le categorie e tutti gli esercenti.', 'Select your cards. Keep all categories and all merchants.')}</li>
      <li>${L('Scegli <b>Esegui immediatamente</b>, spegni la notifica di esecuzione e tocca <b>Avanti</b>.', 'Choose <b>Run Immediately</b>, turn off <b>Notify When Run</b> and tap <b>Next</b>.')}</li>
      <li>${L('Scegli l’opzione per creare un <b>nuovo comando vuoto</b>.', 'Choose <b>Create New Shortcut</b> (iOS 26) or <b>New Blank Automation</b>.')}</li>
    </ol>
    ${phone(`<div class="bar"><span>${L('Nuova automazione', 'New Automation')}</span><span class="here">${L('Avanti', 'Next')}</span></div>
      <div class="rows">${row(L('Carta', 'Card'), L('Tutte', 'All'))}${row(L('Esegui dopo la conferma', 'Run After Confirmation'), '', 'dim')}${row(L('Esegui immediatamente', 'Run Immediately'), '✓', 'here')}${row(L('Notifica di esecuzione', 'Notify When Run'), sw(false))}</div>`,
      L('“Esegui immediatamente” è la scelta più importante.', '“Run Immediately” is the choice that matters most.'))}`
}

const problems = () => [
  [L('Ho pagato ma non è arrivato niente', 'I paid but nothing arrived'), `<ul>
    <li>${ios === '27' ? L('Nelle opzioni dell’automazione controlla che il primo interruttore (<b>Automazione</b>) sia acceso e che <b>Conferma prima di eseguire</b>, se c’è, sia spento.', 'In the automation options check that the first switch (<b>Enabled</b> or <b>Automation</b>) is on and that <b>Confirm Before Run</b>, if shown, is off.') : L('Controlla che sia scelto <b>Esegui immediatamente</b>.', 'Check that <b>Run Immediately</b> is selected.')}</li>
    <li>${L('Controlla di avere internet e che Wallet possa usare i dati cellulare.', 'Check your connection and that Wallet is allowed to use mobile data.')}</li>
    <li>${L('Tornelli di metro e bus: spesso al passaggio non arriva l’importo. Aggiungi quella spesa a mano.', 'Metro and bus gates often don’t send the amount. Add that expense by hand.')}</li>
    <li>${L('Vale solo per i pagamenti con Apple Pay, non per la carta fisica.', 'It only works for Apple Pay, not for the physical card.')}</li></ul>`],
  ['“Token non valido”', `<p>${L('Il token è incompleto o è stato revocato. In Quid creane uno nuovo e sostituiscilo nel campo <code>p_token</code>.', 'Meaning: invalid token. It is incomplete or was revoked. Create a new one in Quid and replace it in the <code>p_token</code> field.')}</p>`],
  ['“Importo non valido”', `<p>${L('Nel campo <code>p_amount</code> c’è una parola scritta a mano invece della variabile <b>Importo</b>. Torna al passo 4. Compare anche se avvii il comando a mano, senza un pagamento: in quel caso è normale.', 'Meaning: invalid amount. The <code>p_amount</code> field has typed text instead of the <b>Amount</b> variable. Go back to step 4. It can also appear if you run the shortcut by hand without a payment: that is normal.')}</p>`],
  ['“No API key found”', `<p>${L('Manca l’intestazione <code>apikey</code>, oppure è scritta male. Torna al passo 3.', 'The <code>apikey</code> header is missing or misspelled. Go back to step 3.')}</p>`],
  [L('Ricevo due notifiche per ogni pagamento', 'I get two notifications per payment'), `<p>${L('Elimina dal comando solo l’azione <b>Mostra notifica</b>. Lascia <b>Ottieni contenuti dell’URL</b>: è quella che salva la spesa.', 'Delete only the <b>Show Notification</b> action. Keep <b>Get Contents of URL</b>: it is the one that saves the expense.')}</p>`],
  [L('Ho perso o cambiato iPhone', 'I lost or changed my iPhone'), `<p>${L('In Quid → Opzioni → iPhone collegati tocca <b>Revoca</b> accanto al vecchio telefono. Poi collega quello nuovo con un altro token.', 'In Quid → Opzioni (Options) → iPhone collegati (Connected iPhones) tap <b>Revoca</b> (Revoke) next to the old phone. Then connect the new one with another token.')}</p>`]
].map(([t, b]) => `<details><summary>${t}</summary><div>${b}</div></details>`).join('')

function render () {
  document.documentElement.lang = lang
  document.title = L('Quid · Guida Apple Pay', 'Quid · Apple Pay guide')
  const INPUT = L('Input comando rapido', 'Shortcut Input')
  document.getElementById('guide').innerHTML = `
  <div class="top"><strong>Quid</strong><div class="seg" role="group" aria-label="Lingua / Language">
    <button data-lang="it" aria-pressed="${lang === 'it'}">Italiano</button><button data-lang="en" aria-pressed="${lang === 'en'}">English</button></div></div>

  <h1>${L('Registra da sole le spese Apple Pay', 'Save your Apple Pay expenses automatically')}</h1>
  <p>${L('Si prepara una volta sola. Poi paghi come sempre e la spesa compare in Quid.', 'You set it up once. Then you pay as usual and the expense shows up in Quid.')}</p>
  ${flow()}
  <div class="box"><p><b>${L('L’hai già fatto e funziona?', 'Already set up and working?')}</b> ${L('Non devi rifare niente.', 'You don’t need to redo anything.')}</p></div>

  <h3>${L('Che versione di iOS hai?', 'Which iOS version do you have?')}</h3>
  <div class="seg" role="group"><button data-ios="27" aria-pressed="${ios === '27'}">iOS 27</button><button data-ios="17" aria-pressed="${ios === '17'}">iOS 17 – 26</button></div>
  <p class="muted">${L('La trovi in Impostazioni iPhone → Generali → Info.', 'Find it in iPhone Settings → General → About.')}</p>

  ${step(1, L('Crea il tuo token in Quid', 'Create your token in Quid'), `
    <p>${L('Il token è la chiave che dice a Quid “questa spesa è mia”.', 'The token is the key that tells Quid “this expense is mine”. Quid’s menus are in Italian, so the labels below are too.')}</p>
    <ol><li>Quid → <b>Opzioni</b>${L('', ' (Options)')} → iPhone collegati${L('', ' (Connected iPhones)')} → <b>Collega un iPhone</b>${L('', ' (Connect an iPhone)')}.</li>
    <li>${L('Tocca <b>Genera token</b>.', 'Tap <b>Genera token</b> (Generate token).')}</li>
    <li>${L('Lascia aperta quella schermata: il token si vede una volta sola. Se la chiudi, ne crei un altro.', 'Keep that screen open: the token is shown only once. If you close it, just create another one.')}</li></ol>
    <div class="box"><p><b>${L('È come una password.', 'Treat it like a password.')}</b> ${L('Non mandarlo a nessuno e non condividere il comando rapido dopo averlo inserito.', 'Don’t send it to anyone, and don’t share the shortcut once the token is inside.')}</p></div>`)}

  ${step(2, L('Crea l’automazione', 'Create the automation'), automation())}

  ${step(3, L('Di’ all’iPhone dove mandare la spesa', 'Tell iPhone where to send the expense'), `
    <ol><li>${L('Aggiungi l’azione <b>Ottieni contenuti dell’URL</b> (cercala per nome).', 'Add the action <b>Get Contents of URL</b> (search for it by name).')}</li>
    <li>${L('Nel campo <b>URL</b> incolla questo indirizzo:', 'Paste this address into the <b>URL</b> field:')}</li></ol>
    ${copy(L('Indirizzo', 'Address'), RPC + 'ingest_applepay')}
    <ol start="3"><li>${L('Tocca la freccia per aprire le opzioni. In <b>Metodo</b> scegli <b>POST</b>.', 'Tap the arrow to open the options. Set <b>Method</b> to <b>POST</b>.')}</li>
    <li>${L('In <b>Intestazioni</b> aggiungi una riga: a sinistra il nome, a destra il valore.', 'Under <b>Headers</b> add one row: the name on the left, the value on the right.')}</li></ol>
    ${copy(L('Intestazione · nome', 'Header · name'), 'apikey')}${copy(L('Intestazione · valore', 'Header · value'), SUPABASE_KEY)}
    ${editor(`<div class="rows">${row(`${L('Ottieni contenuti di', 'Get contents of')} <span class="mono">…/ingest_applepay</span>`, icon('down'), 'head')}${row(L('Metodo', 'Method'), 'POST', 'here')}${row(L('Intestazioni', 'Headers'), '1', 'sub')}${row('<span class="mono">apikey</span>', '<span class="mono">sb_publi…</span>')}${row(L('Corpo della richiesta', 'Request Body'), 'JSON', 'here')}</div>`,
      L('Come deve apparire alla fine di questo passo.', 'How it should look at the end of this step.'))}
    <p class="muted">${L('Questi valori sono pubblici e uguali per tutti. L’unico segreto è il token.', 'These values are public and the same for everyone. The only secret is the token.')}</p>`)}

  ${step(4, L('Aggiungi i quattro dati della spesa', 'Add the four expense details'), `
    <p>${L('In <b>Corpo della richiesta</b> scegli <b>JSON</b>. Poi aggiungi quattro campi, tutti di tipo <b>Testo</b>.', 'Set <b>Request Body</b> to <b>JSON</b>. Then add four fields, all of type <b>Text</b>.')}</p>
    ${copy(L('Campo 1 · valore: il tuo token', 'Field 1 · value: your token'), 'p_token')}
    ${copy(L('Campo 2 · valore: variabile Importo', 'Field 2 · value: the Amount variable'), 'p_amount')}
    ${copy(L('Campo 3 · valore: variabile Esercente', 'Field 3 · value: the Merchant variable'), 'p_merchant')}
    ${copy(L('Campo 4 · valore: variabile Carta o biglietto', 'Field 4 · value: the Card or Pass variable'), 'p_card')}
    <p><b>${L('Come inserire una variabile', 'How to insert a variable')}</b></p>
    <ol><li>${L('Tocca lo spazio del valore.', 'Tap the value area.')}</li>
    <li>${L(`Sopra la tastiera tocca <b>${INPUT}</b>. Se non lo vedi, scorri di lato.`, `Above the keyboard tap <b>${INPUT}</b>. If you can’t see it, scroll sideways.`)}</li>
    <li>${L('Tocca la variabile appena inserita e scegli <b>Importo</b>, <b>Esercente</b> o <b>Carta o biglietto</b> (su alcuni iPhone solo <b>Carta</b>). Non scegliere <b>Nome</b>: è un’altra voce.', 'Tap the variable you just added and choose <b>Amount</b>, <b>Merchant</b> or <b>Card or Pass</b> (just <b>Card</b> on some iPhones). Don’t choose <b>Name</b>: it is a different item.')}</li></ol>
    ${phone(`<div class="bar"><span>${L('Ottieni', 'Get')}</span></div><div class="rows">${row(L('Importo', 'Amount'), '<span class="mono">p_amount</span>')}${row(L('Esercente', 'Merchant'), '<span class="mono">p_merchant</span>')}${row(L('Carta o biglietto', 'Card or Pass'), '<span class="mono">p_card</span>')}</div>`,
      L('Toccando la variabile si apre un elenco. A destra, il campo in cui va ogni voce: sul telefono non lo vedi.', 'Tapping the variable opens a list. On the right, the field each item belongs to: you won’t see that on your phone.'))}
    <figure><div class="pair"><div><b>${L('Giusto', 'Right')}</b><span class="mono">p_amount</span><br>${v(L('Importo', 'Amount'))}</div><div class="no"><b>${L('Sbagliato', 'Wrong')}</b><span class="mono">p_amount</span><br>${L('Importo', 'Amount')}</div></div>
    <figcaption>${L('La variabile è un’etichetta colorata. Se è testo normale, l’hai scritta a mano e non funziona.', 'A variable is a coloured label. If it is plain text, you typed it and it won’t work.')}</figcaption></figure>
    ${phone(`<div class="bar"><span>JSON</span></div><div class="rows">${row('<span class="mono">p_token</span>', '<span class="mono">quid_3f9a…</span>')}${row('<span class="mono">p_amount</span>', v(L('Importo', 'Amount')))}${row('<span class="mono">p_merchant</span>', v(L('Esercente', 'Merchant')))}${row('<span class="mono">p_card</span>', v(L('Carta o biglietto', 'Card or Pass')))}</div>`, L('I quattro campi completi.', 'The four finished fields.'))}`)}

  ${step(5, L('Salva e attiva le notifiche', 'Save and turn on notifications'), `
    <ol>${ios === '27' ? `<li>${L('Tocca la <b>ⓘ</b> in basso, apri <b>Privacy</b> e attiva <b>Consenti esecuzione quando bloccato</b>.', 'Tap <b>ⓘ</b> at the bottom, open <b>Privacy</b> and turn on <b>Allow Running When Locked</b>.')}</li>` : ''}
    <li>${ios === '27' ? L('Esci con la freccia in alto a sinistra: il comando si salva da solo.', 'Leave with the arrow at the top left: the shortcut saves itself.') : L('Salva il comando.', 'Save the shortcut.')}</li>
    <li>${L('Apri Quid <b>dall’icona sulla schermata Home</b> → Opzioni → Notifiche → <b>Attiva le notifiche</b>.', 'Open Quid <b>from its Home Screen icon</b> → Opzioni (Options) → Notifiche → <b>Attiva le notifiche</b> (Turn on notifications).')}</li></ol>`)}

  ${step(6, L('Prova con un pagamento vero', 'Try it with a real payment'), `
    <p>${L('Basta un caffè. Se l’iPhone chiede di collegarsi a <b>supabase.co</b>, scegli <b>Consenti sempre</b>: è il database di Quid.', 'A coffee will do. If iPhone asks to connect to <b>supabase.co</b>, choose <b>Always Allow</b>: it is Quid’s database.')}</p>
    <figure><div class="notif"><img src="../icons/icon-192.png" alt=""><div><b>2,50 € · Bar Centrale</b><br>${L('Ristoranti e bar', 'Ristoranti e bar (Restaurants)')}</div></div><figcaption>${L('Arriva una notifica così. Toccala e si apre la spesa.', 'You get a notification like this. Tap it to open the expense.')}</figcaption></figure>
    <p>${L('In Quid → Opzioni → iPhone collegati, accanto al tuo iPhone, “mai usato” diventa “ultimo uso” con data e ora.', 'In Quid → Opzioni → iPhone collegati, next to your iPhone, “mai usato” (never used) changes to “ultimo uso” (last used) with the date and time.')}</p>`)}

  <h3>${L('E le spese ricorrenti?', 'What about recurring expenses?')}</h3>
  <p>${L('Con le notifiche di Quid attive non serve altro: alle 9 (ora italiana) ti avvisa Quid.', 'With Quid notifications on, nothing else is needed: Quid reminds you at 9 am Italian time.')}</p>
  <details><summary>${L('Solo se non usi le notifiche di Quid', 'Only if you don’t use Quid notifications')}</summary><div>
    <ol><li>${L('Crea un’altra automazione con <b>Ora del giorno</b>, alle 9:00, ogni giorno, senza conferma.', 'Create another automation with <b>Time of Day</b>, 9:00 am, every day, without confirmation.')}</li>
    <li>${L('Aggiungi <b>Ottieni contenuti dell’URL</b> come nel passo 3, ma con questo indirizzo:', 'Add <b>Get Contents of URL</b> as in step 3, but with this address:')}</li></ol>
    ${copy(L('Indirizzo', 'Address'), RPC + 'daily_check')}
    <ol start="3"><li>${L('Nel JSON metti un solo campo, <code>p_token</code>, con il tuo token.', 'In the JSON add a single field, <code>p_token</code>, with your token.')}</li>
    <li>${L('Aggiungi <b>Se</b>: Contenuti URL <b>contiene</b> “Quid”. Dentro metti <b>Mostra notifica</b> con Contenuti URL.', 'Add <b>If</b>: Contents of URL <b>contains</b> “Quid”. Inside it put <b>Show Notification</b> with Contents of URL.')}</li></ol></div></details>

  <h3>${L('Qualcosa non va?', 'Something not working?')}</h3>
  ${problems()}
  <div class="box help"><p><b>${L('Hai ancora bisogno di aiuto?', 'Still need help?')}</b><br>${L('Scrivi a', 'Write to')} ${HELP}. ${L('Racconta a che passo sei e aggiungi uno screenshot, ma <b>senza il token</b>.', 'Say which step you are on and add a screenshot, but <b>never include your token</b>.')}</p>
  <a class="button" href="mailto:${HELP}?subject=${encodeURIComponent('Quid troubleshooting help')}" target="_top">${L('Manda una mail', 'Send an email')}</a></div>

  <p class="muted">${L('I disegni sono schematici: nomi e posizioni possono cambiare un po’ da una versione di iOS all’altra.', 'Drawings are simplified: names and positions may vary slightly between iOS versions.')}</p>
  ${embedded ? '' : `<p><a href="../">${L('Apri Quid', 'Open Quid')}</a></p>`}`
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return
  if (b.dataset.copy) {
    let ok = true
    try { await navigator.clipboard.writeText(b.dataset.copy) } catch { ok = false }
    const t = document.getElementById('toast')
    t.textContent = ok ? L('Copiato', 'Copied') : L('Copia non riuscita: tieni premuto sul testo', 'Copy failed: press and hold the text')
    t.hidden = false; clearTimeout(t.timer); t.timer = setTimeout(() => { t.hidden = true }, 1800)
    return
  }
  if (b.dataset.lang) { lang = b.dataset.lang; save('quid-guide-lang', lang) }
  else if (b.dataset.ios) { ios = b.dataset.ios; save('quid-guide-ios', ios) }
  else return
  // cambiando lingua o versione resta nello stesso punto della pagina
  const sel = b.dataset.lang ? `[data-lang="${lang}"]` : `[data-ios="${ios}"]`
  const y = b.getBoundingClientRect().top
  render()
  const n = document.querySelector(sel)
  window.scrollBy(0, n.getBoundingClientRect().top - y); n.focus({ preventScroll: true })
})

render()
