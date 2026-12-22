import { SUPABASE_URL, SUPABASE_KEY } from './config.js?v=202612221244'
import { createApi } from './api.js?v=202612221244'
import { createDemoApi } from './demo.js?v=202612221244'
import { ico, sprite } from './icone.js?v=202612221244'
import { CAT_ICONS, CAT_PICK, HUES, CAT_HUES, KINDS, normMerchant, loadImage, readLogo } from './categorie.js?v=202612221244'
import { CHARTS, chosen, choose, carousel, mount, cards, mountCards } from './grafici.js?v=202612221244'

// guida con disegni (IT/EN): pagina pubblica, che l'app apre sopra la schermata corrente
const GUIDE_URL = 'guida/'
const $app = document.getElementById('app')
const $sheet = document.getElementById('sheet')
document.body.insertAdjacentHTML('beforeend', sprite())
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
const state = { profile: {}, common: [], vault: 'off', view: 'mese', month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), cats: [], inbox: [], tx: new Map(), rec: [], methods: [], watch: [], currency: 'EUR', merchants: [], prefs: [], admin: false, merchantKey: '', mf: { period: 'all', cat: '', card: '' }, back: 'mese', from: {}, email: '', query: '', allTx: null, selecting: false, selected: new Set(), monthIds: [] }

// ---------------------------------------------------------------- utilità

const formats = {}
const money = (n, cur = state.currency) => (formats[cur] ||= new Intl.NumberFormat('it-IT', { style: 'currency', currency: cur, useGrouping: 'always' })).format(Number(n) || 0)
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'AED', 'ALL', 'AUD', 'BRL', 'CAD', 'CNY', 'CZK', 'DKK', 'EGP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KRW', 'MAD', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'RSD', 'SEK', 'SGD', 'THB', 'TND', 'TRY', 'VND', 'ZAR']
const curNames = new Intl.DisplayNames('it', { type: 'currency' })
const symbol = (c) => (0).toLocaleString('it-IT', { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0, minimumFractionDigits: 0 }).replace(/[\d\s.,]/g, '') || c
const curLabel = (c) => symbol(c) === c ? c : `${symbol(c)} ${c}`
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
const catOf = (id) => state.cats.find(c => c.id === id) || null
// la scelta dell'utente, poi l'elenco comune, poi quelle di sempre
const commonOf = (c) => state.common.find(x => x.base === c?.base)
const catIcon = (c) => !c ? 'circle-alert' : [c.icon, commonOf(c)?.icon].find(i => i && Object.hasOwn(CAT_PICK, i)) || CAT_ICONS[c.base] || CAT_ICONS[c.name] || 'tag'
const catColor = (c) => c?.color || commonOf(c)?.color || CAT_HUES[c?.base] || CAT_HUES[c?.name] || 'grigio'
const colourful = () => state.profile.cat_style === 'colori'
// colore di una categoria nei grafici: vuoto = scala di blu
const hue = (id) => colourful() ? catColor(catOf(id)) : ''
const catCls = (c) => c && colourful() ? `kc h-${catColor(c)}` : ''
// foto, oppure iniziali del nome (o della mail)
const initials = (p = state.profile) => ((p.name || '').trim().split(/\s+/).filter(Boolean).map(w => [...w][0]).filter((_, i, a) => !i || i === a.length - 1).join('') || state.email[0] || 'Q').toUpperCase()
const face = (p = state.profile) => p.avatar ? `<img class="face" src="${esc(p.avatar)}" alt="">` : `<span class="disc face a-${esc(p.initials || 'blu')}" aria-hidden="true">${esc(initials(p))}</span>`
const catTag = (c, warn = false) => `<span class="tag ${warn ? 'warn' : catCls(c)}">${ico(warn ? 'circle-alert' : catIcon(c), 'xs')}<span>${esc(c?.name || 'Da categorizzare')}</span>${warn ? '<span class="vh">, da controllare</span>' : ''}</span>`
const methodIcon = (m) => ({ cash: 'coins', account: 'landmark' })[m?.type] || 'credit-card'
const activeCats = () => state.cats.filter(c => !c.archived)
const activeMethods = () => state.methods.filter(m => !m.archived)
const methodName = (id) => state.methods.find(m => m.id === id)?.name || ''
// colore scelto dall'utente per ogni metodo; senza scelta è il verde del disegno
const METHOD_COLORS = { verde: 'Verde', turchese: 'Turchese', azzurro: 'Azzurro', blu: 'Blu', viola: 'Viola', rosa: 'Rosa', arancio: 'Arancio', grigio: 'Grigio' }
const methodColor = (m) => m && Object.hasOwn(METHOD_COLORS, m.color || '') ? m.color : 'verde'
// il metodo di una spesa: quello collegato, oppure quello con il nome contenuto nella carta (come match_method in SQL)
const methodOf = (t) => {
  if (t.kind === 'income') return null
  const own = state.methods.find(m => m.id === t.method_id)
  if (own || !t.card) return own || null
  const card = normMerchant(t.card)
  return activeMethods().filter(m => normMerchant(m.name) && card.includes(normMerchant(m.name))).sort((a, b) => b.name.length - a.name.length)[0] || null
}
const payName = (t) => methodOf(t)?.name || t.card || SOURCE[t.source]
// "carta + nome" nel colore del metodo; se il metodo non c'è resta grigio
const payTag = (t) => {
  const m = methodOf(t)
  if (m) return `<span class="pay m-${methodColor(m)}">${ico(methodIcon(m), 'xs')}<span>${esc(m.name)}</span></span>`
  if (t.card || t.source === 'applepay') return `<span class="pay">${ico('credit-card', 'xs')}<span>${esc(t.card || 'Apple Pay')}</span></span>`
  return ''
}
const FREQ = { weekly: 'Ogni settimana', monthly: 'Ogni mese', yearly: 'Ogni anno' }
// "il 5 di ogni mese" / "ogni lunedì" / "ogni anno il 5 dicembre", a partire dalla data di pagamento
function payDay (r) {
  const d = parseDate(r.start_date)
  if (r.frequency === 'weekly') return 'ogni ' + d.toLocaleDateString('it-IT', { weekday: 'long' })
  if (r.frequency === 'yearly') return 'ogni anno il ' + d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })
  const n = d.getDate()
  return `${[1, 8, 11].includes(n) ? "l'" : 'il '}${n} di ogni mese`
}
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
// logo della scheda, altrimenti l'icona della categoria, altrimenti l'iniziale
const icon = (m, cls = '', fallback = '') => m?.logo
  ? `<img class="logo-box ${cls}" src="${esc(m.logo)}" alt="">`
  : `<span class="disc ${cls}" aria-hidden="true">${fallback ? ico(fallback) : m ? esc(m.name.trim()[0].toUpperCase()) : ico('store')}</span>`
// scelta a pillola con icona: il select è quello del telefono
const pick = (attrs, options, icon = '', cls = '') => `<div class="pick ${cls}">${icon ? ico(icon) : ''}<select ${attrs}>${options}</select>${ico('chevron-down', 's')}</div>`
const catPick = (selected, attrs) => {
  const list = state.cats.filter(c => !c.archived || c.id === selected)
  return pick(attrs, `<option value="" data-ico="circle-alert">Da categorizzare</option>${list.map(c => `<option value="${c.id}" data-ico="${catIcon(c)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}`, catIcon(catOf(selected)), 'cat')
}
document.addEventListener('change', (e) => {
  const name = e.target.selectedOptions?.[0]?.dataset.ico
  if (name) e.target.closest('.pick, .cover')?.querySelector('use')?.setAttribute('href', '#i-' + name)
  if (e.target.name === 'method') { const f = e.target.closest('.pay-with'); if (f) f.className = f.className.replace(/m-\w+/, 'm-' + e.target.selectedOptions[0].dataset.color); f?.querySelector('.pay-name')?.replaceChildren(e.target.selectedOptions[0].textContent) }
  if (e.target.name === 'currency') e.target.closest('.pick').querySelector('span').textContent = curLabel(e.target.value)
  if (e.target.matches('.nice input')) e.target.nextElementSibling.textContent = niceDate(e.target.value)
})
// tutto il riquadro di un campo è toccabile, non solo il testo
document.addEventListener('click', (e) => {
  if (!e.target.matches('.f, .f > .grow, .f > label, .f .grow > label')) return
  const el = e.target.closest('.f').querySelector('input:not([type=checkbox]):not([type=radio]), textarea, select')
  if (!el || el.disabled) return
  el.focus()
  if (el.matches('select, [type=date]')) try { el.showPicker() } catch { /* il telefono apre la scelta solo toccando il campo */ }
})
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
function toast (msg, icon = 'check') {
  document.querySelector('.toast')?.remove()
  const el = document.createElement('div')
  el.className = 'toast'
  el.setAttribute('role', 'status')
  el.innerHTML = `${ico(icon)}<span>${esc(msg)}</span>`
  // dentro una pagina aperta sopra le altre, altrimenti resterebbe nascosto dietro
  ;($sheet.open ? $sheet : document.body).append(el)
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.remove(), 3000)
}

// domanda dal basso, al posto della finestra del telefono: il testo fino al ? è il titolo.
// Senza "yes" è solo una spiegazione, con un pulsante per chiuderla
function ask (text, yes, danger = true) {
  const at = text.search(/[?:]/) + 1
  const el = document.createElement('dialog')
  el.className = 'ask'
  el.innerHTML = `<div class="ask-in"><button class="round x" value="" aria-label="Chiudi">${ico('x')}</button>
    <h2>${esc(text.slice(0, at).replace(/:$/, ''))}</h2>${text.slice(at).trim() ? `<p>${esc(text.slice(at).trim())}</p>` : ''}
    ${yes ? `<button class="${danger ? 'delete' : 'primary'}" value="si">${esc(yes)}</button><button value="">Annulla</button>` : '<button value="">Ho capito</button>'}</div>`
  document.body.append(el)
  el.showModal()
  return new Promise(resolve => {
    el.addEventListener('close', () => { resolve(el.returnValue === 'si'); el.remove() })
    el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b || e.target === el) el.close(b?.value || '') })
  })
}

async function guard (fn) {
  try { return await fn() } catch (e) { console.error(e); toast(e.message || 'Errore', 'circle-alert') }
}

// ---------------------------------------------------------------- avvio e accesso

async function boot () {
  if (isDemo) {
    api = createDemoApi(getKey)
    state.email = 'demo'
    return main()
  }
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    gate(`<h1>Quid</h1><p class="muted">Configurazione mancante: aggiungi URL e chiave di Supabase in config.js.</p>
      <p><a href="?demo">Apri la demo</a></p>`)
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
  gate(phone && code ? `
    <h1>Il codice è pronto</h1>
    <p class="muted">Questa pagina si è aperta in Safari. Se usi Quid dalla schermata Home, copia il codice e incollalo lì.</p>
    <div class="otp still" role="img" aria-label="Codice ${esc(code.split('').join(' '))}">${cells(code)}</div>
    <button class="link" type="button" id="enter">Accedi qui in Safari</button>
    <div class="gate-foot"><button class="primary" type="button" id="copy-code">Copia il codice</button></div>`
    : `
    <h1>Accedere su questo dispositivo?</h1>
    <p class="muted">Continua solo se hai chiesto tu il codice.</p>
    <div class="gate-foot"><button class="primary" type="button" id="enter">Accedi</button></div>`, { icon: 'smartphone' })
  $app.querySelector('#enter').addEventListener('click', (e) => { e.target.disabled = true; guard(enter) })
  $app.querySelector('#copy-code')?.addEventListener('click', () => guard(async () => {
    await navigator.clipboard.writeText(code)
    toast('Codice copiato: ora apri Quid dalla Home')
  }))
}

// caselle del codice: sopra c'è un solo campo vero, invisibile, così funzionano incolla e suggerimento della tastiera
const cells = (v = '', on = -1) => Array.from({ length: Math.max(6, v.length) }, (_, i) => `<i${i === on ? ' class="on"' : ''}>${esc(v[i] || '')}</i>`).join('')
const codeField = (id, label, extra = '') => `<div class="otp"><div class="cells" aria-hidden="true">${cells()}</div><input id="${id}" name="code" aria-label="${label}" inputmode="numeric" autocomplete="one-time-code" ${extra}></div>`
function wireCode (max) {
  const input = $app.querySelector('.otp input')
  const box = $app.querySelector('.otp .cells')
  const draw = () => { box.innerHTML = cells(input.value, document.activeElement === input ? Math.min(input.value.length, Math.max(6, input.value.length) - 1) : -1) }
  const end = () => { if (input.selectionStart === input.selectionEnd) input.setSelectionRange(input.value.length, input.value.length) }
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, max); gateErr(''); draw() })
  input.addEventListener('focus', () => { end(); draw() })
  input.addEventListener('click', end)
  input.addEventListener('blur', draw)
  return { input, set: (v) => { input.value = v; draw() }, focus: () => { input.focus(); draw() } }
}
// errore sotto al campo, con il bordo del campo in rosso
function gateErr (msg) {
  const err = $app.querySelector('.err')
  err.innerHTML = msg ? `${ico('circle-alert')}<span>${esc(msg)}</span>` : ''
  err.hidden = !msg
  $app.querySelector('.otp, .f')?.classList.toggle('bad', !!msg)
}
const ERR = '<div class="err" role="alert" hidden></div>'
const offline = (e) => e?.name === 'AuthRetryableFetchError'
const OFFLINE = 'Il server non risponde: controlla la connessione e riprova.'
async function pasted () {
  try { return await navigator.clipboard.readText() } catch { gateErr('Non riesco a leggere gli appunti: tieni premuto sul campo e scegli Incolla.'); return null }
}
const canPaste = () => !!navigator.clipboard?.readText

function renderLogin (msg = '', typed = '') {
  const asked = askedFor()
  if (asked) return renderCode(asked, msg)
  gate(`
    <form id="login" novalidate>
      <h1>Entra in Quid</h1>
      <p class="muted">Le tue spese in un posto solo. Si entra con l’email, senza password da ricordare.</p>
      <div class="f"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" placeholder="nome@esempio.it" value="${esc(typed)}"></div>
      ${ERR}
      <p class="muted hint">Per ora in Quid si entra solo su invito.</p>
      <div class="gate-foot"><button class="primary" type="submit">Inviami il codice</button></div>
    </form>`)
  if (msg) { gateErr(msg); $app.querySelector('.f').classList.remove('bad') }
  const input = $app.querySelector('#email')
  input.addEventListener('input', () => gateErr(''))
  $app.querySelector('#login').addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = e.target.querySelector('[type=submit]')
    const email = input.value.trim().toLowerCase()
    if (!email) return gateErr('Scrivi la tua email.')
    if (!input.validity.valid || !/@.+\.[^.]{2,}$/.test(email)) return gateErr('Controlla l’indirizzo: sembra incompleto.')
    btn.disabled = true
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    btn.disabled = false
    // non diciamo se l'email esiste: mostriamo comunque il campo codice
    if (offline(error)) return gateErr(OFFLINE)
    if (error && /rate|limit|seconds/i.test(error.message)) return gateErr('Troppi tentativi: riprova tra qualche minuto.')
    localStorage.setItem(OTP_KEY, JSON.stringify({ email, at: Date.now() }))
    renderCode(email).focus()
  })
}

function renderCode (email, msg = '') {
  gate(`
    <form id="code" novalidate>
      <h1>Controlla la mail</h1>
      <p class="muted">Se <strong>${esc(email)}</strong> è autorizzato, riceverai una mail. ${isIos() && inApp() ? 'Inserisci qui il codice che contiene.' : 'Tocca il pulsante nella mail se la apri su questo dispositivo, oppure inserisci qui il codice.'}</p>
      ${codeField('otp', 'Codice ricevuto via email')}
      ${ERR}
      ${canPaste() ? '<button type="button" id="paste-code">Incolla il codice</button>' : ''}
      <button type="button" class="link" data-restart>Chiedi un altro codice</button>
      <div class="gate-foot"><button class="primary" type="submit">Accedi</button></div>
    </form>`, { icon: 'mail', back: 'data-restart aria-label="Indietro"' })
  const code = wireCode(10)
  const form = $app.querySelector('#code')
  if (msg) gateErr(msg)
  $app.querySelectorAll('[data-restart]').forEach(b => b.addEventListener('click', () => {
    localStorage.removeItem(OTP_KEY)
    renderLogin('', email)
  }))
  $app.querySelector('#paste-code')?.addEventListener('click', async () => {
    const text = await pasted()
    if (text === null) return
    const value = text.replace(/\s/g, '')
    if (!/^\d{6,10}$/.test(value)) return gateErr('Negli appunti non c’è un codice: copialo dalla mail e riprova.')
    gateErr('')
    code.set(value)
    form.requestSubmit()
  })
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = form.querySelector('[type=submit]')
    if (btn.disabled) return
    if (code.input.value.length < 6) return gateErr('Il codice ha almeno 6 cifre.')
    btn.disabled = true
    const { error } = await sb.auth.verifyOtp({ email, token: code.input.value, type: 'email' })
    btn.disabled = false
    if (error) return gateErr(offline(error) ? OFFLINE : 'Codice sbagliato o scaduto. Riprova o chiedine un altro.')
    localStorage.removeItem(OTP_KEY)
    authGate()
  })
  return code
}

