import { SUPABASE_URL, SUPABASE_KEY } from './config.js?v=202612042315'
import { createApi } from './api.js?v=202612042315'
import { createDemoApi } from './demo.js?v=202612042315'

const GUIDE_URL = 'https://github.com/jumpi00/quid/blob/main/docs/comando-rapido.md'
// glifo calendario (tratto 1.5px), decorativo: il tocco va al campo data sotto
const CAL_ICON = '<svg class="cal" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="5" width="17" height="15.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>'
const $app = document.getElementById('app')
const $sheet = document.getElementById('sheet')
const isDemo = new URLSearchParams(location.search).has('demo')
// versione = il ?v= con cui è stato caricato questo file (lo aggiorna tools/bump.sh)
const VERSION = new URL(import.meta.url).searchParams.get('v') || 'dev'

// GitHub Pages fa tenere la pagina in cache 10 minuti: se online c'è una versione più nuova, ricarica
async function checkUpdate () {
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

let sb = null
let api = null
const state = { view: 'mese', month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), cats: [], inbox: [], tx: new Map(), rec: [], methods: [], watch: [], email: '', query: '', allTx: null, selecting: false, selected: new Set(), monthIds: [] }

// ---------------------------------------------------------------- utilità

const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' })
const money = (n) => eur.format(Number(n) || 0)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const pad = (n) => String(n).padStart(2, '0')
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayIso = () => iso(new Date())
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const fmtDay = (s) => parseDate(s).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })
const fmtShort = (s) => parseDate(s).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })
const amountInput = (n) => n == null ? '' : String(n).replace('.', ',')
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
    api = createDemoApi()
    state.email = 'demo'
    return main()
  }
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    $app.innerHTML = `<h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612042315" alt="">Quid</h1><p class="muted">Configurazione mancante: aggiungi URL e chiave di Supabase in config.js.</p>
      <p><a href="?demo">Apri la demo</a></p>`
    return
  }
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'quid-auth' }
  })
  api = createApi(sb)
  await authGate()
}

async function authGate () {
  const { data: { session } } = await sb.auth.getSession()
  if (!session) return renderLogin()
  state.email = session.user.email
  const { data: aal, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error) return renderLogin(error.message)
  if (aal.currentLevel === 'aal2') return main()
  if (aal.nextLevel === 'aal2') return renderMfaVerify()
  return renderMfaEnroll()
}

