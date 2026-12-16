import { SUPABASE_URL, SUPABASE_KEY } from './config.js?v=202612162247'
import { createApi } from './api.js?v=202612162247'
import { createDemoApi } from './demo.js?v=202612162247'

// guida con disegni (IT/EN): pagina pubblica, che l'app apre sopra la schermata corrente
const GUIDE_URL = 'guida/'
// glifo calendario (tratto 1.5px), decorativo: il tocco va al campo data sotto
const CAL_ICON = '<svg class="cal" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="5" width="17" height="15.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>'
const $app = document.getElementById('app')
const $sheet = document.getElementById('sheet')
const isDemo = new URLSearchParams(location.search).has('demo')
// versione = il ?v= con cui è stato caricato questo file (lo aggiorna tools/bump.sh)
const VERSION = new URL(import.meta.url).searchParams.get('v') || 'dev'

// GitHub Pages fa tenere la pagina in cache 10 minuti: se online c'è una versione più nuova, ricarica
// aperta dal pulsante della mail: niente ricarica automatica, perderebbe il link
const fromMail = location.hash.startsWith('#accesso=')
async function checkUpdate () {
  if (fromMail) return
  try {
    const html = await (await fetch('./?check=' + Date.now(), { cache: 'no-store' })).text()
    const live = html.match(/app\.js\?v=(\d+)/)?.[1]
    if (!live || live === VERSION || VERSION === 'dev') return
    const key = 'quid-reload-' + live
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1') } catch {}
    const url = new URL(location.href)
    url.searchParams.set('u', live)
    location.replace(url)
  } catch {}
}

// ---------------------------------------------------------------- chiave della modalità riservata
// 160 bit casuali scritti in 32 caratteri: la chiave è anche il codice di recupero. Resta su questo dispositivo.
// Va solo al database, insieme alle richieste dei dati: mai al servizio di accesso e mai ad altri siti.

const KEY_STORE = 'quid-chiave'
let demoKey = ''
const getKey = () => { if (isDemo) return demoKey; try { return localStorage.getItem(KEY_STORE) || '' } catch { return '' } }
const setKey = (k) => { if (isDemo) demoKey = k; else if (k) localStorage.setItem(KEY_STORE, k); else localStorage.removeItem(KEY_STORE) }
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => B32[b & 31]).join('')
const showKey = (k) => k.match(/.{4}/g).join(' ')
// accetta spazi, trattini e minuscole. 0, 1 e 8 non esistono nel codice: sono O, I e B lette male
const readKey = (t) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B')
const validKey = (k) => /^[A-Z2-7]{32}$/.test(k)
const keyFetch = (url, options = {}) => {
  const key = getKey()
  if (!key || !String(url).startsWith(SUPABASE_URL + '/rest/')) return fetch(url, options)
  const headers = new Headers(options.headers)
  headers.set('x-quid-key', key)
  return fetch(url, { ...options, headers })
}

let sb = null
let api = null
const state = { vault: 'off', view: 'mese', month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), cats: [], inbox: [], tx: new Map(), rec: [], methods: [], watch: [], currency: 'EUR', merchants: [], prefs: [], admin: false, merchantKey: '', mf: { period: 'all', cat: '', card: '' }, back: 'mese', email: '', query: '', allTx: null, selecting: false, selected: new Set(), monthIds: [] }

// ---------------------------------------------------------------- utilità

const formats = {}
const money = (n, cur = state.currency) => (formats[cur] ||= new Intl.NumberFormat('it-IT', { style: 'currency', currency: cur })).format(Number(n) || 0)
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'AED', 'ALL', 'AUD', 'BRL', 'CAD', 'CNY', 'CZK', 'DKK', 'EGP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MAD', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'RSD', 'SEK', 'SGD', 'THB', 'TND', 'TRY', 'VND', 'ZAR']
const curNames = new Intl.DisplayNames('it', { type: 'currency' })
const curOptions = (sel) => [...new Set([sel, ...CURRENCIES])].map(c => `<option value="${esc(c)}" ${c === sel ? 'selected' : ''}>${esc(c)} · ${esc(curNames.of(c))}</option>`).join('')
// cambio medio delle banche centrali: al servizio arrivano solo le due valute e la data
const rates = {}
async function getRate (from, to, date) {
  if (from === to) return 1
  const day = date && date < todayIso() ? date : todayIso()
  const key = from + to + day
  if (!rates[key]) {
    const r = await fetch(`https://api.frankfurter.dev/v2/rate/${from}/${to}?date=${day}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) }).catch(() => null)
    const rate = r?.ok && Number((await r.json()).rate)
    if (!(rate > 0)) throw new Error('Cambio non disponibile')
    rates[key] = rate
  }
  return rates[key]
}
const fmtRate = (n) => n.toLocaleString('it-IT', { maximumSignificantDigits: 5 })
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const pad = (n) => String(n).padStart(2, '0')
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayIso = () => iso(new Date())
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const fmtDay = (s) => parseDate(s).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })
const fmtShort = (s) => parseDate(s).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })
const amountInput = (n) => n == null ? '' : (Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toFixed(2)).replace('.', ',')
const catName = (id) => state.cats.find(c => c.id === id)?.name ?? 'Da categorizzare'
const activeCats = () => state.cats.filter(c => !c.archived)
const activeMethods = () => state.methods.filter(m => !m.archived)
const methodName = (id) => state.methods.find(m => m.id === id)?.name || ''
const FREQ = { weekly: 'Ogni settimana', monthly: 'Ogni mese', yearly: 'Ogni anno' }
// "il 5 di ogni mese" / "ogni lunedì" / "ogni anno il 5 dicembre", a partire dalla data di pagamento
function payDay (r) {
  const d = parseDate(r.start_date)
  if (r.frequency === 'weekly') return 'ogni ' + d.toLocaleDateString('it-IT', { weekday: 'long' })
  if (r.frequency === 'yearly') return 'ogni anno il ' + d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })
  const n = d.getDate()
  return `${[1, 8, 11].includes(n) ? "l'" : 'il '}${n} di ogni mese`
}
// stessa logica di normalize_merchant in SQL: "McDonald's Milano" -> "mcdonalds milano"
const normMerchant = (t) => String(t ?? '').toLowerCase()
  .replace(/[àáâä]/g, 'a').replace(/[èéêë]/g, 'e').replace(/[ìíîï]/g, 'i').replace(/[òóôö]/g, 'o').replace(/[ùúûü]/g, 'u')
  .replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
// esercenti "sempre da verificare" che riconoscono questa descrizione
const watchesFor = (merchant) => {
  const n = ' ' + normMerchant(merchant) + ' '
  return state.watch.filter(w => w.pattern && n.includes(' ' + w.pattern + ' '))
}
// ---- schede esercente: stessa logica di find_merchant in SQL (nome contenuto a parole intere, vince il più lungo)
let aliasIndex = []
const merchantCache = new Map()
function setMerchants (list) {
  state.merchants = list
  aliasIndex = list.flatMap(m => m.aliases.map(a => ({ m, p: a.pattern })))
    .sort((a, b) => b.p.length - a.p.length || (a.p < b.p ? -1 : 1))
  merchantCache.clear()
}
const hasWords = (norm, pattern) => (' ' + norm + ' ').includes(' ' + pattern + ' ')
function merchantOf (text) {
  const n = normMerchant(text)
  if (!n) return null
  if (!merchantCache.has(n)) merchantCache.set(n, aliasIndex.find(x => hasWords(n, x.p))?.m || null)
  return merchantCache.get(n)
}
// la scheda è comune e indica un nome di categoria: qui diventa la categoria di questo utente
const commonCat = (m) => m?.category ? state.cats.find(c => !c.archived && c.name === m.category) || state.cats.find(c => !c.archived && c.base === m.category) : null
const ownCat = (m) => state.prefs.find(p => p.merchant_id === m.id)?.category_id
const payee = (t) => merchantOf(t.merchant)?.name || t.merchant
// logo della scheda, altrimenti l'iniziale; quadrato nero se l'esercente non ha una scheda
const icon = (m, cls = '') => m?.logo
  ? `<img class="ico ${cls}" src="${esc(m.logo)}" alt="">`
  : `<i class="ico ${cls}" aria-hidden="true">${m ? esc(m.name.trim()[0].toUpperCase()) : ''}</i>`
// chiave di raggruppamento: la scheda, oppure il nome così come arriva dalla carta
const merchantKey = (text) => { const m = merchantOf(text); return m ? 'm:' + m.id : 'n:' + normMerchant(text) }

const SOURCE = { applepay: 'Apple Pay', manual: 'A mano', recurring: 'Ricorrente' }

// "12,50" / "1.234,56" / "€ 7" -> numero (stessa logica di parse_amount in SQL)
function parseAmount (t) {
  const s = String(t ?? '').replace(/[^0-9,.]/g, '')
  if (!s) return NaN
  const pc = s.lastIndexOf(','); const pd = s.lastIndexOf('.')
  let p = Math.max(pc, pd)
  if (p >= 0 && !(pc >= 0 && pd >= 0)) {
    const decs = s.length - p - 1
    if (decs < 1 || decs > 2) p = -1
  }
  const int = (p >= 0 ? s.slice(0, p) : s).replace(/[,.]/g, '')
  const dec = p >= 0 ? s.slice(p + 1) : ''
  return Math.round(Number(int + (dec ? '.' + dec : '')) * 100) / 100
}

// stessa logica di recurring_date in SQL (fine mese: 31 gen -> 28 feb -> 31 mar)
function recDate (start, freq, idx) {
  const d = parseDate(start)
  if (freq === 'weekly') { d.setDate(d.getDate() + 7 * idx); return iso(d) }
  const m = d.getMonth() + (freq === 'monthly' ? idx : 12 * idx)
  const last = new Date(d.getFullYear(), m + 1, 0).getDate()
  return iso(new Date(d.getFullYear(), m, Math.min(d.getDate(), last)))
}

let toastTimer
function toast (msg) {
  document.querySelector('.toast')?.remove()
  const el = document.createElement('div')
  el.className = 'toast'
  el.setAttribute('role', 'status')
  el.textContent = msg
  document.body.append(el)
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.remove(), 3000)
}

async function guard (fn) {
  try { return await fn() } catch (e) { console.error(e); toast(e.message || 'Errore') }
}

// ---------------------------------------------------------------- avvio e accesso

async function boot () {
  if (isDemo) {
    api = createDemoApi(getKey)
    state.email = 'demo'
    return main()
  }
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    $app.innerHTML = `<h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1><p class="muted">Configurazione mancante: aggiungi URL e chiave di Supabase in config.js.</p>
      <p><a href="?demo">Apri la demo</a></p>`
    return
  }
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'quid-auth' },
    global: { fetch: keyFetch }
  })
  api = createApi(sb, SUPABASE_URL)
  await authGate()
}

async function authGate () {
  const { data: { session } } = await sb.auth.getSession()
  const link = takeMailLink()
  if (!session) return link ? loginFromMail(link) : renderLogin()
  state.email = session.user.email
  const { data: aal, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error) return renderLogin(error.message)
  if (aal.currentLevel === 'aal2') return main()
  if (aal.nextLevel === 'aal2') return renderMfaVerify()
  return renderMfaEnroll()
}

// ---- pulsante "Accedi su questo dispositivo" nella mail: #accesso=<hash>&codice=<codice>
// Sta dopo il # così non arriva mai a un server, e si toglie subito dall'indirizzo.
const hasMailLink = () => location.hash.startsWith('#accesso=')
function takeMailLink () {
  if (!hasMailLink()) return null
  const p = new URLSearchParams(location.hash.slice(1))
  history.replaceState(null, '', location.pathname + location.search)
  const hash = p.get('accesso'); const code = p.get('codice')
  return /^[\w-]{20,200}$/.test(hash) ? { hash, code: /^\d{6,10}$/.test(code || '') ? code : '' } : null
}
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const inApp = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
const OTP_KEY = 'quid-codice-chiesto'
// email per cui è stato chiesto un codice nell'ultima ora: se iOS chiude l'app mentre leggi la mail, al ritorno non si riparte da capo
function askedFor () {
  try {
    const r = JSON.parse(localStorage.getItem(OTP_KEY))
    if (r?.email && Date.now() - r.at < 3600000) return r.email
  } catch {}
  localStorage.removeItem(OTP_KEY)
  return ''
}

async function loginFromMail ({ hash, code }) {
  const enter = async () => {
    const { error } = await sb.auth.verifyOtp({ token_hash: hash, type: 'email' })
    localStorage.removeItem(OTP_KEY)
    if (error) return renderLogin('Il link non è più valido: chiedi un nuovo codice.')
    return authGate()
  }
  const phone = isIos() && !inApp()
  // entra da solo se il codice è stato chiesto da questo browser nell'ultima ora. Altrimenti serve un tocco:
  // così non lo consumano i controlli antivirus della posta e nessuno può farti entrare in un account non tuo
  if (!phone && askedFor()) return enter()
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    ${phone && code ? `
    <p>Su iPhone la mail apre Safari, che è separato dall’app sulla schermata Home. Per entrare nell’app copia il codice, torna su Quid e tocca “Incolla il codice”.</p>
    <div class="mono">${esc(code)}</div>
    <div class="sheet-foot"><button class="primary" type="button" id="copy-code">Copia il codice</button></div>
    <div class="sheet-foot"><button type="button" id="enter">Accedi qui in Safari</button></div>`
    : `<p>Vuoi accedere a Quid su questo dispositivo?</p>
    <p class="muted">Continua solo se hai chiesto tu il codice.</p>
    <div class="sheet-foot"><button class="primary" type="button" id="enter">Accedi</button></div>`}`
  $app.querySelector('#enter').addEventListener('click', (e) => { e.target.disabled = true; guard(enter) })
  $app.querySelector('#copy-code')?.addEventListener('click', () => guard(async () => {
    await navigator.clipboard.writeText(code)
    toast('Codice copiato: ora apri Quid dalla Home')
  }))
}

function renderLogin (msg = '') {
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    <form id="login">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required>
      <div class="sheet-foot"><button class="primary" type="submit">Inviami il codice</button></div>
    </form>
    <form id="code" hidden>
      <p class="muted">Se l'indirizzo è autorizzato riceverai una mail. ${isIos() && inApp() ? 'Inserisci qui il codice che contiene.' : 'Tocca il pulsante nella mail se la apri su questo dispositivo, oppure inserisci qui il codice.'}</p>
      <label for="otp">Codice ricevuto via email</label>
      <input id="otp" name="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" required>
      <div class="sheet-foot"><button class="primary" type="submit">Accedi</button></div>
      ${navigator.clipboard?.readText ? '<div class="sheet-foot"><button type="button" id="paste-code">Incolla il codice</button></div>' : ''}
      <div class="sheet-foot"><button type="button" id="restart">Chiedi un altro codice</button></div>
    </form>
    <div class="err" ${msg ? '' : 'hidden'}>${esc(msg)}</div>`
  const err = $app.querySelector('.err')
  const fail = (m) => { err.textContent = m; err.hidden = false }
  let email = askedFor()
  const showCode = (on) => { $app.querySelector('#login').hidden = on; $app.querySelector('#code').hidden = !on; err.hidden = true }
  if (email) { showCode(true); if (msg) fail(msg) }
  $app.querySelector('#restart').addEventListener('click', () => {
    localStorage.removeItem(OTP_KEY)
    $app.querySelector('#email').value = email
    showCode(false)
  })
  $app.querySelector('#paste-code')?.addEventListener('click', async () => {
    let text = ''
    try { text = await navigator.clipboard.readText() } catch { return fail('Non riesco a leggere gli appunti: tieni premuto sul campo e scegli Incolla.') }
    const code = text.replace(/\s/g, '')
    if (!/^\d{6,10}$/.test(code)) return fail('Negli appunti non c’è un codice: copialo dalla mail e riprova.')
    $app.querySelector('#otp').value = code
    $app.querySelector('#code').requestSubmit($app.querySelector('#code [type=submit]'))
  })
  $app.querySelector('#login').addEventListener('submit', async (e) => {
    e.preventDefault()
    email = new FormData(e.target).get('email').trim().toLowerCase()
    e.submitter.disabled = true
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    e.submitter.disabled = false
    // non diciamo se l'email esiste: mostriamo comunque il campo codice
    if (error && /rate|limit|seconds/i.test(error.message)) return fail('Troppi tentativi: riprova tra qualche minuto.')
    localStorage.setItem(OTP_KEY, JSON.stringify({ email, at: Date.now() }))
    showCode(true)
    $app.querySelector('#otp').focus()
  })
  $app.querySelector('#code').addEventListener('submit', async (e) => {
    e.preventDefault()
    e.submitter.disabled = true
    const token = new FormData(e.target).get('otp').trim()
    const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' })
    e.submitter.disabled = false
    if (error) return fail('Codice non valido o scaduto.')
    localStorage.removeItem(OTP_KEY)
    authGate()
  })
}

async function renderMfaEnroll () {
  // elimina eventuali configurazioni lasciate a metà
  const { data: list } = await sb.auth.mfa.listFactors()
  for (const f of (list?.all || []).filter(f => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id })
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Quid ' + new Date().toISOString().slice(0, 10) })
  if (error) return renderLogin(error.message)
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    <h2>Attiva la verifica in due passaggi</h2>
    <p class="muted">Obbligatoria. Inquadra il codice con un'app di autenticazione (Password di iPhone, Google Authenticator, 1Password…) oppure copia la chiave.</p>
    <img class="qr" alt="Codice QR per l'app di autenticazione">
    <div class="mono">${esc(data.totp.secret)}</div>
    <form id="mfa">
      <label for="totp">Codice a 6 cifre generato dall'app</label>
      <input id="totp" name="totp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required>
      <div class="sheet-foot"><button class="primary" type="submit">Attiva</button></div>
    </form>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button type="button" data-act="logout">Esci</button></div>`
  $app.querySelector('.qr').src = data.totp.qr_code
  $app.querySelector('#mfa').addEventListener('submit', async (e) => {
    e.preventDefault()
    const code = new FormData(e.target).get('totp').trim()
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: data.id, code })
    if (error) { const err = $app.querySelector('.err'); err.textContent = 'Codice non valido, riprova.'; err.hidden = false; return }
    authGate()
  })
}