// codice dell'app di autenticazione, sia quando si attiva sia a ogni accesso
function wireMfa (factorId) {
  const code = wireCode(6)
  $app.querySelector('#mfa').addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = e.target.querySelector('[type=submit]')
    if (btn.disabled) return
    if (code.input.value.length < 6) return gateErr('Il codice ha 6 cifre.')
    btn.disabled = true
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: code.input.value })
    btn.disabled = false
    if (error) return gateErr(offline(error) ? OFFLINE : 'Codice sbagliato: scrivi quello che vedi adesso nell’app.')
    authGate()
  })
  return code
}

async function renderMfaEnroll () {
  // elimina eventuali configurazioni lasciate a metà
  const { data: list } = await sb.auth.mfa.listFactors()
  for (const f of (list?.all || []).filter(f => f.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id })
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Quid ' + new Date().toISOString().slice(0, 10) })
  if (error) return renderLogin(error.message)
  gate(`
    <form id="mfa" novalidate>
      <h1>Proteggi il tuo account</h1>
      <p class="muted">Inquadra il codice con un’app di autenticazione, per esempio Password di iPhone, oppure copia la chiave.</p>
      <img class="qr" alt="Codice QR per l’app di autenticazione">
      <button type="button" id="copy-key">Copia la chiave</button>
      <div class="mono" hidden>${esc(data.totp.secret)}</div>
      <p class="lead">Codice generato dall’app</p>
      ${codeField('totp', 'Codice a 6 cifre generato dall’app')}
      ${ERR}
      <div class="gate-foot"><button class="primary" type="submit">Attiva</button></div>
    </form>`, { icon: 'shield-check', small: true, back: LEAVE })
  $app.querySelector('.qr').src = data.totp.qr_code
  // la chiave si vede solo se la chiedi: serve anche a chi la deve scrivere a mano
  $app.querySelector('#copy-key').addEventListener('click', async (e) => {
    const b = e.currentTarget
    $app.querySelector('.mono').hidden = false
    try { await navigator.clipboard.writeText(data.totp.secret); b.textContent = 'Chiave copiata' } catch { toast('Copia la chiave a mano') }
  })
  wireMfa(data.id)
}

async function renderMfaVerify () {
  const { data } = await sb.auth.mfa.listFactors()
  const factor = data?.totp?.find(f => f.status === 'verified')
  if (!factor) return renderMfaEnroll()
  gate(`
    <form id="mfa" novalidate>
      <h1>Ancora un passaggio</h1>
      <p class="muted">Scrivi il codice a 6 cifre della tua app di autenticazione.</p>
      ${codeField('totp', 'Codice a 6 cifre dell’app di autenticazione')}
      ${ERR}
      <button type="button" class="link" data-act="logout">Usa un’altra email</button>
      <div class="gate-foot"><button class="primary" type="submit">Continua</button></div>
    </form>`, { icon: 'shield-check', back: LEAVE })
  wireMfa(factor.id).focus()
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
    const [cats, inbox, methods, watch, merchants, prefs, admin, currency, profile, common] = await Promise.all([api.categories(), api.inbox(), api.methods(), api.watch(), api.merchants(), api.merchantPrefs(), api.isAdmin(), api.currency(), api.profile(), api.commonCategories()])
    state.profile = profile
    state.common = common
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
  gate(`
    <form id="welcome">
      <h1>Come vuoi salvare le tue spese?</h1>
      <label class="option"><input type="radio" name="mode" value="vault" checked><span><strong>Modalità riservata</strong> (consigliata)<small>Nel database non c’è scritto di chi sono le spese. Ti diamo un codice di recupero da salvare: se lo perdi insieme a tutti i dispositivi collegati, le spese sono perse.</small></span></label>
      <label class="option"><input type="radio" name="mode" value="account"><span><strong>Collegate all’account</strong><small>Per rientrare bastano email e verifica in due passaggi. Chi gestisce il database può vedere di chi sono le spese.</small></span></label>
      <p class="muted hint after">In entrambi i casi gli altri utenti non vedono nulla. Puoi cambiare quando vuoi da Opzioni → Profilo.</p>
      <div class="gate-foot"><button class="primary" type="submit">Continua</button></div>
    </form>`, { icon: 'lock', small: true, back: LEAVE })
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
  gate(`
    <form id="unlock" novalidate>
      <h1>Apri le tue spese</h1>
      <p class="muted">Questo dispositivo è nuovo. Inserisci il codice di recupero, una volta sola.</p>
      <div class="f"><label for="key">Codice di recupero</label><textarea id="key" name="key" rows="2" placeholder="32 caratteri" autocomplete="off" autocapitalize="characters" spellcheck="false"></textarea></div>
      ${ERR}
      ${canPaste() ? '<button type="button" id="paste-key">Incolla il codice</button>' : ''}
      <p class="muted hint">Su un dispositivo già collegato lo trovi in Opzioni → Profilo → Modalità riservata. Senza il codice nessuno può aprire le tue spese, nemmeno l’admin.</p>
      <div class="gate-foot"><button class="primary" type="submit">Apri</button></div>
    </form>`, { icon: 'key-round', back: LEAVE })
  const form = $app.querySelector('#unlock')
  const field = $app.querySelector('#key')
  const fail = gateErr
  field.addEventListener('input', () => gateErr(''))
  $app.querySelector('#paste-key')?.addEventListener('click', async () => {
    const text = await pasted()
    if (text === null) return
    if (!validKey(readKey(text))) return fail('Negli appunti non c’è un codice di recupero: copialo e riprova.')
    field.value = text.trim()
    form.requestSubmit()
  })
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = form.querySelector('[type=submit]')
    if (btn.disabled) return
    const key = readKey(field.value)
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

const TABS = [['mese', 'Home', 'house'], ['report', 'Report', 'square-chart-gantt'], ['ricorrenti', 'Piano', 'files'], ['impostazioni', 'Opzioni', 'settings']]
const isTab = (k) => TABS.some(([t]) => t === k)

// colore dietro la barra di stato dell'iPhone: azzurro nella home, sfondo nelle altre pagine
function paint (home) {
  document.documentElement.classList.toggle('home', home)
  document.querySelector('meta[name="theme-color"]').content = home ? '#a6cbff' : '#f8faff'
}

// schermate fuori dall'app: accesso, primo avvio, codice di recupero
// in testata la ciambella della Home con al centro il logo o un'icona; small = testata bassa, per le pagine lunghe
function gate (html, { icon = '', back = '', small = false } = {}) {
  renderTurn++
  paint(true)
  $app.className = 'login'
  const mid = icon ? `<span class="gate-mid">${ico(icon)}</span>` : `<img class="gate-mid logo" src="icons/logo.svg?v=202612221244" alt="Quid">`
  $app.innerHTML = `<div class="gate"><div class="gate-top ${small ? 'small' : ''}">${back ? `<button type="button" class="round back" ${back}>${ico('chevron-left')}</button>` : ''}<div class="gate-ring">${small ? '' : ring()}${mid}</div></div><div class="gate-sheet">${html}</div></div>`
  scrollTo(0, 0)
}
const LEAVE = 'data-act="leave" aria-label="Esci e usa un’altra email"'
const STRIPES = '<defs><pattern id="righe" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(60)"><rect class="righe-base" width="7" height="7"/><path class="righe-line" d="M0 0V7"/></pattern></defs>'
// le stesse fette del disegno su Figma
function ring () {
  let a = -0.75
  return `<svg viewBox="0 0 160 160" aria-hidden="true">${STRIPES}${[34, 18, 16, 11, 8, 13].map((p, i) => { const w = p / 100 * 2 * Math.PI; const out = `<path class="c${i + 1}" d="${slicePath(a + 0.025, a + w - 0.025)}"/>`; a += w; return out }).join('')}</svg>`
}

const navBar = () => {
  const btn = ([k, l, i]) => `<button data-nav="${k}" ${state.view === k ? 'aria-current="page"' : ''}>${ico(i)}${l}</button>`
  return `<nav class="nav" aria-label="Menu">
    <div class="nav-bg" aria-hidden="true"><i></i><div><svg viewBox="0 0 116 46"><path d="M0 0H4C10.63 0 15.83 5.48 17.69 11.84C22.81 29.27 38.92 42 58 42C77.08 42 93.2 29.27 98.31 11.84C100.17 5.48 105.37 0 112 0H116V46H0Z"/></svg><b></b></div><i></i></div>
    <div class="nav-items">${TABS.slice(0, 2).map(btn).join('')}<span></span>${TABS.slice(2).map(btn).join('')}<button class="add" data-act="add" aria-label="Aggiungi" aria-expanded="false">${ico('plus')}</button></div>
  </nav>`
}

// la pagina nuova si prepara a parte e si mostra quando è pronta: niente schermo vuoto mentre carica
let renderTurn = 0
async function render () {
  const turn = ++renderTurn
  const view = state.view
  const v = document.createElement('div')
  v.id = 'view'
  await guard(() => VIEWS[view](v))
  if (turn !== renderTurn) return
  const home = view === 'mese'
  const picking = home && state.selecting
  paint(home)
  $app.className = [home ? 'home' : '', isTab(view) ? 'nav-on' : ''].join(' ')
  $app.innerHTML = `${api.demo ? '<div class="demo">Modalità demo: dati finti, nulla viene salvato.</div>' : ''}
    ${picking ? '<div class="selbar"><button class="danger" data-act="sel-delete" disabled>Seleziona le spese</button></div>' : isTab(view) ? navBar() : ''}`
  $app.querySelector('.demo') ? $app.querySelector('.demo').after(v) : $app.prepend(v)
  v.querySelectorAll('.bar i').forEach(i => { i.style.width = i.dataset.pct + '%' })
  if (home) guard(() => mount(v))
  if (view === 'report' || view === 'categoria') guard(() => mountCards(v.querySelector('#charts')))
  if (home && state.query) guard(runSearch)
  if (view === 'notifiche') guard(renderPushBox)
  if (view === 'impostazioni' && state.admin) guard(drawAdminPush)
  updateSelBar()
}

// menu del +: Spesa o Entrata
function toggleAdd (open = !document.querySelector('.add-menu')) {
  document.querySelectorAll('.add-menu, .veil').forEach(x => x.remove())
  const b = document.querySelector('.nav .add')
  b?.setAttribute('aria-expanded', String(open))
  if (!open) return
  $app.insertAdjacentHTML('beforeend', `<div class="veil" data-act="add-close"></div>
    <div class="add-menu" role="menu">
      <button class="row-btn" role="menuitem" data-act="new-tx" data-id="expense"><span class="disc out">${ico('arrow-up-right')}</span><span class="grow">Spesa<small>Qualcosa che hai pagato</small></span></button>
      <button class="row-btn" role="menuitem" data-act="new-tx" data-id="income"><span class="disc ok">${ico('arrow-down-left')}</span><span class="grow">Entrata<small>Stipendio, rimborso, regalo</small></span></button>
    </div>`)
  $app.querySelector('.add-menu button').focus({ preventScroll: true, focusVisible: false })
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.querySelector('.add-menu')) { toggleAdd(false); document.querySelector('.nav .add')?.focus() } })

const pageTop = (title, back = '', extra = '') => `<div class="top">${back}<h1>${esc(title)}</h1>${extra}</div>`
const backTo = (view) => `<button class="round back" data-nav="${view}" aria-label="Indietro">${ico('chevron-left')}</button>`
const chev = () => ico('chevron-right', 's')
// riga di un elenco: icona, titolo, testo sotto, valore a destra
const row = (attrs, icon, title, sub = '', val = '', cls = '') => `<button class="row-btn ${cls}" ${attrs}><span class="disc ${cls}">${ico(icon)}</span><span class="grow">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${val !== '' ? `<span class="val">${esc(val)}</span>` : ''}${chev()}</button>`
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
const monthName = (d, opt = { month: 'long' }) => d.toLocaleDateString('it-IT', opt)

// tutti i numeri di un mese: li usano Home e Report
async function monthData () {
  const y = state.month.getFullYear(); const m = state.month.getMonth()
  const from = iso(new Date(y, m, 1)); const to = iso(new Date(y, m + 1, 0))
  // carica anche i 6 mesi prima: confronto con il mese scorso, colonne e media dei risparmi
  const range = await api.month(iso(new Date(y, m - 6, 1)), to)
  range.forEach(t => state.tx.set(t.id, t))
  const isInc = (t) => t.kind === 'income'
  const sum = (list) => list.reduce((s, t) => s + Number(t.amount), 0)
  const monthAll = range.filter(t => t.occurred_on >= from)
  const tx = monthAll.filter(t => !isInc(t))
  const income = sum(monthAll.filter(isInc))
  const months = []
  for (let k = 6; k >= 0; k--) {
    const d = new Date(y, m - k, 1)
    const a = iso(d); const b = iso(new Date(y, m - k + 1, 0))
    const inMonth = range.filter(t => t.occurred_on >= a && t.occurred_on <= b)
    months.push({ d, spent: sum(inMonth.filter(t => !isInc(t))), income: sum(inMonth.filter(isInc)) })
  }
  // risparmio dei mesi precedenti (solo quelli con entrate registrate)
  const past = months.slice(0, 6).filter(x => x.income > 0).map(x => x.income - x.spent)
  // mese in corso: confronto con lo stesso periodo del mese prima (1..oggi), non con il mese intero
  const now = new Date()
  const isCurrent = y === now.getFullYear() && m === now.getMonth()
  const prevLast = isCurrent ? iso(new Date(y, m - 1, Math.min(now.getDate(), new Date(y, m, 0).getDate()))) : iso(new Date(y, m, 0))
  const prev = range.filter(t => !isInc(t) && t.occurred_on >= iso(new Date(y, m - 1, 1)) && t.occurred_on < from && t.occurred_on <= prevLast)
  const byCat = (list) => { const mp = new Map(); list.forEach(t => mp.set(t.category_id, (mp.get(t.category_id) || 0) + Number(t.amount))); return mp }
  const spent = byCat(tx); const prevSpent = byCat(prev)
  const rows = state.cats
    .filter(c => spent.get(c.id) || prevSpent.get(c.id) || (!c.archived && Number(c.budget)))
    .map(c => ({ id: c.id, c, name: c.name, spent: spent.get(c.id) || 0, prev: prevSpent.get(c.id) || 0, budget: Number(c.budget) || 0 }))
  if (spent.get(null) || prevSpent.get(null)) rows.push({ id: null, c: null, name: 'Da categorizzare', spent: spent.get(null) || 0, prev: prevSpent.get(null) || 0, budget: 0 })
  rows.sort((a, b) => b.spent - a.spent || b.prev - a.prev)
  // budget: quelli per categoria; se non ce ne sono, le entrate del mese (es. lo stipendio)
  const budgetTotal = activeCats().reduce((s, c) => s + (Number(c.budget) || 0), 0)
  return {
    range, monthAll, tx, income, months, rows, isCurrent,
    total: sum(tx), prevTotal: sum(prev),
    saving: past.length ? { avg: past.reduce((s, v) => s + v, 0) / past.length, n: past.length } : null,
    budget: budgetTotal ? { v: budgetTotal, label: 'Budget' } : income ? { v: income, label: 'Budget (entrate)' } : null,
    prevName: monthName(new Date(y, m - 1, 1))
  }
}

// le "i" del disegno: spiegano da dove arriva il numero
const WHY = {
  soldi: 'I tuoi soldi: entrate e spese del mese scelto in alto. In Dettagli trovi il report con risparmio, budget e categorie.',
  in: 'Entrate: tutto quello che hai aggiunto come entrata in questo mese, per esempio stipendio o rimborsi. Si aggiungono con + → Entrata.',
  out: 'Spese: tutte le spese del mese già registrate. Le ricorrenti da confermare si contano solo dopo la conferma.'
}
const why = (k) => `<button class="why" data-act="why" data-id="${k}" aria-label="Che cos’è?">${ico('info-o', 's')}</button>`
const monthPill = () => `<button class="month-pill" data-act="pick-month" aria-label="Cambia mese"><span class="cap">${esc(monthName(state.month, { month: 'long', year: 'numeric' }))}</span>${ico('chevron-down', 's')}</button>`

