// Modalità demo (?demo): stessi metodi di api.js ma con dati finti in memoria. Nulla viene salvato.

const uid = () => crypto.randomUUID()
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d) }
const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

export function createDemoApi (getKey) {
  const names = ['Spesa', 'Ristoranti e bar', 'Trasporti', 'Casa', 'Bollette', 'Abbonamenti',
    'Salute', 'Shopping', 'Svago', 'Viaggi', 'Regali', 'Altro']
  const budgets = { Spesa: 400, 'Ristoranti e bar': 150, Trasporti: 80, Abbonamenti: 40, Svago: 60 }
  const cats = names.map((name, i) => ({ id: uid(), name, budget: budgets[name] ?? null, position: i + 1, archived: false, color: null, icon: null, base: name }))
  const cat = (n) => cats.find(c => c.name === n).id
  const rules = []
  const watch = [{ id: uid(), label: 'Amazon', pattern: 'amazon' }]
  const merchants = [
    { id: uid(), name: 'ATM Milano', category: 'Trasporti', logo: null, aliases: [{ label: 'ATM', pattern: 'atm' }] },
    { id: uid(), name: 'Esselunga', category: 'Spesa', logo: null, aliases: [{ label: 'Esselunga', pattern: 'esselunga' }] }
  ]
  let prefs = []
  let currency = 'EUR'
  const merchantOf = (text) => merchants.flatMap(m => m.aliases.map(a => ({ m, p: a.pattern })))
    .filter(x => (' ' + norm(text) + ' ').includes(' ' + x.p + ' ')).sort((a, b) => b.p.length - a.p.length)[0]?.m
  const methods = [
    { id: uid(), name: 'Contanti', type: 'cash', position: 1, archived: false, color: 'arancio' },
    { id: uid(), name: 'Revolut', type: 'card', position: 2, archived: false, color: null }
  ]
  const rec = [
    { id: uid(), name: 'Affitto', amount: 650, category_id: cat('Casa'), frequency: 'monthly', start_date: daysAgo(1), next_index: 1, mode: 'confirm', active: true },
    { id: uid(), name: 'Netflix', amount: 12.99, category_id: cat('Abbonamenti'), frequency: 'monthly', start_date: daysAgo(-6), next_index: 0, mode: 'auto', active: true }
  ]
  const t = (days, amount, merchant, c, extra = {}) => ({
    id: uid(), kind: 'expense', method_id: null, amount, merchant, note: '', category_id: c ? cat(c) : null, card: 'Revolut Visa',
    source: 'applepay', status: 'confirmed', needs_review: false, to_verify: false, recurring_id: null, orig_amount: null, orig_currency: null,
    occurred_on: daysAgo(days), created_at: new Date(Date.now() - days * 864e5).toISOString(), ...extra
  })
  const tx = [
    t(0, 23.4, 'Esselunga', 'Spesa'),
    t(0, 1.3, 'Bar Centrale', 'Ristoranti e bar', { needs_review: true }),
    t(2, 6.6, 'ATM - Azienda Trasporti Milanesi', 'Trasporti'),
    t(0, 2.2, 'ATM - Azienda Trasporti Milanesi', 'Trasporti'),
    t(2, 64.1, 'Esselunga', 'Spesa'),
    t(2, 34.99, 'AMZN Amazon EU', 'Shopping', { to_verify: true }),
    t(3, 38, 'Pizzeria Da Mario', 'Ristoranti e bar'),
    t(3, 16.8, 'Museum Shop London', 'Viaggi', { orig_amount: 14.5, orig_currency: 'GBP' }),
    t(4, 19.9, 'Libreria Hoepli', null, { needs_review: true }),
    t(6, 9.99, 'Spotify', 'Abbonamenti'),
    t(8, 45, 'Farmacia Centrale', 'Salute', { source: 'manual', card: '' }),
    t(5, 1650, 'Stipendio', null, { kind: 'income', source: 'manual', card: '' }),
    // mesi scorsi, per il confronto e la media dei risparmi
    t(35, 1650, 'Stipendio', null, { kind: 'income', source: 'manual', card: '' }),
    t(31, 58.3, 'ESSELUNGA VIALE PIAVE', 'Spesa'),
    t(33, 24, 'Trattoria Milanese', 'Ristoranti e bar'),
    t(36, 9.99, 'Spotify', 'Abbonamenti'),
    t(38, 2.2, 'ATM Milano', 'Trasporti'),
    t(37, 12.5, 'Amazon.it', 'Shopping'),
    t(40, 71.5, 'Esselunga', 'Spesa'),
    t(1, 650, 'Affitto', 'Casa', { source: 'recurring', status: 'pending', recurring_id: rec[0].id })
  ]
  const tokens = []
  const look = { Spesa: ['grocery', 'verde'], 'Ristoranti e bar': ['restaurant', 'arancio'], Trasporti: ['transport', 'lilla'], Casa: ['home', 'marrone'], Bollette: ['utilities', 'giallo'], Abbonamenti: ['subscription', 'viola'], Salute: ['health', 'turchese'], Shopping: ['shopping', 'rosa'], Svago: ['leisure', 'lime'], Viaggi: ['travel', 'azzurro'], Regali: ['gift', 'corallo'], Altro: ['other', 'grigio'] }
  const common = [...names.map((n, i) => ({ id: uid(), base: n, name: n, icon: look[n][0], color: look[n][1], position: i + 1, starter: true, active: true })),
    { id: uid(), base: 'Bar', name: 'Bar', icon: 'bar', color: 'crema', position: 13, starter: false, active: true }]
  const s = (days, kind, o) => ({ id: uid(), kind, merchant: null, category: null, target: null, icon: null, note: null, status: 'pending', reply: null, created_at: new Date(Date.now() - days * 864e5).toISOString(), ...o })
  const requests = [
    s(0, 'category', { merchant: 'Bar Centrale', category: 'Ristoranti e bar', target: 'Bar' }),
    s(10, 'missing', { target: 'Parcheggi', icon: 'travel', status: 'accepted' }),
    s(19, 'icon', { category: 'Altro', icon: 'tag', status: 'declined', reply: 'Stiamo ridisegnando tutte le icone' })
  ]
  const others = [
    s(1, 'missing', { target: 'Animali', icon: 'health', note: 'Veterinario e crocchette finiscono sempre in Altro' }),
    s(2, 'name', { category: 'Bollette', target: 'Bollette e utenze' }),
    s(3, 'icon', { category: 'Regali', icon: 'coins' }),
    s(3, 'category', { merchant: 'ESSELUNGA VIALE PIAVE 1234', category: 'Spesa', target: 'Shopping', note: 'Compro solo vestiti' })
  ]
  const inUse = (name, id) => common.some(c => c.id !== id && [c.name, c.base].some(n => n.toLowerCase() === name.toLowerCase()))
  const profile = { name: null, avatar: null, initials: 'blu', cat_style: 'blu' }
  // ?demo&nuovo = primo accesso di un utente nuovo
  let fresh = new URLSearchParams(location.search).has('nuovo')
  // ?demo&bloccato = modalità riservata su un dispositivo nuovo (codice: 32 volte A)
  let vaultKey = new URLSearchParams(location.search).has('bloccato') ? 'A'.repeat(32) : ''
  const clone = (x) => JSON.parse(JSON.stringify(x))
  const wait = () => new Promise(r => setTimeout(r, 60))

  return {
    demo: true,
    start: async () => { fresh = false; return 0 },
    vaultStatus: async () => !vaultKey ? 'off' : getKey() === vaultKey ? 'ok' : 'locked',
    vaultEnable: async () => { await wait(); vaultKey = getKey() },
    vaultDisable: async () => { await wait(); vaultKey = '' },
    deleteAccount: async () => wait(),
    categories: async () => { await wait(); return fresh ? [] : clone(cats.sort((a, b) => a.position - b.position)) },
    saveCategory: async (c) => {
      if (c.id) Object.assign(cats.find(x => x.id === c.id), c)
      else cats.push({ id: uid(), archived: false, position: cats.length + 1, budget: null, color: null, icon: null, base: c.name, ...c })
    },
    month: async (from, to) => clone(tx.filter(x => x.status === 'confirmed' && x.occurred_on >= from && x.occurred_on <= to)
      .sort((a, b) => b.occurred_on.localeCompare(a.occurred_on) || b.created_at.localeCompare(a.created_at))),
    inbox: async () => clone(tx.filter(x => x.status === 'pending' || x.needs_review || x.to_verify)
      .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on))),
    all: async () => clone(tx),
    getTx: async (id) => clone(tx.find(x => x.id === id) || null),
    saveTx: async (x) => {
      if (x.id) Object.assign(tx.find(y => y.id === x.id), x)
      else tx.push({ ...t(0, 0, ''), source: 'manual', card: '', needs_review: false, ...x, id: uid() })
    },
    confirmTx: async (id, patch = {}) => Object.assign(tx.find(y => y.id === id), patch, { status: 'confirmed', needs_review: false }),
    commonCategories: async () => clone(common),
    suggestions: async () => { await wait(); return clone(requests) },
    sendSuggestion: async (x) => {
      await wait()
      if (x.kind === 'missing' && inUse(x.target)) throw new Error('Questa categoria c’è già: la trovi in Categorie e budget')
      requests.unshift(s(0, x.kind, x))
    },
    adminPending: async () => [...requests, ...others].filter(x => x.status === 'pending').length,
    adminSuggestions: async () => clone([...requests, ...others].map(x => ({ ...x, card: x.kind === 'category' ? merchantOf(x.merchant)?.id || null : null })).sort((a, b) => (b.status === 'pending') - (a.status === 'pending') || b.created_at.localeCompare(a.created_at))),
    async adminReview (id, accept, r = {}) {
      const x = [...requests, ...others].find(y => y.id === id)
      if (accept && x.kind === 'category') {
        const m = merchantOf(x.merchant)
        if (m) m.category = r.category; else await this.adminSaveMerchant({ name: r.name, aliases: [r.alias], category: r.category })
      } else if (accept && x.kind === 'missing') await this.adminSaveCategory({ name: r.name, icon: r.icon, color: r.color, starter: false, active: true })
      else if (accept) { const c = common.find(y => y.base === x.category); await this.adminSaveCategory({ ...c, ...(x.kind === 'name' ? { name: r.name } : { icon: r.icon }) }) }
      Object.assign(x, { status: accept ? 'accepted' : 'declined', reply: r.reply || null })
    },
    adminSaveCategory: async (c) => {
      await wait()
      if (inUse(c.name, c.id)) throw new Error('C’è già una categoria con questo nome')
      if (c.id) Object.assign(common.find(x => x.id === c.id), c)
      else common.push({ ...c, id: uid(), base: c.name, position: common.length + 1 })
    },
    adminSaveMerchant: async (m) => {
      await wait()
      const list = m.aliases.map(label => ({ label, pattern: norm(label) })).filter(a => a.pattern)
      for (const a of list) { const o = merchants.find(x => x.id !== m.id && x.aliases.some(b => b.pattern === a.pattern)); if (o) throw new Error(`"${a.label}" è già nella scheda ${o.name}`) }
      if (!list.length) throw new Error('Aggiungi almeno un nome con cui compare sulla carta')
      let row = merchants.find(x => x.id === m.id)
      if (!row) merchants.push(row = { id: uid() })
      Object.assign(row, { name: m.name, category: m.category || null, logo: m.logo || null, aliases: list })
    },
    profile: async () => clone(profile),
    saveProfile: async (p) => { await wait(); Object.assign(profile, p) },
    currency: async () => currency,
    setCurrency: async (to, rate) => {
      const conv = (n) => Math.max(Math.round(n * rate * 100) / 100, 0.01)
      tx.forEach(x => {
        if (x.orig_currency === to) Object.assign(x, { amount: x.orig_amount, orig_amount: null, orig_currency: null })
        else Object.assign(x, { amount: conv(x.amount), orig_amount: x.orig_amount ?? x.amount, orig_currency: x.orig_currency ?? currency })
      })
      rec.forEach(r => { r.amount = conv(r.amount) })
      cats.forEach(c => { if (c.budget) c.budget = conv(c.budget) })
      currency = to
    },
    methods: async () => clone(methods.sort((a, b) => a.position - b.position)),
    saveMethod: async (m) => {
      if (m.id) Object.assign(methods.find(x => x.id === m.id), m)
      else methods.push({ id: uid(), archived: false, position: methods.length + 1, ...m })
    },
    deleteMethod: async (id) => {
      methods.splice(methods.findIndex(x => x.id === id), 1)
      tx.forEach(x => { if (x.method_id === id) x.method_id = null })
    },
    verifyTx: async (id) => { tx.find(y => y.id === id).to_verify = false },
    // ?demo&utente = come la vede chi non è admin
    isAdmin: async () => !new URLSearchParams(location.search).has('utente'),
    rules: async () => clone(rules),
    forgetCategory: async (id, pattern) => {
      if (id) prefs = prefs.filter(p => p.merchant_id !== id)
      else rules.splice(0, rules.length, ...rules.filter(x => x.pattern !== pattern))
    },
    merchantPrefs: async () => clone(prefs),
    merchants: async () => clone(merchants.sort((a, b) => a.name.localeCompare(b.name))),
    saveMerchant: async ({ applyPast, aliases, category_id: catId, ...m }) => {
      const list = aliases.map(label => ({ label, pattern: norm(label) })).filter((a, i, all) => a.pattern && all.findIndex(b => b.pattern === a.pattern) === i)
      for (const a of list) {
        const other = merchants.find(x => x.id !== m.id && x.aliases.some(b => b.pattern === a.pattern))
        if (other) throw new Error(`"${a.label}" è già nella scheda ${other.name}`)
      }
      if (!list.length) throw new Error('Aggiungi almeno un nome con cui compare sulla carta')
      let row = merchants.find(x => x.id === m.id)
      if (!row) merchants.push(row = { id: uid() })
      Object.assign(row, { ...m, id: row.id, aliases: list, category: cats.find(c => c.id === catId)?.name || null })
      if (catId) {
        prefs = prefs.filter(p => p.merchant_id !== row.id)
        tx.filter(y => y.kind === 'expense' && (applyPast || y.needs_review) && merchantOf(y.merchant) === row)
          .forEach(y => Object.assign(y, { category_id: catId, needs_review: false }))
      }
      return row.id
    },
    deleteMerchant: async (id) => merchants.splice(merchants.findIndex(x => x.id === id), 1),
    watch: async () => clone(watch.sort((a, b) => a.label.localeCompare(b.label))),
    addWatch: async (label) => {
      const pattern = norm(label)
      if (watch.some(w => w.pattern === pattern)) throw new Error('È già nell’elenco')
      watch.push({ id: uid(), label: label.trim(), pattern })
    },
    removeWatch: async (id) => watch.splice(watch.findIndex(w => w.id === id), 1),
    deleteTx: async (id) => tx.splice(tx.findIndex(y => y.id === id), 1),
    deleteMany: async (ids) => { for (let i = tx.length - 1; i >= 0; i--) if (ids.includes(tx[i].id)) tx.splice(i, 1) },
    setCategory: async (id, categoryId, remember) => {
      const x = tx.find(y => y.id === id)
      Object.assign(x, { category_id: categoryId, needs_review: false })
      if (remember && x.merchant) {
        const m = merchantOf(x.merchant)
        if (m) prefs = [...prefs.filter(p => p.merchant_id !== m.id), { merchant_id: m.id, category_id: categoryId }]
        else { const p = norm(x.merchant); rules.splice(0, rules.length, ...rules.filter(y => y.pattern !== p), { pattern: p, category_id: categoryId }) }
        tx.filter(y => y.needs_review && (m ? merchantOf(y.merchant) === m : norm(y.merchant) === norm(x.merchant)))
          .forEach(y => Object.assign(y, { category_id: categoryId, needs_review: false }))
      }
    },
    recurring: async () => clone(rec),
    saveRecurring: async (r) => {
      if (r.id) Object.assign(rec.find(y => y.id === r.id), r)
      else rec.push({ next_index: 0, active: true, ...r, id: uid() })
    },
    deleteRecurring: async (id) => {
      for (let i = tx.length - 1; i >= 0; i--) if (tx[i].recurring_id === id && tx[i].status === 'pending') tx.splice(i, 1)
      rec.splice(rec.findIndex(y => y.id === id), 1)
    },
    tokens: async () => clone(tokens.filter(x => !x.revoked_at)),
    createToken: async (label) => {
      const token = 'quid_' + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')
      tokens.push({ id: uid(), label, created_at: new Date().toISOString(), last_used_at: null, revoked_at: null })
      return token
    },
    revokeToken: async (id) => { tokens.find(x => x.id === id).revoked_at = new Date().toISOString() }
  }
}