async function renderMfaVerify () {
  const { data } = await sb.auth.mfa.listFactors()
  const factor = data?.totp?.find(f => f.status === 'verified')
  if (!factor) return renderMfaEnroll()
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    <form id="mfa">
      <label for="totp">Codice dell'app di autenticazione</label>
      <input id="totp" name="totp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required autofocus>
      <div class="sheet-foot"><button class="primary" type="submit">Verifica</button></div>
    </form>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button type="button" data-act="logout">Esci</button></div>`
  $app.querySelector('#mfa').addEventListener('submit', async (e) => {
    e.preventDefault()
    const code = new FormData(e.target).get('totp').trim()
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code })
    if (error) { const err = $app.querySelector('.err'); err.textContent = 'Codice non valido, riprova.'; err.hidden = false; return }
    authGate()
  })
}

// ---------------------------------------------------------------- app

async function main () {
  const vault = await guard(() => api.vaultStatus())
  if (vault === 'locked') return renderUnlock()
  // nessuna categoria = primo accesso: le crea api.start(), quindi la domanda compare una volta sola
  if (vault === 'off' && (await guard(() => api.categories()))?.length === 0) return renderWelcome()
  return enter()
}

async function enter () {
  await guard(() => api.start())
  await refresh()
  initPush()
  openTarget()
}

async function refresh () {
  state.allTx = null   // la ricerca ricarica i dati aggiornati
  await guard(async () => {
    state.vault = await api.vaultStatus()
    if (state.vault === 'locked') return
    const [cats, inbox, methods, watch, merchants, prefs, admin, currency] = await Promise.all([api.categories(), api.inbox(), api.methods(), api.watch(), api.merchants(), api.merchantPrefs(), api.isAdmin(), api.currency()])
    state.cats = cats
    state.methods = methods
    state.watch = watch
    state.prefs = prefs
    state.admin = admin
    state.currency = currency
    setMerchants(merchants)
    state.inbox = inbox
    inbox.forEach(t => state.tx.set(t.id, t))
  })
  // attivata da un altro dispositivo mentre Quid era aperto qui
  if (state.vault === 'locked') return renderUnlock()
  await render()
}

// primo accesso: la modalità riservata è già selezionata, ma si può scegliere di no
function renderWelcome () {
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    <h2>Come vuoi salvare le tue spese?</h2>
    <form id="welcome">
      <label class="option"><input type="radio" name="mode" value="vault" checked><span><strong>Modalità riservata</strong> (consigliata)<small>Nel database non c’è scritto di chi sono le spese. Ti diamo un codice di recupero da salvare: se lo perdi insieme a tutti i dispositivi collegati, le spese sono perse.</small></span></label>
      <label class="option"><input type="radio" name="mode" value="account"><span><strong>Collegate all’account</strong><small>Per rientrare bastano email e verifica in due passaggi. Chi gestisce il database può vedere di chi sono le spese.</small></span></label>
      <p class="muted hint after">In entrambi i casi gli altri utenti non vedono nulla. Puoi cambiare quando vuoi da Impostazioni.</p>
      <div class="sheet-foot"><button class="primary" type="submit">Continua</button></div>
    </form>
    <div class="sheet-foot"><button type="button" data-act="logout">Esci</button></div>`
  $app.querySelector('#welcome').addEventListener('submit', async (e) => {
    e.preventDefault()
    if (new FormData(e.target).get('mode') === 'vault') return vaultCode(enter)
    const btn = e.target.querySelector('[type=submit]')
    btn.disabled = true
    await enter()
  })
}

