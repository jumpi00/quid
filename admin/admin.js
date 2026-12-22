// Pannello admin: segnalazioni, categorie comuni ed esercenti. Pagina separata dall'app, stesso accesso (email + due passaggi).
// Nascondere i pulsanti qui non protegge nulla: è il database a controllare, a ogni richiesta, che chi chiama sia admin.
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js?v=202612221244'
import { createApi } from '../api.js?v=202612221244'
import { createDemoApi } from '../demo.js?v=202612221244'
import { ico, sprite } from '../icone.js?v=202612221244'
import { CAT_PICK, HUES, KINDS, normMerchant, readLogo } from '../categorie.js?v=202612221244'

const $app = document.getElementById('app')
const $sheet = document.getElementById('sheet')
document.body.insertAdjacentHTML('beforeend', sprite())
const isDemo = new URLSearchParams(location.search).has('demo')
const HOME = isDemo ? '../?demo' : '../'
let sb = null
let api = null
const state = { tab: 'segnalazioni', reqs: [], cats: [], shops: [], q: '' }

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const chev = () => ico('chevron-right', 's')
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const day = (t) => new Date(t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }).replaceAll(' ', '\u00a0')
const catOf = (base) => state.cats.find(c => c.base === base)
const catName = (base) => catOf(base)?.name || base || 'Nessuna'
const iconOf = (i) => Object.hasOwn(CAT_PICK, i || '') ? i : 'tag'
const hueOf = (c) => Object.hasOwn(HUES, c || '') ? c : 'grigio'
const disc = (c, cls = '') => `<span class="disc kc h-${hueOf(c?.color)} ${cls}">${ico(iconOf(c?.icon))}</span>`
const logo = (m) => m.logo ? `<img class="logo-box" src="${esc(m.logo)}" alt="">` : `<span class="disc">${esc(m.name.trim()[0]?.toUpperCase() || '?')}</span>`

let timer
function toast (msg, icon = 'check') {
  document.querySelector('.toast')?.remove()
  const el = document.createElement('div')
  el.className = 'toast'
  el.setAttribute('role', 'status')
  el.innerHTML = `${ico(icon)}<span>${esc(msg)}</span>`
  ;($sheet.open ? $sheet : document.body).append(el)
  clearTimeout(timer)
  timer = setTimeout(() => el.remove(), 3500)
}
async function guard (fn) { try { return await fn() } catch (e) { console.error(e); toast(e.message || 'Errore', 'circle-alert') } }

// ---------------------------------------------------------------- accesso

async function boot () {
  if (isDemo) { api = createDemoApi(() => ''); return main() }
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'quid-auth' }
  })
  api = createApi(sb, SUPABASE_URL)
  return gate()
}

async function gate () {
  const { data: { session } } = await sb.auth.getSession()
  if (!session) return askEmail()
  const { data, error } = await sb.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error) return askEmail(error.message)
  if (data.currentLevel === 'aal2') return main()
  if (data.nextLevel === 'aal2') return askTotp()
  message('Prima completa l’accesso', 'Attiva la verifica in due passaggi in Quid, poi torna qui.', false)
}

const box = (html) => { $app.innerHTML = `<div class="login-box"><img src="../icons/logo.svg" alt="Quid">${html}</div>` }
function message (title, text, canLeave = true) {
  box(`<h1>${esc(title)}</h1><p class="muted">${esc(text)}</p><div class="stack">${canLeave && !isDemo ? '<button data-act="leave">Usa un’altra email</button>' : ''}<a class="go" href="${HOME}">Apri Quid</a></div>`)
}
function form (html, onSubmit) {
  box(`<form novalidate>${html}<div class="err" role="alert" hidden></div><div class="stack"><button class="primary" type="submit">Continua</button><button type="button" class="link" data-act="leave" ${html.includes('type="email"') ? 'hidden' : ''}>Usa un’altra email</button></div></form>`)
  const f = $app.querySelector('form')
  const err = f.querySelector('.err')
  f.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btn = f.querySelector('[type=submit]')
    if (btn.disabled) return
    btn.disabled = true
    err.hidden = true
    try { await onSubmit(new FormData(f)) } catch (x) { err.innerHTML = `${ico('circle-alert')}<span>${esc(x.message)}</span>`; err.hidden = false } finally { btn.disabled = false }
  })
  f.querySelector('input').focus()
}
const down = (e) => e?.name === 'AuthRetryableFetchError'
const codeInput = '<div class="f"><label for="code">Codice</label><input class="code" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10"></div>'
const readCode = (fd) => { const c = fd.get('code').replace(/\D/g, ''); if (c.length < 6) throw new Error('Il codice ha almeno 6 cifre.'); return c }

