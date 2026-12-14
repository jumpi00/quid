// Service worker di Quid: solo notifiche. Nessuna cache, quindi non può mostrare versioni vecchie dell'app.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  // iOS 18.4+: la notifica "dichiarativa" la mostra il sistema, e il tocco apre da solo la pagina giusta
  if (e.notification) return
  let n = {}
  try { n = e.data.json().notification || {} } catch {}
  e.waitUntil(self.registration.showNotification(n.title || 'Quid', {
    body: n.body || '', lang: 'it', icon: 'icons/icon-192.png', data: { url: n.navigate || './' }
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL(e.notification.data?.url || './', self.registration.scope)
  if (url.origin !== self.location.origin) return
  const open = url.searchParams.get('open') || ''
  e.waitUntil((async () => {
    // su alcune versioni di iOS l'app si apre ma perde l'indirizzo: la destinazione resta scritta qui e l'app la legge
    const c = await caches.open('quid-open')
    await c.put('target', new Response(JSON.stringify({ open, at: Date.now() })))
    const win = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0]
    if (win) {
      try { await win.focus(); win.postMessage({ quid: 'open' }); return } catch {}
    }
    await self.clients.openWindow(url.href)
  })())
})