// modalità riservata attiva, ma su questo dispositivo manca la chiave
function renderUnlock () {
  if ($sheet.open) $sheet.close()
  state.cats = []; state.inbox = []; state.allTx = null; state.tx.clear()
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    <h2>Modalità riservata</h2>
    <p class="muted">Le tue spese si aprono solo con il codice di recupero. Su questo dispositivo va inserito una volta.</p>
    <form id="unlock">
      <label for="key">Codice di recupero</label>
      <textarea id="key" name="key" rows="2" autocomplete="off" autocapitalize="characters" spellcheck="false" required></textarea>
      <div class="err" hidden></div>
      <div class="sheet-foot"><button class="primary" type="submit">Apri le mie spese</button></div>
    </form>
    <p class="muted hint after">Non lo trovi? Su un dispositivo già collegato è in Impostazioni → Modalità riservata. Senza il codice le spese non si possono aprire, nemmeno dall’admin.</p>
    <div class="sheet-foot"><button type="button" data-act="logout">Esci</button></div>`
  const err = $app.querySelector('.err')
  $app.querySelector('#unlock').addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = e.submitter || e.target.querySelector('[type=submit]')
    const key = readKey(new FormData(e.target).get('key'))
    const fail = (m) => { err.textContent = m; err.hidden = false }
    if (!validKey(key)) return fail(`Il codice ha 32 caratteri: qui ce ne sono ${key.length}.`)
    const before = getKey()
    btn.disabled = true
    try {
      setKey(key)
      if (await api.vaultStatus() === 'locked') { setKey(before); return fail('Codice non corretto.') }
      await main()
    } catch (x) { setKey(before); fail(x.message) } finally { btn.disabled = false }
  })
}

const TABS = [['mese', 'Mese'], ['inbox', 'Conferme'], ['ricorrenti', 'Ricorrenti'], ['impostazioni', 'Impostazioni']]

async function render () {
  const n = state.inbox.length
  $app.innerHTML = `
    ${api.demo ? '<div class="demo">Modalità demo: dati finti, nulla viene salvato.</div>' : ''}
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    <nav>${TABS.map(([k, l]) => `<button data-nav="${k}" ${state.view === k ? 'aria-current="page"' : ''}>${l}${k === 'inbox' && n ? ` ${n}` : ''}</button>`).join('')}</nav>
    <div id="view"></div>
    ${state.view === 'mese' && state.selecting
      ? '<div class="selbar"><button class="primary" data-act="sel-delete" disabled>Seleziona le spese</button></div>'
      : '<button class="add" data-act="add">Aggiungi</button>'}`
  const v = $app.querySelector('#view')
  await guard(() => VIEWS[state.view](v))
  updateSelBar()
}

const VIEWS = {
  async mese (v) {
    const y = state.month.getFullYear(); const m = state.month.getMonth()
    const from = iso(new Date(y, m, 1)); const to = iso(new Date(y, m + 1, 0))
    // carica anche i 6 mesi prima: confronto con il mese scorso e media dei risparmi
    const range = await api.month(iso(new Date(y, m - 6, 1)), to)
    range.forEach(t => state.tx.set(t.id, t))
    const isInc = (t) => t.kind === 'income'
    const monthAll = range.filter(t => t.occurred_on >= from)
    const tx = monthAll.filter(t => !isInc(t))
    const incomeTotal = monthAll.filter(isInc).reduce((s, t) => s + Number(t.amount), 0)
    const both = range.filter(t => !isInc(t) && t.occurred_on >= iso(new Date(y, m - 1, 1)))
    // risparmio dei mesi precedenti (solo quelli con entrate registrate)
    const past = []
    for (let k = 1; k <= 6; k++) {
      const a = iso(new Date(y, m - k, 1)); const b = iso(new Date(y, m - k + 1, 0))
      const inMonth = range.filter(t => t.occurred_on >= a && t.occurred_on <= b)
      const inc = inMonth.filter(isInc).reduce((s, t) => s + Number(t.amount), 0)
      if (inc > 0) past.push(inc - inMonth.filter(t => !isInc(t)).reduce((s, t) => s + Number(t.amount), 0))
    }
    const avgSaving = past.length ? past.reduce((s, v) => s + v, 0) / past.length : null
    // mese in corso: confronto con lo stesso periodo del mese prima (1..oggi), non con il mese intero
    const now = new Date()
    const isCurrent = y === now.getFullYear() && m === now.getMonth()
    const prevLast = isCurrent ? iso(new Date(y, m - 1, Math.min(now.getDate(), new Date(y, m, 0).getDate()))) : iso(new Date(y, m, 0))
    const prev = both.filter(t => t.occurred_on < from && t.occurred_on <= prevLast)
    const prevName = new Date(y, m - 1, 1).toLocaleDateString('it-IT', { month: 'long' })
    const prevShort = new Date(y, m - 1, 1).toLocaleDateString('it-IT', { month: 'short' })
    state.monthIds = monthAll.map(t => t.id)

    const sum = (list) => list.reduce((s, t) => s + Number(t.amount), 0)
    const byCat = (list) => { const mp = new Map(); list.forEach(t => mp.set(t.category_id, (mp.get(t.category_id) || 0) + Number(t.amount))); return mp }
    const total = sum(tx); const prevTotal = sum(prev)
    const spent = byCat(tx); const prevSpent = byCat(prev)
    const budgetTotal = activeCats().reduce((s, c) => s + (Number(c.budget) || 0), 0)
    const rows = state.cats
      .filter(c => spent.get(c.id) || prevSpent.get(c.id) || (!c.archived && Number(c.budget)))
      .map(c => ({ id: c.id, name: c.name, spent: spent.get(c.id) || 0, prev: prevSpent.get(c.id) || 0, budget: Number(c.budget) || 0 }))
    if (spent.get(null) || prevSpent.get(null)) rows.push({ id: null, name: 'Da categorizzare', spent: spent.get(null) || 0, prev: prevSpent.get(null) || 0, budget: 0 })
    rows.sort((a, b) => b.spent - a.spent || b.prev - a.prev)

    // budget: quelli per categoria; se non ce ne sono, le entrate del mese (es. lo stipendio)
    const budget = budgetTotal ? { v: budgetTotal, label: 'Budget' } : incomeTotal ? { v: incomeTotal, label: 'Budget (entrate)' } : null
    const days = new Map()
    monthAll.forEach(t => { if (!days.has(t.occurred_on)) days.set(t.occurred_on, []); days.get(t.occurred_on).push(t) })
    const pending = state.inbox.length
    const label = state.month.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })
    const sel = state.selecting

    v.innerHTML = `
      <div class="month-nav">
        <button data-act="prev">Prec.</button><h2>${esc(label)}</h2><button data-act="next">Succ.</button>
      </div>
      <input id="q" class="search" type="search" placeholder="Cerca in tutte le spese" autocomplete="off" enterkeyhint="search" value="${esc(state.query)}">
      <div id="search-results"></div>
      <div id="month-body">
        <div class="summary">
          <div><span>Speso</span><strong>${money(total)}</strong></div>
          <div><span>${budget ? budget.label : 'Budget'}</span><strong>${budget ? money(budget.v) : '—'}</strong></div>
          <div><span>Rimasto</span><strong>${budget ? signed(budget.v - total) : '—'}</strong></div>
        </div>
        ${incomeTotal || past.length ? `<div class="summary second">
          <div><span>Entrate</span><strong>${incomeTotal ? money(incomeTotal) : '—'}</strong></div>
          <div><span>Risparmio</span><strong>${incomeTotal ? signed(incomeTotal - total) : '—'}</strong></div>
          <div><span>Media ${past.length} ${past.length === 1 ? 'mese' : 'mesi'}</span><strong>${avgSaving === null ? '—' : signed(avgSaving)}</strong></div>
        </div>` : (!budget ? '<p class="compare">Aggiungi le entrate (es. lo stipendio) con Aggiungi → Entrata per vedere rimasto e risparmio.</p>' : '')}
        ${prevTotal || total ? `<p class="compare">${prevTotal ? `${esc(delta(total, prevTotal))} rispetto ${isCurrent ? 'allo stesso periodo di' : 'a'} ${esc(prevName)} (${money(prevTotal)})` : `Nessuna spesa a ${esc(prevName)} da confrontare`}</p>` : ''}
        ${pending ? `<button class="notice" data-nav="inbox">${pending} ${pending === 1 ? 'spesa' : 'spese'} da controllare in Conferme</button>` : ''}
        <h3>Categorie</h3>
        ${rows.length ? rows.map(r => `
          <button class="cat ${r.budget && r.spent > r.budget ? 'over' : ''}" ${r.id ? `data-act="edit-cat" data-id="${r.id}"` : 'data-nav="inbox"'}>
            <div class="row"><span class="with-ico"><i class="ico" aria-hidden="true"></i>${esc(r.name)}</span><span>${money(r.spent)}${r.budget ? ` / ${money(r.budget)}` : ''}</span></div>
            ${r.budget ? `<div class="bar"><i data-pct="${Math.min(100, Math.round(r.spent / r.budget * 100))}"></i></div>` : ''}
            ${r.prev ? `<small class="cat-prev">${esc(prevShort)}: ${money(r.prev)} · ${esc(delta(r.spent, r.prev))}</small>` : ''}
          </button>`).join('') : '<p class="empty">Nessuna spesa questo mese.</p>'}
        <div class="section-head">
          <h3>Esercenti</h3>
          <button class="link" data-act="merchants">Vedi tutti</button>
        </div>
        ${groupMerchants(tx).slice(0, 5).map(merchantRow).join('') || '<p class="empty">Nessun esercente questo mese.</p>'}
        <div class="section-head">
          <h3>Movimenti</h3>
          ${tx.length ? `<button class="link" data-act="${sel ? 'sel-cancel' : 'sel-start'}">${sel ? 'Annulla' : 'Seleziona'}</button>` : ''}
        </div>
        ${sel ? `<div class="actions"><button data-act="sel-all">Seleziona tutte</button><button data-act="sel-month">Svuota il mese</button></div>` : ''}
        ${[...days].map(([d, list]) => `
          <div class="day">${esc(fmtDay(d))}</div>
          ${list.map(t => txRow(t, sel)).join('')}`).join('') || '<p class="empty">Ancora niente.</p>'}
      </div>`
    v.querySelectorAll('.bar i').forEach(i => { i.style.width = i.dataset.pct + '%' })
    if (state.query) runSearch()
  },

  async inbox (v) {
    state.inbox = await api.inbox()
    state.inbox.forEach(t => state.tx.set(t.id, t))
    const pend = state.inbox.filter(t => t.status === 'pending')
    const review = state.inbox.filter(t => t.status !== 'pending' && t.needs_review)
    const verify = state.inbox.filter(t => t.status !== 'pending' && !t.needs_review && t.to_verify)
    v.innerHTML = `
      <h3>Spese ricorrenti in scadenza</h3>
      ${pend.map(t => `
        <article class="card" data-id="${t.id}">
          <div class="row"><strong>${esc(payee(t) || 'Spesa')}</strong><span class="amt">${money(t.amount)}</span></div>
          <div class="muted">Scadenza ${esc(fmtShort(t.occurred_on))} · ${esc(catName(t.category_id))}</div>
          <div class="actions">
            <button class="primary" data-act="confirm" data-id="${t.id}">Conferma</button>
            <button data-act="edit-pending" data-id="${t.id}">Modifica</button>
            <button data-act="skip" data-id="${t.id}">Salta</button>
            <button data-act="stop-rec" data-id="${t.recurring_id || ''}" ${t.recurring_id ? '' : 'disabled'}>Elimina ricorrenza</button>
          </div>
        </article>`).join('') || '<p class="empty">Nessuna ricorrente da confermare.</p>'}
      <h3>Da controllare</h3>
      <p class="muted">Pagamenti Apple Pay con la categoria scelta in automatico. Confermando, Quid la ricorda per la prossima volta.</p>
      ${review.map(t => `
        <article class="card" data-id="${t.id}">
          <div class="row"><strong>${esc(payee(t) || 'Spesa')}</strong><span class="amt">${money(t.amount)}</span></div>
          <div class="muted">${esc(SOURCE[t.source] || '')} · ${esc(fmtShort(t.occurred_on))}${t.card ? ' · ' + esc(t.card) : ''}${t.to_verify ? ' · da verificare' : ''}</div>
          <label for="c-${t.id}">Categoria</label>
          <select id="c-${t.id}" name="category">
            <option value="">Da categorizzare</option>
            ${activeCats().map(c => `<option value="${c.id}" ${c.id === t.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          ${t.merchant ? `<label class="check"><input type="checkbox" name="remember" checked>Usa sempre questa categoria per “${esc(payee(t))}”</label>` : ''}
          <div class="actions">
            <button class="primary" data-act="confirm-review" data-id="${t.id}">Conferma</button>
            <button data-act="edit" data-id="${t.id}">Modifica</button>
          </div>
        </article>`).join('') || '<p class="empty">Tutto in ordine.</p>'}
      ${verify.length || state.watch.length ? `
      <h3>Da verificare</h3>
      <p class="muted">Spese degli esercenti che hai scelto di controllare sempre (Impostazioni → Esercenti da verificare).</p>
      ${verify.map(t => `
        <article class="card" data-id="${t.id}">
          <div class="row"><strong>${esc(payee(t) || 'Spesa')}</strong><span class="amt">${money(t.amount)}</span></div>
          <div class="muted">${esc([SOURCE[t.source], fmtShort(t.occurred_on), catName(t.category_id), methodName(t.method_id) || t.card].filter(Boolean).join(' · '))}</div>
          ${t.note ? `<div class="muted">${esc(t.note)}</div>` : ''}
          <div class="actions">
            <button class="primary" data-act="verify" data-id="${t.id}">Verificata</button>
            <button data-act="edit" data-id="${t.id}">Modifica</button>
          </div>
        </article>`).join('') || '<p class="empty">Niente da verificare.</p>'}` : ''}`
  },

  async ricorrenti (v) {
    state.rec = await api.recurring()
    v.innerHTML = `
      <p class="muted">Nel giorno del pagamento la spesa compare in “Conferme” e ti arriva la notifica: la confermi, la modifichi, la salti o elimini la ricorrenza. Quelle “registrate da sola” non chiedono conferma.</p>
      ${state.rec.map(r => `
        <button class="tx" data-act="edit-rec" data-id="${r.id}">
          <span>${esc(r.name)}<small>Paghi ${esc(payDay(r))} · prossimo pagamento ${esc(fmtDay(recDate(r.start_date, r.frequency, r.next_index)))} · ${r.mode === 'auto' ? 'registrata da sola' : 'chiede conferma'}${r.active ? '' : ' · in pausa'}</small></span>
          <span class="amt">${money(r.amount)}</span>
        </button>`).join('') || '<p class="empty">Nessuna spesa ricorrente.</p>'}
      <div class="actions"><button data-act="new-rec">Nuova spesa ricorrente</button></div>`
  },

  async impostazioni (v) {
    const tokens = await api.tokens()
    v.innerHTML = `
      <h3>Categorie e budget mensili</h3>
      ${state.cats.map(c => `
        <button class="tx" data-act="edit-cat" data-id="${c.id}">
          <span>${esc(c.name)}${c.archived ? '<small>archiviata</small>' : ''}</span>
          <span class="amt">${c.budget ? money(c.budget) : 'nessun budget'}</span>
        </button>`).join('')}
      <div class="actions"><button data-act="new-cat">Nuova categoria</button></div>

      <h3>Valuta predefinita</h3>
      <p class="muted">Totali, budget e ricorrenti sono in questa valuta. In ogni movimento puoi sceglierne un’altra: Quid la converte.</p>
      <select id="base-currency" aria-label="Valuta predefinita">${curOptions(state.currency)}</select>

      <h3>Carte, conti e metodi di pagamento</h3>
      <p class="muted">Solo nomi per riconoscerli, nessun dato della banca. Li scegli quando aggiungi una spesa a mano.</p>
      ${state.methods.map(m => `
        <button class="tx" data-act="edit-method" data-id="${m.id}">
          <span>${esc(m.name)}${m.archived ? '<small>archiviato</small>' : ''}</span>
          <span class="amt">${esc(METHOD_TYPES[m.type] || '')}</span>
        </button>`).join('') || '<p class="empty">Nessun metodo.</p>'}
      <div class="actions"><button data-act="new-method">Nuovo metodo</button></div>

      <h3>Esercenti</h3>
      <p class="muted">La scheda raccoglie tutte le spese di un esercente, anche se sulla carta compare con nomi diversi. ${state.admin ? 'Sei admin: le schede che crei valgono per tutti gli utenti.' : 'Le schede le gestisce l’admin di Quid.'}</p>
      <div class="actions"><button data-act="merchants">Apri gli esercenti</button></div>

      <h3>Esercenti da verificare</h3>
      <p class="muted">I pagamenti Apple Pay e le ricorrenti automatiche di questi esercenti finiscono sempre in Conferme → Da verificare, anche se la categoria è già nota. Basta una parte del nome (es. “Amazon”).</p>
      ${state.watch.map(w => `
        <div class="list-row">
          <span>${esc(w.label)}</span>
          <button data-act="unwatch" data-id="${w.id}">Rimuovi</button>
        </div>`).join('') || '<p class="empty">Nessun esercente.</p>'}
      <div class="actions"><button data-act="new-watch">Aggiungi esercente</button></div>

      <h3>Apple Pay</h3>
      <p class="muted">Ogni iPhone collegato ha un token personale. Se perdi il telefono, revocalo.</p>
      ${tokens.map(t => `
        <div class="list-row">
          <span>${esc(t.label)}<small class="muted"><br>${t.last_used_at ? 'ultimo uso ' + esc(new Date(t.last_used_at).toLocaleString('it-IT')) : 'mai usato'}</small></span>
          <button data-act="revoke" data-id="${t.id}">Revoca</button>
        </div>`).join('') || '<p class="empty">Nessun iPhone collegato.</p>'}
      <div class="actions"><button data-act="new-token">Collega un iPhone</button><button data-act="guide">Guida con disegni</button></div>

      <h3>Notifiche</h3>
      <div id="push-box"></div>

      <h3>Dati</h3>
      <div class="actions"><button data-act="export">Esporta tutto in CSV</button></div>

      <h3>Modalità riservata</h3>
      ${state.vault === 'ok'
        ? '<p class="muted">Attiva. Le spese sono in un archivio separato dal tuo account. Per aprirle su un altro dispositivo serve il codice di recupero.</p><div class="actions"><button data-act="vault-code">Mostra il codice</button><button data-act="vault-off">Disattiva</button></div>'
        : '<p class="muted">Separa le spese dal tuo account: nel database non c’è più scritto di chi sono. Le apri solo tu, con un codice di recupero.</p><div class="actions"><button data-act="vault-on">Scopri e attiva</button></div>'}

      <h3>Account</h3>
      <p class="muted">${esc(state.email)}</p>
      <div class="actions">${api.demo ? '' : '<button data-act="logout">Esci</button>'}<button data-act="delete-account">Elimina account</button></div>
      <p class="muted version">Versione ${esc(VERSION)}</p>`
    await renderPushBox()
  },

  async esercenti (v) {
    const all = await loadAll()
    const groups = groupMerchants(all.filter(t => t.kind !== 'income'))
    const seen = new Set(groups.map(g => g.key))
    state.merchants.filter(m => !seen.has('m:' + m.id)).forEach(m => groups.push({ key: 'm:' + m.id, m, name: m.name, total: 0, n: 0 }))
    const mine = groups.filter(g => g.m); const loose = groups.filter(g => !g.m)
    v.innerHTML = `
      <div class="month-nav"><button data-nav="mese">Indietro</button><h2>Esercenti</h2>${state.admin ? '<button data-act="new-merchant">Nuova</button>' : '<span class="nav-space"></span>'}</div>
      <input id="mq" class="search" type="search" placeholder="Cerca un esercente" autocomplete="off">
      <h3>Con scheda</h3>
      ${mine.map(merchantRow).join('') || `<p class="empty">Nessuna scheda.${state.admin ? ' Tocca un esercente qui sotto per crearla.' : ''}</p>`}
      <h3>Senza scheda</h3>
      <p class="muted">Nomi così come arrivano dalla carta.${state.admin ? ' Toccane uno per creare la scheda o unirlo a una che c’è già.' : ''}</p>
      ${loose.map(merchantRow).join('') || '<p class="empty">Nessuno: ogni esercente ha la sua scheda.</p>'}`
  },

  async esercente (v) {
    const all = (await loadAll()).filter(t => t.kind !== 'income' && t.merchant && merchantKey(t.merchant) === state.merchantKey)
    const m = state.merchants.find(x => 'm:' + x.id === state.merchantKey) || null
    const name = m?.name || all.at(-1)?.merchant || ''
    const f = state.mf
    const now = new Date(); const y = now.getFullYear(); const mo = now.getMonth()
    const range = {
      all: ['', '9999'], month: [iso(new Date(y, mo, 1)), '9999'], prev: [iso(new Date(y, mo - 1, 1)), iso(new Date(y, mo, 0))],
      year: [`${y}-01-01`, '9999'], last12: [iso(new Date(y, mo - 11, 1)), '9999']
    }[f.period]
    const payWith = (t) => methodName(t.method_id) || t.card || SOURCE[t.source]
    const list = all.filter(t => t.occurred_on >= range[0] && t.occurred_on <= range[1] &&
      (!f.cat || (t.category_id || 'none') === f.cat) && (!f.card || payWith(t) === f.card))
      .sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || b.created_at.localeCompare(a.created_at))
    const total = list.reduce((n, t) => n + Number(t.amount), 0)
    const days = new Map()
    list.forEach(t => { if (!days.has(t.occurred_on)) days.set(t.occurred_on, []); days.get(t.occurred_on).push(t) })
    const names = new Map()
    all.forEach(t => names.set(t.merchant, (names.get(t.merchant) || 0) + 1))
    const opt = (v2, label, cur) => `<option value="${esc(v2)}" ${v2 === cur ? 'selected' : ''}>${esc(label)}</option>`
    v.innerHTML = `
      <div class="month-nav"><button data-act="merchant-back">Indietro</button></div>
      <div class="merchant-head"><h2>${esc(name)}</h2>${icon(m, 'lg')}</div>
      <div class="summary">
        <div><span>Totale</span><strong>${money(total)}</strong></div>
        <div><span>Spese</span><strong>${list.length}</strong></div>
        <div><span>Media</span><strong>${list.length ? money(total / list.length) : '—'}</strong></div>
      </div>
      <div class="filters">
        <select data-mf="period" aria-label="Periodo">${[['all', 'Sempre'], ['month', 'Questo mese'], ['prev', 'Mese scorso'], ['last12', 'Ultimi 12 mesi'], ['year', 'Quest’anno']].map(([k, l]) => opt(k, l, f.period)).join('')}</select>
        <select data-mf="cat" aria-label="Categoria">${opt('', 'Categoria', f.cat)}${[...new Set(all.map(t => t.category_id || 'none'))].map(c => opt(c, c === 'none' ? 'Da categorizzare' : catName(c), f.cat)).join('')}</select>
        <select data-mf="card" aria-label="Pagato con">${opt('', 'Carta', f.card)}${[...new Set(all.map(payWith))].map(c => opt(c, c, f.card)).join('')}</select>
      </div>
      ${state.admin ? `<div class="actions">${m
        ? `<button data-act="edit-merchant" data-id="${m.id}">Modifica scheda</button>`
        : `<button class="primary" data-act="new-merchant">Crea la scheda</button>${state.merchants.length ? '<button data-act="join-merchant">Unisci a una scheda</button>' : ''}`}</div>` : ''}
      ${m ? `<p class="compare">${[ownCat(m) ? 'Categoria scelta da te: ' + esc(catName(ownCat(m))) : m.category ? 'Categoria: ' + esc(commonCat(m)?.name || m.category) : ''].filter(Boolean).join(' · ')}</p>
        <p class="compare">Riconosce: ${m.aliases.map(a => esc(a.label)).join(', ')}</p>` : ''}
      ${names.size > 1 ? `<p class="compare">Sulla carta: ${[...names].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${esc(n)} (${c})`).join(', ')}</p>` : ''}
      ${[...days].map(([d, l]) => `<div class="day">${esc(fmtDay(d))}${d.slice(0, 4) !== String(y) ? ' ' + d.slice(0, 4) : ''}</div>${l.map(t => txRow(t)).join('')}`).join('') || '<p class="empty">Nessuna spesa con questi filtri.</p>'}`
  }
}

// tutte le spese confermate, caricate una volta e riusate da ricerca ed esercenti
async function loadAll () {
  if (!state.allTx) {
    const rows = (await api.all()).filter(t => t.status === 'confirmed')
    rows.forEach(t => state.tx.set(t.id, t))
    state.allTx = rows
  }
  return state.allTx
}

function groupMerchants (list) {
  const g = new Map()
  for (const t of list) {
    if (!normMerchant(t.merchant)) continue
    const key = merchantKey(t.merchant)
    if (!g.has(key)) { const m = merchantOf(t.merchant); g.set(key, { key, m, name: m?.name || t.merchant, total: 0, n: 0 }) }
    const r = g.get(key); r.total += Number(t.amount); r.n++
  }
  return [...g.values()].sort((a, b) => b.total - a.total)
}
const merchantRow = (g) => `<button class="tx merchant" data-act="merchant" data-id="${esc(g.key)}">${icon(g.m)}<span class="grow">${esc(g.name)}<small>${g.n} ${g.n === 1 ? 'spesa' : 'spese'}</small></span><span class="amt">${money(g.total)}</span></button>`

// cifra pagata, se era in un'altra valuta
const foreign = (t) => t.orig_currency ? money(t.orig_amount, t.orig_currency) : ''

function txRow (t, selecting = false, withDate = false) {
  const inc = t.kind === 'income'
  const m = inc ? null : merchantOf(t.merchant)
  const title = m?.name || t.merchant || (inc ? 'Entrata' : catName(t.category_id))
  const sub = inc
    ? [withDate ? fmtShort(t.occurred_on) : '', 'Entrata', foreign(t)].filter(Boolean).join(' · ')
    : [withDate ? fmtShort(t.occurred_on) : '', t.merchant ? catName(t.category_id) : '', methodName(t.method_id) || t.card || SOURCE[t.source], foreign(t), t.needs_review ? 'da controllare' : '', t.to_verify ? 'da verificare' : ''].filter(Boolean).join(' · ')
  const inner = `<span class="grow">${esc(title)}<small>${esc(sub)}</small></span><span class="amt">${inc ? '+' : ''}${money(t.amount)}</span>`
  if (selecting) {
    return `<label class="tx sel"><input type="checkbox" data-sel="${t.id}" ${state.selected.has(t.id) ? 'checked' : ''}>${inner}</label>`
  }
  return `<button class="tx" data-act="edit" data-id="${t.id}">${icon(m)}${inner}</button>`
}

// importo con segno: "−45,00 €" se negativo
const signed = (n) => (n < 0 ? '−' : '') + money(Math.abs(n))

// "+12,40 € (+8%)" / "−3,00 € (−20%)"
function delta (cur, prev) {
  const d = cur - prev
  const sign = d > 0 ? '+' : d < 0 ? '−' : '±'
  const pct = prev ? ` (${sign}${Math.abs(Math.round(d / prev * 100))}%)` : ''
  return `${sign}${money(Math.abs(d))}${pct}`
}

// ---------------------------------------------------------------- ricerca

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
let searchTimer

async function runSearch () {
  const box = document.getElementById('search-results')
  const body = document.getElementById('month-body')
  if (!box || !body) return
  const q = fold(state.query.trim())
  if (!q) { box.innerHTML = ''; body.hidden = false; return }
  body.hidden = true
  if (!state.allTx) {
    box.innerHTML = '<p class="empty">Cerco…</p>'
    await loadAll()
  }
  const words = q.split(/\s+/)
  const hits = state.allTx.filter(t => {
    const hay = fold([t.merchant, payee(t), t.note, t.card, catName(t.category_id), String(t.amount).replace('.', ','), money(t.amount), foreign(t), fmtDay(t.occurred_on)].join(' '))
    return words.every(w => hay.includes(w))
  }).sort((a, b) => b.occurred_on.localeCompare(a.occurred_on))
  const shown = hits.slice(0, 200)
  box.innerHTML = `
    <p class="compare">${hits.length ? `${hits.length} ${hits.length === 1 ? 'spesa trovata' : 'spese trovate'} · totale ${money(hits.reduce((s, t) => s + Number(t.amount), 0))}` : 'Nessuna spesa trovata'}${hits.length > shown.length ? ` (mostrate le ultime ${shown.length})` : ''}</p>
    ${shown.map(t => txRow(t, false, true)).join('')}`
}

function updateSelBar () {
  const n = state.selected.size
  const b = document.querySelector('[data-act="sel-delete"]')
  if (b) { b.textContent = n ? `Elimina selezionate (${n})` : 'Seleziona le spese'; b.disabled = !n }
}

async function deleteIds (ids) {
  for (let i = 0; i < ids.length; i += 100) await api.deleteMany(ids.slice(i, i + 100))
  state.selecting = false
  state.selected.clear()
}

// ---------------------------------------------------------------- schede (dialog)

function openSheet (html, onSubmit) {
  $sheet.innerHTML = html
  const form = $sheet.querySelector('form')
  const err = $sheet.querySelector('.err')
  $sheet.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => $sheet.close()))
  form?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = form.querySelector('[type="submit"]')
    btn.disabled = true
    try {
      await onSubmit(new FormData(form), form)
    } catch (x) {
      if (err) { err.textContent = x.message; err.hidden = false } else toast(x.message)
    } finally { btn.disabled = false }
  })
  $sheet.showModal()
  return $sheet
}

const head = (title) => `<div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="link" data-close>Chiudi</button></div>`
const catChips = (selected) => `<div class="chips">${activeCats().map(c => `
  <label><input type="radio" name="category" value="${c.id}" ${c.id === selected ? 'checked' : ''}><span>${esc(c.name)}</span></label>`).join('')}</div>`

function readAmount (fd, field = 'amount') {
  const amount = parseAmount(fd.get(field))
  if (!(amount > 0 && amount < 1e9)) throw new Error('Importo non valido')
  return amount
}

const methodChips = (selected) => `<div class="chips">
  <label><input type="radio" name="method" value="" ${selected ? '' : 'checked'}><span>Non indicato</span></label>
  ${activeMethods().map(m => `<label><input type="radio" name="method" value="${m.id}" ${m.id === selected ? 'checked' : ''}><span>${esc(m.name)}</span></label>`).join('')}</div>`

// mode: 'new' | 'edit' | 'confirm'
function openTx (t, mode) {
  const kind = t?.kind || 'expense'
  const watched = t?.merchant && watchesFor(t.merchant).length ? watchesFor(t.merchant) : null
  const title = { new: 'Nuovo movimento', edit: kind === 'income' ? 'Modifica entrata' : 'Modifica spesa', confirm: 'Conferma spesa' }[mode]
  const s = openSheet(`<form data-kind="${kind}">
    ${head(title)}
    ${mode !== 'confirm' ? `<div class="chips kind">
      <label><input type="radio" name="kind" value="expense" ${kind === 'expense' ? 'checked' : ''}><span>Spesa</span></label>
      <label><input type="radio" name="kind" value="income" ${kind === 'income' ? 'checked' : ''}><span>Entrata</span></label>
    </div>` : ''}
    <div class="two amount">
      <div><label for="amount">Importo</label>
      <input id="amount" name="amount" class="big" inputmode="decimal" autocomplete="off" required value="${esc(amountInput(t?.orig_amount ?? t?.amount))}" ${mode === 'new' ? 'autofocus' : ''}></div>
      <div><label for="currency">Valuta</label>
      <select id="currency" name="currency">${curOptions(t?.orig_currency || state.currency)}</select></div>
    </div>
    <div id="conv" ${t?.orig_currency ? '' : 'hidden'}>
      <label for="converted">Valore in ${esc(state.currency)}</label>
      <input id="converted" name="converted" inputmode="decimal" autocomplete="off" value="${esc(t?.orig_currency ? amountInput(t.amount) : '')}">
      <p class="muted hint after" id="rate-info">È la cifra che conta nei totali. Se la banca ha addebitato un altro importo, scrivilo qui.</p>
    </div>
    <div class="only-expense"><label>Categoria</label>${catChips(t?.category_id)}</div>
    <label for="merchant">Descrizione</label>
    <input id="merchant" name="merchant" maxlength="120" autocomplete="off" value="${esc(t?.merchant)}" placeholder="${kind === 'income' ? 'Stipendio, rimborso…' : 'Esercente o descrizione'}">
    ${state.methods.length ? `<div class="only-expense"><label>Pagato con</label>${methodChips(t?.method_id)}</div>` : ''}
    <label for="date">Data</label>
    <div class="date-wrap"><input id="date" name="date" type="date" required value="${esc(t?.occurred_on || todayIso())}">${CAL_ICON}</div>
    <label for="note">Nota</label>
    <textarea id="note" name="note" maxlength="500">${esc(t?.note)}</textarea>
    ${state.vault === 'ok' ? '<p class="muted hint after">Modalità riservata: evita nomi e altri dati che ti identificano.</p>' : ''}
    ${mode === 'edit' && t.merchant ? `<label class="check only-expense"><input type="checkbox" name="remember" ${t.needs_review ? 'checked' : ''}>Se cambi categoria, usala sempre per “${esc(payee(t))}”</label>` : ''}
    ${mode === 'edit' && t.merchant ? `<label class="check only-expense"><input type="checkbox" name="watch" ${watched ? 'checked' : ''}>Controlla sempre le spese di “${esc(watched ? watched.map(w => w.label).join(', ') : t.merchant)}”</label>` : ''}
    ${mode === 'edit' && t.to_verify ? '<label class="check only-expense"><input type="checkbox" name="verified" checked>Segna come verificata</label>' : ''}
    ${mode === 'edit' && kind === 'expense' && normMerchant(t.merchant) ? `<div class="actions only-expense"><button type="button" data-merchant>Apri ${merchantOf(t.merchant) ? 'la scheda di ' : ''}“${esc(payee(t))}”</button></div>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${mode === 'edit' ? '<button type="button" data-del>Elimina</button>' : ''}
      <button class="primary" type="submit">${mode === 'confirm' ? 'Conferma' : 'Salva'}</button>
    </div>
  </form>`, async (fd) => {
    const k = fd.get('kind') || kind
    const isExp = k === 'expense'
    const typed = readAmount(fd)
    const cur = fd.get('currency')
    const other = cur !== state.currency
    if (other && !fd.get('converted').trim()) throw new Error(`Scrivi il valore in ${state.currency}`)
    const row = {
      kind: k,
      amount: other ? readAmount(fd, 'converted') : typed,
      orig_amount: other ? typed : null,
      orig_currency: other ? cur : null,
      category_id: isExp ? (fd.get('category') || null) : null,
      method_id: isExp ? (fd.get('method') || null) : null,
      merchant: fd.get('merchant').trim(),
      occurred_on: fd.get('date'),
      note: fd.get('note').trim()
    }
    if (!isExp && !row.merchant) throw new Error('Scrivi una descrizione (es. Stipendio)')
    if (mode === 'new') await api.saveTx(row)
    else if (mode === 'confirm') await api.confirmTx(t.id, row)
    else {
      await api.saveTx({ id: t.id, ...row })
      if (isExp && (row.category_id !== t.category_id || t.needs_review)) {
        await api.setCategory(t.id, row.category_id, fd.get('remember') === 'on')
      }
      if (t.to_verify && (!isExp || fd.get('verified') === 'on')) await api.verifyTx(t.id)
      if (isExp && t.merchant) {
        const want = fd.get('watch') === 'on'
        if (want && !watched) await api.addWatch(t.merchant)
        if (!want && watched) for (const w of watched) await api.removeWatch(w.id)
      }
    }
    s.close()
    toast(mode === 'new' ? (isExp ? 'Spesa aggiunta' : 'Entrata aggiunta') : 'Salvato')
    refresh()
  })
  s.querySelector('[data-merchant]')?.addEventListener('click', () => { s.close(); showMerchant(merchantKey(t.merchant)) })
  const form = s.querySelector('form')
  const title$ = s.querySelector('.sheet-head h2')
  // conversione automatica; una cifra scritta a mano resta finché non cambi importo o valuta
  const conv = form.converted
  let manual = !!t?.orig_currency
  let turn = 0
  const convert = async () => {
    const cur = form.currency.value
    const mine = ++turn
    form.querySelector('#conv').hidden = cur === state.currency
    const n = parseAmount(form.amount.value)
    if (cur === state.currency || manual) return
    conv.value = ''
    if (!(n > 0)) return
    const info = form.querySelector('#rate-info')
    info.textContent = 'Cerco il cambio…'
    try {
      const rate = await getRate(cur, state.currency, form.date.value)
      if (mine !== turn) return
      conv.value = amountInput(Math.max(Math.round(n * rate * 100) / 100, 0.01))
      info.textContent = `Cambio medio: 1 ${cur} = ${fmtRate(rate)} ${state.currency}. Se la banca ha addebitato un altro importo, scrivilo qui.`
    } catch {
      if (mine === turn) info.textContent = 'Cambio non disponibile: scrivi tu il valore.'
    }
  }
  conv.addEventListener('input', () => { manual = true; turn++ })
  form.amount.addEventListener('input', () => { manual = false; convert() })
  form.currency.addEventListener('change', () => { manual = false; convert() })
  form.date.addEventListener('change', convert)
  form.addEventListener('change', (e) => {
    if (e.target.name !== 'kind') return
    form.dataset.kind = e.target.value
    if (mode === 'edit') title$.textContent = e.target.value === 'income' ? 'Modifica entrata' : 'Modifica spesa'
    form.querySelector('#merchant').placeholder = e.target.value === 'income' ? 'Stipendio, rimborso…' : 'Esercente o descrizione'
  })
  s.querySelector('[data-del]')?.addEventListener('click', () => guard(async () => {
    if (!confirm(kind === 'income' ? 'Eliminare questa entrata?' : 'Eliminare questa spesa?')) return
    await api.deleteTx(t.id)
    s.close()
    toast('Eliminato')
    refresh()
  }))
}

const METHOD_TYPES = { card: 'Carta', cash: 'Contanti', account: 'Conto (bonifici e addebiti)', other: 'Altro' }

function openMethod (m) {
  const s = openSheet(`<form>
    ${head(m ? 'Metodo di pagamento' : 'Nuovo metodo di pagamento')}
    <p class="muted">Solo un nome per riconoscerlo: niente numeri di carta, IBAN o altri dati della banca.</p>
    <label for="name">Nome</label>
    <input id="name" name="name" maxlength="40" required value="${esc(m?.name)}" placeholder="Revolut, Conto casa, Contanti…">
    <label for="type">Tipo</label>
    <select id="type" name="type">
      ${Object.entries(METHOD_TYPES).map(([k, l]) => `<option value="${k}" ${(m?.type || 'card') === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select>
    <p class="muted">Per le carte Apple Pay: se il nome compare nel nome della carta nel Wallet (es. "Revolut" in "Revolut Visa"), i pagamenti vengono collegati da soli.</p>
    ${m ? `<label class="check"><input type="checkbox" name="archived" ${m.archived ? 'checked' : ''}>Archiviato (non compare più nelle scelte)</label>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${m ? '<button type="button" data-del>Elimina</button>' : ''}
      <button class="primary" type="submit">Salva</button>
    </div>
  </form>`, async (fd) => {
    const row = { name: fd.get('name').trim(), type: fd.get('type') }
    if (m) row.archived = fd.get('archived') === 'on'
    else row.position = state.methods.length + 1
    await api.saveMethod(m ? { id: m.id, ...row } : row)
    s.close()
    refresh()
  })
  s.querySelector('[data-del]')?.addEventListener('click', () => guard(async () => {
    if (!confirm(`Eliminare “${m.name}”? Le spese restano, ma senza metodo di pagamento.`)) return
    await api.deleteMethod(m.id)
    s.close()
    refresh()
  }))
}

function openWatch () {
  const s = openSheet(`<form>
    ${head('Esercente da verificare')}
    <p class="muted">I prossimi pagamenti Apple Pay e le ricorrenti automatiche che contengono questo nome finiranno in Conferme → Da verificare.</p>
    <label for="label">Nome dell’esercente</label>
    <input id="label" name="label" maxlength="60" required autocomplete="off" placeholder="Amazon, Enel, Trenitalia…">
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">Aggiungi</button></div>
  </form>`, async (fd) => {
    const label = fd.get('label').trim()
    if (!normMerchant(label)) throw new Error('Scrivi il nome di un esercente')
    await api.addWatch(label)
    s.close()
    toast('Aggiunto')
    refresh()
  })
}

function openRec (r) {
  const next = r ? recDate(r.start_date, r.frequency, r.next_index) : todayIso()
  const s = openSheet(`<form>
    ${head(r ? 'Spesa ricorrente' : 'Nuova spesa ricorrente')}
    <label for="name">Nome</label>
    <input id="name" name="name" maxlength="80" required value="${esc(r?.name)}" placeholder="Affitto, Netflix, palestra…">
    <label for="amount">Importo previsto (${esc(state.currency)})</label>
    <input id="amount" name="amount" inputmode="decimal" autocomplete="off" required value="${esc(amountInput(r?.amount))}">
    <label>Categoria</label>${catChips(r?.category_id)}
    <label for="frequency">Frequenza</label>
    <select id="frequency" name="frequency">
      ${Object.entries(FREQ).map(([k, l]) => `<option value="${k}" ${(r?.frequency || 'monthly') === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select>
    <label for="date">Data del pagamento</label>
    <p class="muted hint">Il giorno in cui paghi (la prossima volta). Da qui si ripete con la frequenza scelta: per esempio il 5 → il 5 di ogni mese. Quel giorno la spesa compare in Conferme e ti arriva la notifica, all'ora dell'automazione giornaliera.</p>
    <div class="date-wrap"><input id="date" name="date" type="date" required value="${esc(next)}">${CAL_ICON}</div>
    <label>Il giorno del pagamento</label>
    <label class="check"><input type="radio" name="mode" value="confirm" ${r?.mode !== 'auto' ? 'checked' : ''}>Chiedimi di confermare</label>
    <label class="check"><input type="radio" name="mode" value="auto" ${r?.mode === 'auto' ? 'checked' : ''}>Registrala da sola</label>
    ${r ? `<label class="check"><input type="checkbox" name="active" ${r.active ? 'checked' : ''}>Attiva</label>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${r ? '<button type="button" data-del>Elimina</button>' : ''}
      <button class="primary" type="submit">Salva</button>
    </div>
  </form>`, async (fd) => {
    const row = {
      name: fd.get('name').trim(),
      amount: readAmount(fd),
      category_id: fd.get('category') || null,
      frequency: fd.get('frequency'),
      mode: fd.get('mode')
    }
    const date = fd.get('date')
    if (!r || date !== next || row.frequency !== r.frequency) Object.assign(row, { start_date: date, next_index: 0 })
    if (r) row.active = fd.get('active') === 'on'
    await api.saveRecurring(r ? { id: r.id, ...row } : row)
    await api.start()
    s.close()
    toast('Salvato')
    refresh()
  })
  s.querySelector('[data-del]')?.addEventListener('click', () => guard(async () => {
    if (!confirm(`Eliminare la ricorrenza “${r.name}”? Le spese già confermate restano.`)) return
    await api.deleteRecurring(r.id)
    s.close()
    toast('Ricorrenza eliminata')
    refresh()
  }))
}

function openCat (c) {
  const s = openSheet(`<form>
    ${head(c ? 'Categoria' : 'Nuova categoria')}
    <label for="name">Nome</label>
    <input id="name" name="name" maxlength="40" required value="${esc(c?.name)}">
    <label for="budget">Budget mensile (${esc(state.currency)}, vuoto = nessuno)</label>
    <input id="budget" name="budget" inputmode="decimal" autocomplete="off" value="${esc(amountInput(c?.budget))}">
    ${c ? `<label class="check"><input type="checkbox" name="archived" ${c.archived ? 'checked' : ''}>Archiviata (non compare più nelle scelte)</label>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">Salva</button></div>
  </form>`, async (fd) => {
    const raw = fd.get('budget').trim()
    const budget = raw ? parseAmount(raw) : null
    if (raw && !(budget >= 0)) throw new Error('Budget non valido')
    const row = { name: fd.get('name').trim(), budget }
    if (c) row.archived = fd.get('archived') === 'on'
    else row.position = state.cats.length + 1
    await api.saveCategory(c ? { id: c.id, ...row } : row)
    s.close()
    refresh()
  })
}

function showMerchant (key) {
  if (state.view !== 'esercente') state.back = state.view
  state.view = 'esercente'
  state.merchantKey = key
  state.mf = { period: 'all', cat: '', card: '' }
  render()
  window.scrollTo(0, 0)
}

// riduce l'immagine scelta a 96px e la trasforma in testo: resta nel tuo database, nessun indirizzo esterno
async function readLogo (file) {
  const src = await new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('Immagine non leggibile'))
    r.readAsDataURL(file)
  })
  const img = new Image()
  img.src = src
  try { await img.decode() } catch { throw new Error('Immagine non leggibile') }
  const c = document.createElement('canvas'); c.width = c.height = 96
  const g = c.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, 96, 96)
  const k = Math.min(96 / img.naturalWidth, 96 / img.naturalHeight)
  const w = img.naturalWidth * k; const h = img.naturalHeight * k
  g.drawImage(img, (96 - w) / 2, (96 - h) / 2, w, h)
  const png = c.toDataURL('image/png')
  return png.length <= 40000 ? png : c.toDataURL('image/jpeg', 0.85)
}

// nomi distinti arrivati dalla carta, con quante volte
async function cardNames () {
  const names = new Map()
  for (const t of await loadAll()) {
    if (t.kind === 'income' || !normMerchant(t.merchant)) continue
    names.set(t.merchant, (names.get(t.merchant) || 0) + 1)
  }
  return [...names].map(([name, n]) => ({ name, n, norm: normMerchant(name), m: merchantOf(name) })).sort((a, b) => b.n - a.n)
}

async function openMerchant (m, seed = '') {
  const names = await cardNames()
  let aliases = m ? m.aliases.map(a => a.label) : seed ? [seed] : []
  let logo = m?.logo || null
  const fixed = commonCat(m)?.id
  const s = openSheet(`<form>
    ${head(m ? 'Scheda esercente' : 'Nuova scheda esercente')}
    <p class="muted">Nome, nomi sulla carta, categoria e logo valgono per tutti gli utenti di Quid, e tutti possono vederli.</p>
    <details class="tips">
      <summary>Come compilarla bene</summary>
      <ul>
        <li><strong>Nome:</strong> corto e riconoscibile, senza città o codici. “Esselunga”, non “ESSELUNGA VIALE PIAVE”.</li>
        <li><strong>Nomi sulla carta:</strong> solo la parte che non cambia mai, senza numeri o città. Se l’esercente usa sigle diverse aggiungile tutte, per esempio “Amazon” e “AMZN”.</li>
        <li><strong>Parole generiche:</strong> evita “Bar”, “Market” o “Milano” da sole, prenderebbero anche altri esercenti. Controlla la riga “Riconosce…” prima di salvare.</li>
        <li><strong>Categoria:</strong> quella giusta quasi sempre. Se l’esercente vende di tutto, lascia “Nessuna”.</li>
        <li><strong>Logo:</strong> immagine quadrata, almeno 96 × 96 pixel, PNG o JPG. Meglio il simbolo che il logo con la scritta: negli elenchi è molto piccolo.</li>
        <li><strong>Privacy:</strong> niente nomi di persone, la scheda la vedono tutti.</li>
      </ul>
    </details>
    <label for="name">Nome</label>
    <input id="name" name="name" maxlength="60" required autocomplete="off" value="${esc(m?.name ?? seed)}" placeholder="Amazon">

    <label for="alias">Nomi con cui compare sulla carta</label>
    <p class="muted hint">Ogni spesa che contiene uno di questi nomi torna in questa scheda. Basta una parte: “Amazon” riconosce anche “Amazon EU 123”.</p>
    <div id="aliases"></div>
    <div class="inline"><input id="alias" maxlength="120" autocomplete="off" placeholder="Aggiungi un nome"><button type="button" id="alias-add">Aggiungi</button></div>
    <p class="muted hint after" id="alias-info"></p>
    <div id="alias-sugg"></div>

    <label for="category">Categoria predefinita</label>
    <select id="category" name="category">
      <option value="">Nessuna: la sceglie Quid</option>
      ${state.cats.filter(c => !c.archived || c.id === fixed).map(c => `<option value="${c.id}" ${c.id === fixed ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select>
    <label class="check" id="past" hidden><input type="checkbox" name="past">Applicala anche alle mie spese già registrate</label>

    <label>Logo</label>
    <div class="inline logo-row"><span id="logo"></span><button type="button" id="logo-pick">Scegli immagine</button><button type="button" id="logo-del">Togli</button></div>
    <input id="logo-file" type="file" accept="image/*" hidden>
    <p class="muted hint after">Quadrata, almeno 96 × 96 pixel. Quid la riduce da sola; se non è quadrata o ha lo sfondo trasparente, aggiunge il bianco.</p>

    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${m ? '<button type="button" data-del>Elimina scheda</button>' : ''}
      <button class="primary" type="submit">Salva</button>
    </div>
  </form>`, async (fd) => {
    if ($('#alias').value.trim()) addName($('#alias').value)
    const name = fd.get('name').trim()
    if (!aliases.length) addName(name)
    const id = await api.saveMerchant({
      id: m?.id, name, aliases, logo,
      category_id: fd.get('category') || null,
      applyPast: fd.get('past') === 'on'
    })
    s.close()
    toast('Scheda salvata')
    if (state.view === 'esercente') state.merchantKey = 'm:' + id
    refresh()
  })
  const $ = (q) => s.querySelector(q)

  const drawNames = () => {
    $('#aliases').innerHTML = aliases.map((a, i) => `<div class="list-row"><span>${esc(a)}</span><button type="button" data-rm="${i}" aria-label="Togli ${esc(a)}">Togli</button></div>`).join('')
    const pats = aliases.map(normMerchant).filter(Boolean)
    const free = names.filter(x => !x.m || x.m.id === m?.id)
    const hit = free.filter(x => pats.some(p => hasWords(x.norm, p)))
    $('#alias-info').textContent = pats.length ? (hit.length ? `Riconosce ${((n) => n === 1 ? '1 spesa' : n + ' spese')(hit.reduce((n, x) => n + x.n, 0))}: ${hit.slice(0, 5).map(x => x.name).join(', ')}${hit.length > 5 ? '…' : ''}` : 'Per ora non riconosce nessuna spesa registrata.') : ''
    // suggerisce prima i nomi che hanno una parola in comune con quelli già scritti
    const typed = normMerchant($('#alias').value)
    const words = new Set([...pats, normMerchant($('#name').value)].join(' ').split(' ').filter(w => w.length > 2))
    const near = (x) => x.norm.split(' ').some(w => words.has(w)) ? 1 : 0
    const sugg = free.filter(x => !hit.includes(x) && (!typed || x.norm.includes(typed))).sort((a, b) => near(b) - near(a)).slice(0, 8)
    $('#alias-sugg').innerHTML = sugg.length ? `<p class="muted hint">Nomi trovati nelle tue spese, tocca per aggiungerli:</p><div class="chips">${sugg.map(x => `<button type="button" data-name="${esc(x.name)}">${esc(x.name)}</button>`).join('')}</div>` : ''
  }
  const addName = (label) => {
    const p = normMerchant(label)
    if (p && !aliases.some(a => normMerchant(a) === p)) aliases.push(label.trim())
    $('#alias').value = ''
    drawNames()
  }
  const drawLogo = () => { $('#logo').innerHTML = icon({ name: $('#name').value.trim() || '?', logo }, 'lg'); $('#logo-del').hidden = !logo }
  $('#alias-add').addEventListener('click', () => addName($('#alias').value))
  $('#alias').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addName(e.target.value) } })
  $('#alias').addEventListener('input', drawNames)
  $('#name').addEventListener('input', () => { drawLogo(); drawNames() })
  $('#aliases').addEventListener('click', (e) => { const i = e.target.dataset.rm; if (i !== undefined) { aliases.splice(Number(i), 1); drawNames() } })
  $('#alias-sugg').addEventListener('click', (e) => { if (e.target.dataset.name) addName(e.target.dataset.name) })
  $('#category').addEventListener('change', (e) => { $('#past').hidden = !e.target.value })
  $('#past').hidden = !fixed
  $('#logo-pick').addEventListener('click', () => $('#logo-file').click())
  $('#logo-file').addEventListener('change', (e) => guard(async () => { if (e.target.files[0]) { logo = await readLogo(e.target.files[0]); drawLogo() } }))
  $('#logo-del').addEventListener('click', () => { logo = null; $('#logo-file').value = ''; drawLogo() })
  $('[data-del]')?.addEventListener('click', () => guard(async () => {
    if (!confirm(`Eliminare la scheda “${m.name}” per tutti gli utenti? Le spese restano, con i nomi originali della carta.`)) return
    await api.deleteMerchant(m.id)
    s.close()
    toast('Scheda eliminata')
    state.view = 'esercenti'
    refresh()
  }))
  drawNames(); drawLogo()
}

// aggiunge il nome che si sta guardando a una scheda esistente
async function openJoin () {
  const name = (await loadAll()).findLast(t => merchantKey(t.merchant) === state.merchantKey)?.merchant
  if (!name) return
  const s = openSheet(`${head('Unisci a una scheda')}
    <p class="muted">Le spese di “${esc(name)}”, passate e future, andranno nella scheda che scegli.</p>
    ${state.merchants.map(m => `<button class="tx" data-id="${m.id}">${icon(m)}<span class="grow">${esc(m.name)}</span></button>`).join('')}`)
  s.querySelectorAll('.tx').forEach(b => b.addEventListener('click', () => guard(async () => {
    const m = state.merchants.find(x => x.id === b.dataset.id)
    await api.saveMerchant({ ...m, category_id: commonCat(m)?.id || null, aliases: [...m.aliases.map(a => a.label), name], applyPast: false })
    s.close()
    toast('Unito a ' + m.name)
    state.merchantKey = 'm:' + m.id
    refresh()
  })))
}

// ---------------------------------------------------------------- notifiche

const pushReady = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const swReg = () => navigator.serviceWorker.getRegistration('./')

async function initPush () {
  if (api.demo || !pushReady()) return
  try {
    await navigator.serviceWorker.register('sw.js')
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.quid === 'open') openTarget() })
    // se il telefono è ancora iscritto, si assicura che lo sappia anche il server
    const sub = await (await swReg())?.pushManager.getSubscription()
    if (sub && Notification.permission === 'granted') await api.savePush(sub.toJSON())
  } catch (e) { console.error(e) }
}

async function renderPushBox () {
  const box = document.getElementById('push-box')
  if (!box) return
  if (api.demo) { box.innerHTML = '<p class="muted">Nella demo le notifiche non sono disponibili.</p>'; return }
  if (!pushReady()) { box.innerHTML = '<p class="muted">Per attivarle apri Quid dall’icona sulla schermata Home, non da Safari.</p>'; return }
  if (Notification.permission === 'denied') { box.innerHTML = '<p class="muted">Sono bloccate per Quid. Riattivale da Impostazioni iPhone → Notifiche → Quid.</p>'; return }
  const sub = await (await swReg())?.pushManager.getSubscription()
  box.innerHTML = sub
    ? '<p class="muted">Attive su questo dispositivo. Toccandole si apre Quid sulla spesa o su Conferme.</p><div class="actions"><button data-act="push-test">Manda una prova</button><button data-act="push-off">Disattiva</button></div>'
    : '<p class="muted">Le manda Quid a ogni pagamento Apple Pay e, alle 9, quando c’è qualcosa da confermare. Toccandole si apre l’app.</p><div class="actions"><button class="primary" data-act="push-on">Attiva le notifiche</button></div>'
}

async function enablePush () {
  // iOS vuole che il permesso sia chiesto subito dopo il tocco
  if (await Notification.requestPermission() !== 'granted') { await renderPushBox(); throw new Error('Permesso non concesso') }
  await navigator.serviceWorker.register('sw.js')
  const reg = await navigator.serviceWorker.ready
  const key = await api.pushKey()
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw })
  try { await api.savePush(sub.toJSON()) } catch (e) { await sub.unsubscribe(); throw e }
  toast('Notifiche attive')
  await renderPushBox()
}