function askEmail (msg = '') {
  form(`<h1>Pannello admin</h1><p class="muted">Entra con la stessa email che usi in Quid.</p>
    <div class="f"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" placeholder="nome@esempio.it"></div>`, async (fd) => {
    const email = fd.get('email').trim().toLowerCase()
    if (!/^\S+@\S+\.\S{2,}$/.test(email)) throw new Error('Controlla l’indirizzo: sembra incompleto.')
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    if (down(error)) throw new Error('Il server non risponde: riprova.')
    if (error && /rate|limit|seconds/i.test(error.message)) throw new Error('Troppi tentativi: riprova tra qualche minuto.')
    askCode(email)   // non diciamo se l'email esiste
  })
  if (msg) toast(msg, 'circle-alert')
}
function askCode (email) {
  form(`<h1>Controlla la mail</h1><p class="muted">Se ${esc(email)} è autorizzato, riceverai un codice. Scrivilo qui: il pulsante nella mail apre l’app, non il pannello.</p>${codeInput}`, async (fd) => {
    const { error } = await sb.auth.verifyOtp({ email, token: readCode(fd), type: 'email' })
    if (error) throw new Error(down(error) ? 'Il server non risponde: riprova.' : 'Codice sbagliato o scaduto.')
    await gate()
  })
}
async function askTotp () {
  const { data } = await sb.auth.mfa.listFactors()
  const factor = data?.totp?.find(f => f.status === 'verified')
  if (!factor) return askEmail('Verifica in due passaggi non trovata')
  form(`<h1>Ancora un passaggio</h1><p class="muted">Scrivi il codice a 6 cifre della tua app di autenticazione.</p>${codeInput}`, async (fd) => {
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: readCode(fd) })
    if (error) throw new Error(down(error) ? 'Il server non risponde: riprova.' : 'Codice sbagliato: scrivi quello che vedi adesso.')
    await gate()
  })
}

// ---------------------------------------------------------------- pannello

async function main () {
  try {
    if (!await api.isAdmin()) return message('Solo per l’admin', 'Questo account non può aprire il pannello.')
    await load()
  } catch (e) { console.error(e); message('Non riesco ad aprire il pannello', e.message) }
}
async function load () {
  [state.reqs, state.cats, state.shops] = await Promise.all([api.adminSuggestions(), api.commonCategories(), api.merchants()])
  render()
}

const TABS = { segnalazioni: 'Segnalazioni', categorie: 'Categorie', esercenti: 'Esercenti' }
function render () {
  const wait = state.reqs.filter(r => r.status === 'pending').length
  $app.innerHTML = `${api.demo ? '<div class="demo">Modalità demo: dati finti, nulla viene salvato.</div>' : ''}
    <header class="bar-top"><img src="../icons/logo.svg" alt=""><h1>Pannello admin</h1><a href="${HOME}">Apri Quid</a></header>
    <nav class="seg" aria-label="Sezioni">${Object.entries(TABS).map(([k, l]) => `<button data-tab="${k}" aria-pressed="${k === state.tab}">${l}${k === 'segnalazioni' && wait ? `<span class="badge">${wait}</span>` : ''}</button>`).join('')}</nav>
    <main>${VIEWS[state.tab]()}</main>`
}

const STATUS = { pending: ['clock', 'Da rivedere', 'wait'], accepted: ['check', 'Accettata', 'yes'], declined: ['x', 'Non accettata', 'no'] }
const what = (r) => ({
  category: [r.merchant, `Da ${catName(r.category)} a ${catName(r.target)}`, catOf(r.target)],
  missing: [r.target, 'Vorrebbe questa categoria', { icon: r.icon, color: 'grigio' }],
  name: [catName(r.category), `Nuovo nome: ${r.target}`, catOf(r.category)],
  icon: [catName(r.category), 'Nuova icona', { ...catOf(r.category), icon: r.icon }]
}[r.kind])
const reqRow = (r) => {
  const [title, sub, c] = what(r)
  const [i, label, cls] = STATUS[r.status]
  const open = r.status === 'pending'
  return `<${open ? `button class="row-btn" data-req="${r.id}"` : 'div class="line"'}>${disc(c)}<span class="grow">${esc(title)}<small>${esc(KINDS[r.kind])} · ${esc(sub)} · ${day(r.created_at)}</small>${r.note ? `<span class="quote">“${esc(r.note)}”</span>` : ''}${r.reply ? `<small>Risposta: ${esc(r.reply)}</small>` : ''}</span>${open ? chev() : `<span class="tag st ${cls}">${ico(i, 'xs')}<span>${label}</span></span>`}</${open ? 'button' : 'div'}>`
}
const group = (rows, empty) => `<div class="group">${rows.join('') || `<p class="empty">${empty}</p>`}</div>`