// ---- ciambella: le prime 5 categorie, il resto a righe
// fetta di anello con gli angoli arrotondati
function slicePath (a0, a1, R = 76, r = 52, c = 6) {
  c = Math.min(c, (R - r) / 2, (a1 - a0) * r / 2.4)
  const p = (rad, a) => `${(80 + rad * Math.sin(a)).toFixed(2)} ${(80 - rad * Math.cos(a)).toFixed(2)}`
  const o = Math.asin(c / (R - c)); const i = Math.asin(c / (r + c))
  const big = (x) => x > Math.PI ? 1 : 0
  return `M${p(R, a0 + o)}A${R} ${R} 0 ${big(a1 - a0 - 2 * o)} 1 ${p(R, a1 - o)}A${c} ${c} 0 0 1 ${p((R - c) * Math.cos(o), a1)}L${p((r + c) * Math.cos(i), a1)}A${c} ${c} 0 0 1 ${p(r, a1 - i)}A${r} ${r} 0 ${big(a1 - a0 - 2 * i)} 0 ${p(r, a0 + i)}A${c} ${c} 0 0 1 ${p((r + c) * Math.cos(i), a0)}L${p((R - c) * Math.cos(o), a0)}A${c} ${c} 0 0 1 ${p(R, a0 + o)}Z`
}
function donut (d) {
  const used = d.rows.filter(r => r.spent > 0)
  const top = used.slice(0, used.length === 6 ? 6 : 5).map((r, i) => ({ v: r.spent, icon: catIcon(r.c), name: r.name, k: i + 1, h: hue(r.id) && 'h-' + hue(r.id) }))
  if (used.length > 6) top.push({ v: used.slice(5).reduce((s, r) => s + r.spent, 0), icon: 'ellipsis', name: `Altre ${used.length - 5} categorie`, k: 6 })
  const total = d.total
  // sotto i 9 gradi una fetta non si vede: si allarga un po' e le altre si stringono in proporzione
  const min = 0.16
  const raw = top.map(s => Math.max(s.v / total * 2 * Math.PI, min))
  const scale = 2 * Math.PI / raw.reduce((a, b) => a + b, 0)
  let a = -0.9
  const gap = 0.05
  const paths = top.length === 1
    ? `<path class="c1 ${top[0].h || ''}" fill-rule="evenodd" d="M80 4A76 76 0 1 1 80 156A76 76 0 1 1 80 4ZM80 28A52 52 0 1 0 80 132A52 52 0 1 0 80 28Z"/>`
    : top.map((s, i) => { const w = raw[i] * scale; const out = `<path class="c${s.k} ${s.h || ''}" d="${slicePath(a + gap / 2, a + w - gap / 2)}"/>`; a += w; return out }).join('')
  // percentuali: a destra le prime, a sinistra le altre dal basso verso l'alto, come le fette
  const half = Math.ceil(top.length / 2)
  const pct = (v) => { const p = Math.round(v / total * 100); return p ? p + '%' : '<1%' }
  const leg = (list) => list.map(s => `<div><span class="dot c${s.k} ${s.h || ''}" role="img" aria-label="${esc(s.name)}">${ico(s.icon, 's')}</span>${pct(s.v)}</div>`).join('')
  const [int, dec] = money(total).split(',')
  const size = money(total).length
  return `<div class="donut">
    <div class="leg l">${leg(top.slice(half))}</div>
    <div class="donut-ring"><svg viewBox="0 0 160 160" aria-hidden="true">${STRIPES}${top.length ? paths : '<circle class="ring-empty" cx="80" cy="80" r="64"/>'}</svg>
      <div class="donut-mid"><span>Spese totali</span><strong class="${size > 12 ? 'xlong' : size > 10 ? 'long' : ''}">${dec ? `${esc(int)}<small>,${esc(dec.slice(0, 2))}</small>${esc(dec.slice(2))}` : esc(int)}</strong></div></div>
    <div class="leg r ${half <= 3 ? 'wide' : ''}">${leg(top.slice(0, half))}</div>
  </div>`
}

// colonne degli ultimi 6 mesi: toccandone una si va a quel mese
function barsHtml (six) {
  const max = Math.max(...six.map(x => x.spent), 1)
  return `<div class="bars">${six.map((x, i) => {
    const h = x.spent ? Math.max(x.spent / max * 88, 4) : 1
    return `<button class="${i === 5 ? 'on' : ''}" data-act="go-month" data-id="${iso(x.d)}" aria-label="${esc(monthName(x.d, { month: 'long', year: 'numeric' }))}: ${esc(money(x.spent))}"><span class="n">${i === 5 && x.spent ? Math.round(x.spent).toLocaleString('it-IT', { useGrouping: 'always' }) : ''}</span><svg viewBox="0 0 40 88" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="${(88 - h).toFixed(1)}" width="40" height="${h.toFixed(1)}" rx="3"/></svg><span class="cap">${esc(monthName(x.d, { month: 'short' }))}</span></button>`
  }).join('')}</div>`
}
const versus = (d, now, prev) => { const diff = now - prev; return `<em>${Math.abs(diff) >= 0.005 ? `${money(Math.abs(diff))} ${diff > 0 ? 'in più' : 'in meno'} rispetto` : 'Come'} ${d.isCurrent ? 'allo stesso periodo di' : 'a'} ${esc(d.prevName)}</em>` }
const average = (list) => list.length ? `<p class="info-line">Media ${list.length === 1 ? 'del mese' : `dei ${list.length} mesi`} prima: ${money(list.reduce((s, x) => s + x.spent, 0) / list.length)}</p>` : ''

// spese divise per metodo di pagamento, dal più usato
const payGroups = (list) => {
  const mp = new Map()
  list.forEach(t => { const tag = payTag(t); const m = methodOf(t); const x = mp.get(tag) || { tag, cls: m ? 'm-' + methodColor(m) : 'm-grigio', v: 0, n: 0 }; x.v += Number(t.amount); x.n++; mp.set(tag, x) })
  return [...mp.values()].sort((a, b) => b.v - a.v)
}
let chartArea = null // dati dei grafici in pagina: cambiare scheda non ricarica niente
function chartBox (tabs, d) {
  chartArea = { tabs, d: { ...d, nameOf: (id) => id ? catName(id) : 'Da categorizzare' }, opt: { month: state.month, money, esc, hue, toast: (m) => toast(m, 'info'), pay: payGroups } }
  return `<div class="section-head"><h3>Grafici</h3></div>${cards(tabs, state.chartTab, chartArea.d, chartArea.opt)}`
}

