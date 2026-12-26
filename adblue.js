/* The AdBlue tab: stations that list an AdBlue pump, on a map and in a list. */
const AB_SHOWN = 12;
let abMap = null, abLayer = null, abFrom = null, abRun = 0, abFor = null;
const abSay = t => { $('ab-msg').innerHTML = t ? `<p class="note">${esc(t)}</p>` : ''; };
const abStations = () => DATA.list.filter(s => s.fl & 64 && (set.costco || !/costco/i.test(s.brand + s.name)));
const abTitle = s => s.brand && !norm(s.name).includes(' ' + norm(s.brand).trim().split(' ')[0] + ' ') ? s.brand + ', ' + s.name : s.name;
const abDir = s => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent([s.name, s.a1, s.city, s.pc].filter(Boolean).join(', '));

/* Leaflet is only loaded the first time the tab is opened. */
const abLoad = () => window.L ? Promise.resolve() : new Promise((ok, no) => {
  const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'leaflet.css'; document.head.append(c);
  const s = document.createElement('script'); s.src = 'leaflet.js'; s.onload = ok; s.onerror = no; document.body.append(s);
});
function abChips() {
  const mk = (t, on, f) => { const b = document.createElement('button'); b.textContent = t; b.setAttribute('aria-pressed', on); b.onclick = f; return b; };
  $('ab-places').replaceChildren(mk('My location', !abFrom || !!abFrom.gps, () => { abFrom = null; abGo(true); }),
    ...places.map(p => mk(p.name, abFrom?.name === p.name, () => { abFrom = p; abGo(true); })));
}
function openAdblue() {
  abChips();
  if (!DATA) { abSay('Get the prices first, in the Prices tab. The AdBlue stations come with them.'); return; }
  if (abMap) abMap.invalidateSize();
  abGo(false);
}
async function abGo(again) {
  if (!DATA) return;
  if (!again && abFor === DATA && abFrom && !abFrom.gps) return;       /* nothing has changed */
  const me = ++abRun, stale = () => me !== abRun;                       /* a newer choice takes over from an older one */
  abChips(); abSay(abFrom && !abFrom.gps ? 'Finding AdBlue pumps…' : 'Finding your location…');
  try {
    let o = abFrom && !abFrom.gps ? abFrom : null, note = '';
    if (!o) try { o = await gps(); } catch (e) {
      o = abFrom || places[0]; if (!o) throw e;
      note = `${e.message} Showing ${o.gps ? 'your last location' : o.name} instead.`;
    }
    if (stale()) return;
    abFrom = o; abChips();
    const all = abStations().map(s => ({ s, crow: miles(o.lat, o.lon, s.lat, s.lon) })).sort((a, b) => a.crow - b.crow);
    let near = all.slice(0, AB_SHOWN + 8);
    for (const x of near) { x.mi = x.crow * 1.3; x.min = x.mi / 28 * 60; x.est = true; }
    try { (await legs(o, o, near)).forEach((l, i) => l && Object.assign(near[i], { mi: l.d1, min: l.t1 * set.pace, est: false })); }
    catch { note = note || 'Distances are estimates, as the route service could not be reached.'; }
    if (stale()) return;
    near = near.sort((a, b) => a.min - b.min).slice(0, AB_SHOWN);
    for (const x of near) { x.eta = new Date(Date.now() + x.min * 6e4); x.o = openAt(x.s, x.eta); }
    $('ab-list').innerHTML = near.length ? near.map(abRow).join('') : '<p>No stations in the price file list an AdBlue pump.</p>';
    abFor = DATA; abSay(note);
    try { await abLoad(); if (stale()) return; abDraw(o, near, all); if (!navigator.onLine && !note) abSay('No signal, so the map background may be blank. The list still works.'); }
    catch { abSay('The map could not load. The list still works.'); }
  } catch (e) { if (!stale()) abSay(e.message || 'Something went wrong. Try again.'); }
}
function abRow(x, i) {
  const s = x.s, shut = x.o.state === 'closed', tags = [[1, 'Motorway services'], [8, 'Toilets'], [16, 'Water']].filter(t => s.fl & t[0]).map(t => t[1]);
  return `<details class="st ab${shut ? ' shut' : ''}" id="ab-${i}"><summary><b>${i + 1}</b><span class="nm">${esc(abTitle(s))}</span><span class="ln">${x.est ? 'about ' : ''}${x.mi.toFixed(1)} mi, ${Math.max(1, Math.round(x.min))} min${shut ? ' <em>May be closed</em>' : ''}</span></summary><div class="body">
  <p>${esc(x.o.text)}${shut ? `, so it may be shut when you arrive at ${clock(x.eta)}` : `. You'd arrive about ${clock(x.eta)}`}</p>
  <p>${esc([s.a1, s.city, s.pc].filter(Boolean).join(', '))}</p>${tags.length ? `<p>${tags.join(', ')}</p>` : ''}${s.P?.[0] ? `<p>Diesel here: ${s.P[0].toFixed(1)}p</p>` : ''}
  <p class="dim">The AdBlue price isn't in the government data.</p>
  <div class="acts">${s.tel ? `<a class="btn" href="tel:${esc(s.tel.replace(/[^\d+]/g, ''))}">Call</a>` : ''}<a class="btn" target="_blank" rel="noopener" href="${abDir(s)}">Directions</a></div></div></details>`;
}
function abDraw(o, near, all) {
  if (!abMap) {
    abMap = L.map('map', { preferCanvas: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(abMap);
  }
  abLayer?.remove(); abLayer = L.layerGroup().addTo(abMap);
  const pop = s => `<b>${esc(abTitle(s))}</b><br>${esc([s.city, s.pc].filter(Boolean).join(', '))}<br><a target="_blank" rel="noopener" href="${abDir(s)}">Directions</a>`;
  const top = new Set(near.map(x => x.s));
  for (const x of all) if (!top.has(x.s)) L.circleMarker([x.s.lat, x.s.lon], { radius: 6, color: '#fff', weight: 1.5, fillColor: '#0b4ea2', fillOpacity: .85 }).bindPopup(() => pop(x.s)).addTo(abLayer);
  near.forEach((x, i) => L.marker([x.s.lat, x.s.lon], { title: abTitle(x.s), zIndexOffset: 1000 - i, icon: L.divIcon({ className: 'pinno' + (x.o.state === 'closed' ? ' off' : ''), html: String(i + 1), iconSize: [30, 30] }) }).bindPopup(() => pop(x.s)).addTo(abLayer));
  L.marker([o.lat, o.lon], { title: o.name, interactive: false, zIndexOffset: 2000, icon: L.divIcon({ className: 'me', iconSize: [18, 18] }) }).addTo(abLayer);
  abMap.invalidateSize();
  abMap.fitBounds(L.latLngBounds([[o.lat, o.lon], ...near.slice(0, 6).map(x => [x.s.lat, x.s.lon])]), { padding: [28, 28], maxZoom: 14 });
}
