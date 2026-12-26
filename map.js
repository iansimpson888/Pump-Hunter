/* The map view of search results: price pins coloured by true cost, and the diversion drawn on the roads. */
let mode = store.get('mode', 'list'), rMap = null, rPins = null, rPath = null, rRun = 0, rWhole = null;
const rBox = document.createElement('div'); rBox.id = 'rmap'; rBox.setAttribute('role', 'region'); rBox.setAttribute('aria-label', 'Map of stations');
const fullLines = new WeakMap();      /* detailed road line for each route, kept in memory only */

/* Pounds per fill behind the best option, once the fuel to get there is counted. */
const GOOD = .5, FAIR = 2;
function grade(x, top) {
  const behind = top - x.c.net, unsure = x.o.state === 'closed' || (x.s.fl & 128 && set.fuel < 2);
  return behind <= GOOD ? (unsure ? 'fair' : 'good') : behind <= FAIR ? 'fair' : 'dear';
}
/* Which kinds of pin are switched on. A favourite shows if its own pill or its colour's pill is on;
   anything that may be closed also needs the closed pill. The chosen station always shows. */
const pinsOn = { good: true, fair: true, dear: true, fav: true, shut: true, ...store.get('pins', {}) };
const pinShows = (v, id, k) => id === v.sel || ((pinsOn[k.g] || (k.fav && pinsOn.fav)) && (!k.shut || pinsOn.shut));
function drawPills(v) {
  const all = [...v.kinds.values()], n = f => all.filter(f).length;
  const P = [['good', 'Best', n(k => k.g === 'good')], ['fair', 'Reasonable', n(k => k.g === 'fair')], ['dear', 'Dearer', n(k => k.g === 'dear')],
    ...(set.fav ? [['fav', '\u2605 ' + set.fav, n(k => k.fav)]] : []), ['shut', 'May be closed', n(k => k.shut)]];
  $('pills').innerHTML = P.filter(p => p[2]).map(([k, t, c]) => `<button data-pin="${k}" class="pill ${k}" aria-pressed="${!!pinsOn[k]}"${k === 'fav' ? ' ' + paintPill() : ''}>${esc(t)} ${c}</button>`).join('');
}
const paintPill = () => { const c = favColour(); return `style="--g:${c[0]};--gt:${c[1]}"`; };
function showPins(v) { for (const [id, m] of v.pins) { const on = pinShows(v, id, v.kinds.get(id)); if (on !== rPins.hasLayer(m)) on ? m.addTo(rPins) : rPins.removeLayer(m); } markPin(v); }
const markPin = v => { for (const [id, m] of v.pins) m.getElement()?.classList.toggle('sel', id === v.sel); };
function togglePin(v, k) { pinsOn[k] = !pinsOn[k]; store.set('pins', pinsOn); document.querySelector(`[data-pin="${k}"]`)?.setAttribute('aria-pressed', pinsOn[k]); showPins(v); }
const modeButtons = () => `<div class="seg" role="group" aria-label="View"><button data-mode="list" aria-pressed="${mode === 'list'}">List</button><button data-mode="map" aria-pressed="${mode === 'map'}">Map</button></div>`;
const mapSlot = () => `<div id="pills" role="group" aria-label="Stations to show"></div><div id="mapslot"></div>
  <div id="mapcard"></div><p id="mapmsg" class="small" role="status"></p><p class="dim small">Colours count the pump price and the fuel to get there: best is within 50p a fill of the top choice, reasonable is within £2. Tap a pin to see the drive in orange, or a pill to show or hide that kind. Times already allow for faster and slower roads, but not live traffic.</p>`;

async function drawResults(v, base, best) {
  const me = ++rRun, slot = $('mapslot'); slot.append(rBox);
  try { await abLoad(); } catch { $('mapmsg').textContent = 'The map could not load. Use the list instead.'; return; }
  if (me !== rRun || !$('mapslot')) return;
  if (!rMap) { rMap = L.map(rBox, { preferCanvas: true }); tiles().addTo(rMap); }
  rMap.invalidateSize(); rPins?.remove(); rPath?.remove(); rPath = null; rPins = L.layerGroup().addTo(rMap);
  const items = [...new Set([...v.it, ...v.favs])], sure = v.it.filter(x => x.o.state !== 'closed' && !(x.s.fl & 128 && set.fuel < 2));
  const top = Math.max(...(sure.length ? sure : items).map(x => x.c.net)), start = v.kind === 'near' ? v.o : v.R.a;
  if (v.kind === 'route') L.polyline(v.R.pts, { color: '#0b4ea2', weight: 4, opacity: .55, interactive: false }).addTo(rPins);
  v.pins = new Map(); v.kinds = new Map();
  /* Dearest first, so the good ones sit on top. */
  for (const x of items.sort((a, b) => a.c.net - b.c.net)) {
    const g = grade(x, top), label = g !== 'dear' || isFav(x.s);
    const m = L.marker([x.s.lat, x.s.lon], { title: `${x.s.name}, ${x.s.p.toFixed(1)}p`, zIndexOffset: { good: 2000, fair: 1000, dear: 0 }[g],
      icon: L.divIcon({ className: `pp ${g}${label ? '' : ' dot'}${x.o.state === 'closed' ? ' shut' : ''}`, html: label ? (isFav(x.s) ? '\u2605 ' : '') + x.s.p.toFixed(1) : '', iconSize: label ? [isFav(x.s) ? 64 : 50, 26] : [16, 16] }) });
    m.on('click', () => pickOnMap(v, x, base)); v.pins.set(x.s.id, m); v.kinds.set(x.s.id, { g, fav: isFav(x.s), shut: x.o.state === 'closed' });
  }
  drawPills(v);
  const dot = (p, c) => L.marker([p.lat, p.lon], { title: p.name, interactive: false, zIndexOffset: 3000, icon: L.divIcon({ className: c, iconSize: [18, 18] }) }).addTo(rPins);
  dot(start, 'me'); if (v.kind === 'route') dot(v.R.b, 'me end');
  rWhole = L.latLngBounds(v.kind === 'route' ? v.R.pts : [[start.lat, start.lon], ...v.it.map(x => [x.s.lat, x.s.lon])]);
  rMap.fitBounds(rWhole, { padding: [24, 24], maxZoom: 15 });
  pickOnMap(v, items.find(x => x.s.id === v.sel) || best, base);
}
const tiles = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });

