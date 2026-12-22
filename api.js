// Accesso ai dati su Supabase. Tutte le query passano da RLS (solo i propri dati, solo con 2FA).

const ok = ({ data, error }) => {
  if (error) throw new Error(error.message)
  return data
}
const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]))
const TX_FIELDS = ['kind', 'amount', 'merchant', 'note', 'category_id', 'method_id', 'occurred_on', 'orig_amount', 'orig_currency']
const REC_FIELDS = ['name', 'amount', 'category_id', 'frequency', 'start_date', 'next_index', 'mode', 'active']

export function createApi (sb, url) {
  return {
    start: async () => ok(await sb.rpc('app_start')),

    // modalità riservata: 'off', 'ok' oppure 'locked' (attiva, ma su questo dispositivo manca la chiave giusta)
    vaultStatus: async () => ok(await sb.rpc('vault_status')),
    vaultEnable: async () => ok(await sb.rpc('vault_enable')),
    vaultDisable: async () => ok(await sb.rpc('vault_disable')),
    deleteAccount: async () => ok(await sb.rpc('delete_account')),

    categories: async () =>
      ok(await sb.from('categories').select('*').order('position').order('name')),
    saveCategory: async (c) => {
      const row = pick(c, ['name', 'budget', 'position', 'archived', 'color', 'icon'])
      return c.id
        ? ok(await sb.from('categories').update(row).eq('id', c.id))
        : ok(await sb.from('categories').insert(row))
    },

    // nome, foto e stile: legati all'account, separati dall'archivio delle spese
    profile: async () => ok(await sb.from('profiles').select('name,avatar,initials,cat_style').maybeSingle()) || {},
    saveProfile: async (p) => ok(await sb.from('profiles')
      .upsert(pick(p, ['name', 'avatar', 'initials', 'cat_style']), { onConflict: 'user_id' })),

    // elenco comune delle categorie e segnalazioni
    commonCategories: async () => ok(await sb.from('common_categories').select('*').order('position').order('name')),
    suggestions: async () => ok(await sb.from('suggestions').select('id,kind,merchant,category,target,icon,status,reply,created_at').order('created_at', { ascending: false }).limit(200)),
    sendSuggestion: async (s) => ok(await sb.rpc('send_suggestion', {
      p_kind: s.kind, p_merchant: s.merchant, p_category: s.category, p_target: s.target, p_icon: s.icon, p_note: s.note
    })),

    // solo admin: il database ricontrolla ogni volta
    adminPending: async () => ok(await sb.rpc('admin_pending')),
    adminSuggestions: async () => ok(await sb.rpc('admin_suggestions')),
    adminReview: async (id, accept, r = {}) => ok(await sb.rpc('admin_review', {
      p_id: id, p_accept: accept, p_reply: r.reply || null, p_name: r.name || null, p_alias: r.alias || null,
      p_category: r.category || null, p_icon: r.icon || null, p_color: r.color || null
    })),
    adminSaveCategory: async (c) => ok(await sb.rpc('admin_save_category', {
      p_id: c.id || null, p_name: c.name, p_icon: c.icon, p_color: c.color, p_starter: c.starter, p_active: c.active
    })),
    adminSaveMerchant: async (m) => ok(await sb.rpc('admin_save_merchant', {
      p_id: m.id || null, p_name: m.name, p_aliases: m.aliases, p_category: m.category || null, p_logo: m.logo || null
    })),
    adminPushOn: async (endpoint) => !!ok(await sb.from('admin_push').select('endpoint').eq('endpoint', endpoint).maybeSingle()),
    addAdminPush: async (s) => {
      const { error } = await sb.from('admin_push').insert({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth })
      if (error && error.code !== '23505') throw new Error(error.message)
    },
    removeAdminPush: async (endpoint) => ok(await sb.from('admin_push').delete().eq('endpoint', endpoint)),

    // valuta predefinita: senza impostazione è l'euro
    currency: async () => ok(await sb.from('user_settings').select('currency').maybeSingle())?.currency || 'EUR',
    setCurrency: async (currency, rate) => ok(await sb.rpc('set_currency', { p_currency: currency, p_rate: rate })),

    methods: async () =>
      ok(await sb.from('payment_methods').select('*').order('position').order('name')),
    saveMethod: async (m) => {
      const row = pick(m, ['name', 'type', 'position', 'archived', 'color'])
      return m.id
        ? ok(await sb.from('payment_methods').update(row).eq('id', m.id))
        : ok(await sb.from('payment_methods').insert(row))
    },
    deleteMethod: async (id) => ok(await sb.from('payment_methods').delete().eq('id', id)),

    month: async (from, to) =>
      ok(await sb.from('transactions').select('*')
        .eq('status', 'confirmed').gte('occurred_on', from).lte('occurred_on', to)
        .order('occurred_on', { ascending: false }).order('created_at', { ascending: false })),
    inbox: async () =>
      ok(await sb.from('transactions').select('*')
        .or('status.eq.pending,needs_review.eq.true,to_verify.eq.true')
        .order('occurred_on').order('created_at')),
    // a pagine: Supabase restituisce al massimo 1000 righe per richiesta
    all: async () => {
      const rows = []
      for (let i = 0; ; i += 1000) {
        const page = ok(await sb.from('transactions').select('*').order('occurred_on').order('created_at').order('id').range(i, i + 999))
        rows.push(...page)
        if (page.length < 1000) return rows
      }
    },
    getTx: async (id) => ok(await sb.from('transactions').select('*').eq('id', id).maybeSingle()),

    saveTx: async (t) => {
      const row = pick(t, TX_FIELDS)
      return t.id
        ? ok(await sb.from('transactions').update(row).eq('id', t.id))
        : ok(await sb.from('transactions').insert(row))
    },
    confirmTx: async (id, patch = {}) =>
      ok(await sb.from('transactions')
        .update({ ...pick(patch, TX_FIELDS), status: 'confirmed', needs_review: false }).eq('id', id)),
    verifyTx: async (id) => ok(await sb.from('transactions').update({ to_verify: false }).eq('id', id)),
    deleteTx: async (id) => ok(await sb.from('transactions').delete().eq('id', id)),
    deleteMany: async (ids) => ok(await sb.from('transactions').delete().in('id', ids)),
    setCategory: async (id, categoryId, remember) =>
      ok(await sb.rpc('set_category', { p_tx: id, p_category: categoryId, p_remember: remember })),

    isAdmin: async () => ok(await sb.rpc('is_admin')) === true,
    // categoria scelta per sé per una scheda comune
    // categorie ricordate per gli esercenti senza scheda, e come dimenticarne una
    rules: async () => ok(await sb.from('rules').select('pattern,category_id')),
    forgetCategory: async (merchantId, pattern) => merchantId
      ? ok(await sb.from('merchant_prefs').delete().eq('merchant_id', merchantId))
      : ok(await sb.from('rules').delete().eq('pattern', pattern)),
    merchantPrefs: async () => ok(await sb.from('merchant_prefs').select('merchant_id,category_id')),
    merchants: async () =>
      ok(await sb.from('merchants').select('*,merchant_aliases(label,pattern)').order('name'))
        .map(({ merchant_aliases: aliases, ...m }) => ({ ...m, aliases })),
    saveMerchant: async (m) => ok(await sb.rpc('save_merchant', {
      p_id: m.id || null, p_name: m.name, p_aliases: m.aliases, p_category: m.category_id, p_logo: m.logo,
      p_apply_past: m.applyPast
    })),
    deleteMerchant: async (id) => ok(await sb.from('merchants').delete().eq('id', id)),

    // notifiche push
    pushKey: async () => {
      const r = await fetch(url + '/functions/v1/push')
      const key = r.ok && (await r.json()).key
      if (!key) throw new Error('Il server delle notifiche non risponde')
      return key
    },
    savePush: async (s) => {
      const { error } = await sb.from('push_subscriptions').insert({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth })
      if (error && error.code !== '23505') throw new Error(error.message)   // 23505: già registrato
    },
    removePush: async (endpoint) => {
      ok(await sb.from('admin_push').delete().eq('endpoint', endpoint))   // chi non è admin non ha righe qui
      return ok(await sb.from('push_subscriptions').delete().eq('endpoint', endpoint))
    },
    testPush: async () => ok(await sb.rpc('push_test')),

    watch: async () =>
      ok(await sb.from('watch_merchants').select('id,label,pattern').order('label')),
    addWatch: async (label) => {
      const { error } = await sb.from('watch_merchants').insert({ label })
      if (error && error.code === '23505') throw new Error('È già nell’elenco')
      if (error) throw new Error(error.message)
    },
    removeWatch: async (id) => ok(await sb.from('watch_merchants').delete().eq('id', id)),

    recurring: async () =>
      ok(await sb.from('recurring').select('*').order('name')),
    saveRecurring: async (r) => {
      const row = pick(r, REC_FIELDS)
      return r.id
        ? ok(await sb.from('recurring').update(row).eq('id', r.id))
        : ok(await sb.from('recurring').insert(row))
    },
    deleteRecurring: async (id) => {
      ok(await sb.from('transactions').delete().eq('recurring_id', id).eq('status', 'pending'))
      return ok(await sb.from('recurring').delete().eq('id', id))
    },

    tokens: async () =>
      ok(await sb.from('ingest_tokens').select('id,label,created_at,last_used_at,revoked_at')
        .is('revoked_at', null).order('created_at')),
    createToken: async (label) => ok(await sb.rpc('create_ingest_token', { p_label: label })),
    revokeToken: async (id) =>
      ok(await sb.from('ingest_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', id))
  }
}