const VIEWS = {
  segnalazioni () {
    const open = state.reqs.filter(r => r.status === 'pending')
    const done = state.reqs.filter(r => r.status !== 'pending')
    return `<div class="section-head"><h2>Da rivedere</h2></div>${group(open.map(reqRow), 'Nessuna segnalazione da rivedere.')}
      <p class="hint muted">Vedi cosa è stato scritto, non chi l’ha inviato.</p>
      ${done.length ? `<div class="section-head"><h2>Già gestite</h2></div>${group(done.map(reqRow))}` : ''}`
  },
  categorie () {
    return `<div class="section-head"><h2>Categorie comuni</h2><button class="primary" data-new="cat">Nuova</button></div>
      ${group(state.cats.map(c => `<button class="row-btn ${c.active ? '' : 'off-row'}" data-cat="${c.id}">${disc(c)}<span class="grow">${esc(c.name)}<small>${!c.active ? 'Nascosta' : c.starter ? 'Subito a ogni nuovo utente' : 'Si può aggiungere'}${c.base !== c.name ? ` · prima si chiamava ${esc(c.base)}` : ''}</small></span>${chev()}</button>`))}
      <p class="hint muted">Nome, icona e colore cambiano per tutti, tranne per chi li ha personalizzati.</p>`
  },
  esercenti () {
    return `<div class="section-head"><h2>Schede esercente</h2><button class="primary" data-new="shop">Nuova</button></div>
      <div class="search"><input id="q" type="search" placeholder="Cerca un esercente" aria-label="Cerca un esercente" autocomplete="off" value="${esc(state.q)}">${ico('search')}</div>
      <div class="group gap-top">${state.shops.map(m => `<button class="row-btn" data-shop="${m.id}" data-find="${esc(fold([m.name, ...m.aliases.map(a => a.label)].join(' ')))}" ${fold([m.name, ...m.aliases.map(a => a.label)].join(' ')).includes(fold(state.q)) ? '' : 'hidden'}>${logo(m)}<span class="grow">${esc(m.name)}<small>${esc(m.aliases.map(a => a.label).join(', '))}</small></span><span class="val">${esc(catName(m.category))}</span>${chev()}</button>`).join('') || '<p class="empty">Nessuna scheda.</p>'}</div>`
  }
}

// ---------------------------------------------------------------- moduli