async function disablePush (quiet = false) {
  if (!api || api.demo || !pushReady()) return
  try {
    const sub = await (await swReg())?.pushManager.getSubscription()
    if (sub) { await api.removePush(sub.endpoint); await sub.unsubscribe() }
  } catch (e) { if (!quiet) throw e }
  if (!quiet) { toast('Notifiche disattivate'); await renderPushBox() }
}

// apre il punto giusto dopo il tocco su una notifica: dall'indirizzo, oppure da quello che ha lasciato sw.js
async function openTarget () {
  if (!api || !state.cats.length) return
  const url = new URL(location.href)
  let open = url.searchParams.get('open')
  if (open) { url.searchParams.delete('open'); history.replaceState(null, '', url) }
  try {
    const c = await caches.open('quid-open')
    const r = await c.match('target')
    if (r) {
      await c.delete('target')
      const saved = await r.json()
      if (!open && Date.now() - saved.at < 120000) open = saved.open
    }
  } catch {}
  if (!open) return
  await guard(async () => {
    if ($sheet.open) $sheet.close()
    const id = open.match(/^tx:([0-9a-f-]{36})$/)?.[1]
    if (id && !state.inbox.some(t => t.id === id)) {
      const t = await api.getTx(id)
      if (!t) return toast('Questa spesa non c’è più')
      state.tx.set(id, t)
      return openTx(t, 'edit')
    }
    if (!id && open !== 'inbox') return
    state.view = 'inbox'
    await render()
    document.querySelector(`.card[data-id="${id}"]`)?.scrollIntoView({ block: 'center' })
  })
}