/* Show one station: its card, and the road to it. */
async function pickOnMap(v, x, base) {
  const me = ++rRun, late = () => me !== rRun || view !== v || !$('mapcard'), msg = t => { $('mapmsg').innerHTML = t; };
  v.sel = x.s.id; $('mapcard').innerHTML = card(x, base); rPath?.remove(); rPath = L.layerGroup().addTo(rMap);
  showPins(v);
  document.querySelectorAll('.strip button').forEach(b => b.setAttribute('aria-pressed', b.dataset.fav === x.s.id));
  msg('Drawing the drive…');
  const here = L.latLng(x.s.lat, x.s.lon), road = async (...p) => { const j = await getJSON(`${OSRM}route/v1/driving/${p.map(pt).join(';')}?overview=full&geometries=polyline`); if (j?.code !== 'Ok') throw 0; return j.routes[0]; };
  const paint = l => { L.polyline(l, { color: '#fff', weight: 9, opacity: .9, interactive: false }).addTo(rPath); L.polyline(l, { color: '#e8590c', weight: 5, interactive: false }).addTo(rPath); };
  try {
    let lines, text;
    if (v.kind === 'near') {
      const r = await road(v.o, x.s); if (late()) return;
      lines = [decodeLine(r.geometry)];
      const mph = Math.round(r.distance / 1609.34 / (r.duration * set.pace / 3600));
      text = `The drive there: ${(r.distance / 1609.34).toFixed(1)} miles, about ${Math.max(1, Math.round(r.duration * set.pace / 60))} min, averaging ${mph}mph.`;
    } else {
      let own = fullLines.get(v.R);
      const [r, d] = await Promise.all([road(v.R.a, x.s, v.R.b), own ? null : road(v.R.a, v.R.b)]); if (late()) return;
      if (d) { own = decodeLine(d.geometry); fullLines.set(v.R, own); }
      lines = offRoute(decodeLine(r.geometry), own);
      text = lines.length && x.mi < .1 && x.min < 1 ? 'Barely off your route: the turn-off is in orange.' : lines.length ? `The diversion is in orange: ${x.mi.toFixed(1)} extra miles, about ${Math.max(1, Math.round(x.min))} extra min.` : 'Right on your route, so no diversion to show.';
    }
    lines.forEach(paint);
    const b = L.latLngBounds([here, here]); lines.forEach(l => b.extend(L.latLngBounds(l)));
    rMap.fitBounds(b, { padding: [36, 36], maxZoom: 15 });
    msg(`${text} <button data-whole>Show all</button>`);
  } catch { if (!late()) { rMap.panTo(here); msg(navigator.onLine ? 'Could not draw the drive just now.' : 'No signal, so the drive and map background may be missing.'); } }
}
/* The parts of a drive that leave the original route by more than about 50 metres. */
function offRoute(path, own) {
  const size = .0006, cell = (a, b) => Math.round(a / size) + ',' + Math.round(b / size * .6), near = new Set();
  const step = (p, q, f) => { const n = Math.max(1, Math.ceil(miles(p[0], p[1], q[0], q[1]) / .02)); for (let i = 0; i <= n; i++) f(p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n); };
  for (let i = 1; i < own.length; i++) step(own[i - 1], own[i], (a, b) => { const x = Math.round(a / size), y = Math.round(b / size * .6); for (let dx = -1; dx < 2; dx++) for (let dy = -1; dy < 2; dy++) near.add((x + dx) + ',' + (y + dy)); });
  const out = []; let run = null, last = null;
  for (let i = 1; i < path.length; i++) step(path[i - 1], path[i], (a, b) => {
    if (near.has(cell(a, b))) { if (run) { run.push([a, b]); out.push(run); run = null; } }
    else { run = run || (last ? [last] : []); run.push([a, b]); }
    last = [a, b];
  });
  if (run) out.push(run);
  return out.filter(l => l.length > 2);
}
