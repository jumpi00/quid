// Grafici della Home: scelta (salvata su questo dispositivo), schede da scorrere e disegno con Chart.js.
// La ciambella resta quella disegnata in app.js; Chart.js si scarica solo se serve.
const LIB = './vendor/chart.js?v=202612221152'
const STORE = 'quid-grafici'

const mini = (d) => `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${d}</svg>`
export const CHARTS = {
  donut: { name: 'Ciambella', sub: 'Quanto pesa ogni categoria', icon: mini('<path d="M10 4.2A5.8 5.8 0 1 1 4.2 10" fill="none" stroke="currentColor" stroke-width="3.6"/><path d="M4.4 7.6A5.8 5.8 0 0 1 7.6 4.4" fill="none" stroke="currentColor" stroke-width="3.6"/>') },
  treemap: { name: 'Treemap', sub: 'Riquadri grandi quanto la spesa', icon: mini('<path d="M3 4.2A1.2 1.2 0 0 1 4.2 3H9v14H4.2A1.2 1.2 0 0 1 3 15.8ZM11 3h4.8A1.2 1.2 0 0 1 17 4.2V10h-6ZM11 12h6v3.8a1.2 1.2 0 0 1-1.2 1.2H11Z" fill="currentColor"/>') },
  andamento: { name: 'Andamento del mese', sub: 'Spesa che si somma, con il mese prima', icon: mini('<path d="M2.5 15.5 7 10.5l3.5 2.5 7-8.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>') },
  giorni: { name: 'Giorno per giorno', sub: 'Quanto hai speso ogni giorno', icon: mini('<path d="M3.5 16v-5M7.8 16V5M12.2 16V9M16.5 16v-3" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>') },
  mesi: { name: 'Entrate e spese', sub: 'Gli ultimi 6 mesi a confronto', icon: mini('<path d="M3.5 16V5M7 16v-6M13 16V7M16.5 16v-4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>') },
  categorie: { name: 'Classifica categorie', sub: 'Le categorie in ordine, con gli importi', icon: mini('<path d="M4 4.5h12M4 10h8M4 15.5h4.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>') }
}

let memory = null
export function chosen (demo) {
  let list = memory
  if (!demo) { try { list = JSON.parse(localStorage.getItem(STORE)) } catch {} }
  list = Array.isArray(list) ? [...new Set(list)].filter(k => Object.hasOwn(CHARTS, k)) : []
  return list.length ? list : ['donut']
}
export function choose (list, demo) {
  memory = list
  if (!demo) localStorage.setItem(STORE, JSON.stringify(list))
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// numeri di ogni grafico + frase per chi usa VoiceOver
function build (kind, d, { month, money }) {
  const y = month.getFullYear(); const m = month.getMonth()
  const spentOn = (yy, mm) => {
    const n = new Date(yy, mm + 1, 0).getDate(); const out = Array(n).fill(0)
    const pre = iso(new Date(yy, mm, 1)).slice(0, 8)
    d.range.forEach(t => { if (t.kind !== 'income' && t.occurred_on.startsWith(pre)) out[Number(t.occurred_on.slice(8, 10)) - 1] += Number(t.amount) })
    return out
  }
  const cur = new Date(y, m, 1).toLocaleDateString('it-IT', { month: 'long' })
  if (kind === 'andamento') {
    const now = spentOn(y, m); const before = spentOn(y, m - 1)
    const cum = (a) => { let s = 0; return a.map(v => (s += v)) }
    // nel mese in corso la linea si ferma a oggi (o all'ultima spesa, se è datata più avanti)
    const last = d.isCurrent ? Math.max(new Date().getDate(), now.findLastIndex(v => v > 0) + 1) : now.length
    const len = Math.max(now.length, before.length)
    return { labels: Array.from({ length: len }, (_, i) => i + 1), a: cum(now).slice(0, last), b: cum(before), last, names: [cur, d.prevName], value: money(d.total), empty: !d.total && !before.some(Boolean), text: `${cur}: ${money(d.total)}. Tutto ${d.prevName}: ${money(before.reduce((s, v) => s + v, 0))}.` }
  }
  if (kind === 'giorni') {
    const a = spentOn(y, m); const top = Math.max(...a); const day = a.indexOf(top) + 1
    return { labels: a.map((_, i) => i + 1), a, top, names: [cur], value: top ? `Massimo ${money(top)}` : '', empty: !top, text: top ? `Giorno con più spese: ${day} ${cur}, ${money(top)}.` : '' }
  }
  if (kind === 'mesi') {
    const six = d.months.slice(1)
    return { labels: six.map(x => x.d.toLocaleDateString('it-IT', { month: 'short' })), full: six.map(x => x.d.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })), a: six.map(x => x.spent), b: six.map(x => x.income), names: ['Spese', 'Entrate'], value: '', empty: !six.some(x => x.spent || x.income), text: six.map((x) => `${x.d.toLocaleDateString('it-IT', { month: 'long' })}: spese ${money(x.spent)}, entrate ${money(x.income)}`).join('. ') }
  }
  const used = d.rows.filter(r => r.spent > 0)
  const top = used.slice(0, used.length === 6 ? 6 : 5).map(r => [r.name, r.spent])
  if (used.length > 6) top.push([`Altre ${used.length - 5}`, used.slice(5).reduce((s, r) => s + r.spent, 0)])
  return { other: used.length > 6, labels: top.map(x => x[0]), a: top.map(x => x[1]), names: [cur], value: money(d.total), empty: !top.length, text: top.map(x => `${x[0]}: ${money(x[1])}`).join('. ') }
}