const VIEWS = {
  async mese (v) {
    const d = await monthData()
    state.monthIds = d.monthAll.map(t => t.id)
    const days = new Map()
    d.monthAll.forEach(t => { if (!days.has(t.occurred_on)) days.set(t.occurred_on, []); days.get(t.occurred_on).push(t) })
    const pending = state.inbox.length
    const sel = state.selecting
    const pct = d.prevTotal ? Math.round((d.total - d.prevTotal) / d.prevTotal * 100) : 0
    const tile = (cls, icon, label, value) => `<div class="tile"><span class="disc ${cls}">${ico(icon)}</span><span>${label}${why(cls)}</span><strong>${value}</strong></div>`
    v.innerHTML = `
      <div class="hero">
        <div class="hero-top">
          <button class="round" data-nav="account" aria-label="Profilo">${face()}</button>
          ${monthPill()}
          <button class="round ${pending ? 'dot-red' : ''}" data-nav="inbox" aria-label="Conferme${pending ? ': ' + count(pending, 'spesa', 'spese') : ''}">${ico('bell')}</button>
        </div>
        ${carousel(chosen(isDemo), d, { month: state.month, money, esc, hue, toast: (m) => toast(m, 'info'), donut: donut(d) })}
      </div>
      <div class="sheet-up">
        <div class="search"><input id="q" type="search" placeholder="Cerca in tutte le spese" aria-label="Cerca in tutte le spese" autocomplete="off" enterkeyhint="search" value="${esc(state.query)}">${ico('search')}</div>
        <div id="search-results"></div>
        <div id="month-body">
          ${pending ? `<button class="notice" data-nav="inbox">${ico('circle-alert')}<span class="grow">${count(pending, 'spesa', 'spese')} da controllare<small>${esc([...new Set(state.inbox.map(t => payee(t) || 'Spesa'))].slice(0, 2).join(', '))}${pending > 2 ? '…' : ''}</small></span>${chev()}</button>` : ''}
          ${d.monthAll.length || d.prevTotal ? `<div class="section-head"><h3>I tuoi soldi${why('soldi')}</h3><button class="outline" data-nav="report">Dettagli${chev()}</button></div>
          <div class="cards">
            ${tile('in', 'banknote-arrow-up', 'Entrate', money(d.income))}
            ${tile('out', 'banknote-arrow-down', 'Spese', money(d.total))}
          </div>
          ${d.prevTotal && d.total ? `<span class="compare">${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)}% rispetto ${d.isCurrent ? 'allo stesso periodo di' : 'a'} ${esc(d.prevName)}</span>` : ''}` : ''}
          ${d.monthAll.length ? '' : `<div class="nothing"><h2>Nessun movimento in questo mese</h2><p>${d.isCurrent ? 'Paga con Apple Pay o tocca + per aggiungere il primo.' : 'Tocca + per aggiungerne uno.'}</p>${d.isCurrent ? '<button data-nav="iphone">Collega Apple Pay</button>' : ''}</div>`}
          ${d.monthAll.length ? `<div class="section-head">
            <h3>Movimenti</h3>
            ${d.monthAll.length ? `<button class="link" data-act="${sel ? 'sel-cancel' : 'sel-start'}">${sel ? 'Annulla' : 'Seleziona'}</button>` : ''}
          </div>` : ''}
          ${sel ? '<div class="actions"><button data-act="sel-all">Seleziona tutte</button><button data-act="sel-month">Svuota il mese</button></div>' : ''}
          ${[...days].map(([day, list]) => dayHead(day, list) + list.map(t => txRow(t, sel)).join('')).join('') || ''}
        </div>
      </div>`
  },

  async report (v) {
    const d = await monthData()
    const six = d.months.slice(1)
    const before = d.months.slice(0, 6).filter(x => x.spent > 0)
    const tile = (label, value, n = 0) => `<div class="tile"><span>${label}</span><strong class="${n < 0 ? 'neg' : ''}">${value}</strong></div>`
    const share = (r) => d.total && r.spent ? (Math.round(r.spent / d.total * 100) || '<1') + '%' : 'Nessuna spesa'
    v.innerHTML = `
      ${pageTop('Report', '', monthPill())}
      <div class="panel">
        <span>Speso nel mese</span>
        <strong>${money(d.total)}</strong>
        ${d.prevTotal ? versus(d, d.total, d.prevTotal) : ''}
        ${barsHtml(six)}
        ${average(before)}
      </div>
      <div class="cards">
        ${tile('Entrate', d.income ? money(d.income) : '—')}
        ${tile('Risparmio', d.income ? signed(d.income - d.total) : '—', d.income ? d.income - d.total : 0)}
        ${d.budget ? tile(d.budget.label, money(d.budget.v)) + tile('Rimasto', signed(d.budget.v - d.total), d.budget.v - d.total) : ''}
      </div>
      ${d.saving ? `<span class="compare">Risparmio medio (${count(d.saving.n, 'mese', 'mesi')}): ${signed(d.saving.avg)}</span>` : ''}
      ${!d.income ? '<p class="info-line">Aggiungi le entrate, per esempio lo stipendio, con + → Entrata: qui vedrai rimasto e risparmio.</p>' : ''}
      ${d.months.some(x => x.spent || x.income) ? chartBox(['mese', 'categorie', 'soldi', 'abitudini'], d) : ''}
      <div class="section-head"><h3>Per categoria</h3>${d.prevTotal ? `<span class="val">${d.isCurrent ? 'Stesso periodo di' : 'Rispetto a'} ${esc(d.prevName)}</span>` : ''}</div>
      ${d.rows.some(r => r.spent || r.prev) ? `<div class="group">${d.rows.filter(r => r.spent || r.prev).map(r => `
        <button class="row-btn cat-row" ${r.id ? `data-act="cat" data-id="${r.id}"` : 'data-nav="inbox"'}>
          <span class="disc ${catCls(r.c)}">${ico(catIcon(r.c))}</span>
          <span class="grow"><span class="two-l"><span>${esc(r.name)}</span><span class="amt">${money(r.spent)}</span></span>
            <span class="bar"><i data-pct="${d.total ? Math.round(r.spent / d.total * 100) : 0}"></i></span>
            <span class="two-l"><small>${share(r)}${r.budget && r.spent > r.budget ? ` · <span class="late">${money(r.spent - r.budget)} oltre il budget</span>` : ''}</small>${r.prev ? `<small>${esc(deltaShort(r.spent, r.prev))}</small>` : ''}</span></span>
          ${chev()}
        </button>`).join('')}</div>` : '<p class="empty">Nessuna spesa questo mese.</p>'}
      <div class="section-head"><h3>Esercenti</h3><button class="link" data-act="merchants">Vedi tutti</button></div>
      ${groupBox(groupMerchants(d.tx).slice(0, 5).map(merchantRow), 'Nessun esercente questo mese.')}`
  },

  // una categoria nel mese: andamento, esercenti e spese
  async categoria (v) {
    const d = await monthData()
    const c = catOf(state.catId)
    const mine = d.range.filter(t => t.kind !== 'income' && t.category_id === state.catId)
    const list = d.tx.filter(t => t.category_id === state.catId)
    const months = d.months.map(x => ({ d: x.d, spent: mine.filter(t => t.occurred_on.startsWith(iso(x.d).slice(0, 8))).reduce((s, t) => s + Number(t.amount), 0) }))
    const total = months[6].spent
    const prev = d.rows.find(r => r.id === state.catId)?.prev || 0
    const budget = Number(c?.budget) || 0
    const shops = groupMerchants(list)
    v.innerHTML = `
      ${pageTop(c?.name || 'Categoria', backTo('report'), monthPill())}
      <div class="panel">
        <span>Speso a ${esc(monthName(state.month, { month: 'long', year: 'numeric' }))}</span>
        <strong>${money(total)}</strong>
        ${prev ? versus(d, total, prev) : ''}
        ${barsHtml(months.slice(1))}
        ${average(months.slice(0, 6).filter(x => x.spent > 0))}
      </div>
      <div class="group gap-top"><button class="row-btn cat-row ${budget && total > budget ? 'over' : ''}" data-act="edit-cat" data-id="${state.catId}"><span class="disc ${catCls(c)}">${ico(catIcon(c))}</span><span class="grow">${budget ? `<span class="two-l"><span>Budget</span><span class="amt">${money(budget)}</span></span><span class="bar"><i data-pct="${Math.min(100, Math.round(total / budget * 100))}"></i></span><small class="${total > budget ? 'late' : ''}">${total > budget ? `${money(total - budget)} oltre il budget` : `${money(budget - total)} rimasti`}</small>` : 'Nessun budget<small>Tocca per aggiungerlo</small>'}</span>${chev()}</button></div>
      ${total ? chartBox(['mese', 'abitudini'], { ...d, range: mine, tx: list, months, total, prevTotal: prev }) : ''}
      ${shops.length ? `<h3>Dove spendi di più</h3>${groupBox(shops.slice(0, 5).map(merchantRow))}` : ''}
      ${!list.length ? '<p class="empty gap-top">Nessuna spesa in questo mese.</p>' : state.catAll ? `<h3>${count(list.length, 'spesa', 'spese')}</h3>${list.map(t => txRow(t, false, true)).join('')}` : `<div class="stack"><button data-act="cat-all">${list.length === 1 ? 'Vedi la spesa' : `Vedi tutte le ${list.length} spese`}</button></div>`}`
  },

  async inbox (v) {
    state.inbox = await api.inbox()
    state.inbox.forEach(t => state.tx.set(t.id, t))
    const pend = state.inbox.filter(t => t.status === 'pending')
    const review = state.inbox.filter(t => t.status !== 'pending' && t.needs_review)
    const verify = state.inbox.filter(t => t.status !== 'pending' && !t.needs_review && t.to_verify)
    const headOf = (t, sub, pay = '') => `<div class="head">${icon(merchantOf(t.merchant), catCls(catOf(t.category_id)), catIcon(catOf(t.category_id)))}<span class="grow"><strong>${esc(payee(t) || 'Spesa')}</strong><small class="pay-line">${esc(sub)}${pay ? ' · ' + pay : ''}</small></span><span class="amt">−${money(t.amount)}</span></div>`
    v.innerHTML = `
      ${pageTop('Conferme', backTo('mese'))}
      ${!state.inbox.length ? '<p class="empty">Tutto in ordine: non c’è niente da controllare.</p>' : ''}
      ${pend.length ? '<h3>Ricorrenti in scadenza</h3>' : ''}
      ${pend.map(t => `
        <article class="card" data-id="${t.id}">
          ${headOf(t, `Scadenza ${fmtShort(t.occurred_on)} · ${catName(t.category_id)}`)}
          <div class="actions">
            <button class="primary" data-act="confirm" data-id="${t.id}">Conferma</button>
            <button data-act="edit-pending" data-id="${t.id}">Modifica</button>
            <button data-act="skip" data-id="${t.id}">Salta</button>
          </div>
        </article>`).join('')}
      ${review.length ? '<h3>Controlla la categoria</h3><p class="muted">Pagamenti Apple Pay con la categoria scelta in automatico. Confermando, Quid la ricorda per la prossima volta.</p>' : ''}
      ${review.map(t => `
        <article class="card" data-id="${t.id}">
          ${headOf(t, fmtShort(t.occurred_on), payTag(t))}
          ${catPick(t.category_id, `name="category" aria-label="Categoria"`)}
          ${t.merchant ? `<label class="check"><input type="checkbox" name="remember" checked><span>Usa sempre questa categoria per “${esc(payee(t))}”</span></label>` : ''}
          <div class="actions">
            <button class="primary" data-act="confirm-review" data-id="${t.id}">Conferma</button>
            <button data-act="edit" data-id="${t.id}">Modifica</button>
          </div>
        </article>`).join('')}
      ${verify.length ? '<h3>Esercenti che controlli sempre</h3>' : ''}
      ${verify.map(t => `
        <article class="card" data-id="${t.id}">
          ${headOf(t, `${fmtShort(t.occurred_on)} · ${catName(t.category_id)}`, payTag(t))}
          ${t.note ? `<p class="hint">${esc(t.note)}</p>` : ''}
          <div class="actions">
            <button class="primary" data-act="verify" data-id="${t.id}">È corretta</button>
            <button data-act="edit" data-id="${t.id}">Modifica</button>
          </div>
        </article>`).join('')}`
  },

  async ricorrenti (v) {
    state.rec = await api.recurring()
    const due = (r) => recDate(r.start_date, r.frequency, r.next_index)
    const list = [...state.rec].sort((a, b) => Number(b.active) - Number(a.active) || due(a).localeCompare(due(b)))
    // costo medio al mese: le settimanali valgono 52/12, le annuali 1/12
    const perMonth = state.rec.filter(r => r.active).reduce((s, r) => s + Number(r.amount) * ({ weekly: 52 / 12, yearly: 1 / 12 }[r.frequency] || 1), 0)
    const pend = state.inbox.filter(t => t.status === 'pending').length
    v.innerHTML = `
      ${pageTop('Piano')}
      ${state.rec.length ? `<div class="panel fill"><span>Ricorrenti, in media al mese</span><strong>${money(perMonth)}</strong>${pend ? `<em>${count(pend, 'pagamento', 'pagamenti')} da confermare</em>` : ''}</div>` : ''}
      ${pend ? `<button class="notice" data-nav="inbox">${ico('circle-alert')}<span class="grow">Apri Conferme<small>Conferma, modifica o salta i pagamenti scaduti</small></span>${chev()}</button>` : ''}
      <h3>In arrivo</h3>
      ${groupBox(list.map(r => `
        <button class="row-btn" data-act="edit-rec" data-id="${r.id}">
          <span class="disc ${catCls(catOf(r.category_id))}">${ico(catIcon(catOf(r.category_id)))}</span>
          <span class="grow">${esc(r.name)}<small>${r.active ? `${esc(fmtShort(due(r)))} · ${esc(payDay(r))} · ${r.mode === 'auto' ? 'registrata da sola' : 'chiede conferma'}` : 'In pausa'}</small></span>
          <span class="amt">${money(r.amount)}</span>${chev()}
        </button>`), 'Nessuna spesa ricorrente.')}
      <div class="stack"><button data-act="new-rec">Aggiungi una spesa ricorrente</button></div>
      <p class="hint muted">Nel giorno del pagamento la spesa compare in Conferme e ti arriva la notifica. Quelle “registrate da sole” non chiedono conferma.</p>`
  },

  async impostazioni (v) {
    const [tokens, pending] = await Promise.all([api.tokens(), state.admin ? api.adminPending() : 0])
    const last = tokens.map(t => t.last_used_at).filter(Boolean).sort().at(-1)
    const budgets = activeCats().filter(c => Number(c.budget)).length
    v.innerHTML = `
      ${pageTop('Opzioni')}
      <div class="group"><button class="row-btn" data-nav="account">${face()}<span class="grow">${esc(state.profile.name || state.email)}<small>Accesso, privacy e dati</small></span>${chev()}</button></div>
      <h3>Spese</h3>
      <div class="group">
        ${row('data-nav="categorie"', 'tag', 'Categorie e budget', `${count(activeCats().length, 'categoria', 'categorie')}, ${budgets} con budget`)}
        ${row('data-nav="colori"', 'square-chart-gantt', 'Colori delle categorie', colourful() ? 'Un colore per ogni categoria' : 'Tonalità di blu')}
        ${row('data-nav="valuta"', 'coins', 'Valuta predefinita', '', state.currency)}
        ${row('data-nav="metodi"', 'credit-card', 'Metodi di pagamento', 'Carte, conti e contanti', activeMethods().length)}
      </div>
      <h3>Home</h3>
      <div class="group">${row('data-nav="grafici"', 'square-chart-gantt', 'Grafici', chosen(isDemo).map(k => CHARTS[k].name).join(', '), chosen(isDemo).length)}</div>
      <h3>Esercenti</h3>
      <div class="group">
        ${row('data-act="merchants"', 'store', 'Tutti gli esercenti', 'Una scheda per ogni negozio', state.merchants.length)}
        ${row('data-nav="verifica"', 'eye', 'Da verificare sempre', state.watch.map(w => w.label).slice(0, 3).join(', '), state.watch.length)}
      </div>
      <h3>Apple Pay e notifiche</h3>
      <div class="group">
        ${row('data-nav="iphone"', 'smartphone', 'iPhone collegati', last ? 'Ultimo uso ' + new Date(last).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '', tokens.length)}
        ${row('data-act="guide"', 'book-open', 'Guida', 'Passo per passo, con disegni')}
        ${row('data-nav="notifiche"', 'bell', 'Notifiche', 'Nuovi pagamenti e scadenze')}
      </div>
      ${state.admin ? `<h3>Admin</h3>
      <div class="group"><a class="row-btn" href="admin/${isDemo ? '?demo' : ''}"><span class="disc">${ico('shield-check')}</span><span class="grow">Pannello admin<small>Segnalazioni, categorie comuni ed esercenti</small></span>${pending ? `<span class="badge">${pending}<span class="vh"> da rivedere</span></span>` : ''}${chev()}</a>
        <label class="line check"><input class="sw" type="checkbox" id="admin-push" disabled><span class="disc">${ico('bell')}</span><span class="grow">Avvisi delle segnalazioni<small>Una notifica quando ne arriva una</small></span></label></div>` : ''}
      <h3>App</h3>
      <div class="group">${row('data-nav="richieste"', 'pencil', 'Le tue segnalazioni', 'Suggerisci una modifica alle categorie')}<a class="row-btn" href="mailto:hello@giampaolozirone.com?subject=Quid%20troubleshooting%20help"><span class="disc">${ico('message-circle')}</span><span class="grow">Aiuto<small>Scrivici se qualcosa non va</small></span>${chev()}</a></div>
      <p class="muted version">Versione ${esc(VERSION)}</p>`
  },

  async grafici (v) {
    const on = chosen(isDemo)
    const line = (k) => { const c = CHARTS[k]; const i = on.indexOf(k); return `<div class="line chart-line"><label class="check"><input class="sw" type="checkbox" data-chart-sw="${k}" ${i >= 0 ? 'checked' : ''}><span class="disc">${c.icon}</span><span class="grow">${esc(c.name)}<small>${esc(c.sub)}</small></span></label>${on.length > 1 && i >= 0 ? `<button class="round" data-act="chart-up" data-id="${k}" aria-label="Sposta su: ${esc(c.name)}" ${i ? '' : 'disabled'}>${ico('chevron-up')}</button>` : ''}</div>` }
    const off = Object.keys(CHARTS).filter(k => !on.includes(k))
    v.innerHTML = `
      ${pageTop('Grafici', backTo('impostazioni'))}
      <p class="muted">Scegli cosa vedere in cima alla Home. Se ne attivi più di uno, scorri di lato per passare da uno all’altro.</p>
      <h3>In Home</h3>
      <div class="group">${on.map(line).join('')}</div>
      ${off.length ? `<h3>Da aggiungere</h3><div class="group">${off.map(line).join('')}</div>` : ''}
      <p class="hint muted">La scelta vale solo su questo dispositivo.</p>`
  },

  async account (v) {
    const on = state.vault === 'ok'
    v.innerHTML = `
      ${pageTop('Profilo', backTo(state.from.account || 'impostazioni'))}
      <div class="who">${face()}${state.profile.name ? `<strong class="nm">${esc(state.profile.name)}</strong><span class="muted">${esc(state.email)}</span>` : `<strong>${esc(state.email)}</strong>`}<button class="mini" data-act="edit-profile">Modifica profilo</button></div>
      <h3>Accesso</h3>
      <div class="group">
        <div class="line"><span class="disc">${ico('mail')}</span><span class="grow">Email<small>${esc(state.email)}</small></span></div>
        <div class="line"><span class="disc">${ico('shield-check')}</span><span class="grow">Verifica in due passaggi<small>Obbligatoria a ogni accesso</small></span></div>
      </div>
      <h3>Privacy e dati</h3>
      <div class="group">
        <label class="line check"><input class="sw" type="checkbox" id="vault-sw" ${on ? 'checked' : ''}><span class="disc">${ico('lock')}</span><span class="grow">Modalità riservata<small>${on ? 'Attiva: le spese sono separate dal tuo account' : 'Separa le spese dal tuo account'}</small></span></label>
        ${on ? row('data-act="vault-code"', 'key-round', 'Codice di recupero', 'Apre le tue spese su un altro dispositivo') : ''}
        ${row('data-act="export"', 'download', 'Esporta tutto', '', 'CSV')}
      </div>
      <h3>Account</h3>
      <div class="group">
        ${api.demo ? '' : row('data-act="logout"', 'log-out', 'Esci')}
        ${row('data-act="delete-account"', 'trash-2', 'Elimina account', 'Cancella tutti i dati per sempre', '', 'del')}
      </div>`
  },

  async categorie (v) {
    const d = await monthData()
    const spent = new Map(d.rows.map(r => [r.id, r.spent]))
    const withB = activeCats().filter(c => Number(c.budget))
    const tot = withB.reduce((s, c) => s + Number(c.budget), 0)
    const used = withB.reduce((s, c) => s + (spent.get(c.id) || 0), 0)
    const pct = (a, b) => Math.min(100, Math.round(a / b * 100))
    const more = state.common.filter(c => c.active && !state.cats.some(x => x.base === c.base || x.name.toLowerCase() === c.name.toLowerCase()))
    v.innerHTML = `
      ${pageTop('Categorie e budget', backTo('impostazioni'))}
      ${tot ? `<div class="panel fill ${used > tot ? 'over' : ''}"><span>Budget di ${esc(monthName(state.month, { month: 'long', year: 'numeric' }))}</span><strong>${money(used)}</strong><span class="bar"><i data-pct="${pct(used, tot)}"></i></span><em>${used > tot ? `${money(used - tot)} oltre il budget` : `${money(tot - used)} rimasti su ${money(tot)}`}</em></div><div class="gap"></div>` : ''}
      <div class="group">${state.cats.map(c => {
        const b = Number(c.budget) || 0; const s = spent.get(c.id) || 0; const over = b && s > b
        return `<button class="row-btn cat-row ${over ? 'over' : ''}" data-act="edit-cat" data-id="${c.id}"><span class="disc ${catCls(c)}">${ico(catIcon(c))}</span>
          <span class="grow"><span class="two-l"><span>${esc(c.name)}</span><span class="amt">${money(s)}</span></span>
          ${b && !c.archived ? `<span class="bar"><i data-pct="${pct(s, b)}"></i></span>` : ''}
          <small class="${over ? 'late' : ''}">${c.archived ? 'Archiviata' : over ? `${money(s - b)} oltre il budget` : b ? `su ${money(b)}` : 'Nessun budget'}</small></span>${chev()}</button>`
      }).join('')}</div>
      <div class="stack"><button class="primary" data-act="new-cat">Nuova categoria</button></div>
      ${more.length ? `<h3>Da aggiungere</h3><div class="group">${more.map(c => `<div class="line"><span class="disc ${catCls(c)}">${ico(catIcon(c))}</span><span class="grow">${esc(c.name)}</span><button class="mini" data-act="add-common" data-id="${c.id}" aria-label="Aggiungi ${esc(c.name)}">Aggiungi</button></div>`).join('')}</div><p class="hint muted">Le propone Quid a tutti.</p>` : ''}
      <div class="stack"><button class="link" data-act="suggest">Manca una categoria? Suggeriscila</button></div>`
  },

  async richieste (v) {
    const list = await api.suggestions()
    const STATUS = { pending: ['clock', 'In revisione', 'wait'], accepted: ['check', 'Accettata', 'yes'], declined: ['x', 'Non accettata', 'no'] }
    const nameOf = (base) => state.common.find(c => c.base === base)?.name || base || 'Da categorizzare'
    const line = (r) => {
      const now = state.common.find(c => c.base === (r.kind === 'category' ? r.target : r.category))
      const [title, sub] = { category: [r.merchant, `Da ${nameOf(r.category)} a ${nameOf(r.target)}`], missing: [r.target, 'Categoria nuova'], name: [nameOf(r.category), `Nuovo nome: ${r.target}`], icon: [nameOf(r.category), 'Nuova icona'] }[r.kind]
      const [i, label, cls] = STATUS[r.status]
      return `<div class="line req"><span class="disc">${ico(Object.hasOwn(CAT_PICK, r.icon || '') ? r.icon : catIcon(now || {}))}</span><span class="grow">${esc(title)}<small>${esc(sub)} · ${esc(fmtShort(iso(new Date(r.created_at)))).replace(' ', '&nbsp;')}</small>${r.reply ? `<small class="reply">${esc(r.reply)}</small>` : ''}</span><span class="tag st ${cls}">${ico(i, 'xs')}<span>${label}</span></span></div>`
    }
    v.innerHTML = `
      ${pageTop('Le tue segnalazioni', backTo('impostazioni'))}
      <p class="muted">Chi gestisce Quid le controlla una per una. Con le notifiche attive ti avvisiamo quando c’è una risposta.</p>
      ${groupBox(list.map(line), 'Non hai ancora inviato segnalazioni.')}
      <div class="stack"><button class="primary" data-act="suggest">Suggerisci una modifica</button></div>`
  },

  async colori (v) {
    const base = [['Casa', 'home', 'marrone'], ['Spesa', 'grocery', 'verde'], ['Ristoranti', 'restaurant', 'arancio'], ['Trasporti', 'transport', 'lilla'], ['Svago', 'leisure', 'lime']]
    const parts = [30, 24, 18, 14, 14]
    const ring = (col) => { let a = -0.9; return `<svg viewBox="0 0 160 160" aria-hidden="true">${parts.map((p, i) => { const w = p / 50 * Math.PI; const out = `<path class="c${i + 1} ${col ? 'h-' + base[i][2] : ''}" d="${slicePath(a + 0.025, a + w - 0.025)}"/>`; a += w; return out }).join('')}</svg>` }
    const card = (k, title, sub) => `<label class="style-card"><input type="radio" name="cat-style" value="${k}" ${(state.profile.cat_style || 'blu') === k ? 'checked' : ''}><span class="two-l"><span><strong>${title}</strong><small>${sub}</small></span><i class="radio" aria-hidden="true"></i></span>
      <span class="style-show" aria-hidden="true">${ring(k === 'colori')}<span>${base.map(([n, i, h]) => `<span class="tag ${k === 'colori' ? 'kc h-' + h : ''}">${ico(i, 'xs')}<span>${n}</span></span>`).join('')}</span></span></label>`
    v.innerHTML = `
      ${pageTop('Colori delle categorie', backTo('impostazioni'))}
      ${card('blu', 'Blu', 'Più è scuro, più hai speso')}${card('colori', 'Colorate', 'Un colore per ogni categoria')}
      <p class="hint muted">Puoi cambiare quando vuoi. Le spese restano uguali.</p>`
  },

  async valuta (v) {
    v.innerHTML = `
      ${pageTop('Valuta predefinita', backTo('impostazioni'))}
      <p class="muted">Totali, budget e ricorrenti sono in questa valuta. In ogni movimento puoi sceglierne un’altra: Quid la converte.</p>
      <div class="search"><input id="cq" type="search" placeholder="Cerca una valuta" aria-label="Cerca una valuta" autocomplete="off">${ico('search')}</div>
      <div class="group gap-top">${[...new Set([state.currency, ...CURRENCIES])].map(c => `<label class="check cur"><input type="radio" name="base-currency" value="${c}" ${c === state.currency ? 'checked' : ''}><span class="disc sq">${esc(symbol(c))}</span><span>${esc(curNames.of(c))}<small>${c}</small></span></label>`).join('')}</div>`
  },

  async metodi (v) {
    v.innerHTML = `
      ${pageTop('Metodi di pagamento', backTo('impostazioni'))}
      ${groupBox(state.methods.map(m => row(`data-act="edit-method" data-id="${m.id}"`, methodIcon(m), m.name, m.archived ? 'Archiviato' : METHOD_TYPES[m.type] || '', '', 'm-' + methodColor(m))), 'Nessun metodo.')}
      <div class="stack"><button data-act="new-method">Aggiungi un metodo</button></div>
      <p class="hint muted">Solo nomi per riconoscerli, nessun dato della banca.</p>`
  },

  async verifica (v) {
    v.innerHTML = `
      ${pageTop('Da verificare sempre', backTo('impostazioni'))}
      <p class="muted">I pagamenti Apple Pay e le ricorrenti automatiche di questi esercenti aspettano sempre in Conferme, anche se la categoria è già nota.</p>
      ${groupBox(state.watch.map(w => `<div class="line">${icon(merchantOf(w.label), '', 'eye')}<span class="grow">${esc(w.label)}</span><button class="mini" data-act="unwatch" data-id="${w.id}">Rimuovi</button></div>`), 'Nessun esercente.')}
      <form id="watch-form"><div class="f"><label for="watch-label">Aggiungi un esercente</label><input id="watch-label" name="label" maxlength="60" required autocomplete="off" placeholder="Amazon, Enel, Trenitalia…"></div>
      <p class="hint muted">Basta una parte del nome.</p>
      <div class="stack"><button type="submit">Aggiungi</button></div></form>`
  },

  async iphone (v) {
    const tokens = await api.tokens()
    v.innerHTML = `
      ${pageTop('iPhone collegati', backTo('impostazioni'))}
      ${groupBox(tokens.map(t => `<div class="line"><span class="disc">${ico('smartphone')}</span><span class="grow">${esc(t.label)}<small>${t.last_used_at ? 'Ultimo uso ' + esc(new Date(t.last_used_at).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' })) : 'Mai usato'}</small></span><button class="danger mini" data-act="revoke" data-id="${t.id}">Revoca</button></div>`), 'Nessun iPhone collegato.')}
      <div class="stack"><button data-act="new-token">Collega un iPhone</button><button class="link" data-act="guide">Apri la guida con i disegni</button></div>
      <p class="hint muted">Ogni iPhone collegato ha un token personale. Se perdi il telefono, revocalo.</p>`
  },

  async notifiche (v) {
    v.innerHTML = `${pageTop('Notifiche', backTo('impostazioni'))}<div id="push-box"></div>`
  },

  async esercenti (v) {
    const all = await loadAll()
    const groups = groupMerchants(all.filter(t => t.kind !== 'income'))
    const seen = new Set(groups.map(g => g.key))
    state.merchants.filter(m => !seen.has('m:' + m.id)).forEach(m => groups.push({ key: 'm:' + m.id, m, name: m.name, total: 0, n: 0 }))
    const mine = groups.filter(g => g.m); const loose = groups.filter(g => !g.m)
    v.innerHTML = `
      ${pageTop('Esercenti', backTo(state.from.esercenti || 'impostazioni'), state.admin ? `<button class="round" data-act="new-merchant" aria-label="Nuova scheda">${ico('plus')}</button>` : '')}
      <div class="search"><input id="mq" type="search" placeholder="Cerca un esercente" aria-label="Cerca un esercente" autocomplete="off">${ico('search')}</div>
      <h3>Con scheda</h3>
      ${groupBox(mine.map(merchantRow), `Nessuna scheda.${state.admin ? ' Tocca un esercente qui sotto per crearla.' : ''}`)}
      <h3>Senza scheda</h3>
      ${groupBox(loose.map(merchantRow), 'Nessuno: ogni esercente ha la sua scheda.')}
      <p class="hint muted">${loose.length ? 'I nomi senza scheda sono quelli che arrivano dalla carta. ' : ''}${state.admin ? 'Toccane uno per creare la scheda o unirlo a una che c’è già. Le schede valgono per tutti gli utenti.' : 'Le schede le gestisce l’admin di Quid.'}</p>`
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
    const payWith = payName
    const list = all.filter(t => t.occurred_on >= range[0] && t.occurred_on <= range[1] &&
      (!f.cat || (t.category_id || 'none') === f.cat) && (!f.card || payWith(t) === f.card))
      .sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || b.created_at.localeCompare(a.created_at))
    const total = list.reduce((n, t) => n + Number(t.amount), 0)
    const names = new Map()
    all.forEach(t => names.set(t.merchant, (names.get(t.merchant) || 0) + 1))
    const opt = (v2, label, cur) => `<option value="${esc(v2)}" ${v2 === cur ? 'selected' : ''}>${esc(label)}</option>`
    const cat = m && (ownCat(m) ? catOf(ownCat(m)) : commonCat(m))
    const last = catOf(all.at(-1)?.category_id)
    v.innerHTML = `
      ${pageTop(name, `<button class="round back" data-act="merchant-back" aria-label="Indietro">${ico('chevron-left')}</button>`, state.admin && m ? `<button class="outline" data-act="edit-merchant" data-id="${m.id}">Modifica</button>` : '')}
      <div class="merchant-head">${icon(m, 'lg ' + catCls(cat || last), catIcon(cat || last))}<div class="grow">
        ${cat ? catTag(cat) : ''}
        ${m && ownCat(m) ? '<p class="hint muted">Categoria scelta da te</p>' : ''}
        ${m ? `<p class="hint muted">Riconosce: ${m.aliases.map(a => esc(a.label)).join(', ')}</p>` : '<p class="hint muted">Nome così come arriva dalla carta</p>'}
        ${names.size > 1 ? `<p class="hint muted">Sulla carta: ${[...names].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${esc(n)} (${c})`).join(', ')}</p>` : ''}
      </div></div>
      <div class="cards three">
        <div class="tile"><span>Totale</span><strong>${money(total)}</strong></div>
        <div class="tile"><span>Spese</span><strong>${list.length}</strong></div>
        <div class="tile"><span>Media</span><strong>${list.length ? money(total / list.length) : '—'}</strong></div>
      </div>
      <div class="filters">
        ${pick('data-mf="period" aria-label="Periodo"', [['all', 'Sempre'], ['month', 'Questo mese'], ['prev', 'Mese scorso'], ['last12', 'Ultimi 12 mesi'], ['year', 'Quest’anno']].map(([k, l]) => opt(k, l, f.period)).join(''), '', 'sm')}
        ${pick('data-mf="cat" aria-label="Categoria"', opt('', 'Categoria', f.cat) + [...new Set(all.map(t => t.category_id || 'none'))].map(c => opt(c, c === 'none' ? 'Da categorizzare' : catName(c), f.cat)).join(''), '', 'sm')}
        ${pick('data-mf="card" aria-label="Pagato con"', opt('', 'Carta', f.card) + [...new Set(all.map(payWith))].map(c => opt(c, c, f.card)).join(''), '', 'sm')}
      </div>
      ${groupBox(list.map(t => `<button class="row-btn" data-act="tx" data-id="${t.id}"><span class="grow">${esc(parseDate(t.occurred_on).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }))}<small class="pay-line">${payTag(t) || esc(SOURCE[t.source])}${[foreign(t), t.needs_review ? 'da controllare' : ''].filter(Boolean).map(x => ` · ${esc(x)}`).join('')}</small></span><span class="amt">−${money(t.amount)}</span>${chev()}</button>`), 'Nessuna spesa con questi filtri.')}
      ${state.admin && !m ? `<div class="stack"><button class="primary" data-act="new-merchant">Crea la scheda</button>${state.merchants.length ? '<button data-act="join-merchant">Unisci a una scheda</button>' : ''}</div>` : ''}`
  }
}
const groupBox = (rows, empty) => `<div class="group">${rows.length ? rows.join('') : `<p class="empty">${empty}</p>`}</div>`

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
const merchantRow = (g) => `<button class="row-btn merchant" data-act="merchant" data-id="${esc(g.key)}">${icon(g.m)}<span class="grow">${esc(g.name)}<small>${g.n} ${g.n === 1 ? 'spesa' : 'spese'}</small></span><span class="amt">${money(g.total)}</span>${ico('chevron-right', 's')}</button>`

