const VERSION = 18, RELEASED = '26 December 2026'; /* keep VERSION in step with sw.js */
const $ = i => document.getElementById(i);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('dd-' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('dd-' + k, JSON.stringify(v)); } catch { say('Your phone would not save that. Its storage may be full.'); } } };
/* A phone that has never saved anything gets the welcome screen. Read before anything is stored. */
const NEW = (() => { try { return !Object.keys(localStorage).some(k => k.startsWith('dd-')); } catch { return false; } })();
let set = { mpg: 38, litres: 50, cmpg: 42, clitres: 35, pace: 1.1, costco: false, fav: 'Tesco', favr: 10, tesco: .5, fuel: 0, ...store.get('set', {}) };
const FUELS = ['diesel', 'premium diesel', 'unleaded'];
/* The vehicle for the chosen fuel, in the shape the sums expect. */
const veh = () => set.fuel === 2 ? { mpg: set.cmpg, litres: set.clitres, fav: set.fav } : { mpg: set.mpg, litres: set.litres, fav: set.fav };
const isFav = s => isBrand(s, set.fav);
/* Point every station's working price at the chosen fuel. Files loaded before version 4 hold diesel only. */
function useFuel() {
  if (!DATA) return;
  DATA.oldFile = !DATA.avgs;
  const f = DATA.oldFile ? 0 : set.fuel;
  if (!DATA.oldFile) for (const s of DATA.list) s.p = s.P[f];
  DATA.avgNow = DATA.oldFile ? DATA.avg : DATA.avgs[f];
}
const needsReload = () => DATA?.oldFile && set.fuel > 0;
const RELOAD = 'Your price file was loaded by an older version of the app, which only kept diesel. Load the file again to add premium diesel and unleaded.';
let places = store.get('places', []), routes = store.get('routes', []), DATA = null, view = null, tab = 'near', busy = false;