// la guida sta in una finestra sua: così il token appena creato, che si vede una volta sola, non si perde
function openGuide () {
  const d = document.createElement('dialog')
  d.className = 'guide'
  d.setAttribute('aria-label', 'Guida Apple Pay')
  d.innerHTML = `<div class="sheet-head"><button type="button" class="link" data-share>Copia il link</button><button type="button" data-close>Chiudi</button></div>
    <iframe src="${GUIDE_URL}?v=${esc(VERSION)}" title="Guida Apple Pay"></iframe>`
  d.querySelector('[data-close]').addEventListener('click', () => d.close())
  d.querySelector('[data-share]').addEventListener('click', async (e) => {
    const b = e.currentTarget
    await navigator.clipboard.writeText(new URL(GUIDE_URL, location.href).href.split('?')[0])
    b.textContent = 'Link copiato'
  })
  d.addEventListener('close', () => d.remove())
  document.body.append(d)
  d.showModal()
}

function openNewToken () {
  const s = openSheet(`<form>
    ${head('Collega un iPhone')}
    <label for="label">Nome del dispositivo</label>
    <input id="label" name="label" maxlength="40" value="iPhone" required>
    <p class="muted hint after">La guida spiega ogni passo, in italiano e in inglese.</p>
    <div class="actions"><button type="button" data-act="guide">Apri la guida</button></div>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">Genera token</button></div>
  </form>`, async (fd) => {
    const token = await api.createToken(fd.get('label').trim())
    const field = (label, value) => `<label>${label}</label><div class="mono">${esc(value)}</div>
      <div class="actions"><button type="button" data-copy="${esc(value)}">Copia</button></div>`
    $sheet.innerHTML = `${head('Token creato')}
      <p><strong>Copialo adesso: non verrà più mostrato.</strong> Nel database resta solo una sua impronta cifrata.</p>
      ${field('Token', token)}
      <div class="actions"><button type="button" data-act="guide">Apri la guida passo per passo</button></div>
      <p class="muted hint after">Gli altri valori da copiare sono nella guida. Si apre qui sopra: chiudendola ritrovi il token.</p>
      <div class="sheet-foot"><button class="primary" type="button" data-close>Fatto</button></div>`
    $sheet.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { s.close(); refresh() }))
    $sheet.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
      await navigator.clipboard.writeText(b.dataset.copy)
      toast('Copiato')
    }))
  })
}