// cifra pagata, se era in un'altra valuta
const foreign = (t) => t.orig_currency ? money(t.orig_amount, t.orig_currency) : ''

const dayHead = (day, list) => {
  const spent = list.filter(t => t.kind !== 'income').reduce((s, t) => s + Number(t.amount), 0)
  return `<div class="day"><span>${esc(fmtDay(day))}</span>${spent ? `<span class="tot"><small>Totale</small> ${money(spent)}</span>` : ''}</div>`
}

function txRow (t, selecting = false, withDate = false) {
  const inc = t.kind === 'income'
  const m = inc ? null : merchantOf(t.merchant)
  const c = catOf(t.category_id)
  const title = m?.name || t.merchant || (inc ? 'Entrata' : catName(t.category_id))
  const warn = !inc && (t.needs_review || t.to_verify)
  // la freccia introduce sempre il metodo di pagamento; se non c'è, si dice da dove arriva la spesa
  const pay = inc ? '' : payTag(t)
  const extra = [withDate ? fmtShort(t.occurred_on) : '', foreign(t), inc || pay ? '' : SOURCE[t.source]].filter(Boolean).join(' · ')
  const sub = (pay ? ico('corner-down-right', 'xs') + `<span class="vh">Pagato con</span>` + pay : '') + (extra ? `<span class="more">${pay ? '· ' : ''}${esc(extra)}</span>` : '')
  const inner = `<span class="tx-main"><span class="tx-title cut">${esc(title)}</span>${sub ? `<span class="tx-sub">${sub}</span>` : ''}</span>
    <span class="tx-side"><span class="amt ${inc ? 'plus' : ''}">${inc ? '+' : '−'}${money(t.amount)}</span>${inc ? `<span class="tag in">Entrata</span>` : catTag(c, warn)}</span>`
  if (selecting) {
    return `<label class="tx sel"><input type="checkbox" data-sel="${t.id}" ${state.selected.has(t.id) ? 'checked' : ''}>${inner}</label>`
  }
  return `<button class="tx" data-act="tx" data-id="${t.id}">${inc ? `<span class="disc in">${ico('banknote-arrow-up')}</span>` : icon(m, catCls(c), catIcon(c))}${inner}</button>`
}

// importo con segno: "−45,00 €" se negativo
const signed = (n) => (n < 0 ? '−' : '') + money(Math.abs(n))

// differenza con il mese prima: "+12,40 €", "−3,00 €", "uguale"
const deltaShort = (cur, prev) => Math.abs(cur - prev) < 0.005 ? 'uguale' : (cur > prev ? '+' : '−') + money(Math.abs(cur - prev))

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
    <p class="info-line">${hits.length ? `${hits.length} ${hits.length === 1 ? 'spesa trovata' : 'spese trovate'} · totale ${money(hits.reduce((s, t) => s + Number(t.amount), 0))}` : 'Nessuna spesa trovata'}${hits.length > shown.length ? ` (mostrate le ultime ${shown.length})` : ''}</p>
    <div class="gap"></div>${shown.map(t => txRow(t, false, true)).join('')}`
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

function openSheet (html, onSubmit, cls = '') {
  $sheet.className = cls
  $sheet.innerHTML = html
  const form = $sheet.querySelector('form')
  const err = $sheet.querySelector('.err')
  $sheet.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => $sheet.close()))
  form?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = form.querySelector('[type="submit"]')
    btn.disabled = true
    form.querySelectorAll('.bad-text').forEach(x => x.remove())
    form.querySelectorAll('.bad').forEach(x => x.classList.remove('bad'))
    if (err) err.hidden = true
    try {
      await onSubmit(new FormData(form), form)
    } catch (x) {
      const f = x.field && form.elements[x.field]?.closest('.f')
      if (f) {
        f.classList.add('bad')
        f.insertAdjacentHTML('afterend', `<p class="bad-text" role="alert">${ico('circle-alert', 's')}${esc(x.message)}</p>`)
        f.scrollIntoView({ block: 'center' })
      } else if (err) { err.innerHTML = `${ico('circle-alert')}<span>${esc(x.message)}</span>`; err.hidden = false } else toast(x.message, 'circle-alert')
    } finally { btn.disabled = false }
  })
  if (form) keypad(form)
  form?.addEventListener('input', (e) => { const f = e.target.closest('.f.bad'); if (f) { f.classList.remove('bad'); f.nextElementSibling?.matches('.bad-text') && f.nextElementSibling.remove() } })
  if (!$sheet.open) $sheet.showModal()
  $sheet.scrollTop = 0   // si apre sempre dal titolo
  return $sheet
}

const head = (title, extra = '') => `<div class="top"><button type="button" class="round back" data-close aria-label="Indietro">${ico('chevron-left')}</button><h1>${esc(title)}</h1>${extra}</div>`
// tastierino di Quid per gli importi: la tastiera del telefono resta solo per i testi
function keypad (form) {
  const fields = [...form.querySelectorAll('[data-keypad]')]
  const foot = form.querySelector('.sheet-foot')
  if (!fields.length || !foot) return
  foot.insertAdjacentHTML('afterbegin', `<div class="keypad" role="group" aria-label="Tastierino" hidden>${['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0'].map(k => `<button type="button" tabindex="-1" data-k="${k}" ${k === ',' ? 'aria-label="Virgola"' : ''}>${k}</button>`).join('')}<button type="button" tabindex="-1" class="del" data-k="del" aria-label="Cancella">${ico('delete')}</button></div>`)
  const pad = foot.firstElementChild
  let field = fields[0]
  const show = (on) => { pad.hidden = !on; foot.classList.toggle('pad', on) }
  fields.forEach(f => {
    f.inputMode = 'none'
    f.addEventListener('focus', () => { field = f; show(true); requestAnimationFrame(() => f.setSelectionRange(f.value.length, f.value.length)) })
    f.addEventListener('blur', () => show(false))
  })
  // qualunque altro campo toccato chiude il tastierino, anche se l'importo non aveva ancora il cursore
  form.addEventListener('focusin', (e) => { if (!fields.includes(e.target) && !foot.contains(e.target)) show(false) })
  // l'importo non perde il cursore mentre si toccano i tasti
  pad.addEventListener('mousedown', (e) => e.preventDefault())
  pad.addEventListener('click', (e) => {
    const k = e.target.closest('button')?.dataset.k
    if (!k) return
    if (document.activeElement !== field) field.focus()
    let a = field.selectionStart ?? field.value.length; const z = field.selectionEnd ?? a
    const put = k === 'del' ? '' : k === ',' && !field.value ? '0,' : k
    if (k === 'del' && a === z && a > 0) a--
    const next = field.value.slice(0, a) + put + field.value.slice(z)
    if (k !== 'del' && !/^\d{0,9}([.,]\d{0,2})?$/.test(next)) return
    field.setRangeText(put, a, z, 'end')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  if (fields[0].autofocus) show(true)
}
const niceDate = (d) => {
  if (!d) return 'Scegli il giorno'
  const y = new Date(); y.setDate(y.getDate() - 1)
  return d === todayIso() ? `Oggi, ${fmtShort(d)}` : d === iso(y) ? `Ieri, ${fmtShort(d)}` : parseDate(d).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' })
}
const dateField = (label, value) => `<div class="f"><label for="date">${label}</label><div class="date-wrap nice"><input id="date" name="date" type="date" required value="${esc(value)}"><span aria-hidden="true">${esc(niceDate(value))}</span>${ico('calendar-days')}</div></div>`
const amountField = (value, cur, focus) => `<div class="f f-row"><div class="grow"><label for="amount">Importo</label>
      <input id="amount" name="amount" class="big" inputmode="none" data-keypad autocomplete="off" required placeholder="0,00" value="${esc(amountInput(value))}" ${focus ? 'autofocus' : ''}></div>${cur}</div>`
const catField = (selected) => `<div class="f only-expense"><label for="category">Categoria</label>${catPick(selected, 'id="category" name="category"')}</div>`

function readAmount (fd, field = 'amount') {
  const amount = parseAmount(fd.get(field))
  if (!(amount > 0 && amount < 1e9)) throw Object.assign(new Error('Scrivi un importo maggiore di zero'), { field })
  return amount
}

const methodField = (selected) => {
  const list = state.methods.filter(m => !m.archived || m.id === selected)
  const m = state.methods.find(x => x.id === selected)
  return `<div class="f f-row cover pay-with only-expense m-${m ? methodColor(m) : 'none'}"><span class="disc">${ico(methodIcon(m))}</span><div class="grow"><label for="method">Pagato con</label><strong class="pay-name" aria-hidden="true">${esc(m?.name || 'Non indicato')}</strong>
    <select id="method" name="method"><option value="" data-ico="credit-card" data-color="none">Non indicato</option>${list.map(m => `<option value="${m.id}" data-ico="${methodIcon(m)}" data-color="${methodColor(m)}" ${m.id === selected ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div><span class="change" aria-hidden="true">Cambia${ico('chevron-right', 's')}</span></div>`
}

const merchantLabel = (kind) => kind === 'income' ? 'Da dove arriva' : 'Esercente'
const merchantHint = (kind) => kind === 'income' ? 'Stipendio, rimborso…' : 'Per esempio Esselunga'
const noteField = (value) => `<label class="f note">${ico('plus')}<textarea id="note" name="note" rows="1" maxlength="500" placeholder="Aggiungi una nota" aria-label="Nota">${esc(value)}</textarea></label>`
// per una spesa nuova propone il metodo usato nell'ultima aggiunta a mano
const lastMethod = () => { const id = [...state.tx.values()].filter(t => t.source === 'manual' && t.method_id).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1)?.method_id; return activeMethods().some(m => m.id === id) ? id : null }

