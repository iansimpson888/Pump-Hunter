/* The AdBlue tab: stations that list an AdBlue pump, on a map and in a list. */
const AB_SHOWN = 12;
let abMap = null, abLayer = null, abFrom = null, abRun = 0, abFor = null;
/* Your own verdicts, kept on this phone: station id -> { ok: true or false, on: when }. */
let abMarks = store.get('adblue', {}), abOnly = false, abLast = null;
const abWorks = s => abMarks[s.id]?.ok === true, abFails = s => abMarks[s.id]?.ok === false;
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
  const n = DATA ? abStations().filter(abWorks).length : 0; if (!n) abOnly = false;
  if (n) $('ab-places').append(mk(`Only my good ones (${n})`, abOnly, () => { abOnly = !abOnly; abGo(true, true); }));
}
function openAdblue() {
  abChips();
  if (!DATA) { abSay('Get the prices first, in the Prices tab. The AdBlue stations come with them.'); return; }
  if (abMap) abMap.invalidateSize();
  abGo(false);
}
async function abGo(again, here) {
  if (!DATA) return;
  if (!again && abFor === DATA && abFrom && !abFrom.gps) return;       /* nothing has changed */
  const me = ++abRun, stale = () => me !== abRun;                       /* a newer choice takes over from an older one */
  abChips(); abSay(abFrom && !abFrom.gps ? 'Finding AdBlue pumps…' : 'Finding your location…');
  try {
    let o = abFrom && (here || !abFrom.gps) ? abFrom : null, note = '';
    if (!o) try { o = await gps(); } catch (e) {
      o = abFrom || places[0]; if (!o) throw e;
      note = `${e.message} Showing ${o.gps ? 'your last location' : o.name} instead.`;
    }
    if (stale()) return;
    abFrom = o; abChips();
    const all = abStations().filter(s => !abOnly || abWorks(s)).map(s => ({ s, crow: miles(o.lat, o.lon, s.lat, s.lon) })).sort((a, b) => a.crow - b.crow);
    let near = all.slice(0, AB_SHOWN + 8);
    for (const x of near) { x.mi = x.crow * 1.3; x.min = x.mi / 28 * 60; x.est = true; }
    try { (await legs(o, o, near)).forEach((l, i) => l && Object.assign(near[i], { mi: l.d1, min: l.t1 * set.pace, est: false })); }
    catch { note = note || 'Distances are estimates, as the route service could not be reached.'; }
    if (stale()) return;
    near = near.sort((a, b) => a.min - b.min).slice(0, AB_SHOWN);
    for (const x of near) { x.eta = new Date(Date.now() + x.min * 6e4); x.o = openAt(x.s, x.eta); }
    abLast = { o, near, all }; abList();
    abFor = DATA; abSay(note);
    try { await abLoad(); if (stale()) return; abDraw(o, near, all); if (!navigator.onLine && !note) abSay('No signal, so the map background may be blank. The list still works.'); }
    catch { abSay('The map could not load. The list still works.'); }
  } catch (e) { if (!stale()) abSay(e.message || 'Something went wrong. Try again.'); }
}
const abList = open => { const n = abLast.near; $('ab-list').innerHTML = n.length ? n.map((x, i) => abRow(x, i, open === x.s.id)).join('') : '<p>No stations in the price file list an AdBlue pump.</p>'; };
$('ab-list').onclick = e => {
  const b = e.target.closest('[data-ok]'); if (!b) return;
  const id = b.dataset.id, ok = b.dataset.ok === '1';
  if (abMarks[id]?.ok === ok) delete abMarks[id]; else abMarks[id] = { ok, on: Date.now() };
  store.set('adblue', abMarks); abChips(); abList(id);
  $('ab-list').querySelector(`[data-id="${CSS.escape(id)}"][data-ok="${b.dataset.ok}"]`)?.focus({ preventScroll: true });
  if (abMap) abDraw(abLast.o, abLast.near, abLast.all, true);
};
function abRow(x, i, open) {
  const s = x.s, good = abWorks(s), bad = abFails(s), shut = x.o.state === 'closed', tags = [[1, 'Motorway services'], [8, 'Toilets'], [16, 'Water']].filter(t => s.fl & t[0]).map(t => t[1]);
  return `<details class="st ab${shut || bad ? ' shut' : ''}${good ? ' good' : ''}" id="ab-${i}"${open ? ' open' : ''}><summary><b>${i + 1}</b><span class="nm">${esc(abTitle(s))}</span><span class="ln">${x.est ? 'about ' : ''}${x.mi.toFixed(1)} mi, ${Math.max(1, Math.round(x.min))} min${good ? ' <i>Works with my van</i>' : bad ? ' <em>Doesn\'t fit</em>' : ''}${shut ? ' <em>May be closed</em>' : ''}</span></summary><div class="body">
  <p>${esc(x.o.text)}${shut ? `, so it may be shut when you arrive at ${clock(x.eta)}` : `. You'd arrive about ${clock(x.eta)}`}</p>
  <p>${esc([s.a1, s.city, s.pc].filter(Boolean).join(', '))}</p>${tags.length ? `<p>${tags.join(', ')}</p>` : ''}${s.P?.[0] ? `<p>Diesel here: ${s.P[0].toFixed(1)}p</p>` : ''}
  <div class="acts"><button data-id="${esc(s.id)}" data-ok="1" aria-pressed="${good}">Works with my van</button><button data-id="${esc(s.id)}" data-ok="0" aria-pressed="${bad}">Doesn't fit</button></div>
  ${good || bad ? `<p class="dim">You marked this on ${new Date(abMarks[s.id].on).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. Tap it again to clear.</p>` : ''}
  <p class="dim">The AdBlue price isn't in the government data.</p>
  <div class="acts">${s.tel ? `<a class="btn" href="tel:${esc(s.tel.replace(/[^\d+]/g, ''))}">Call</a>` : ''}<a class="btn" target="_blank" rel="noopener" href="${abDir(s)}">Directions</a></div></div></details>`;
}
function abDraw(o, near, all, still) {
  if (!abMap) {
    abMap = L.map('map', { preferCanvas: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(abMap);
  }
  abLayer?.remove(); abLayer = L.layerGroup().addTo(abMap);
  const pop = s => `<b>${esc(abTitle(s))}</b><br>${esc([s.city, s.pc].filter(Boolean).join(', '))}${abWorks(s) ? '<br>Works with my van' : abFails(s) ? "<br>Doesn't fit my van" : ''}<br><a target="_blank" rel="noopener" href="${abDir(s)}">Directions</a>`;
  const top = new Set(near.map(x => x.s));
  for (const x of all) if (!top.has(x.s)) L.circleMarker([x.s.lat, x.s.lon], { radius: 6, color: '#fff', weight: 1.5, fillColor: abWorks(x.s) ? '#1b7f3b' : abFails(x.s) ? '#6b7480' : '#0b4ea2', fillOpacity: .85 }).bindPopup(() => pop(x.s)).addTo(abLayer);
  near.forEach((x, i) => L.marker([x.s.lat, x.s.lon], { title: abTitle(x.s), zIndexOffset: 1000 - i, icon: L.divIcon({ className: 'pinno' + (abFails(x.s) || x.o.state === 'closed' ? ' off' : abWorks(x.s) ? ' ok' : ''), html: String(i + 1), iconSize: [30, 30] }) }).bindPopup(() => pop(x.s)).addTo(abLayer));
  L.marker([o.lat, o.lon], { title: o.name, interactive: false, zIndexOffset: 2000, icon: L.divIcon({ className: 'me', iconSize: [18, 18] }) }).addTo(abLayer);
  abMap.invalidateSize();
  if (!still) abMap.fitBounds(L.latLngBounds([[o.lat, o.lon], ...near.slice(0, 6).map(x => [x.s.lat, x.s.lon])]), { padding: [28, 28], maxZoom: 14 });
}