function renderLogin (msg = '') {
  $app.innerHTML = `
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612042315" alt="">Quid</h1>
    <form id="login">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required>
      <div class="sheet-foot"><button class="primary" type="submit">Inviami il codice</button></div>
    </form>
    <form id="code" hidden>
      <p class="muted">Se l'indirizzo è autorizzato riceverai un codice via email.</p>
      <label for="otp">Codice ricevuto via email</label>
      <input id="otp" name="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" required>
      <div class="sheet-foot"><button class="primary" type="submit">Accedi</button></div>
    </form>
    <div class="err" ${msg ? '' : 'hidden'}>${esc(msg)}</div>`
  const err = $app.querySelector('.err')
  const fail = (m) => { err.textContent = m; err.hidden = false }
  let email = ''
  $app.querySelector('#login').addEventListener('submit', async (e) => {
    e.preventDefault()
    email = new FormData(e.target).get('email').trim().toLowerCase()
    e.submitter.disabled = true
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    e.submitter.disabled = false
    // non diciamo se l'email esiste: mostriamo comunque il campo codice
    if (error && /rate|limit|seconds/i.test(error.message)) return fail('Troppi tentativi: riprova tra qualche minuto.')
    e.target.hidden = true
    $app.querySelector('#code').hidden = false
    $app.querySelector('#otp').focus()
  })
  $app.querySelector('#code').addEventListener('submit', async (e) => {
    e.preventDefault()
    e.submitter.disabled = true
    const token = new FormData(e.target).get('otp').trim()
    const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' })
    e.submitter.disabled = false
    if (error) return fail('Codice non valido o scaduto.')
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
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612042315" alt="">Quid</h1>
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
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612042315" alt="">Quid</h1>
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
  await guard(() => api.start())
  await refresh()
}

async function refresh () {
  state.allTx = null   // la ricerca ricarica i dati aggiornati
  await guard(async () => {
    const [cats, inbox, methods, watch] = await Promise.all([api.categories(), api.inbox(), api.methods(), api.watch()])
    state.cats = cats
    state.methods = methods
    state.watch = watch
    state.inbox = inbox
    inbox.forEach(t => state.tx.set(t.id, t))
  })
  await render()
}

const TABS = [['mese', 'Mese'], ['inbox', 'Conferme'], ['ricorrenti', 'Ricorrenti'], ['impostazioni', 'Impostazioni']]

async function render () {
  const n = state.inbox.length
  $app.innerHTML = `
    ${api.demo ? '<div class="demo">Modalità demo: dati finti, nulla viene salvato.</div>' : ''}
    <h1 class="brand"><img class="logo" src="icons/logo.svg?v=202612042315" alt="">Quid</h1>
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
        <article class="card">
          <div class="row"><strong>${esc(t.merchant || 'Spesa')}</strong><span class="amt">${money(t.amount)}</span></div>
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
          <div class="row"><strong>${esc(t.merchant || 'Spesa')}</strong><span class="amt">${money(t.amount)}</span></div>
          <div class="muted">${esc(SOURCE[t.source] || '')} · ${esc(fmtShort(t.occurred_on))}${t.card ? ' · ' + esc(t.card) : ''}${t.to_verify ? ' · da verificare' : ''}</div>
          <label for="c-${t.id}">Categoria</label>
          <select id="c-${t.id}" name="category">
            <option value="">Da categorizzare</option>
            ${activeCats().map(c => `<option value="${c.id}" ${c.id === t.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
          ${t.merchant ? `<label class="check"><input type="checkbox" name="remember" checked>Usa sempre questa categoria per “${esc(t.merchant)}”</label>` : ''}
          <div class="actions">
            <button class="primary" data-act="confirm-review" data-id="${t.id}">Conferma</button>
            <button data-act="edit" data-id="${t.id}">Modifica</button>
          </div>
        </article>`).join('') || '<p class="empty">Tutto in ordine.</p>'}
      ${verify.length || state.watch.length ? `
      <h3>Da verificare</h3>
      <p class="muted">Spese degli esercenti che hai scelto di controllare sempre (Impostazioni → Esercenti da verificare).</p>
      ${verify.map(t => `
        <article class="card">
          <div class="row"><strong>${esc(t.merchant || 'Spesa')}</strong><span class="amt">${money(t.amount)}</span></div>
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

      <h3>Carte, conti e metodi di pagamento</h3>
      <p class="muted">Solo nomi per riconoscerli, nessun dato della banca. Li scegli quando aggiungi una spesa a mano.</p>
      ${state.methods.map(m => `
        <button class="tx" data-act="edit-method" data-id="${m.id}">
          <span>${esc(m.name)}${m.archived ? '<small>archiviato</small>' : ''}</span>
          <span class="amt">${esc(METHOD_TYPES[m.type] || '')}</span>
        </button>`).join('') || '<p class="empty">Nessun metodo.</p>'}
      <div class="actions"><button data-act="new-method">Nuovo metodo</button></div>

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
      <div class="actions"><button data-act="new-token">Collega un iPhone</button></div>

      <h3>Dati</h3>
      <div class="actions"><button data-act="export">Esporta tutto in CSV</button></div>

      <h3>Account</h3>
      <p class="muted">${esc(state.email)}</p>
      ${api.demo ? '' : '<div class="actions"><button data-act="logout">Esci</button></div>'}
      <p class="muted version">Versione ${esc(VERSION)}</p>`
  }
}

function txRow (t, selecting = false, withDate = false) {
  const inc = t.kind === 'income'
  const title = t.merchant || (inc ? 'Entrata' : catName(t.category_id))
  const sub = inc
    ? [withDate ? fmtShort(t.occurred_on) : '', 'Entrata'].filter(Boolean).join(' · ')
    : [withDate ? fmtShort(t.occurred_on) : '', t.merchant ? catName(t.category_id) : '', methodName(t.method_id) || t.card || SOURCE[t.source], t.needs_review ? 'da controllare' : '', t.to_verify ? 'da verificare' : ''].filter(Boolean).join(' · ')
  const inner = `<span class="grow">${esc(title)}<small>${esc(sub)}</small></span><span class="amt">${inc ? '+' : ''}${money(t.amount)}</span>`
  if (selecting) {
    return `<label class="tx sel"><input type="checkbox" data-sel="${t.id}" ${state.selected.has(t.id) ? 'checked' : ''}>${inner}</label>`
  }
  return `<button class="tx" data-act="edit" data-id="${t.id}"><i class="ico" aria-hidden="true"></i>${inner}</button>`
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
    state.allTx = (await api.all()).filter(t => t.status === 'confirmed')
    state.allTx.forEach(t => state.tx.set(t.id, t))
  }
  const words = q.split(/\s+/)
  const hits = state.allTx.filter(t => {
    const hay = fold([t.merchant, t.note, t.card, catName(t.category_id), String(t.amount).replace('.', ','), money(t.amount), fmtDay(t.occurred_on)].join(' '))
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

function readAmount (fd) {
  const amount = parseAmount(fd.get('amount'))
  if (!(amount > 0 && amount < 1000000)) throw new Error('Importo non valido')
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
    <label for="amount">Importo (€)</label>
    <input id="amount" name="amount" class="big" inputmode="decimal" autocomplete="off" required value="${esc(amountInput(t?.amount))}" ${mode === 'new' ? 'autofocus' : ''}>
    <div class="only-expense"><label>Categoria</label>${catChips(t?.category_id)}</div>
    <label for="merchant">Descrizione</label>
    <input id="merchant" name="merchant" maxlength="120" autocomplete="off" value="${esc(t?.merchant)}" placeholder="${kind === 'income' ? 'Stipendio, rimborso…' : 'Esercente o descrizione'}">
    ${state.methods.length ? `<div class="only-expense"><label>Pagato con</label>${methodChips(t?.method_id)}</div>` : ''}
    <label for="date">Data</label>
    <div class="date-wrap"><input id="date" name="date" type="date" required value="${esc(t?.occurred_on || todayIso())}">${CAL_ICON}</div>
    <label for="note">Nota</label>
    <textarea id="note" name="note" maxlength="500">${esc(t?.note)}</textarea>
    ${mode === 'edit' && t.merchant ? `<label class="check only-expense"><input type="checkbox" name="remember" ${t.needs_review ? 'checked' : ''}>Se cambi categoria, usala sempre per “${esc(t.merchant)}”</label>` : ''}
    ${mode === 'edit' && t.merchant ? `<label class="check only-expense"><input type="checkbox" name="watch" ${watched ? 'checked' : ''}>Controlla sempre le spese di “${esc(watched ? watched.map(w => w.label).join(', ') : t.merchant)}”</label>` : ''}
    ${mode === 'edit' && t.to_verify ? '<label class="check only-expense"><input type="checkbox" name="verified" checked>Segna come verificata</label>' : ''}
    <div class="err" hidden></div>
    <div class="sheet-foot">
      ${mode === 'edit' ? '<button type="button" data-del>Elimina</button>' : ''}
      <button class="primary" type="submit">${mode === 'confirm' ? 'Conferma' : 'Salva'}</button>
    </div>
  </form>`, async (fd) => {
    const k = fd.get('kind') || kind
    const isExp = k === 'expense'
    const row = {
      kind: k,
      amount: readAmount(fd),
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
  const form = s.querySelector('form')
  const title$ = s.querySelector('.sheet-head h2')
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
    <label for="amount">Importo previsto (€)</label>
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
    <label for="budget">Budget mensile (€, vuoto = nessuno)</label>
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

function openNewToken () {
  const s = openSheet(`<form>
    ${head('Collega un iPhone')}
    <label for="label">Nome del dispositivo</label>
    <input id="label" name="label" maxlength="40" value="iPhone" required>
    <div class="err" hidden></div>
    <div class="sheet-foot"><button class="primary" type="submit">Genera token</button></div>
  </form>`, async (fd) => {
    const token = await api.createToken(fd.get('label').trim())
    const base = (SUPABASE_URL || 'https://TUO-PROGETTO.supabase.co') + '/rest/v1/rpc/'
    const field = (label, value) => `<label>${label}</label><div class="mono">${esc(value)}</div>
      <div class="actions"><button type="button" data-copy="${esc(value)}">Copia</button></div>`
    $sheet.innerHTML = `${head('Token creato')}
      <p><strong>Copialo adesso: non verrà più mostrato.</strong> Nel database resta solo una sua impronta cifrata.</p>
      ${field('Token', token)}
      ${field('Indirizzo per i pagamenti', base + 'ingest_applepay')}
      ${field('Indirizzo per il controllo giornaliero', base + 'daily_check')}
      ${field('Chiave pubblica (intestazione apikey)', SUPABASE_KEY || 'chiave-pubblica')}
      <p><a href="${GUIDE_URL}" target="_blank" rel="noopener noreferrer">Guida: come creare il Comando Rapido</a></p>
      <div class="sheet-foot"><button class="primary" type="button" data-close>Fatto</button></div>`
    $sheet.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { s.close(); refresh() }))
    $sheet.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
      await navigator.clipboard.writeText(b.dataset.copy)
      toast('Copiato')
    }))
  })
}

async function exportCsv () {
  const all = await api.all()
  const cell = (v) => {
    let s = String(v ?? '')
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s   // evita formule eseguite da Excel/Numbers
    return '"' + s.replace(/"/g, '""') + '"'
  }
  const rows = [['data', 'tipo', 'importo', 'descrizione', 'categoria', 'metodo', 'fonte', 'stato', 'carta', 'nota']]
    .concat(all.map(t => [t.occurred_on, t.kind === 'income' ? 'entrata' : 'spesa', String(t.amount).replace('.', ','), t.merchant,
      t.kind === 'income' ? '' : catName(t.category_id), methodName(t.method_id),
      SOURCE[t.source], t.status === 'pending' ? 'da confermare' : 'confermata', t.card, t.note]))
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
  revoke: async (id) => {
    if (!confirm('Revocare questo token? Il Comando Rapido di quel dispositivo smetterà di funzionare.')) return
    await api.revokeToken(id); toast('Token revocato'); render()
  },
  export: () => exportCsv(),
  logout: async () => { await sb?.auth.signOut(); location.reload() }
}

$app.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]')
  if (nav) { state.view = nav.dataset.nav; render(); window.scrollTo(0, 0); return }
  const btn = e.target.closest('[data-act]')
  if (!btn || !ACTIONS[btn.dataset.act]) return
  guard(() => ACTIONS[btn.dataset.act](btn.dataset.id, btn))
})

$app.addEventListener('input', (e) => {
  if (e.target.id !== 'q') return
  state.query = e.target.value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => guard(runSearch), 200)
})

$app.addEventListener('change', (e) => {
  const id = e.target.dataset?.sel
  if (!id) return
  if (e.target.checked) state.selected.add(id); else state.selected.delete(id)
  updateSelBar()
})

// quando torni sull'app (es. dopo un pagamento) aggiorna i dati
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  checkUpdate()
  if (api && state.cats.length && !$sheet.open) refresh()
})
checkUpdate()

boot()