// mode: 'new' | 'edit' | 'confirm'
function openTx (t, mode, newKind = 'expense', back = null) {
  const kind = t?.kind || newKind
  const title = { new: kind === 'income' ? 'Nuova entrata' : 'Nuova spesa', edit: kind === 'income' ? 'Modifica entrata' : 'Modifica spesa', confirm: 'Conferma spesa' }[mode]
  const s = openSheet(`<form data-kind="${kind}">
    ${head(title, mode !== 'confirm' ? pick('name="kind" aria-label="Tipo"', `<option value="expense" ${kind === 'expense' ? 'selected' : ''}>Spesa</option><option value="income" ${kind === 'income' ? 'selected' : ''}>Entrata</option>`, '', 'kind') : '')}
    ${amountField(t?.orig_amount ?? t?.amount, `<div class="pick code"><span>${esc(curLabel(t?.orig_currency || state.currency))}</span><select name="currency" aria-label="Valuta">${curOptions(t?.orig_currency || state.currency)}</select>${ico('chevron-down', 's')}</div>`, mode === 'new')}
    <div id="conv" ${t?.orig_currency ? '' : 'hidden'}>
      <div class="f"><label for="converted">Valore in ${esc(state.currency)}</label>
      <input id="converted" name="converted" inputmode="none" data-keypad autocomplete="off" value="${esc(t?.orig_currency ? amountInput(t.amount) : '')}"></div>
      <p class="muted hint after" id="rate-info">È la cifra che conta nei totali. Se la banca ha addebitato un altro importo, scrivilo qui.</p>
    </div>
    ${state.methods.length ? methodField(t ? methodOf(t)?.id : lastMethod()) : ''}
    <div class="f"><label for="merchant">${merchantLabel(kind)}</label>
    <input id="merchant" name="merchant" maxlength="120" autocomplete="off" value="${esc(t?.merchant)}" placeholder="${merchantHint(kind)}"></div>
    ${dateField('Data', t?.occurred_on || todayIso())}
    ${catField(t?.category_id)}
    ${noteField(t?.note)}
    ${state.vault === 'ok' ? '<p class="muted hint after">Modalità riservata: evita nomi e altri dati che ti identificano.</p>' : ''}
    ${mode === 'edit' && kind === 'expense' && (t.needs_review && t.merchant || t.to_verify) ? `<div class="group only-expense gap-top">
      ${t.needs_review && t.merchant ? `<label class="check"><input class="sw" type="checkbox" name="remember" checked><span>Usa sempre questa categoria per “${esc(payee(t))}”</span></label>` : ''}
      ${t.to_verify ? '<label class="check"><input class="sw" type="checkbox" name="verified" checked><span>Segna come verificata</span></label>' : ''}
    </div>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${mode === 'edit' ? '<button type="button" class="danger" data-del>Elimina</button>' : ''}
      <button class="primary" type="submit">${mode === 'confirm' ? 'Conferma' : mode === 'edit' ? 'Salva' : kind === 'income' ? 'Salva entrata' : 'Salva spesa'}</button>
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
    }
    s.close()
    toast(mode === 'new' ? (isExp ? 'Spesa aggiunta' : 'Entrata aggiunta') : 'Salvato')
    await refresh()
    if (back) await back()
  })
  if (back) s.querySelector('.top [data-close]').addEventListener('click', () => back())
  growNote(s)
  const form = s.querySelector('form')
  const title$ = s.querySelector('.top h1')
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
    const inc = e.target.value === 'income'
    title$.textContent = mode === 'edit' ? (inc ? 'Modifica entrata' : 'Modifica spesa') : (inc ? 'Nuova entrata' : 'Nuova spesa')
    form.querySelector('#merchant').placeholder = merchantHint(e.target.value)
    form.querySelector('[for="merchant"]').textContent = merchantLabel(e.target.value)
    if (mode === 'new') form.querySelector('[type="submit"]').textContent = inc ? 'Salva entrata' : 'Salva spesa'
  })
  s.querySelector('[data-del]')?.addEventListener('click', () => guard(async () => {
    if (!await ask(kind === 'income' ? 'Eliminare questa entrata?' : 'Eliminare questa spesa?', 'Elimina')) return
    await api.deleteTx(t.id)
    s.close()
    toast('Eliminato')
    refresh()
  }))
}

// la nota cresce con il testo
function growNote (s) {
  const n = s.querySelector('.note textarea')
  if (!n) return
  const fit = () => { n.style.height = 'auto'; n.style.height = n.scrollHeight + 'px' }
  n.addEventListener('input', fit); fit()
}

// ---- dettaglio di una spesa o di un'entrata: categoria, metodo e data si cambiano toccando la riga
async function openDetail (id) {
  const t = await api.getTx(id)
  if (!t) return toast('Questa spesa non c’è più', 'circle-alert')
  state.tx.set(id, t)
  const inc = t.kind === 'income'
  const m = inc ? null : merchantOf(t.merchant)
  const c = catOf(t.category_id)
  const pay = methodOf(t)
  const name = payee(t) || (inc ? 'Entrata' : catName(t.category_id))
  const norm = normMerchant(t.merchant)
  const watched = norm ? watchesFor(t.merchant) : []
  const option = (v, l, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(l)}</option>`
  const flag = inc ? '' : t.needs_review ? ['Controlla la categoria', 'L’ha scelta Quid: se è giusta conferma, altrimenti cambiala qui sotto.', 'Conferma'] : t.to_verify ? ['Da verificare', 'È un esercente che vuoi controllare sempre.', 'È corretta'] : ''
  const s = openSheet(`<div class="page">
    ${head(inc ? 'Entrata' : 'Spesa', '<button type="button" class="outline" data-edit>Modifica</button>')}
    <div class="detail">${inc ? `<span class="disc in lg">${ico('banknote-arrow-up')}</span>` : icon(m, 'lg ' + catCls(c), catIcon(c))}
      <h2>${esc(name)}</h2><strong class="${inc ? 'plus' : ''}">${inc ? '+' : '−'}${money(t.amount)}</strong>
      <p>${esc([{ applepay: 'Aggiunta da Apple Pay', recurring: 'Spesa ricorrente' }[t.source] || 'Aggiunta a mano', foreign(t)].filter(Boolean).join(' · '))}</p></div>
    ${flag ? `<div class="flag">${ico('circle-alert')}<span class="grow">${flag[0]}<small>${flag[1]}</small></span><button type="button" class="primary mini" data-ok>${flag[2]}</button></div>` : ''}
    <div class="group">
      ${inc ? '' : `<label class="line pick-row"><span class="grow">Categoria</span>${catTag(c)}${chev()}<select data-set="category" aria-label="Categoria">${option('', 'Da categorizzare', !c)}${state.cats.filter(x => !x.archived || x === c).map(x => option(x.id, x.name, x === c)).join('')}</select></label>
      <label class="line pick-row"><span class="grow">Pagato con</span>${pay ? payTag(t) : `<span class="v off">${esc(t.card || 'Non indicato')}</span>`}${chev()}<select data-set="method" aria-label="Pagato con">${option('', 'Non indicato', !pay)}${state.methods.filter(x => !x.archived || x === pay).map(x => option(x.id, x.name, x === pay)).join('')}</select></label>`}
      <label class="line pick-row"><span class="grow">Data</span><span class="v">${esc(niceDate(t.occurred_on))}</span>${chev()}<input type="date" data-set="date" required value="${esc(t.occurred_on)}" aria-label="Data"></label>
      <button type="button" class="row-btn" data-edit="note"><span class="grow l">Nota</span><span class="v ${t.note ? '' : 'go'}">${esc(t.note || 'Aggiungi una nota')}</span>${t.note ? chev() : ico('plus', 's')}</button>
    </div>
    ${!inc && norm ? `<h3>Ogni volta da ${esc(name)}</h3>
    <div class="group">
      <label class="check"><input class="sw" type="checkbox" data-sw="always" disabled><span>Usa sempre ${c ? `“${esc(c.name)}”` : 'questa categoria'}<small>Anche per i prossimi pagamenti</small></span></label>
      <label class="check"><input class="sw" type="checkbox" data-sw="watch" ${watched.length ? 'checked' : ''}><span>Controlla sempre<small>Ogni spesa aspetta la tua verifica</small></span></label>
      <button type="button" class="row-btn" data-all><span class="grow">Vedi tutte le spese<small>…</small></span>${chev()}</button>
    </div>
    <div class="group"><button type="button" class="row-btn" data-suggest><span class="grow">Suggerisci una modifica<small>Categoria sbagliata per tutti? Diccelo</small></span>${chev()}</button></div>` : ''}
    <div class="stack last"><button type="button" class="danger" data-del>${inc ? 'Elimina entrata' : 'Elimina spesa'}</button></div></div>`)
  const again = async (msg) => { const y = s.scrollTop; await refresh(); await openDetail(id); s.scrollTop = y; toast(msg) }
  const on = (sel, fn) => s.querySelectorAll(sel).forEach(x => x.addEventListener(x.matches('input, select') ? 'change' : 'click', () => guard(() => fn(x))))
  on('[data-edit]', (x) => { openTx(t, 'edit', 'expense', () => openDetail(id)); if (x.dataset.edit === 'note') s.querySelector('#note').focus() })
  on('[data-ok]', async () => {
    if (t.needs_review) await api.setCategory(id, t.category_id, false)
    if (t.to_verify) await api.verifyTx(id)
    await again(t.needs_review ? 'Confermata' : 'Verificata')
  })
  on('[data-set]', async (x) => {
    if (x.dataset.set === 'category') await api.setCategory(id, x.value || null, false)
    else if (x.dataset.set === 'method') await api.saveTx({ id, method_id: x.value || null })
    else { if (!x.value) return; await api.saveTx({ id, occurred_on: x.value }) }
    await again('Salvato')
  })
  on('[data-suggest]', () => openSuggest({ merchant: m?.name || t.merchant, cat: c }, () => openDetail(id)))
  on('[data-all]', () => { s.close(); showMerchant(merchantKey(t.merchant)) })
  on('[data-del]', async () => {
    if (!await ask(`${inc ? 'Eliminare questa entrata?' : 'Eliminare questa spesa?'} ${name}, ${money(t.amount)}. Non si può annullare.`, 'Elimina')) return
    await api.deleteTx(id)
    s.close()
    toast(inc ? 'Entrata eliminata' : 'Spesa eliminata')
    refresh()
  })
  on('[data-sw="watch"]', async (x) => {
    if (x.checked) await api.addWatch(m?.name && watchHits(m.name, norm) ? m.name : t.merchant)
    else for (const w of watched) await api.removeWatch(w.id)
    await again(x.checked ? 'La controllerai sempre' : 'Non la controlli più')
  })
  on('[data-sw="always"]', async (x) => {
    if (x.checked) await api.setCategory(id, t.category_id, true)
    else await api.forgetCategory(m?.id, norm)
    await again(x.checked ? 'Categoria ricordata' : 'Categoria non più ricordata')
  })
  if (inc || !norm) return
  await guard(async () => {
    const [all, rules] = await Promise.all([loadAll(), m ? [] : api.rules()])
    const box = s.querySelector('[data-all] small')
    const sw = s.querySelector('[data-sw="always"]')
    if (!box?.isConnected || !sw) return
    const same = all.filter(x => x.kind !== 'income' && x.merchant && merchantKey(x.merchant) === merchantKey(t.merchant))
    box.textContent = `${count(same.length, 'spesa', 'spese')}, ${money(same.reduce((n, x) => n + Number(x.amount), 0))} in totale`
    const known = m ? ownCat(m) || commonCat(m)?.id : rules.find(x => x.pattern === norm)?.category_id
    sw.checked = !!c && known === c.id
    // se la categoria viene dalla scheda dell'esercente non c'è una scelta tua da togliere
    const fromCard = sw.checked && m && !ownCat(m)
    sw.disabled = !c || !!fromCard
    if (fromCard) sw.nextElementSibling.querySelector('small').textContent = 'È già la categoria di questo esercente'
  })
}
const watchHits = (label, norm) => hasWords(norm, normMerchant(label))

const METHOD_TYPES = { card: 'Carta', cash: 'Contanti', account: 'Conto bancario', other: 'Altro' }

// la colonna del colore arriva con la migrazione 011: finché non c'è, la scelta non si mostra
const hasColors = () => state.methods.some(m => 'color' in m)

function openMethod (m) {
  const s = openSheet(`<form>
    ${head(m ? 'Metodo di pagamento' : 'Nuovo metodo di pagamento')}
    <p class="muted">Solo un nome per riconoscerlo: niente numeri di carta, IBAN o altri dati della banca.</p>
    <div class="f"><label for="name">Nome</label><input id="name" name="name" maxlength="40" required value="${esc(m?.name)}" placeholder="Revolut, Conto casa, Contanti…"></div>
    <p class="hint muted">Se il nome compare anche nella carta del Wallet (es. “Revolut” in “Revolut Visa”), Quid collega da solo i pagamenti Apple Pay.</p>
    <p class="sub">Tipo</p>
    <div class="group">${Object.entries(METHOD_TYPES).map(([k, l]) => `<label class="check"><input class="end" type="radio" name="type" value="${k}" ${(m?.type || 'card') === k ? 'checked' : ''}><span class="disc">${ico(methodIcon({ type: k }))}</span><span>${l}</span></label>`).join('')}</div>
    ${hasColors() ? `<p class="sub">Colore</p>
    <div class="swatches">${Object.entries(METHOD_COLORS).map(([k, l]) => `<label class="m-${k}"><input type="radio" name="color" value="${k}" aria-label="${l}" ${methodColor(m) === k ? 'checked' : ''}><span></span></label>`).join('')}</div>
    <p class="how-looks">${ico('corner-down-right', 's')}<span class="pay m-${methodColor(m)}">${ico(methodIcon(m), 's')}<span>${esc(m?.name || 'Nome')}</span></span></p>
    <p class="hint muted">Così lo riconosci subito nelle spese.</p>` : ''}
    ${m ? `<div class="group gap-top"><label class="check"><input class="sw" type="checkbox" name="archived" ${m.archived ? 'checked' : ''}><span>Archiviato (non compare più nelle scelte)</span></label></div>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${m ? '<button type="button" class="danger" data-del>Elimina</button>' : ''}
      <button class="primary" type="submit">Salva</button>
    </div>
  </form>`, async (fd) => {
    const row = { name: fd.get('name').trim(), type: fd.get('type') }
    if (fd.get('color')) row.color = fd.get('color')
    if (m) row.archived = fd.get('archived') === 'on'
    else row.position = state.methods.length + 1
    await api.saveMethod(m ? { id: m.id, ...row } : row)
    s.close()
    refresh()
  })
  const f = s.querySelector('form')
  f.addEventListener('input', () => {
    const show = f.querySelector('.how-looks .pay')
    if (!show) return
    show.className = 'pay m-' + f.color.value
    show.querySelector('span').textContent = f.elements.name.value.trim() || 'Nome'
    show.querySelector('use').setAttribute('href', '#i-' + methodIcon({ type: f.type.value }))
  })
  s.querySelector('[data-del]')?.addEventListener('click', () => guard(async () => {
    if (!await ask(`Eliminare “${m.name}”? Le spese restano, ma senza metodo di pagamento.`, 'Elimina')) return
    await api.deleteMethod(m.id)
    s.close()
    refresh()
  }))
}