// ---------------------------------------------------------------- modalità riservata

function openVault () {
  const s = openSheet(`<form>
    ${head('Modalità riservata')}
    <p>Oggi ogni spesa porta con sé il codice del tuo account. Con questa modalità passa in un archivio con un codice casuale, che si apre solo con la tua chiave.</p>
    <ul class="plain">
      <li><strong>Chi guarda il database</strong> vede le spese, ma non di chi sono.</li>
      <li><strong>Non è anonimato completo.</strong> Se gli utenti sono pochi si può intuire, e una nota con un nome ti identifica.</li>
      <li><strong>Se perdi il codice di recupero</strong> e tutti i dispositivi collegati, le spese sono perse. Nessuno può recuperarle.</li>
      <li><strong>Tutto funziona come prima:</strong> Apple Pay, notifiche e ricorrenti. Puoi disattivarla quando vuoi.</li>
    </ul>
    <div class="sheet-foot"><button class="primary" type="submit">Crea il codice</button></div>
  </form>`, () => { s.close(); vaultCode(refresh) })
}

// crea la chiave, la fa salvare e attiva la modalità. Poi prosegue con next()
function vaultCode (next) {
  const key = newKey()
  openSheet(`<form>
    ${head('Codice di recupero')}
    <p><strong>Salvalo adesso</strong>, per esempio nell’app Password. Serve per aprire le spese su un altro dispositivo o quando esci e rientri.</p>
    <div class="mono key">${showKey(key)}</div>
    <div class="actions"><button type="button" data-copy>Copia</button></div>
    <label for="check">Per conferma, scrivi gli ultimi 4 caratteri</label>
    <input id="check" name="check" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">L’ho salvato, attiva</button></div>
  </form>`, async (fd) => {
    if (readKey(fd.get('check')) !== key.slice(-4)) throw new Error('Non corrispondono: controlla il codice che hai salvato.')
    const before = getKey()
    setKey(key)   // prima di chiamare il server: se la risposta si perde, la chiave è già al sicuro qui
    try { await api.vaultEnable() } catch (e) {
      // attivata o no? Solo se il server dice di no si torna indietro
      const now = await api.vaultStatus().catch(() => '')
      if (now === 'off') setKey(before)
      if (now !== 'ok') throw e
    }
    navigator.storage?.persist?.().catch(() => {})
    $sheet.close()
    toast('Modalità riservata attiva')
    await next()
  })
  copyKey(key)
}