// ---- treemap: colonne affiancate, ogni riquadro è grande quanto la spesa
// divide la lista (già in ordine) in 1-3 colonne e tiene la divisione con i riquadri meno schiacciati
function columns (a, W = 353, H = 160) {
  const total = a.reduce((s, v) => s + v, 0)
  let best = null
  const score = (cols) => cols.reduce((sum, col) => {
    const part = col.reduce((s, i) => s + a[i], 0); const w = Math.max(W * part / total, 1)
    return sum + (w < 90 ? 3 : 0) + col.reduce((s, i) => { const h = H * a[i] / part; return s + Math.max(w / h, h / w) * a[i] / total + (h < 26 ? 1 : 0) }, 0)
  }, 0)
  const split = (from, cols) => {
    if (from === a.length) { const s = score(cols); if (!best || s < best.s) best = { s, cols }; return }
    if (cols.length === 3) return
    for (let to = from + 1; to <= Math.min(a.length, from + 4); to++) split(to, [...cols, Array.from({ length: to - from }, (_, i) => from + i)])
  }
  split(0, [])
  return best.cols
}
function treemap (x, { esc, money }) {
  if (x.empty) return '<div class="tree none"><p>Ancora nessun dato da mostrare.</p></div>'
  const whole = (v) => v < 0.5 ? '&lt;1 ' + esc(money(0).replace(/[\d.,\s]/g, '')) : esc(money(Math.round(v)).replace(/[.,]00(?!\d)/, ''))
  return `<div class="tree">${columns(x.a).map(col => `<div data-grow="${col.reduce((s, i) => s + x.a[i], 0)}">${col.map(i => `<button type="button" class="t${x.other && i === x.a.length - 1 ? 6 : i + 1}" data-grow="${x.a[i]}" data-tile="${i}" aria-label="${esc(x.labels[i])}: ${esc(money(x.a[i]))}"><span>${esc(x.labels[i])}</span><strong>${whole(x.a[i])}</strong></button>`).join('')}</div>`).join('')}</div>`
}
let watcher = null
function mountTree (box) {
  watcher?.disconnect()
  const tree = box.querySelector('.tree:not(.none)')
  if (!tree) return
  const { data, opt } = current
  tree.querySelectorAll('[data-grow]').forEach(e => { e.style.flexGrow = e.dataset.grow })
  const tiles = [...tree.querySelectorAll('button')]
  // riquadro basso: nome e importo sulla stessa riga; importo lungo: carattere più piccolo
  const fit = () => {
    tiles.forEach(t => { t.classList.remove('tight'); t.classList.toggle('low', t.offsetHeight < 50) })
    tiles.forEach(t => { const n = t.lastElementChild; t.classList.toggle('tight', n.scrollWidth > n.clientWidth) })
  }
  fit()
  watcher = new ResizeObserver(fit)
  watcher.observe(tree)
  tree.addEventListener('click', (e) => { const i = e.target.closest('[data-tile]')?.dataset.tile; if (i) opt.toast(`${data.treemap.labels[i]}: ${opt.money(data.treemap.a[i])}`) })
}