function openRec (r) {
  const next = r ? recDate(r.start_date, r.frequency, r.next_index) : todayIso()
  const s = openSheet(`<form>
    ${head(r ? 'Spesa ricorrente' : 'Nuova spesa ricorrente')}
    <div class="f"><label for="name">Nome</label><input id="name" name="name" maxlength="80" required value="${esc(r?.name)}" placeholder="Affitto, Netflix, palestra…"></div>
    ${amountField(r?.amount, `<span class="val">${esc(curLabel(state.currency))}</span>`)}
    ${catField(r?.category_id)}
    <div class="two"><div class="f cover f-row"><div class="grow"><label for="frequency">Si ripete</label><select id="frequency" name="frequency">
      ${Object.entries(FREQ).map(([k, l]) => `<option value="${k}" ${(r?.frequency || 'monthly') === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select></div>${ico('chevron-down', 's')}</div>
    ${dateField('Prossimo pagamento', next)}</div>
    <p class="sub">Quel giorno</p>
    <label class="option"><input type="radio" name="mode" value="confirm" ${r?.mode !== 'auto' ? 'checked' : ''}><span><strong>Chiedimi prima</strong><small>Ti arriva la notifica e confermi da Conferme</small></span></label>
    <label class="option"><input type="radio" name="mode" value="auto" ${r?.mode === 'auto' ? 'checked' : ''}><span><strong>Aggiungila da sola</strong><small>Non devi fare niente</small></span></label>
    ${r ? `<div class="group gap-top"><label class="check"><input class="sw" type="checkbox" name="active" ${r.active ? 'checked' : ''}><span>Attiva</span></label></div>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${r ? '<button type="button" class="danger" data-del>Elimina</button>' : ''}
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
    if (!await ask(`Eliminare la ricorrenza “${r.name}”? Le spese già confermate restano.`, 'Elimina')) return
    await api.deleteRecurring(r.id)
    s.close()
    toast('Ricorrenza eliminata')
    refresh()
  }))
}

function openCat (c) {
  // per una categoria nuova propone il primo colore non ancora usato
  const usedHues = activeCats().map(catColor)
  const now = { icon: c ? catIcon(c) : 'tag', color: c ? catColor(c) : Object.keys(HUES).find(h => !usedHues.includes(h)) || 'grigio' }
  const s = openSheet(`<form>
    ${head(c ? 'Modifica categoria' : 'Nuova categoria')}
    <div class="detail"><span class="disc lg kc h-${now.color}" data-show>${ico(now.icon)}</span></div>
    <div class="f"><label for="name">Nome</label><input id="name" name="name" maxlength="40" required value="${esc(c?.name)}"></div>
    <fieldset class="f picks"><legend>Icona</legend><div class="icons">${Object.entries(CAT_PICK).map(([k, l]) => `<label><input type="radio" name="icon" value="${k}" aria-label="${l}" ${k === now.icon ? 'checked' : ''}><span>${ico(k)}</span></label>`).join('')}</div></fieldset>
    <fieldset class="f picks"><legend>Colore</legend><div class="swatches hues">${Object.entries(HUES).map(([k, l]) => `<label class="h-${k}"><input type="radio" name="color" value="${k}" aria-label="${l}" ${k === now.color ? 'checked' : ''}><span></span></label>`).join('')}</div>${colourful() ? '' : '<p class="muted">Si vede solo se scegli le categorie colorate in Opzioni.</p>'}</fieldset>
    <div class="f"><label for="budget">Budget al mese in ${esc(state.currency)} (facoltativo)</label><input id="budget" name="budget" inputmode="none" data-keypad autocomplete="off" placeholder="Nessun budget" value="${esc(amountInput(c?.budget))}"></div>
    ${c ? `<div class="group gap-top"><label class="check"><input class="sw" type="checkbox" name="archived" ${c.archived ? 'checked' : ''}><span>Archiviata<small>Le spese passate la tengono, ma non compare più nelle scelte</small></span></label></div>` : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">${c ? 'Salva' : 'Aggiungi categoria'}</button></div>
  </form>`, async (fd) => {
    const raw = fd.get('budget').trim()
    const budget = raw ? parseAmount(raw) : null
    const bad = (field, text) => Object.assign(new Error(text), { field })
    if (raw && !(budget >= 0)) throw bad('budget', 'Budget non valido')
    const name = fd.get('name').trim()
    if (!name) throw bad('name', 'Scrivi un nome')
    if (state.cats.some(x => x.id !== c?.id && x.name.toLowerCase() === name.toLowerCase())) throw bad('name', 'Hai già una categoria con questo nome')
    const row = { name, budget }
    // chi non tocca icona e colore tiene quelli predefiniti
    if (!c || fd.get('icon') !== now.icon) row.icon = fd.get('icon')
    if (!c || fd.get('color') !== now.color) row.color = fd.get('color')
    if (c) row.archived = fd.get('archived') === 'on'
    else row.position = Math.max(0, ...state.cats.map(x => x.position)) + 1
    await api.saveCategory(c ? { id: c.id, ...row } : row)
    s.close()
    refresh()
  })
  const f = s.querySelector('form')
  f.addEventListener('change', () => {
    const show = f.querySelector('[data-show]')
    show.className = `disc lg kc h-${f.elements.color.value}`
    show.querySelector('use').setAttribute('href', '#i-' + f.elements.icon.value)
  })
}

// ---- suggerisci una modifica: la valuta l'admin e, se la accetta, vale per tutti
const tagSelect = (name, label, list, selected = '') => `<div class="f tagsel"><label for="s-${name}">${label}</label><span data-tag="${name}"></span>${ico('chevron-down', 's')}<select id="s-${name}" name="${name}"><option value="">Scegli una categoria</option>${list.map(c => `<option value="${esc(c.base)}" ${c.base === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>`
function openSuggest ({ merchant = '', cat = null } = {}, back = null) {
  const common = state.common.filter(c => c.active)
  const first = merchant ? 'category' : 'missing'
  const now = cat?.base || cat?.name || ''
  const s = openSheet(`<form>
    ${head('Suggerisci una modifica')}
    <fieldset class="kinds"><legend>Cosa dobbiamo rivedere?</legend>${Object.entries(KINDS).map(([k, l]) => `<label><input type="radio" name="kind" value="${k}" ${k === first ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
    <div data-for="category">
      <div class="f"><label for="s-merchant">Esercente</label><input id="s-merchant" name="merchant" maxlength="120" autocomplete="off" placeholder="Per esempio Bar Centrale" value="${esc(merchant)}"></div>
      ${merchant ? `<div class="f"><label>Categoria adesso</label><div>${catTag(cat)}</div></div>` : ''}
      ${tagSelect('target', 'Dovrebbe essere', common.filter(c => c.base !== now))}
    </div>
    <div data-for="missing"><div class="f"><label for="s-new">Nome della categoria</label><input id="s-new" name="newname" maxlength="40" autocomplete="off" placeholder="Per esempio Parcheggi"></div></div>
    <div data-for="name icon">${tagSelect('category', 'Categoria', common, common.some(c => c.base === now) ? now : '')}</div>
    <div data-for="name"><div class="f"><label for="s-rename">Nuovo nome</label><input id="s-rename" name="rename" maxlength="40" autocomplete="off"></div></div>
    <div data-for="missing icon"><fieldset class="f picks"><legend data-icon-label></legend><div class="icons">${Object.entries(CAT_PICK).map(([k, l]) => `<label><input type="radio" name="icon" value="${k}" aria-label="${l}"><span>${ico(k)}</span></label>`).join('')}</div></fieldset></div>
    <div class="f"><label for="s-note">Nota (facoltativa)</label><textarea id="s-note" name="note" rows="2" maxlength="300" placeholder="Aggiungi un dettaglio"></textarea></div>
    <p class="hint muted" data-hint></p>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">Invia segnalazione</button></div>
  </form>`, async (fd) => {
    const kind = fd.get('kind')
    const get = (k) => String(fd.get(k) || '').trim()
    const need = (field, text) => { if (!get(field)) throw Object.assign(new Error(text), { field }) }
    if (kind === 'category') { need('merchant', 'Scrivi il nome dell’esercente'); need('target', 'Scegli la categoria giusta') }
    if (kind === 'missing') need('newname', 'Scrivi il nome della categoria')
    if (kind === 'name' || kind === 'icon') need('category', 'Scegli una categoria')
    if (kind === 'name') need('rename', 'Scrivi il nuovo nome')
    if ((kind === 'missing' || kind === 'icon') && !get('icon')) throw new Error('Scegli un’icona')
    await api.sendSuggestion({
      kind,
      merchant: kind === 'category' ? get('merchant') : null,
      category: kind === 'category' ? now || null : kind === 'missing' ? null : get('category'),
      target: { category: get('target'), missing: get('newname'), name: get('rename') }[kind] || null,
      icon: kind === 'missing' || kind === 'icon' ? get('icon') : null,
      note: get('note') || null
    })
    s.close()
    toast('Segnalazione inviata')
    if (state.view === 'richieste') render()
  })
  const f = s.querySelector('form')
  const HINT = {
    category: 'Riceviamo l’esercente, le due categorie e la nota. Mai l’importo, la data o la carta.',
    missing: 'Se la accettiamo, tutti potranno aggiungere questa categoria.',
    name: 'Se lo accettiamo, il nome cambia per tutti. Le categorie che hai personalizzato restano come sono.',
    icon: 'Se la accettiamo, l’icona cambia per tutti. Le categorie che hai personalizzato restano come sono.'
  }
  const draw = () => {
    const kind = f.elements.kind.value
    f.querySelectorAll('[data-for]').forEach(x => { x.hidden = !x.dataset.for.split(' ').includes(kind) })
    f.querySelector('[data-icon-label]').textContent = kind === 'icon' ? 'Nuova icona' : 'Icona suggerita'
    f.querySelector('[data-hint]').textContent = `${HINT[kind]} Chi la legge non vede chi l’ha inviata.`
    f.querySelectorAll('[data-tag]').forEach(x => { const c = common.find(y => y.base === f.elements[x.dataset.tag].value); x.innerHTML = c ? catTag(c) : '<span class="off">Scegli una categoria</span>' })
  }
  draw()
  f.addEventListener('change', (e) => { if (e.target.name === 'kind') { f.querySelectorAll('.bad-text').forEach(x => x.remove()); f.querySelectorAll('.bad').forEach(x => x.classList.remove('bad')); f.querySelector('.err').hidden = true } draw() })
  if (back) f.querySelector('[data-close]').addEventListener('click', () => guard(back))
}

// ---- nome e foto
const FACES = { blu: 'Blu', celeste: 'Celeste', arancio: 'Arancio', tenue: 'Azzurro chiaro', notte: 'Blu notte' }
function openProfile () {
  const p = { ...state.profile, initials: state.profile.initials || 'blu' }
  const s = openSheet(`<form>
    ${head('Modifica profilo')}
    <div class="who"><span data-face></span><button type="button" class="mini" data-photo></button></div>
    <div class="f"><label for="name">Nome</label><input id="name" name="name" maxlength="60" autocomplete="name" placeholder="Come ti chiami" value="${esc(p.name)}"></div>
    <fieldset class="f picks"><legend></legend><div class="faces">${Object.entries(FACES).map(([k, l]) => `<label><input type="radio" name="initials" value="${k}" aria-label="${l}" ${k === p.initials ? 'checked' : ''}><span class="disc a-${k}"></span></label>`).join('')}</div></fieldset>
    <p class="hint muted">Gli altri utenti non vedono nome e foto. Restano nel tuo account, separati dalle spese.</p>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">Salva</button></div>
  </form>`, async () => {
    await api.saveProfile({ name: p.name?.trim() || null, avatar: p.avatar || null, initials: p.initials })
    s.close()
    refresh()
  })
  const f = s.querySelector('form')
  const draw = () => {
    f.querySelector('[data-face]').innerHTML = face(p)
    f.querySelector('[data-photo]').textContent = p.avatar ? 'Cambia foto' : 'Aggiungi foto'
    f.querySelector('legend').textContent = p.avatar ? 'Oppure usa le iniziali' : 'Colore delle iniziali'
    f.querySelectorAll('.faces .disc').forEach(d => { d.textContent = initials(p) })
    f.querySelector('.faces').classList.toggle('off', !!p.avatar)
  }
  draw()
  f.addEventListener('input', (e) => { if (e.target.name === 'name') { p.name = e.target.value; draw() } })
  // click e non change: con una foto, toccare il colore già scelto torna alle iniziali
  f.querySelector('.faces').addEventListener('click', (e) => { if (e.target.name === 'initials') { p.initials = e.target.value; p.avatar = null; draw() } })
  f.querySelector('[data-photo]').addEventListener('click', () => photoMenu(!!p.avatar, (url) => { p.avatar = url; draw() }))
}
function photoMenu (has, done) {
  const el = document.createElement('dialog')
  el.className = 'ask'
  const pickFile = (icon, text, extra = '') => `<label class="row-btn"><input class="vh" type="file" accept="image/*" ${extra}><span class="disc">${ico(icon)}</span><span class="grow">${text}</span></label>`
  el.innerHTML = `<div class="ask-in"><h2>Foto del profilo</h2><div class="group">
    ${pickFile('image', 'Scegli dalla libreria')}${pickFile('camera', 'Scatta una foto', 'capture="user"')}
    ${has ? `<button class="row-btn del" value="via"><span class="disc del">${ico('trash-2')}</span><span class="grow">Rimuovi foto<small>Torni alle iniziali</small></span></button>` : ''}</div>
    <button value="">Annulla</button></div>`
  document.body.append(el)
  el.showModal()
  el.addEventListener('close', () => el.remove())
  el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b?.value === 'via') done(null); if (b || e.target === el) el.close() })
  el.addEventListener('change', (e) => { const file = e.target.files?.[0]; if (file) guard(async () => { el.close(); done(await readPhoto(file)) }) })
}

// ---- scelta del mese
function goMonth (d) {
  state.month = new Date(d.getFullYear(), d.getMonth(), 1)
  state.selecting = false
  state.selected.clear()
  render()
}
function openMonths () {
  let y = state.month.getFullYear()
  const now = new Date()
  const s = openSheet(`<div class="page"><h1 class="vh">Scegli il mese</h1>
    <div class="year-nav"><button type="button" class="round" data-y="-1" aria-label="Anno prima">${ico('chevron-left')}</button><span></span><button type="button" class="round" data-y="1" aria-label="Anno dopo">${ico('chevron-right')}</button></div>
    <div class="months"></div>
    <div class="stack"><button type="button" data-m="${now.getMonth()}" data-now>Vai a questo mese</button></div></div>`, null, 'low')
  const draw = () => {
    s.querySelector('.year-nav span').textContent = y
    s.querySelector('.months').innerHTML = Array.from({ length: 12 }, (_, m) => {
      const on = y === state.month.getFullYear() && m === state.month.getMonth()
      return `<button type="button" data-m="${m}" class="${on ? 'primary' : ''}" ${on ? 'aria-current="true"' : ''}><span class="cap">${esc(monthName(new Date(y, m, 1), { month: 'short' }))}</span></button>`
    }).join('')
  }
  s.querySelector('.page').addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (b?.dataset.y) { y += Number(b.dataset.y); draw() } else if (b?.dataset.m) {
      s.close()
      goMonth(new Date(b.dataset.now === '' ? now.getFullYear() : y, Number(b.dataset.m), 1))
    }
  })
  draw()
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
async function readPhoto (file) {
  const img = await loadImage(file)
  const c = document.createElement('canvas'); c.width = c.height = 256
  const g = c.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256)
  const side = Math.min(img.naturalWidth, img.naturalHeight)
  g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256)
  for (const q of [0.85, 0.7, 0.5]) { const url = c.toDataURL('image/jpeg', q); if (url.length <= 80000) return url }
  throw new Error('Foto troppo pesante: provane un’altra')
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
    <div class="f"><label for="name">Nome</label><input id="name" name="name" maxlength="60" required autocomplete="off" value="${esc(m?.name ?? seed)}" placeholder="Amazon"></div>

    <p class="sub">Nomi con cui compare sulla carta</p>
    <p class="muted hint">Ogni spesa che contiene uno di questi nomi torna in questa scheda. Basta una parte: “Amazon” riconosce anche “Amazon EU 123”.</p>
    <div id="aliases" class="group gap-top"></div>
    <div class="f inline"><input id="alias" aria-label="Nome sulla carta" maxlength="120" autocomplete="off" placeholder="Aggiungi un nome"><button type="button" id="alias-add">Aggiungi</button></div>
    <p class="muted hint after" id="alias-info"></p>
    <div id="alias-sugg"></div>

    <div class="f cover f-row"><div class="grow"><label for="category">Categoria predefinita</label><select id="category" name="category">
      <option value="">Nessuna: la sceglie Quid</option>
      ${state.cats.filter(c => !c.archived || c.id === fixed).map(c => `<option value="${c.id}" ${c.id === fixed ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select></div>${ico("chevron-down", "s")}</div>
    <label class="check" id="past" hidden><input class="sw" type="checkbox" name="past"><span>Applicala anche alle mie spese già registrate</span></label>

    <p class="sub">Logo</p>
    <div class="inline"><span id="logo"></span><button type="button" id="logo-pick">Scegli immagine</button><button type="button" id="logo-del">Togli</button></div>
    <input id="logo-file" type="file" accept="image/*" hidden>
    <p class="muted hint after">Quadrata, almeno 96 × 96 pixel. Quid la riduce da sola; se non è quadrata o ha lo sfondo trasparente, aggiunge il bianco.</p>

    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${m ? '<button type="button" class="danger" data-del>Elimina</button>' : ''}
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
    $('#aliases').hidden = !aliases.length
    $('#aliases').innerHTML = aliases.map((a, i) => `<div class="line"><span class="grow">${esc(a)}</span><button type="button" class="outline" data-rm="${i}" aria-label="Togli ${esc(a)}">Togli</button></div>`).join('')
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
    if (!await ask(`Eliminare la scheda “${m.name}” per tutti gli utenti? Le spese restano, con i nomi originali della carta.`, 'Elimina')) return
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
    <div class="group">${state.merchants.map(m => `<button class="row-btn" data-id="${m.id}">${icon(m)}<span class="grow">${esc(m.name)}</span></button>`).join('')}</div><div class="gap"></div>`)
  s.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => guard(async () => {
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
    ? '<p class="muted">Attive su questo dispositivo. Toccandole si apre Quid sulla spesa o su Conferme.</p><div class="stack"><button data-act="push-test">Manda una prova</button><button class="danger" data-act="push-off">Disattiva</button></div>'
    : '<p class="muted">Le manda Quid a ogni pagamento Apple Pay e, alle 9, quando c’è qualcosa da confermare. Toccandole si apre l’app.</p><div class="stack"><button class="primary" data-act="push-on">Attiva le notifiche</button></div>'
}

// ---- avvisi delle segnalazioni: si appoggiano alle notifiche già attive su questo telefono
async function drawAdminPush () {
  const sw = document.getElementById('admin-push')
  if (!sw) return
  const sub = !api.demo && pushReady() && await (await swReg())?.pushManager.getSubscription()
  sw.checked = !!sub && await api.adminPushOn(sub.endpoint)
  sw.disabled = false
}
async function setAdminPush (on) {
  if (api.demo) throw new Error('Nella demo le notifiche non sono disponibili')
  const sub = pushReady() && await (await swReg())?.pushManager.getSubscription()
  if (!sub) throw new Error('Prima attiva le notifiche in Opzioni → Notifiche')
  if (on && state.vault === 'ok' && !await ask('Attivare gli avvisi? In modalità riservata le spese non sono collegate al tuo account. Con gli avvisi attivi, chi ha accesso al database potrebbe capire da questo telefono quale archivio è il tuo.', 'Attiva', false)) return
  await (on ? api.addAdminPush(sub.toJSON()) : api.removeAdminPush(sub.endpoint))
  toast(on ? 'Avvisi attivi su questo telefono' : 'Avvisi disattivati')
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
  if (open === 'admin' && state.admin) { location.href = 'admin/'; return }
  await guard(async () => {
    if ($sheet.open) $sheet.close()
    if (open === 'richieste') { state.view = 'richieste'; return render() }
    const id = open.match(/^tx:([0-9a-f-]{36})$/)?.[1]
    if (id && !state.inbox.some(t => t.id === id)) {
      const t = await api.getTx(id)
      if (!t) return toast('Questa spesa non c’è più')
      state.tx.set(id, t)
      return openDetail(id)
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
  d.innerHTML = `<div class="guide-head"><button type="button" class="link" data-share>Copia il link</button><button type="button" data-close>Chiudi</button></div>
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
    <div class="f"><label for="label">Nome del dispositivo</label><input id="label" name="label" maxlength="40" value="iPhone" required></div>
    <p class="muted hint after">La guida spiega ogni passo, in italiano e in inglese.</p>
    <div class="actions"><button type="button" data-act="guide">Apri la guida</button></div>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">Genera token</button></div>
  </form>`, async (fd) => {
    const token = await api.createToken(fd.get('label').trim())
    const field = (label, value) => `<p class="sub">${label}</p><div class="mono">${esc(value)}</div>
      <div class="actions"><button type="button" data-copy="${esc(value)}">Copia</button></div>`
    $sheet.innerHTML = `<div class="page">${head('Token creato')}
      <p><strong>Copialo adesso: non verrà più mostrato.</strong> Nel database resta solo una sua impronta cifrata.</p>
      ${field('Token', token)}
      <div class="actions"><button type="button" data-act="guide">Apri la guida passo per passo</button></div>
      <p class="muted hint after">Gli altri valori da copiare sono nella guida. Si apre qui sopra: chiudendola ritrovi il token.</p>
      <div class="sheet-foot"><button class="primary" type="button" data-close>Fatto</button></div></div>`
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
    <div class="f"><label for="check">Per conferma, scrivi gli ultimi 4 caratteri</label><input id="check" name="check" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div>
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
    <div class="f"><label for="word">Per confermare scrivi ELIMINA</label><input id="word" name="word" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button type="button" data-cancel>Annulla</button><button class="danger" type="submit">Elimina tutto</button></div>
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
  state.profile = {}
  state.cats = []; state.inbox = []; state.allTx = null; state.tx.clear()
  setKey('')
  if (isDemo) return
  try { await (await (await swReg())?.pushManager?.getSubscription())?.unsubscribe() } catch {}
  try { await sb.auth.signOut({ scope: 'local' }) } catch {}
  for (const k of ['quid-auth', OTP_KEY]) localStorage.removeItem(k)
}

function renderDeleted () {
  gate(`
    <h1>Account eliminato</h1>
    <p>I tuoi dati non sono più in Quid.</p>
    <p class="muted">Se avevi collegato Apple Pay, elimina anche il comando rapido e l’automazione nell’app Comandi Rapidi: non registrano più nulla, ma continuerebbero a partire a ogni pagamento.</p>`)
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
  'chart-up' (id) { const l = chosen(isDemo); const i = l.indexOf(id); if (i < 1) return; [l[i - 1], l[i]] = [l[i], l[i - 1]]; choose(l, isDemo); render() },
  add: () => toggleAdd(),
  'add-close': () => toggleAdd(false),
  'new-tx': (kind) => { toggleAdd(false); openTx(null, 'new', kind) },
  tx: (id) => openDetail(id),
  why: (k) => ask(WHY[k]),
  cat: (id) => { state.catId = id; state.catAll = false; state.view = 'categoria'; render(); window.scrollTo(0, 0) },
  'charts-tab': (id) => {
    state.chartTab = id
    document.getElementById('charts').outerHTML = cards(chartArea.tabs, id, chartArea.d, chartArea.opt)
    document.querySelector(`#charts [data-id="${id}"]`).focus({ preventScroll: true, focusVisible: false })
    return mountCards(document.getElementById('charts'))
  },
  'cat-all': () => { state.catAll = true; render() },
  edit: (id) => openTx(state.tx.get(id), 'edit'),
  'edit-pending': (id) => openTx(state.tx.get(id), 'confirm'),
  'go-month': (id) => goMonth(parseDate(id)),
  'pick-month': () => openMonths(),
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
    if (!await ask(`Eliminare ${ids.length} ${ids.length === 1 ? 'spesa' : 'spese'} per ${money(tot)}? Non si può annullare.`, 'Elimina')) return
    await deleteIds(ids)
    toast(`${ids.length} ${ids.length === 1 ? 'spesa eliminata' : 'spese eliminate'}`)
    refresh()
  },
  'sel-month': async () => {
    const ids = [...state.monthIds]
    if (!ids.length) return
    const label = state.month.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })
    if (!await ask(`Svuotare ${label}? Verranno eliminati tutti i ${ids.length} movimenti confermati del mese (spese ed entrate).`, 'Continua')) return
    if (!await ask(`Elimino per sempre i ${ids.length} movimenti di ${label}? Non si può annullare. Le ricorrenti in attesa di conferma restano.`, 'Elimina')) return
    await deleteIds(ids)
    toast(`${label}: ${ids.length} movimenti eliminati`)
    refresh()
  },
  confirm: async (id) => { await api.confirmTx(id); toast('Confermata'); refresh() },
  skip: async (id) => {
    if (!await ask('Saltare questa scadenza? La ricorrenza continua dalla prossima.', 'Salta', false)) return
    await api.deleteTx(id); toast('Scadenza saltata'); refresh()
  },
  'stop-rec': async (id) => {
    if (!await ask('Eliminare la ricorrenza? Non arriveranno più richieste.', 'Elimina')) return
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
  merchants: () => { state.from.esercenti = state.view; state.view = 'esercenti'; render(); window.scrollTo(0, 0) },
  merchant: (key) => showMerchant(key),
  'merchant-back': () => { state.view = state.back; render(); window.scrollTo(0, 0) },
  'new-merchant': async () => openMerchant(null, state.view === 'esercente' ? (await loadAll()).findLast(t => merchantKey(t.merchant) === state.merchantKey)?.merchant : ''),
  'edit-merchant': (id) => openMerchant(state.merchants.find(m => m.id === id)),
  'join-merchant': () => openJoin(),
  'push-on': () => enablePush(),
  'push-off': () => disablePush(),
  'push-test': async () => { await api.testPush(); toast('Inviata: arriva tra qualche secondo') },
  verify: async (id) => { await api.verifyTx(id); toast('Verificata'); refresh() },
  unwatch: async (id) => {
    const w = state.watch.find(x => x.id === id)
    if (!await ask(`Smettere di controllare sempre “${w?.label}”? Le spese già in “Da verificare” restano lì.`, 'Rimuovi')) return
    await api.removeWatch(id); toast('Rimosso'); refresh()
  },
  'edit-rec': (id) => openRec(state.rec.find(r => r.id === id)),
  'new-rec': () => openRec(null),
  'edit-cat': (id) => openCat(state.cats.find(c => c.id === id)),
  'new-cat': () => openCat(null),
  // senza icona e colore: segue quelli dell'elenco comune
  'add-common': async (id) => {
    const c = state.common.find(x => x.id === id)
    await api.saveCategory({ name: c.name, position: Math.max(0, ...state.cats.map(x => x.position)) + 1 })
    toast(`${c.name} aggiunta`)
    await refresh()
  },
  suggest: () => openSuggest(),
  'edit-profile': () => openProfile(),
  'edit-method': (id) => openMethod(state.methods.find(m => m.id === id)),
  'new-method': () => openMethod(null),
  'new-token': () => openNewToken(),
  guide: () => openGuide(),
  revoke: async (id) => {
    if (!await ask('Revocare questo token? Il Comando Rapido di quel dispositivo smetterà di funzionare.', 'Revoca')) return
    await api.revokeToken(id); toast('Token revocato'); render()
  },
  export: () => exportCsv(),
  'delete-account': () => openDeleteAccount(),
  'vault-on': () => openVault(),
  'vault-code': () => showVaultCode(),
  'vault-off': async () => {
    if (!await ask('Disattivare la modalità riservata? Le spese tornano collegate al tuo account e il codice di recupero non servirà più.', 'Disattiva')) return
    await api.vaultDisable()
    setKey('')
    toast('Modalità riservata disattivata')
    await refresh()
  },
  leave: async () => { if (await ask('Vuoi uscire? Per rientrare ti serviranno di nuovo email e codice.', 'Esci')) return ACTIONS.logout() },
  logout: async () => {
    const vault = state.vault === 'ok'
    if (vault && !await ask('Uscire adesso? Per rientrare ti servirà il codice di recupero. Se non l’hai salvato, tocca Annulla e copialo da Opzioni → Profilo → Codice di recupero.', 'Esci')) return
    await disablePush(true)
    await sb?.auth.signOut()
    if (vault) setKey('')
    location.reload()
  }
}

$sheet.addEventListener('click', (e) => { if (e.target === $sheet && $sheet.className === 'low') $sheet.close() })
$sheet.addEventListener('click', (e) => { if (e.target.closest('[data-act="guide"]')) openGuide() })

$app.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]')
  if (nav) {
    const to = nav.dataset.nav
    if (to === 'account') state.from.account = state.view
    if (to !== 'mese') { state.selecting = false; state.selected.clear() }
    state.view = to
    // la voce si accende subito, anche se la pagina sta ancora caricando
    document.querySelectorAll('.nav [data-nav]').forEach(b => b.toggleAttribute('aria-current', false))
    if (nav.closest('.nav')) nav.setAttribute('aria-current', 'page')
    toggleAdd(false)
    render()
    window.scrollTo(0, 0)
    return
  }
  const btn = e.target.closest('[data-act]')
  if (!btn || !ACTIONS[btn.dataset.act]) return
  guard(() => ACTIONS[btn.dataset.act](btn.dataset.id, btn))
})

$app.addEventListener('submit', (e) => {
  if (e.target.id !== 'watch-form') return
  e.preventDefault()
  guard(async () => {
    const label = e.target.label.value.trim()
    if (!normMerchant(label)) throw new Error('Scrivi il nome di un esercente')
    await api.addWatch(label)
    toast('Aggiunto')
    refresh()
  })
})

$app.addEventListener('input', (e) => {
  if (e.target.id === 'mq') {
    const q = fold(e.target.value.trim())
    document.querySelectorAll('.row-btn.merchant').forEach(b => { b.hidden = !fold(b.querySelector('.grow').firstChild.textContent).includes(q) })
    return
  }
  if (e.target.id === 'cq') {
    const q = fold(e.target.value.trim())
    document.querySelectorAll('.cur').forEach(x => { x.hidden = !fold(x.textContent).includes(q) })
    return
  }
  if (e.target.id !== 'q') return
  state.query = e.target.value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => guard(runSearch), 200)
})

async function changeCurrency (to) {
  const from = state.currency
  try {
    const rate = await getRate(from, to)
    if (!await ask(`Passare da ${from} a ${to}? Movimenti, budget e ricorrenti vengono convertiti con il cambio di oggi: 1 ${from} = ${fmtRate(rate)} ${to}. La cifra originale di ogni movimento resta salvata.`, 'Converti', false)) return
    await api.setCurrency(to, rate)
    toast(`Valuta predefinita: ${to}`)
    await refresh()
  } finally { document.querySelectorAll('[name="base-currency"]').forEach(x => { x.checked = x.value === state.currency }) }
}

$app.addEventListener('change', (e) => {
  if (e.target.id === 'vault-sw') {
    // l'interruttore cambia davvero solo a operazione finita
    e.target.checked = !e.target.checked
    guard(ACTIONS[e.target.checked ? 'vault-off' : 'vault-on'])
    return
  }
  const ch = e.target.dataset?.chartSw
  if (ch) {
    const list = chosen(isDemo)
    if (!e.target.checked && list.length === 1) { e.target.checked = true; toast('Serve almeno un grafico in Home'); return }
    guard(() => { choose(e.target.checked ? [...list, ch] : list.filter(k => k !== ch), isDemo); render() })
    return
  }
  if (e.target.name === 'base-currency') { guard(() => changeCurrency(e.target.value)); return }
  if (e.target.id === 'admin-push') { const on = e.target.checked; guard(() => setAdminPush(on)).finally(() => guard(drawAdminPush)); return }
  if (e.target.name === 'cat-style') {
    const v = e.target.value; const old = state.profile.cat_style
    const show = (x) => { state.profile.cat_style = x; if (state.view === 'colori') render() }
    // si riscrive dopo il salvataggio: un aggiornamento partito nel frattempo può aver riletto il valore vecchio
    guard(async () => {
      try { await api.saveProfile({ cat_style: v }) } catch (x) { show(old); throw x }
      show(v)
      toast(v === 'colori' ? 'Categorie colorate' : 'Categorie in blu')
    })
    return
  }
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