function sheet (title, html, foot, onSubmit) {
  $sheet.innerHTML = `<form novalidate><div class="top"><button type="button" class="round back" data-close aria-label="Indietro">${ico('chevron-left')}</button><h1>${esc(title)}</h1></div>${html}<div class="err" role="alert" hidden></div><div class="sheet-foot">${foot}</div></form>`
  const f = $sheet.querySelector('form')
  const err = f.querySelector('.err')
  f.querySelector('[data-close]').addEventListener('click', () => $sheet.close())
  f.addEventListener('submit', async (e) => {
    e.preventDefault()
    const btns = [...f.querySelectorAll('.sheet-foot button')]
    btns.forEach(b => { b.disabled = true })
    err.hidden = true
    try {
      const msg = await onSubmit(new FormData(f), e.submitter?.value)
      $sheet.close()
      toast(msg)
      guard(load)
    } catch (x) { err.innerHTML = `${ico('circle-alert')}<span>${esc(x.message)}</span>`; err.hidden = false; err.scrollIntoView({ block: 'center' }) } finally { btns.forEach(b => { b.disabled = false }) }
  })
  if (!$sheet.open) $sheet.showModal()
  $sheet.scrollTop = 0
  return f
}
const field = (name, label, value = '', max = 40) => `<div class="f"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" maxlength="${max}" autocomplete="off" value="${esc(value)}"></div>`
const catSelect = (selected, none = false) => {
  const known = !selected || catOf(selected)
  return `<div class="f cover f-row"><div class="grow"><label for="f-category">Categoria</label><select id="f-category" name="category">${none ? '<option value="">Nessuna: la sceglie Quid</option>' : ''}${known ? '' : `<option value="${esc(selected)}" selected>${esc(selected)}</option>`}${state.cats.filter(c => c.active || c.base === selected).map(c => `<option value="${esc(c.base)}" ${c.base === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>${ico('chevron-down', 's')}</div>`
}
const iconPick = (now) => `<fieldset class="f picks"><legend>Icona</legend><div class="icons">${Object.entries(CAT_PICK).map(([k, l]) => `<label><input type="radio" name="icon" value="${k}" aria-label="${l}" ${k === now ? 'checked' : ''}><span>${ico(k)}</span></label>`).join('')}</div></fieldset>`
const huePick = (now) => `<fieldset class="f picks"><legend>Colore</legend><div class="swatches hues">${Object.entries(HUES).map(([k, l]) => `<label class="h-${k}"><input type="radio" name="color" value="${k}" aria-label="${l}" ${k === now ? 'checked' : ''}><span></span></label>`).join('')}</div></fieldset>`
const need = (v, text) => { const t = String(v ?? '').trim(); if (!t) throw new Error(text); return t }

function openReq (r) {
  const [title, sub] = what(r)
  const card = state.shops.find(m => m.id === r.card)
  const unused = Object.keys(HUES).find(h => !state.cats.some(c => c.color === h)) || 'grigio'
  const parts = {
    category: () => card
      ? `<div class="info"><p>C’è già la scheda <strong>${esc(card.name)}</strong>, in ${esc(catName(card.category))}. Se accetti, la sua categoria cambia per tutti.</p></div>${catSelect(r.target)}`
      : `<div class="info"><p>Non c’è ancora una scheda: se accetti, si crea con questi dati.</p><p>Nel nome sulla carta lascia solo la parte che non cambia mai, senza numeri o città. Evita parole generiche come “Bar” da sole.</p></div>${field('name', 'Nome della scheda', r.merchant, 60)}${field('alias', 'Nome sulla carta', r.merchant, 120)}${catSelect(r.target)}`,
    missing: () => field('name', 'Nome', r.target) + iconPick(iconOf(r.icon)) + huePick(unused),
    name: () => field('name', 'Nuovo nome', r.target),
    icon: () => iconPick(iconOf(r.icon))
  }
  const f = sheet(KINDS[r.kind], `
    <div class="info"><p><strong>${esc(title)}</strong></p><p>${esc(sub)}</p>${r.note ? `<p>“${esc(r.note)}”</p>` : ''}</div>
    ${parts[r.kind]()}
    <div class="f"><label for="f-reply">Risposta (facoltativa)</label><textarea id="f-reply" name="reply" rows="2" maxlength="200" placeholder="La legge chi ha inviato la segnalazione"></textarea></div>`,
  '<button type="submit" class="danger" value="no">Non accettare</button><button type="submit" class="primary" value="yes">Accetta</button>', async (fd, choice) => {
    const yes = choice === 'yes'
    const reply = fd.get('reply').trim()
    if (yes && fd.has('name')) need(fd.get('name'), 'Scrivi un nome')
    if (yes && fd.has('alias') && !normMerchant(fd.get('alias'))) throw new Error('Scrivi il nome sulla carta')
    await api.adminReview(r.id, yes, yes ? { reply, name: fd.get('name')?.trim(), alias: fd.get('alias')?.trim(), category: fd.get('category'), icon: fd.get('icon'), color: fd.get('color') } : { reply })
    return yes ? 'Accettata: la modifica vale per tutti' : 'Segnalazione non accettata'
  })
  // Invio in un campo non decide nulla: si sceglie solo con i pulsanti
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault() })
}

function openCat (c) {
  const now = c || { icon: 'tag', color: 'grigio', starter: false, active: true }
  const f = sheet(c ? 'Modifica categoria' : 'Nuova categoria', `
    <div class="detail">${disc(now, 'lg')}</div>
    ${field('name', 'Nome', c?.name)}${iconPick(iconOf(now.icon))}${huePick(hueOf(now.color))}
    <div class="group gap-top">
      <label class="check"><input class="sw" type="checkbox" name="starter" ${now.starter ? 'checked' : ''}><span>Subito a ogni nuovo utente<small>Se è spento, si può aggiungere da Categorie e budget</small></span></label>
      <label class="check"><input class="sw" type="checkbox" name="active" ${now.active ? 'checked' : ''}><span>Visibile<small>Se la nascondi, chi ce l’ha già la tiene</small></span></label>
    </div>`, `<button type="submit" class="primary">${c ? 'Salva per tutti' : 'Aggiungi'}</button>`, async (fd) => {
    await api.adminSaveCategory({ id: c?.id, name: need(fd.get('name'), 'Scrivi un nome'), icon: fd.get('icon'), color: fd.get('color'), starter: fd.has('starter'), active: fd.has('active') })
    return c ? 'Categoria aggiornata' : 'Categoria aggiunta'
  })
  f.addEventListener('change', () => { f.querySelector('.detail').innerHTML = disc({ icon: f.elements.icon.value, color: f.elements.color.value }, 'lg') })
}

function openShop (m) {
  let img = m?.logo || null
  const f = sheet(m ? 'Modifica scheda' : 'Nuova scheda', `
    <div class="info"><p>La scheda vale per tutti gli utenti, e tutti possono vederla: niente nomi di persone.</p></div>
    ${field('name', 'Nome', m?.name, 60)}
    <div class="f"><label for="f-aliases">Nomi sulla carta, uno per riga</label><textarea id="f-aliases" name="aliases" rows="4">${esc(m?.aliases.map(a => a.label).join('\n'))}</textarea></div>
    <p class="hint muted">Basta la parte che non cambia mai. Evita parole generiche come “Bar” da sole.</p>
    ${catSelect(m?.category, true)}
    <p class="sub">Logo</p>
    <div class="inline"><span data-logo></span><button type="button" data-pick>Scegli immagine</button><button type="button" data-drop>Togli</button></div><input type="file" accept="image/*" hidden>
    <p class="hint muted">Quadrato, almeno 96 × 96 pixel.</p>`,
  `${m ? '<button type="submit" class="danger" value="del">Elimina</button>' : ''}<button type="submit" class="primary" value="save">Salva</button>`, async (fd, choice) => {
    if (choice === 'del') {
      if (!confirm(`Eliminare la scheda “${m.name}” per tutti gli utenti? Le spese restano. Non si può annullare.`)) throw new Error('Scheda non eliminata')
      await api.deleteMerchant(m.id)
      return 'Scheda eliminata'
    }
    const name = need(fd.get('name'), 'Scrivi un nome')
    const aliases = fd.get('aliases').split('\n').map(x => x.trim()).filter(Boolean)
    await api.adminSaveMerchant({ id: m?.id, name, aliases: aliases.length ? aliases : [name], category: fd.get('category'), logo: img })
    return 'Scheda salvata'
  })
  const file = f.querySelector('[type=file]')
  const draw = () => { f.querySelector('[data-logo]').innerHTML = logo({ name: f.elements.name.value || '?', logo: img }); f.querySelector('[data-drop]').hidden = !img }
  f.querySelector('[data-pick]').addEventListener('click', () => file.click())
  f.querySelector('[data-drop]').addEventListener('click', () => { img = null; file.value = ''; draw() })
  file.addEventListener('change', () => guard(async () => { if (file.files[0]) { img = await readLogo(file.files[0]); draw() } }))
  // Invio in un campo salva, non elimina
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); f.requestSubmit(f.querySelector('[value=save]')) } })
  draw()
}

$app.addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (!b) return
  const d = b.dataset
  if (d.tab) { state.tab = d.tab; render(); $app.querySelector(`[data-tab="${d.tab}"]`).focus({ preventScroll: true, focusVisible: false }) }
  if (d.req) openReq(state.reqs.find(r => r.id === d.req))
  if (d.cat) openCat(state.cats.find(c => c.id === d.cat))
  if (d.shop) openShop(state.shops.find(m => m.id === d.shop))
  if (d.new === 'cat') openCat(null)
  if (d.new === 'shop') openShop(null)
  if (d.act === 'leave') guard(async () => { await sb.auth.signOut({ scope: 'local' }); askEmail() })
})
$app.addEventListener('input', (e) => {
  if (e.target.id !== 'q') return
  state.q = e.target.value
  $app.querySelectorAll('[data-find]').forEach(b => { b.hidden = !b.dataset.find.includes(fold(state.q)) })
})

guard(boot)