/* ---- the price file lives in IndexedDB ---- */
const idb = () => new Promise((ok, no) => { const r = indexedDB.open('diesel', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const dbGet = async k => { const d = await idb(); return new Promise((ok, no) => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); };
const dbPut = async (k, v) => { const d = await idb(); return new Promise((ok, no) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = () => no(t.error); }); };

const say = t => { $('msg').innerHTML = t ? `<p class="note">${esc(t)}</p>` : ''; };
const gbp = v => '£' + Math.abs(v).toFixed(2);
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const clock = d => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
function ago(t) { const h = (Date.now() - t) / 36e5; return h < 1 ? 'under an hour ago' : h < 48 ? plural(Math.round(h), 'hour') + ' ago' : plural(Math.round(h / 24), 'day') + ' ago'; }

function showAge() {
  if (!DATA) { $('age').textContent = 'No prices loaded yet'; $('data').innerHTML = ''; return; }
  const t = DATA.asOf || DATA.loadedAt, old = Date.now() - t > 36 * 36e5, k = DATA.skipped;
  $('age').textContent = `Prices from ${ago(t)}` + (old ? '. Refresh before relying on them' : '');
  $('data').innerHTML = `<h2>${DATA.list.length.toLocaleString('en-GB')} stations loaded</h2><p>${DATA.src === 'auto' ? 'Downloaded automatically.' : 'From a file you loaded.'} UK average: ${DATA.avgs ? DATA.avgs.map((a, i) => FUELS[i] + ' ' + a.toFixed(1) + 'p').join(', ') : 'diesel ' + DATA.avg.toFixed(1) + 'p'}. Latest update in the file: ${new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.</p>
  <p class="dim small">Left out: ${k.nofuel ?? k.nodiesel} stations with none of these fuels, ${k.price} unbelievable prices, ${k.place} stations with a map position that doesn't match their postcode. ${k.mixed ? `${k.mixed} stations seem to have standard and premium diesel mixed up, so they are corrected and marked. ` : ''}${k.closed} permanently closed stations are hidden, with a button in your results to show them.</p>`;
}

/* ---- finding places ---- */
async function getJSON(u) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 12000);
  try { const r = await fetch(u, { signal: c.signal }); if (r.status === 404) return null; if (!r.ok) throw Error(r.status); return await r.json(); } finally { clearTimeout(t); }
}
async function lookup(q) {
  q = q.trim(); const pc = q.toUpperCase().replace(/\s+/g, '');
  const saved = places.find(p => p.name.toLowerCase() === q.toLowerCase()); if (saved) return [saved];
  const full = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(pc), part = /^[A-Z]{1,2}\d[A-Z\d]?$/.test(pc);
  try {
    if (full || part) { const r = await getJSON(`https://api.postcodes.io/${full ? 'postcodes' : 'outcodes'}/${pc}`); if (r?.result?.latitude) return [{ name: q.toUpperCase(), lat: r.result.latitude, lon: r.result.longitude }]; }
    else { const r = await getJSON('https://api.postcodes.io/places?limit=6&q=' + encodeURIComponent(q)); if (r?.result?.length) return r.result.map(x => ({ name: [x.name_1, x.name_2].find(n => n?.toLowerCase().startsWith(q.toLowerCase())) || x.name_1, sub: x.county_unitary || x.district_borough || x.region || x.country, lat: x.latitude, lon: x.longitude })); }
  } catch { /* no signal: use the stations' own addresses below */ }
  const mean = a => ({ name: q, lat: median(a.map(s => s.lat)), lon: median(a.map(s => s.lon)), rough: true });
  const L = DATA.list, sq = s => s.pc.replace(/\s/g, '');
  let m = [];
  if (full) m = L.filter(s => sq(s) === pc);
  if (!m.length && (full || part)) { const o = full ? pc.slice(0, -3) : pc; m = L.filter(s => sq(s).slice(0, -3) === o); }
  if (!m.length && !full && !part) m = L.filter(s => s.city.toLowerCase() === q.toLowerCase());
  return m.length ? [mean(m)] : [];
}
const gps = () => new Promise((ok, no) => {
  if (!navigator.geolocation) return no(Error('This browser has no location support.'));
  navigator.geolocation.getCurrentPosition(p => ok({ name: 'My location', lat: p.coords.latitude, lon: p.coords.longitude, gps: true }),
    e => no(Error(e.code === 1 ? 'Location is blocked. Allow it for this site in your browser settings, or type a town or postcode.' : 'Could not get a location fix. Try again outside, or type a town or postcode.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
});
/* Turns a text box into a place, or shows choices when a name is ambiguous. */
const chosen = {};
async function resolve(id) {
  const q = $(id).value.trim();
  if (chosen[id]?.q === q) return chosen[id].p;
  if (!q) { say('Type a town or postcode first.'); $(id).focus(); return null; }
  const r = await lookup(q);
  if (!r.length) { say(`Could not find “${q}”. Check the spelling, or use a postcode.${navigator.onLine ? '' : ' With no signal, only places in the price file can be found.'}`); return null; }
  if (r.length === 1) { chosen[id] = { q, p: r[0] }; return r[0]; }
  say('Several places match. Tap the right one.');
  $(id + '-pick').replaceChildren(...r.map(p => { const b = document.createElement('button'); b.textContent = p.name + (p.sub ? ', ' + p.sub : ''); b.onclick = () => { $(id).value = b.textContent; chosen[id] = { q: b.textContent, p: { ...p, name: b.textContent } }; $(id + '-pick').replaceChildren(); (id === 'near-q' ? goNear : goRoute)(); }; return b; }));
  return null;
}
for (const id of ['near-q', 'r-a', 'r-b']) $(id).addEventListener('input', () => { delete chosen[id]; $(id + '-pick').replaceChildren(); });

/* ---- drive times ---- */
const OSRM = 'https://router.project-osrm.org/';
const pt = p => p.lon.toFixed(5) + ',' + p.lat.toFixed(5);
async function legs(a, b, items) {
  const all = [];
  for (let i = 0; i < items.length; i += 95) all.push(...await legsOnce(a, b, items.slice(i, i + 95)));
  return all;
}
async function legsOnce(a, b, items) {
  const u = (pts, k) => `${OSRM}table/v1/driving/${pts.map(pt).join(';')}?${k}&annotations=duration,distance`;
  const S = items.map(x => x.s), n = S.length;
  const [o, r] = await Promise.all([getJSON(u([a, ...S], 'sources=0')), getJSON(u([...S, b], 'destinations=' + n))]);
  if (o?.code !== 'Ok' || r?.code !== 'Ok') throw Error('routing');
  return items.map((x, i) => {
    const t1 = o.durations[0][i + 1], t2 = r.durations[i][0], d1 = o.distances[0][i + 1], d2 = r.distances[i][0];
    return [t1, t2, d1, d2].some(v => v == null) ? null : { t1: t1 / 60, t: (t1 + t2) / 60, d1: d1 / 1609.34, d: (d1 + d2) / 1609.34 };
  });
}
const usable = () => DATA.list.filter(s => s.p && (set.costco || !/costco/i.test(s.brand + s.name)));
const FAVMAX = 60;

/* Near search: there and back from one point. */
async function nearItems(o, radius) {
  const avg = DATA.avgNow, V = veh();
  const all = usable().map(s => ({ s, crow: miles(o.lat, o.lon, s.lat, s.lon) })).filter(x => x.crow <= Math.max(radius, set.favr));
  for (const x of all) { x.mi = x.crow * 2.6; x.min = x.mi / 28 * 60 + 1; x.arr = x.min / 2; x.est = true; }
  const it = all.filter(x => x.crow <= radius), favs = all.filter(x => x.crow <= set.favr && isFav(x.s)).sort((a, b) => a.crow - b.crow).slice(0, FAVMAX);
  const score = x => (avg - x.s.p) * V.litres / 100 - x.mi / V.mpg * L_PER_GAL * x.s.p / 100;
  /* Ask for drive times to the nearest, the cheapest and the best value. */
  const keep = new Set([...it].sort((a, b) => a.crow - b.crow).slice(0, 40));
  for (const f of [(a, b) => a.s.p - b.s.p || a.crow - b.crow, (a, b) => score(b) - score(a)]) [...it].sort(f).slice(0, 40).forEach(x => keep.add(x));
  const ask = [...new Set([...keep, ...favs])];
  let live = !ask.length;
  if (ask.length) try { (await legs(o, o, ask)).forEach((l, i) => l && Object.assign(ask[i], { mi: l.d, min: l.t * set.pace, arr: l.t1 * set.pace, est: false })); live = true; } catch { }
  return { it: [...keep].filter(x => x.mi / 2 <= radius), favs: favs.filter(x => x.mi / 2 <= set.favr), live };
}
/* Route search: extra miles and minutes over driving straight there. Also fetches times for the other
   fuels' best stops, so a saved route still works when the fuel is switched with no signal. */
async function routeItems(R, width, max) {
  const L = DATA.list.filter(s => set.costco || !/costco/i.test(s.brand + s.name));
  const all = corridor(L, R.pts, Math.max(width, set.favr)).map(x => ({ ...x, at: x.frac * R.mi })).filter(x => !max || x.at <= max);
  for (const x of all) { x.mi = x.off * 2.6; x.min = x.mi / 28 * 60 + 1; x.arr = x.frac * R.min * set.pace + x.min / 2; x.est = true; }
  const pick = (p, n) => { const a = all.filter(x => x.off <= width && p(x.s)); return new Set([...a.sort((x, y) => x.off - y.off).slice(0, n), ...[...a].sort((x, y) => p(x.s) - p(y.s) || x.off - y.off).slice(0, n)]); };
  const it = [...pick(s => s.p, 45)], favs = all.filter(x => x.s.p && x.off <= set.favr && isFav(x.s)).sort((a, b) => a.off - b.off).slice(0, FAVMAX);
  const spare = DATA.oldFile ? [] : [0, 1, 2].filter(f => f !== set.fuel).flatMap(f => [...pick(s => s.P[f], 45)]);
  R.legs = R.legs || {};
  const need = [...new Set([...it, ...favs, ...spare])].filter(x => !R.legs[x.s.id]); let live = true;
  if (need.length) try { (await legs(R.a, R.b, need)).forEach((l, i) => { if (l) R.legs[need[i].s.id] = [l.t1, l.t, l.d].map(v => +v.toFixed(2)); }); } catch { live = ![...it, ...favs].some(x => !R.legs[x.s.id]); }
  for (const x of all) { const l = R.legs[x.s.id]; if (l) Object.assign(x, { mi: Math.max(0, l[2] - R.mi), min: Math.max(0, l[1] - R.min) * set.pace, arr: l[0] * set.pace, est: false }); }
  return { it, favs, live };
}

const leave = id => { const v = $(id).value; if (v === 'now') return new Date(); const d = new Date(+v); return d < new Date() ? new Date() : d; };
function fillTimes() {
  const now = new Date(), o = ['<option value="now">Now'], d = new Date(now); d.setMinutes(0, 0, 0);
  for (let i = 1; i <= 47; i++) { const t = new Date(d.getTime() + i * 36e5); o.push(`<option value="${+t}">${t.getDate() === now.getDate() ? 'Today' : t.toLocaleDateString('en-GB', { weekday: 'short' })} ${clock(t)}`); }
  for (const i of ['near-when', 'r-when']) { const v = $(i).value; $(i).innerHTML = o.join(''); if ([...$(i).options].some(x => x.value === v)) $(i).value = v; }
}
/* The search form folds to one line once there are results; tapping the line opens it again. */
function fold(kind, shut) {
  $(kind + '-form').hidden = shut; $(kind + '-fold').hidden = !shut;
  if (!shut || !view) return;
  const txt = id => $(id).selectedOptions[0].textContent.trim(), when = i => txt(i) === 'Now' ? 'leaving now' : 'leaving ' + txt(i);
  $(kind + '-sum').textContent = kind === 'near' ? `${view.o.name}, ${txt('near-r')}, ${when('near-when')}` : `${view.R.name}, ${txt('r-w')} off route, ${when('r-when')}`;
}
for (const k of ['near', 'route']) $(k + '-fold').onclick = () => { fold(k, false); $(k + '-form').querySelector('button,input').focus(); };
async function run(btn, fn) {
  if (busy) return;
  if (!DATA) { show('prices'); say(fetching ? 'Prices are still downloading. Try again in a moment.' : 'Get the prices first.'); return; }
  if (needsReload()) { show('prices'); say(RELOAD); return; }
  busy = true; const t = btn.textContent; btn.disabled = true; btn.textContent = 'Working it out…'; say('Working it out…'); $('out').innerHTML = ''; view = null;
  try { await fn(); if ($('msg').textContent === 'Working it out…') say(''); if (view) { fold(view.kind, true); if (view.kind === tab) scrollTo(0, 0); } else fold(tab === 'route' ? 'route' : 'near', false); } catch (e) { fold(tab === 'route' ? 'route' : 'near', false); say(e.message || 'Something went wrong. Try again.'); } finally { busy = false; btn.disabled = false; btn.textContent = t; }
}
let origin = null, showGone = store.get('gone', false);
const goNear = again => run($('near-go'), async () => {
  let o = origin;
  if (again?.lat) o = again; else if ($('near-q').value.trim()) o = await resolve('near-q'); else if (!o || o.gps) o = await gps();
  if (!o) return;
  const r = await nearItems(o, +$('near-r').value);
  const R = +$('near-r').value, gone = (DATA.gone || []).map(s => ({ s, d: miles(o.lat, o.lon, s.lat, s.lon) })).filter(x => x.d <= R).sort((a, b) => a.d - b.d);
  view = { kind: 'near', gone, o, when: leave('near-when'), ...r }; render();
});
const goRoute = () => run($('r-go'), async () => {
  const a = await resolve('r-a'); if (!a) return; const b = await resolve('r-b'); if (!b) return;
  let R = routes.find(r => r.a.lat === a.lat && r.a.lon === a.lon && r.b.lat === b.lat && r.b.lon === b.lon);
  if (!R) {
    let j; try { j = await getJSON(`${OSRM}route/v1/driving/${pt(a)};${pt(b)}?overview=full&geometries=polyline`); } catch { throw Error('Could not work out that route. New routes need a signal; saved routes work without one.'); }
    if (j?.code !== 'Ok') throw Error('No road route was found between those places.');
    const x = j.routes[0]; R = { a, b, name: a.name.split(',')[0] + ' to ' + b.name.split(',')[0], mi: x.distance / 1609.34, min: x.duration / 60, pts: thin(decodeLine(x.geometry), .2) };
  }
  const r = await routeItems(R, +$('r-w').value, +$('r-max').value);
  if (routes.includes(R)) store.set('routes', routes);
  const gone = corridor(DATA.gone || [], R.pts, +$('r-w').value).sort((a, b) => a.frac - b.frac).map(x => ({ s: x.s, at: x.frac * R.mi }));
  view = { kind: 'route', gone, R, when: leave('r-when'), ...r }; render();
});

/* ---- results ---- */
function saveButton(v) {
  if (v.kind === 'near' && !v.o.gps && !places.some(p => p.name === v.o.name)) return '<div class="chips"><button data-save="place">Save this place</button></div>';
  if (v.kind === 'route' && !routes.includes(v.R)) return '<div class="chips"><button data-save="route">Save route for offline use</button></div>';
  return '';
}
function render() {
  const v = view, out = $('out'); if (!v) { out.innerHTML = ''; return; }
  out.hidden = v.kind !== tab;
  const V = veh(), F = FUELS[set.fuel];
  for (const x of new Set([...v.it, ...v.favs])) { x.eta = new Date(+v.when + x.arr * 6e4); x.o = openAt(x.s, x.eta); x.swap = false; }
  if (!v.it.length) { v.cmp = null; for (const x of v.favs) x.c = compare({ mi: 0, min: 0, p: x.s.p }, { mi: 0, min: 0, p: x.s.p }, V); out.innerHTML = `<h2>No ${F} found</h2><p>Look further away and try again.</p>` + favSection(v, null); return; }
  const ok = v.it.filter(x => x.o.state !== 'closed'), pool = ok.length ? ok : v.it;
  /* Compare with the cheapest within a mile (a mile each way off a route), or failing that the nearest. */
  const sure = x => !(x.s.fl & 128 && set.fuel < 2), close = pool.filter(x => sure(x) && x.mi / 2 <= 1), byPrice = (a, b) => a.s.p - b.s.p || a.min - b.min;
  let base = v.base && v.it.find(x => x.s.id === v.base), why = 'your chosen comparison';
  if (!base) { base = close.length ? [...close].sort(byPrice)[0] : pool.reduce((a, b) => b.min < a.min ? b : a); why = close.length ? 'cheapest within 1 mile' + (v.kind === 'route' ? ' of your route' : '') : 'nearest, as none is within 1 mile'; }
  const flat = x => ({ mi: x.mi, min: x.min, p: x.s.p });
  for (const x of new Set([...v.it, ...v.favs])) x.c = compare(flat(x), flat(base), V);
  v.cmp = base;
  v.cheapest = [...ok].filter(sure).sort(byPrice)[0] || null;
  let best = ok.filter(sure).reduce((a, b) => b.c.net > a.c.net ? b : a, base);
  if (best !== base) { const y = favFor(best, ok, set.tesco, V); if (y !== best && y.c.net > 0) { best = y; best.swap = true; } }
  const win = best !== base && best.c.net >= STEP, others = v.it.filter(x => x !== base).sort(byPrice);
  const where = v.kind === 'near' ? v.o.name : v.R.name;
  const extra = Math.max(0, Math.round(best.c.dMin));
  if (mode === 'map') { out.innerHTML = favSection(v, base) + modeButtons() + mapSlot() + saveButton(v); drawResults(v, base, win ? best : base); return; }
  let h = favSection(v, base) + modeButtons() + `<h2>${win ? `Biggest saving is ${gbp(best.c.net)} at ${esc(best.s.name)}, ${v.kind === 'route' ? (best.min < 1 ? 'right on your route' : `a ${Math.round(best.min)} minute detour`) : `for ${extra ? plural(extra, 'extra minute') : 'no extra time'}`}` : `No ${F} detour beats ${esc(base.s.name)} at ${base.s.p.toFixed(1)}p`}</h2>
  <p class="dim">${esc(where)}, ${V.litres} litres of ${F} at ${V.mpg}mpg. Savings already take off the extra fuel you'd burn, compared with ${esc(base.s.name)} (${why}).</p>`;
  if (!v.live) h += `<p class="note">Drive times are rough estimates because the route service couldn't be reached. Check the detour before you commit.</p>`;
  if (v.o?.rough || v.R?.a.rough || v.R?.b.rough) h += '<p class="note">With no signal, that place is only roughly located.</p>';
  h += saveButton(v);
  h += card(base, base);
  if (others.length) h += `<h2>Cheapest first</h2>` + others.slice(0, 8).map(x => card(x, base)).join('');
  if (others.length > 8) h += `<details class="more"><summary>Show ${others.length - 8} more</summary>${others.slice(8).map(x => card(x, base)).join('')}</details>`;
  const n = v.gone.length;
  if (n) h += `<div class="chips"><button data-gone aria-pressed="${showGone}">${showGone ? 'Hide' : 'Show'} ${plural(n, 'permanently closed station')}</button></div>` + (showGone ? `<ul class="list dim">${v.gone.map(x => `<li><span>${esc(x.s.name)}, ${esc(x.s.city)} ${esc(x.s.pc)}</span><span>${x.d != null ? x.d.toFixed(1) + ' miles' : 'mile ' + Math.round(x.at)}</span></li>`).join('')}</ul>` : '');
  out.innerHTML = h;
}
/* Colours close to each brand's own: tile, text, star. */
const BRANDS = {
  tesco: ['#00539f', '#fff', '#fff'], asda: ['#78be20', '#111', '#111'], bp: ['#007a33', '#fff', '#ffe600'], shell: ['#fbce07', '#111', '#c8102e'],
  esso: ['#0c479d', '#fff', '#fff'], morrisons: ['#00563f', '#fff', '#ffd500'], sainsburys: ['#f06c00', '#111', '#111'], texaco: ['#c8102e', '#fff', '#fff'],
  jet: ['#ffd100', '#0b2c6b', '#0b2c6b'], gulf: ['#f36f21', '#0b1f4b', '#0b1f4b'], costco: ['#c8102e', '#fff', '#fff'], applegreen: ['#a4c639', '#111', '#111'],
  'co op': ['#00b1e7', '#111', '#111'], 'circle k': ['#d3222a', '#fff', '#fff'], maxol: ['#00338d', '#fff', '#fff'], spar: ['#c8102e', '#fff', '#fff'],
  'co operative': ['#00b1e7', '#111', '#111'], total: ['#d9272e', '#fff', '#fff'],
  totalenergies: ['#d9272e', '#fff', '#fff'], murco: ['#b5121b', '#fff', '#ffd500'], 'welcome break': ['#4b2e83', '#fff', '#fff'], valero: ['#005a8b', '#fff', '#ffd500']
};
const GREEN = ['#1b7f3b', '#fff', '#fff'], GOLD = ['#f2b600', '#111', '#111'];
const favColour = () => { const n = norm(set.fav); return BRANDS[Object.keys(BRANDS).find(k => n.includes(' ' + k + ' '))] || ['#0b4ea2', '#fff', '#fff']; };
const paint = c => `style="--c:${c[0]};--cf:${c[1]};--ci:${c[2]}"`;
const ICONS = {
  home: ['Cheapest nearby', '<path d="M3 11.5 12 4l9 7.5V21h-6v-6H9v6H3z"/>'],
  money: ['Cheapest', '<path d="M17 8.2A4.6 4.6 0 0 0 8.6 11v2H6.5v2.4h2.1v1.2c0 1-.5 1.8-1.6 2.3V21h10.6v-2.6h-6.6c.4-.6.6-1.3.6-2v-1h3.6V13h-3.6v-2c0-1.3.8-2.2 2-2.2 1 0 1.7.5 2 1.3z"/>'],
  star: ['Favourite brand', '<path d="m12 2.500 2.900 6.200 6.800.8-5 4.700 1.300 6.700-6-3.300-6 3.300 1.300-6.700-5-4.700 6.800-.8z"/>']
};
const icon = (k, c) => `<svg class="ic" ${paint(c)} viewBox="0 0 24 24" role="img" aria-label="${ICONS[k][0]}"><circle cx="12" cy="12" r="12"/><g transform="translate(3.600 3.400) scale(.7)">${ICONS[k][1]}</g></svg>`;
/* Every favourite-brand station within its own distance, whatever the search radius. */
const short = s => { const b = set.fav.toLowerCase() + ' ', n = s.name; return n.toLowerCase().startsWith(b) ? n.slice(b.length) : n; };
function favSection(v, base) {
  const B = esc(set.fav), F = FUELS[set.fuel]; if (!set.fav) return '';
  const area = `${B} within ${set.favr} miles${v.kind === 'route' ? ' of your route' : ''}`;
  if (!v.favs.length) {
    const any = DATA.list.some(s => s.p && isFav(s));
    return `<p class="pin none">${any ? `No ${area} sells ${F}. You can look further in Settings.` : `No ${B} in the UK price file lists ${F}.`}</p>`;
  }
  const L = [...v.favs].sort((a, b) => v.kind === 'route' ? a.min - b.min : a.mi - b.mi);
  return `<div class="pin" ${paint(favColour())}><p>${icon('star', favColour())}${area}, ${v.kind === 'route' ? 'smallest detour first' : 'nearest first'}</p><div class="strip">` + L.map(x => {
    const shut = x.o.state === 'closed', far = v.kind === 'near' ? (x.mi / 2).toFixed(1) + ' miles' : `mile ${Math.round(x.at)}, ${x.min < 1 ? 'on route' : '+' + Math.round(x.min) + ' min'}`;
    return `<button data-fav="${esc(x.s.id)}" aria-pressed="false"${shut ? ' class="off"' : ''}><b>${x.s.p.toFixed(1)}</b><span>${esc(short(x.s))}</span><small>${x.est ? 'about ' : ''}${far}${shut ? ', shut?' : ''}</small></button>`;
  }).join('') + '</div></div><div id="favcard"></div>';
}
/* One slim row per station; tapping it opens the rest. */
function card(x, base, open) {
  const { s, c } = x, isB = x === base, shut = x.o.state === 'closed', m = Math.round(c.dMin), v = view;
  const roles = [isB && !v.base && ['home', GREEN], x === v.cheapest && ['money', GOLD], isFav(s) && ['star', favColour()]].filter(Boolean);
  const money = isB ? (v.base ? 'Comparison' : 'Your nearby pick') : c.net >= .005 ? `Saves ${gbp(c.net)}` : `${gbp(c.net)} dearer`;
  const time = v.kind === 'route' ? (x.min < 1 ? ', on route' : `, ${Math.round(x.min)} min detour`) : isB ? '' : m ? `, ${m > 0 ? '+' : '\u2212'}${Math.abs(m)} min` : ', same time';
  const spot = v.kind === 'near' ? `${(x.mi / 2).toFixed(1)} mi` : `mile ${Math.round(x.at)}`;
  const flag = shut ? 'May be closed' : x.o.soon ? 'Closes soon' : s.fl & 128 && set.fuel < 2 ? 'Check price' : '';
  const tags = [[1, 'Motorway services'], [8, 'Toilets'], [16, 'Water'], [64, 'AdBlue pump']].filter(t => s.fl & t[0]).map(t => t[1]);
  if (norm(s.brand).includes(' tesco ')) tags.unshift('Clubcard points');
  if (/costco/i.test(s.brand + s.name)) tags.unshift('Costco members only');
  const dest = encodeURIComponent([s.name, s.a1, s.city, s.pc].filter(Boolean).join(', '));
  const title = s.brand && !norm(s.name).includes(' ' + norm(s.brand).trim().split(' ')[0] + ' ') ? s.brand + ', ' + s.name : s.name;
  const p = (cond, html) => cond ? `<p>${html}</p>` : '';
  return `<details class="st${shut ? ' shut' : ''}${roles.length ? ' role' : ''}"${roles.length ? ' ' + paint(roles[0][1]) : ''}${open ? ' open' : ''}><summary><b>${s.p.toFixed(1)}</b><span class="nm">${roles.map(r => icon(...r)).join('')}${esc(title)}</span><span class="ln"><strong${c.net < -.005 ? ' class="bad"' : ''}>${money}</strong>${time}, ${x.est ? 'about ' : ''}${spot}${flag ? ` <em>${flag}</em>` : ''}</span></summary><div class="body">
  ${p(shut, `<b class="bad">May be closed when you arrive at ${clock(x.eta)}. Ring first.</b>`)}
  ${p(1, esc(x.o.text) + (shut ? '' : `. You'd arrive about ${clock(x.eta)}`) + (x.o.soon ? '. <b>Cutting it fine</b>' : ''))}
  ${p(x.swap, '<b>Picked as your favourite brand:</b> another stop is only slightly cheaper.')}
  ${p(s.fl & 128 && set.fuel < 2, '<b>Check the price at the pump.</b> This station seems to have mixed up its standard and premium diesel prices.')}
  ${p(!isB, `${Math.abs(c.pump) < .005 ? 'Same price at the pump' : `At the pump: ${c.pump > 0 ? 'saves' : 'costs'} ${gbp(c.pump)}${c.pump > 0 ? '' : ' more'}`}. ${c.dMi >= 0 ? 'Extra' : 'Less'} driving: ${Math.abs(c.dMi).toFixed(1)} miles, ${gbp(c.fuel)} of fuel.${c.hour ? ` That's like earning ${gbp(c.hour)} an hour for the extra time.` : ''}`)}
  ${p(v.kind === 'route', x.min < 1 ? 'On your route.' : `${plural(Math.round(x.min), 'minute')} off your route in all.`)}
  ${p(set.fuel === 1 && s.P?.[0], `Standard diesel here: ${(s.P?.[0] || 0).toFixed(1)}p, so premium adds ${gbp((s.p - (s.P?.[0] || 0)) * set.litres / 100)} a fill.`)}
  ${p(1, esc([s.a1, s.city, s.pc].filter(Boolean).join(', ')))}${p(tags.length, tags.join(', '))}${p(s.ts, `<span class="dim">Last price update ${ago(s.ts)}</span>`)}
  <div class="acts"><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${dest}">Directions</a>${s.tel ? `<a class="btn" href="tel:${esc(s.tel.replace(/[^\d+]/g, ''))}">Call</a>` : ''}${isB ? '' : `<button data-base="${esc(s.id)}">Compare others with this</button>`}</div></div></details>`;
}
$('out').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.mode) { mode = b.dataset.mode; store.set('mode', mode); render(); return; }
  if (b.dataset.pin) { if (view.pins) togglePin(view, b.dataset.pin); return; }
  if ('whole' in b.dataset) { rMap.fitBounds(rWhole, { padding: [24, 24] }); return; }
  if (b.dataset.fav && mode === 'map') { const x = view.favs.find(x => x.s.id === b.dataset.fav); if (view.pins) { pickOnMap(view, x, view.cmp); $('mapslot').scrollIntoView({ block: 'nearest' }); } return; }
  if (b.dataset.fav) {
    const on = b.getAttribute('aria-pressed') === 'true';
    document.querySelectorAll('.strip button').forEach(x => x.setAttribute('aria-pressed', !on && x === b));
    const x = view.favs.find(x => x.s.id === b.dataset.fav);
    $('favcard').innerHTML = on ? '' : card(x, view.cmp || x, true);
    if (!on) $('favcard').scrollIntoView({ block: 'start' });
    return;
  }
  if ('gone' in b.dataset) { showGone = !showGone; store.set('gone', showGone); render(); return; }
  if (b.dataset.base) { view.base = b.dataset.base; render(); $('out').scrollIntoView(); }
  if (b.dataset.save === 'place') { places.push({ name: view.o.name, lat: view.o.lat, lon: view.o.lon }); store.set('places', places); chips(); b.replaceWith('Saved'); }
  if (b.dataset.save === 'route') { routes.push(view.R); store.set('routes', routes); chips(); b.replaceWith('Saved. This route now works with no signal.'); }
};

/* ---- screens ---- */
function chips() {
  const mk = (t, on, f) => { const b = document.createElement('button'); b.textContent = t; b.setAttribute('aria-pressed', on); b.onclick = f; return b; };
  const cur = $('near-q').value.trim() ? null : origin?.gps || !origin ? 'gps' : origin.name;
  $('near-places').replaceChildren(mk('My location', cur === 'gps', () => { origin = null; $('near-q').value = ''; chips(); goNear(); }), ...places.map(p => mk(p.name, cur === p.name, () => { origin = p; $('near-q').value = ''; chips(); goNear(); })));
  $('routes').replaceChildren(...routes.map(r => mk(r.name, false, () => { for (const [id, p] of [['r-a', r.a], ['r-b', r.b]]) { $(id).value = p.name; chosen[id] = { q: p.name, p }; } goRoute(); })));
  const li = (arr, key, el, none) => { $(el).replaceChildren(...arr.map((x, i) => { const l = document.createElement('li'), b = document.createElement('button'); l.append(x.name); b.textContent = 'Remove'; b.setAttribute('aria-label', 'Remove ' + x.name); b.onclick = () => { arr.splice(i, 1); store.set(key, arr); chips(); }; l.append(b); return l; })); if (!arr.length) $(el).innerHTML = `<li class="dim">${none}</li>`; };
  li(places, 'places', 'place-list', 'None yet. Search near a town, then tap “Save this place”.'); li(routes, 'routes', 'route-list', 'None yet. Search a route, then tap “Save route”.');
}
function show(t) {
  tab = t; for (const x of ['near', 'route', 'adblue', 'van', 'prices']) $('v-' + x).hidden = x !== t;
  document.querySelectorAll('.tabs button').forEach(b => b.dataset.t === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  for (const k of ['near', 'route']) if (view?.kind !== k) fold(k, false);
  $('out').hidden = !(view && view.kind === t); say(''); fillTimes(); scrollTo(0, 0);
  if (t === 'adblue') openAdblue();
  if (rMap && view?.kind === t && mode === 'map') rMap.invalidateSize();
}
document.querySelector('.tabs').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.t); };
$('near-go').onclick = () => goNear(); $('r-go').onclick = goRoute;
$('near-q').onkeydown = e => { if (e.key === 'Enter') goNear(); }; $('near-q').addEventListener('input', chips);
$('r-b').onkeydown = e => { if (e.key === 'Enter') goRoute(); };
$('r-gps').onclick = async () => { say('Finding you…'); try { const p = await gps(); $('r-a').value = p.name; chosen['r-a'] = { q: p.name, p }; say(''); } catch (e) { say(e.message); } };
for (const k of ['mpg', 'litres', 'cmpg', 'clitres', 'pace']) { $(k).value = set[k]; $(k).onchange = () => { const v = +$(k).value, lim = { mpg: [10, 100], litres: [5, 150], cmpg: [10, 100], clitres: [5, 150], pace: [1, 2] }[k]; if (!(v >= lim[0] && v <= lim[1])) { $(k).value = set[k]; say(`Enter a number from ${lim[0]} to ${lim[1]}.`); return; } say(''); set[k] = v; store.set('set', set); if (k === 'pace') view = null; render(); }; }
function brands() {
  const n = {}, names = {};
  for (const s of DATA?.list || []) if (s.brand) { const k = norm(s.brand).trim(); n[k] = (n[k] || 0) + 1; names[k] = names[k] || s.brand; }
  const L = Object.keys(n).filter(k => n[k] >= 25).map(k => names[k]);
  for (const b of DATA ? [set.fav] : [set.fav, 'Asda', 'BP', 'Esso', 'Morrisons', "Sainsbury's", 'Shell', 'Tesco', 'Texaco']) if (b && !L.some(x => norm(x) === norm(b))) L.push(b);
  $('fav').innerHTML = '<option value="">None</option>' + L.sort((a, b) => a.localeCompare(b)).map(b => `<option${norm(b) === norm(set.fav) ? ' selected' : ''}>${esc(b)}</option>`).join('');
}
$('fav').onchange = () => { set.fav = $('fav').value; store.set('set', set); view = null; };
$('favr').value = set.favr; $('favr').onchange = () => { set.favr = +$('favr').value; store.set('set', set); view = null; };
const fuelButtons = () => document.querySelectorAll('#fuel button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.f === set.fuel));
$('fuel').onclick = e => {
  const b = e.target.closest('button'); if (!b || busy || +b.dataset.f === set.fuel) return;
  set.fuel = +b.dataset.f; store.set('set', set); fuelButtons(); useFuel();
  const old = view; view = null; $('out').innerHTML = ''; say('');
  if (needsReload()) say(RELOAD);
  else if (old?.kind === tab) old.kind === 'near' ? goNear(old.o) : goRoute();
};
$('tesco').value = set.tesco; $('tesco').onchange = () => { set.tesco = +$('tesco').value; store.set('set', set); render(); };
$('costco').checked = set.costco; $('costco').onchange = () => { set.costco = $('costco').checked; store.set('set', set); view = null; };
$('pick').onclick = () => $('file').click();
/* Take on a new price file. A search already on screen stays until the next one. */
async function install(raw, src) {
  const d = loadStations(raw); d.src = src;
  DATA = d; if (src === 'file') { view = null; $('out').innerHTML = ''; }
  useFuel(); brands(); showAge(); if (tab === 'adblue') openAdblue();
  try { await dbPut('data', d); await dbPut('raw', raw); navigator.storage?.persist?.(); return true; } catch { return false; }
}
/* The daily job on GitHub leaves the prices here. meta.json is tiny, so checking costs next to nothing. */
const FEED = 'https://raw.githubusercontent.com/iansimpson888/Pump-Hunter/prices/';
let checked = 0, fetching = false;
async function autoPrices(asked) {
  if (fetching || (!asked && Date.now() - checked < 18e5)) return;
  fetching = true; $('get').disabled = true;
  const m = x => { $('get-msg').textContent = x; }; m('Checking for newer prices…');
  try {
    const r = await fetch(FEED + 'meta.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw 0;
    const meta = await r.json(), at = Date.parse(meta.asOf); checked = Date.now();
    if (DATA?.avgs && at <= DATA.asOf) m('You have the latest prices.');
    else {
      m('Downloading prices…');
      const p = await fetch(FEED + 'prices.csv?v=' + at); if (!p.ok) throw 0;
      const raw = await p.text(); while (busy) await new Promise(ok => setTimeout(ok, 200));
      const first = !DATA; await install(raw, 'auto'); m('Prices are up to date.');
      if (first && tab === 'prices') show('near');
    }
  } catch { m(navigator.onLine ? 'Could not get prices just now. The app will try again later.' : 'No signal. Using the prices already on your phone.'); }
  fetching = false; $('get').disabled = false;
}
$('get').onclick = () => autoPrices(true);
addEventListener('online', () => autoPrices());
$('file').onchange = async () => {
  const f = $('file').files[0]; if (!f) return; say('Reading the file…'); await new Promise(r => setTimeout(r, 30));
  try { say(await install(await f.text(), 'file') ? 'Prices loaded. You can now search, even with no signal.' : 'Prices loaded for now, but your phone would not store them for offline use.'); }
  catch (e) { say(e.message + ' Your previous prices are unchanged.'); }
  $('file').value = '';
};
$('ver').textContent = `version ${VERSION}, ${RELEASED}`;
$('upd').onclick = async () => {
  const m = t => { $('upd-msg').textContent = t; }, b = $('upd'); b.disabled = true; m('Checking…');
  try {
    const r = await fetch('sw.js?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw 0;
    const latest = +(/diesel-(\d+)/.exec(await r.text()) || [])[1]; if (!latest) throw 0;
    if (latest <= VERSION) m('You have the latest version.');
    else {
      m(`Version ${latest} found. Updating…`);
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) { location.reload(); return; }
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      await reg.update();
      if (!reg.installing && !reg.waiting) location.reload();
      setTimeout(() => m('Still updating. Close the app fully and open it again.'), 20000);
    }
  } catch { m('Could not check. You need a signal for this.'); }
  b.disabled = false;
};
(async () => {
  if (document.readyState === 'loading') await new Promise(ok => document.addEventListener('DOMContentLoaded', ok));  /* let the other scripts load */
  chips(); fillTimes(); if (NEW) welcome();
  try { DATA = await dbGet('data') || null; } catch { }
  if (DATA && DATA.schema !== SCHEMA) try { const raw = await dbGet('raw'); if (raw) { const src = DATA.src; DATA = loadStations(raw); DATA.src = src; await dbPut('data', DATA); } } catch { }
  useFuel(); brands(); fuelButtons(); showAge(); show(DATA ? 'near' : 'prices'); autoPrices();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { showAge(); fillTimes(); autoPrices(); } });