const copyKey = (key) => $sheet.querySelector('[data-copy]').addEventListener('click', (e) => guard(async () => {
  const b = e.currentTarget
  await navigator.clipboard.writeText(showKey(key))
  b.textContent = 'Copiato'
}))

function showVaultCode () {
  const key = getKey()
  openSheet(`${head('Codice di recupero')}
    <p>Chi ha questo codice e il tuo account può aprire le tue spese. Non mandarlo a nessuno.</p>
    <div class="mono key">${showKey(key)}</div>
    <div class="actions"><button type="button" data-copy>Copia</button></div>`)
  copyKey(key)
}

// ---------------------------------------------------------------- elimina account

function openDeleteAccount () {
  const s = openSheet(`<form>
    ${head('Elimina account')}
    <p>Vengono eliminati per sempre <strong>tutti i tuoi dati</strong>: spese, entrate, ricorrenti, categorie, budget, carte, collegamenti Apple Pay e l’accesso con la tua email.</p>
    <p><strong>Non si può annullare</strong> e nessuno può recuperarli. Se vuoi tenerne una copia, esportala prima.</p>
    <div class="actions"><button type="button" data-export>Esporta tutto in CSV</button></div>
    <label for="word">Per confermare scrivi ELIMINA</label>
    <input id="word" name="word" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button type="button" data-cancel>Annulla</button><button class="primary" type="submit">Elimina tutto</button></div>
  </form>`, async (fd) => {
    if (fd.get('word').trim().toUpperCase() !== 'ELIMINA') throw new Error('Scrivi ELIMINA per confermare.')
    await api.deleteAccount()
    await forgetDevice()
    s.close()
    renderDeleted()
  })
  s.querySelector('[data-cancel]').addEventListener('click', () => s.close())
  s.querySelector('[data-export]').addEventListener('click', () => guard(exportCsv))
}