let current = null
export function carousel (list, d, opt) {
  const { esc, donut } = opt
  current = { d, opt, data: {} }
  const slide = (k) => {
    if (k === 'donut') return `<div class="slide" data-chart="donut" role="group" aria-label="${CHARTS.donut.name}">${donut}</div>`
    const x = current.data[k] = build(k, d, opt)
    if (k === 'treemap') return `<div class="slide" data-chart="treemap" role="group" aria-label="Treemap">${treemap(x, opt)}</div>`
    const legend = x.names.length > 1 ? `<span class="keys">${x.names.map((n, i) => `<span class="key k${i} ${k === 'andamento' ? 'ln' : ''}">${esc(n)}</span>`).join('')}</span>` : `<span class="keys">${esc(x.value)}</span>`
    return `<div class="slide" data-chart="${k}" role="group" aria-label="${CHARTS[k].name}">
      <div class="slide-top"><strong>${CHARTS[k].name}</strong>${legend}</div>
      <div class="plot">${x.empty ? '<p>Ancora nessun dato da mostrare.</p>' : `<canvas role="img" aria-label="${esc(x.text)}"></canvas>`}</div>
    </div>`
  }
  return `<div class="slides" ${list.length > 1 ? 'tabindex="0" role="region" aria-label="Grafici: scorri di lato per vedere gli altri"' : ''}>${list.map(slide).join('')}</div>
    ${list.length > 1 ? `<div class="dots">${list.map((k, i) => `<button data-slide="${i}" aria-label="${CHARTS[k].name}" ${i ? '' : 'aria-current="true"'}></button>`).join('')}</div>` : ''}`
}

