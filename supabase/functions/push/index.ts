// @ts-nocheck

// Quid · Edge Function "push": invia le notifiche a iPhone e browser (Web Push, RFC 8291 + 8292).
// Nessuna libreria esterna. Le chiavi VAPID si generano da sole al primo avvio e restano nel database.
//
//  GET  → chiave pubblica, serve all'app per attivare le notifiche
//  POST { id } → invia il messaggio in coda con quell'identificativo, una volta sola.
//         Chi non conosce un identificativo valido (casuale, lo crea il database) non ottiene nulla.
//
// Pubblicazione: "Verify JWT" va disattivato (vedi docs/notifiche.md).

const APP_URL = 'https://jumpi00.github.io/quid/'
const env = (k) => globalThis.Deno?.env.get(k)

const enc = new TextEncoder()
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) { out.set(p, i); i += p.length }
  return out
}
export const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))

// ---------------------------------------------------------------- cifratura

async function hkdf (salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

// solo il dispositivo dell'utente può leggere il contenuto, non Apple né Google
export async function encrypt (text, p256dh, auth) {
  const uaPublic = unb64(p256dh)
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' }
  const eph = await crypto.subtle.generateKey(ecdh, true, ['deriveBits'])
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))
  const peer = await crypto.subtle.importKey('raw', uaPublic, ecdh, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, eph.privateKey, 256))
  const ikm = await hkdf(unb64(auth), shared, join(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12)
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(enc.encode(text), Uint8Array.of(2))))
  return join(salt, Uint8Array.of(0, 0, 16, 0, asPublic.length), asPublic, body)
}

export async function newKeys () {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  return {
    public: b64(await crypto.subtle.exportKey('raw', pair.publicKey)),
    private: await crypto.subtle.exportKey('jwk', pair.privateKey)
  }
}

export async function vapid (endpoint, keys) {
  const part = (o) => b64(enc.encode(JSON.stringify(o)))
  const unsigned = part({ typ: 'JWT', alg: 'ES256' }) + '.' +
    part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP_URL })
  const key = await crypto.subtle.importKey('jwk', keys.private, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned))
  return `vapid t=${unsigned}.${b64(sig)}, k=${keys.public}`
}

// formato "dichiarativo": su iOS 18.4+ il tocco apre direttamente l'indirizzo in navigate
export const payload = (m) => JSON.stringify({
  web_push: 8030,
  notification: { title: m.title, body: m.body, lang: 'it', navigate: new URL(m.path, APP_URL).href }
})

// ---------------------------------------------------------------- database

async function rpc (name, args = {}) {
  let key = ''
  try { key = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default || '' } catch { /* progetto con le chiavi vecchie */ }
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY')
  const headers = { 'Content-Type': 'application/json', apikey: key || legacy }
  if (!key) headers.Authorization = 'Bearer ' + legacy
  const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${name}`, { method: 'POST', headers, body: JSON.stringify(args) })
  if (!r.ok) throw new Error(`${name}: ${r.status}`)
  const t = await r.text()
  return t ? JSON.parse(t) : null
}

async function getKeys () {
  const saved = await rpc('push_keys')
  if (saved) return saved
  const fresh = await newKeys()
  return rpc('push_keys', { p_public: fresh.public, p_private: fresh.private })
}

async function sendOne (sub, text, keys) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: await vapid(sub.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high'
      },
      body: await encrypt(text, sub.p256dh, sub.auth)
    })
    await r.body?.cancel()
    if (r.ok) return true
    if (r.status === 404 || r.status === 410) { await rpc('push_drop', { p_endpoint: sub.endpoint }); return false }
    console.error('push', new URL(sub.endpoint).host, r.status)
    if (r.status < 500) return false
  }
  return false
}

export async function handler (req) {
  const cors = { 'Access-Control-Allow-Origin': new URL(APP_URL).origin, 'Cache-Control': 'no-store' }
  const json = (o, status = 200) => Response.json(o, { status, headers: cors })
  try {
    if (req.method === 'GET') return json({ key: (await getKeys()).public })
    if (req.method !== 'POST') return json({ error: 'metodo' }, 405)
    const id = (await req.json().catch(() => null))?.id
    if (!/^[0-9a-f-]{36}$/.test(String(id))) return json({ error: 'id' }, 400)
    const m = await rpc('push_claim', { p_id: id })
    if (!m) return json({ error: 'non trovato' }, 404)
    const keys = await getKeys()
    const res = await Promise.allSettled(m.subs.map(s => sendOne(s, payload(m), keys)))
    return json({ sent: res.filter(r => r.value === true).length })
  } catch (e) {
    console.error(e)
    return json({ error: 'errore interno' }, 500)
  }
}

globalThis.Deno?.serve(handler)