// l'account non c'è più: toglie da questo dispositivo accesso, chiave e notifiche. Nessun errore deve fermarlo
async function forgetDevice () {
  state.cats = []; state.inbox = []; state.allTx = null; state.tx.clear()
  setKey('')
  if (isDemo) return
  try { await (await (await swReg())?.pushManager?.getSubscription())?.unsubscribe() } catch {}
  try { await sb.auth.signOut({ scope: 'local' }) } catch {}
  for (const k of ['quid-auth', OTP_KEY]) localStorage.removeItem(k)
}

function renderDeleted () {
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612162247" alt="">Quid</h1>
    <h2>Account eliminato</h2>
    <p>I tuoi dati non sono più in Quid.</p>
    <p class="muted">Se avevi collegato Apple Pay, elimina anche il comando rapido e l’automazione nell’app Comandi Rapidi: non registrano più nulla, ma continuerebbero a partire a ogni pagamento.</p>`
  window.scrollTo(0, 0)
}

async function exportCsv () {
  const all = await api.all()
  const cell = (v) => {
    let s = String(v ?? '')
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s   // evita formule eseguite da Excel/Numbers
    return '"' + s.replace(/"/g, '""') + '"'
  }
  const rows = [['data', 'tipo', 'importo', 'descrizione', 'categoria', 'metodo', 'fonte', 'stato', 'carta', 'nota', 'esercente', 'valuta', 'importo originale', 'valuta originale']]
    .concat(all.map(t => [t.occurred_on, t.kind === 'income' ? 'entrata' : 'spesa', String(t.amount).replace('.', ','), t.merchant,
      t.kind === 'income' ? '' : catName(t.category_id), methodName(t.method_id),
      SOURCE[t.source], t.status === 'pending' ? 'da confermare' : 'confermata', t.card, t.note, t.kind === 'income' ? '' : payee(t),
      state.currency, t.orig_currency ? String(t.orig_amount).replace('.', ',') : '', t.orig_currency || '']))
  const blob = new Blob(['﻿' + rows.map(r => r.map(cell).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `quid-${todayIso()}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

// ---------------------------------------------------------------- azioni

const ACTIONS = {
  add: () => openTx(null, 'new'),
  edit: (id) => openTx(state.tx.get(id), 'edit'),
  'edit-pending': (id) => openTx(state.tx.get(id), 'confirm'),
  prev: () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); state.selecting = false; state.selected.clear(); render() },
  next: () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); state.selecting = false; state.selected.clear(); render() },
  'sel-start': () => { state.selecting = true; state.selected.clear(); render() },
  'sel-cancel': () => { state.selecting = false; state.selected.clear(); render() },
  'sel-all': () => {
    const all = state.monthIds.length && state.monthIds.every(id => state.selected.has(id))
    state.selected = all ? new Set() : new Set(state.monthIds)
    document.querySelectorAll('[data-sel]').forEach(c => { c.checked = state.selected.has(c.dataset.sel) })
    updateSelBar()
  },
  'sel-delete': async () => {
    const ids = [...state.selected]
    if (!ids.length) return
    const tot = ids.reduce((s, id) => s + Number(state.tx.get(id)?.amount || 0), 0)
    if (!confirm(`Eliminare ${ids.length} ${ids.length === 1 ? 'spesa' : 'spese'} per ${money(tot)}? Non si può annullare.`)) return
    await deleteIds(ids)
    toast(`${ids.length} ${ids.length === 1 ? 'spesa eliminata' : 'spese eliminate'}`)
    refresh()
  },
  'sel-month': async () => {
    const ids = [...state.monthIds]
    if (!ids.length) return
    const label = state.month.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })
    if (!confirm(`Svuotare ${label}? Verranno eliminati tutti i ${ids.length} movimenti confermati del mese (spese ed entrate).`)) return
    if (!confirm(`Ultima conferma: eliminare definitivamente i ${ids.length} movimenti di ${label}? Non si può annullare. Le ricorrenti in attesa di conferma restano.`)) return
    await deleteIds(ids)
    toast(`${label}: ${ids.length} movimenti eliminati`)
    refresh()
  },
  confirm: async (id) => { await api.confirmTx(id); toast('Confermata'); refresh() },
  skip: async (id) => {
    if (!confirm('Saltare questa scadenza? La ricorrenza continua dalla prossima.')) return
    await api.deleteTx(id); toast('Scadenza saltata'); refresh()
  },
  'stop-rec': async (id) => {
    if (!confirm('Eliminare la ricorrenza? Non arriveranno più richieste.')) return
    await api.deleteRecurring(id); toast('Ricorrenza eliminata'); refresh()
  },
  'confirm-review': async (id, btn) => {
    const card = btn.closest('.card')
    const cat = card.querySelector('select').value || null
    const remember = card.querySelector('[name="remember"]')?.checked ?? false
    await api.setCategory(id, cat, remember)
    if (state.tx.get(id)?.to_verify) await api.verifyTx(id)
    toast('Confermata')
    refresh()
  },
  merchants: () => { state.view = 'esercenti'; render(); window.scrollTo(0, 0) },
  merchant: (key) => showMerchant(key),
  'merchant-back': () => { state.view = state.back; render(); window.scrollTo(0, 0) },
  'new-merchant': async () => openMerchant(null, state.view === 'esercente' ? (await loadAll()).findLast(t => merchantKey(t.merchant) === state.merchantKey)?.merchant : ''),
  'edit-merchant': (id) => openMerchant(state.merchants.find(m => m.id === id)),
  'join-merchant': () => openJoin(),
  'push-on': () => enablePush(),
  'push-off': () => disablePush(),
  'push-test': async () => { await api.testPush(); toast('Inviata: arriva tra qualche secondo') },
  verify: async (id) => { await api.verifyTx(id); toast('Verificata'); refresh() },
  'new-watch': () => openWatch(),
  unwatch: async (id) => {
    const w = state.watch.find(x => x.id === id)
    if (!confirm(`Smettere di controllare sempre “${w?.label}”? Le spese già in “Da verificare” restano lì.`)) return
    await api.removeWatch(id); toast('Rimosso'); refresh()
  },
  'edit-rec': (id) => openRec(state.rec.find(r => r.id === id)),
  'new-rec': () => openRec(null),
  'edit-cat': (id) => openCat(state.cats.find(c => c.id === id)),
  'new-cat': () => openCat(null),
  'edit-method': (id) => openMethod(state.methods.find(m => m.id === id)),
  'new-method': () => openMethod(null),
  'new-token': () => openNewToken(),
  guide: () => openGuide(),
  revoke: async (id) => {
    if (!confirm('Revocare questo token? Il Comando Rapido di quel dispositivo smetterà di funzionare.')) return
    await api.revokeToken(id); toast('Token revocato'); render()
  },
  export: () => exportCsv(),
  'delete-account': () => openDeleteAccount(),
  'vault-on': () => openVault(),
  'vault-code': () => showVaultCode(),
  'vault-off': async () => {
    if (!confirm('Disattivare la modalità riservata? Le spese tornano collegate al tuo account e il codice di recupero non servirà più.')) return
    await api.vaultDisable()
    setKey('')
    toast('Modalità riservata disattivata')
    await refresh()
  },
  logout: async () => {
    const vault = state.vault === 'ok'
    if (vault && !confirm('Per rientrare ti servirà il codice di recupero. Se non l’hai salvato, tocca Annulla e copialo da Impostazioni → Modalità riservata. Uscire adesso?')) return
    await disablePush(true)
    await sb?.auth.signOut()
    if (vault) setKey('')
    location.reload()
  }
}

$sheet.addEventListener('click', (e) => { if (e.target.closest('[data-act="guide"]')) openGuide() })

$app.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]')
  if (nav) { state.view = nav.dataset.nav; render(); window.scrollTo(0, 0); return }
  const btn = e.target.closest('[data-act]')
  if (!btn || !ACTIONS[btn.dataset.act]) return
  guard(() => ACTIONS[btn.dataset.act](btn.dataset.id, btn))
})

$app.addEventListener('input', (e) => {
  if (e.target.id === 'mq') {
    const q = fold(e.target.value.trim())
    document.querySelectorAll('.tx.merchant').forEach(b => { b.hidden = !fold(b.querySelector('.grow').firstChild.textContent).includes(q) })
    return
  }
  if (e.target.id !== 'q') return
  state.query = e.target.value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => guard(runSearch), 200)
})

async function changeCurrency (select) {
  const from = state.currency; const to = select.value
  select.disabled = true
  try {
    const rate = await getRate(from, to)
    if (!confirm(`Passare da ${from} a ${to}? Movimenti, budget e ricorrenti vengono convertiti con il cambio di oggi: 1 ${from} = ${fmtRate(rate)} ${to}. La cifra originale di ogni movimento resta salvata.`)) return
    await api.setCurrency(to, rate)
    toast(`Valuta predefinita: ${to}`)
    await refresh()
  } finally { select.disabled = false; select.value = state.currency }
}

$app.addEventListener('change', (e) => {
  if (e.target.id === 'base-currency') { guard(() => changeCurrency(e.target)); return }
  const f = e.target.dataset?.mf
  if (f) { state.mf[f] = e.target.value; render(); return }
  const id = e.target.dataset?.sel
  if (!id) return
  if (e.target.checked) state.selected.add(id); else state.selected.delete(id)
  updateSelBar()
})

// quando torni sull'app (es. dopo un pagamento) aggiorna i dati
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  checkUpdate()
  // non ricaricare mentre si sta scrivendo un importo in Conferme
  if (api && state.cats.length && !$sheet.open) refresh().then(openTarget)
})
checkUpdate()

// pulsante della mail aperto in una scheda dove Quid c'è già, oppure accesso fatto in un'altra scheda
window.addEventListener('hashchange', () => { if (sb && hasMailLink()) guard(authGate) })
window.addEventListener('storage', (e) => { if (e.key === 'quid-auth' && e.newValue && document.getElementById('login')) guard(authGate) })

boot()
