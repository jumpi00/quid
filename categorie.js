// Categorie: nomi, icone e colori usati sia dall'app sia dal pannello admin.

// le icone seguono il nome originale della categoria, così restano giuste anche se la rinomini
export const CAT_ICONS = { Spesa: 'grocery', 'Ristoranti e bar': 'restaurant', Ristoranti: 'restaurant', Bar: 'bar', Trasporti: 'transport', Casa: 'home', Bollette: 'utilities', Abbonamenti: 'subscription', Salute: 'health', Shopping: 'shopping', Svago: 'leisure', Viaggi: 'travel', Regali: 'gift', Altro: 'other' }
// icone tra cui scegliere, con il nome letto da VoiceOver
export const CAT_PICK = { grocery: 'Spesa', restaurant: 'Ristorante', bar: 'Bar', transport: 'Trasporti', home: 'Casa', utilities: 'Bollette', subscription: 'Abbonamenti', health: 'Salute', shopping: 'Shopping', leisure: 'Svago', travel: 'Viaggi', gift: 'Regali', coins: 'Monete', landmark: 'Banca', 'book-open': 'Libro', smartphone: 'Telefono', tag: 'Etichetta', other: 'Altro' }
export const HUES = { verde: 'Verde', arancio: 'Arancio', crema: 'Crema', lilla: 'Lilla', marrone: 'Marrone', giallo: 'Giallo', viola: 'Viola', turchese: 'Turchese', rosa: 'Rosa', lime: 'Lime', azzurro: 'Azzurro', corallo: 'Corallo', grigio: 'Grigio' }
export const CAT_HUES = { Spesa: 'verde', 'Ristoranti e bar': 'arancio', Ristoranti: 'arancio', Bar: 'crema', Trasporti: 'lilla', Casa: 'marrone', Bollette: 'giallo', Abbonamenti: 'viola', Salute: 'turchese', Shopping: 'rosa', Svago: 'lime', Viaggi: 'azzurro', Regali: 'corallo' }

// stessa logica di normalize_merchant in SQL: "McDonald's Milano" -> "mcdonalds milano"
export const normMerchant = (t) => String(t ?? '').toLowerCase()
  .replace(/[àáâä]/g, 'a').replace(/[èéêë]/g, 'e').replace(/[ìíîï]/g, 'i').replace(/[òóôö]/g, 'o').replace(/[ùúûü]/g, 'u')
  .replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

// tipi di segnalazione
export const KINDS = { category: 'Categoria sbagliata', missing: 'Categoria che manca', name: 'Nome', icon: 'Icona' }

// ---- immagini: ridotte sul dispositivo e trasformate in testo, nessun indirizzo esterno
export async function loadImage (file) {
  const src = await new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('Immagine non leggibile'))
    r.readAsDataURL(file)
  })
  const img = new Image()
  img.src = src
  try { await img.decode() } catch { throw new Error('Immagine non leggibile') }
  return img
}
export async function readLogo (file) {
  const img = await loadImage(file)
  const c = document.createElement('canvas'); c.width = c.height = 96
  const g = c.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, 96, 96)
  const k = Math.min(96 / img.naturalWidth, 96 / img.naturalHeight)
  const w = img.naturalWidth * k; const h = img.naturalHeight * k
  g.drawImage(img, (96 - w) / 2, (96 - h) / 2, w, h)
  const png = c.toDataURL('image/png')
  return png.length <= 40000 ? png : c.toDataURL('image/jpeg', 0.85)
}