let live = []
let at = '' // grafico in vista: resta lo stesso quando la Home si ridisegna
export async function mount (root) {
  live.forEach(c => c.destroy()); live = []
  const box = root.querySelector('.slides')
  if (!box) return
  const slides = [...box.children]; const dots = [...root.querySelectorAll('.dots button')]
  const mark = (i) => { at = slides[i]?.dataset.chart || ''; dots.forEach((b, k) => k === i ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')) }
  mountTree(box)
  const start = Math.max(0, slides.findIndex(s => s.dataset.chart === at))
  box.scrollLeft = start * box.clientWidth
  mark(start)
  box.addEventListener('scroll', () => mark(Math.min(slides.length - 1, Math.round(box.scrollLeft / box.clientWidth))), { passive: true })
  dots.forEach((b, i) => b.addEventListener('click', () => box.scrollTo({ left: i * box.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })))
  const todo = slides.filter(s => s.querySelector('canvas'))
  if (!todo.length) return
  const { data, opt } = current
  try {
    await Promise.all([import(LIB), document.fonts.load('500 11px "IBM Plex Sans"')])
  } catch {
    todo.forEach(s => { s.querySelector('.plot').innerHTML = '<p>Grafico non disponibile: controlla la connessione.</p>' })
    return
  }
  todo.forEach(s => { if (s.isConnected) live.push(draw(s.dataset.chart, s.querySelector('canvas'), data[s.dataset.chart], opt)) })
}

function draw (kind, canvas, x, { money, month }) {
  const css = getComputedStyle(document.documentElement); const c = (n) => css.getPropertyValue(n).trim()
  const ink = c('--testo'); const soft = c('--testo-2'); const main = c('--g2'); const second = c('--g4')
  const font = (weight, size = 11) => ({ family: '"IBM Plex Sans", sans-serif', size, weight })
  const short = (v) => v.toLocaleString('it-IT', { useGrouping: 'always' })
  const day = (i) => new Date(month.getFullYear(), month.getMonth(), i + 1).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'long' })
  const dayTicks = { callback: (_, i) => i === 0 || (i + 1) % 5 === 0 ? i + 1 : '', autoSkip: false, maxRotation: 0 }
  const scale = (extra = {}) => ({ border: { display: false }, grid: { display: false }, ...extra, ticks: { color: soft, font: font(500), padding: 4, ...extra.ticks } })
  const yMoney = scale({ beginAtZero: true, grid: { color: 'rgba(11, 53, 145, .12)', drawTicks: false }, ticks: { maxTicksLimit: 4, callback: short } })
  const label = {
    andamento: (i) => ` ${x.names[i.datasetIndex]}: ${money(i.parsed.y)}`,
    giorni: (i) => ` ${money(i.parsed.y)}`,
    mesi: (i) => ` ${x.names[i.datasetIndex]}: ${money(i.parsed.y)}`,
    categorie: (i) => ` ${money(i.parsed.x)}`
  }[kind]
  const title = { andamento: (i) => `Giorno ${i[0].label}`, giorni: (i) => day(i[0].dataIndex), mesi: (i) => x.full[i[0].dataIndex], categorie: (i) => i[0].label }[kind]
  const bar = (data, color, extra = {}) => ({ data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 18, ...extra })
  const line = (data, color, extra = {}) => ({ data, borderColor: color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, pointBackgroundColor: color, pointHoverBorderColor: c('--sfondo'), pointHoverBorderWidth: 2, cubicInterpolationMode: 'monotone', ...extra })
  const sets = {
    andamento: () => [
      line(x.a, main, { borderWidth: 2.5, fill: 'origin', backgroundColor: 'rgba(11, 53, 145, .1)', pointRadius: (p) => p.dataIndex === x.last - 1 ? 4 : 0 }),
      line(x.b, soft, { borderWidth: 1.5, borderDash: [4, 4] })
    ],
    giorni: () => [bar(x.a, x.a.map(v => v === x.top ? c('--g1') : second), { categoryPercentage: 1, barPercentage: 0.72, borderRadius: 3 })],
    mesi: () => [bar(x.a, main), bar(x.b, second)],
    categorie: () => [bar(x.a, x.a.map((_, i) => i ? second : main), { barThickness: 12 })]
  }[kind]()
  // importi scritti in fondo alle barre della classifica
  const amounts = { id: 'importi', afterDatasetsDraw (ch) {
    const g = ch.ctx; g.save(); g.fillStyle = ink; g.font = '600 11px "IBM Plex Sans", sans-serif'; g.textBaseline = 'middle'
    ch.getDatasetMeta(0).data.forEach((b, i) => g.fillText(money(x.a[i]), b.x + 6, b.y)); g.restore()
  } }
  const room = () => { const g = canvas.getContext('2d'); g.font = '600 11px "IBM Plex Sans", sans-serif'; return Math.max(...x.a.map(v => g.measureText(money(v)).width)) + 10 }
  const flat = kind === 'categorie'
  return new globalThis.Chart(canvas, {
    type: kind === 'andamento' ? 'line' : 'bar',
    data: { labels: x.labels, datasets: sets },
    plugins: flat ? [amounts] : [],
    options: {
      animation: false, responsive: true, maintainAspectRatio: false,
      indexAxis: flat ? 'y' : 'x',
      // solo tocco e mouse: il trascinamento serve a scorrere tra i grafici
      events: ['mousemove', 'mouseout', 'click'],
      interaction: { mode: 'index', intersect: false, axis: flat ? 'y' : 'x' },
      layout: { padding: flat ? { right: room() } : { top: 6, right: 4 } },
      scales: flat
        ? { x: { display: false, beginAtZero: true }, y: scale({ ticks: { color: ink, callback (v) { const l = this.getLabelForValue(v); return l.length > 18 ? l.slice(0, 17) + '…' : l } } }) }
        : { x: scale({ ticks: kind === 'mesi' ? {} : dayTicks }), y: yMoney },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: ink, titleFont: font(500), bodyFont: font(600, 12), padding: 10, cornerRadius: 8, boxPadding: 4, displayColors: x.names.length > 1, callbacks: { title, label, labelColor: (i) => { const k = [main, kind === 'mesi' ? second : soft][i.datasetIndex]; return { borderColor: c('--sfondo'), backgroundColor: k, borderWidth: 1, borderRadius: 2 } } } }
      }
    }
  })
}
