const VERSION = 3, RELEASED = '26 December 2026'; /* keep VERSION in step with sw.js */
const $ = i => document.getElementById(i);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('dd-' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('dd-' + k, JSON.stringify(v)); } catch { say('Your phone would not save that. Its storage may be full.'); } } };
let set = { mpg: 38, litres: 50, pace: 1.1, costco: false, tesco: .5, ...store.get('set', {}) };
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
  $('data').innerHTML = `<h2>${DATA.list.length.toLocaleString('en-GB')} stations loaded</h2><p>Average diesel ${DATA.avg.toFixed(1)}p. Latest update in the file: ${new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.</p>
  <p class="dim small">Left out: ${k.nodiesel} with no diesel price, ${k.price} with an unbelievable price, ${k.place} with a map position that doesn't match their postcode. ${k.closed} permanently closed stations are hidden, with a button in your results to show them.</p>`;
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
    else { const r = await getJSON('https://api.postcodes.io/places?limit=6&q=' + encodeURIComponent(q)); if (r?.result?.length) return r.result.map(x => ({ name: x.name_1, sub: x.county_unitary || x.district_borough || x.region || x.country, lat: x.latitude, lon: x.longitude })); }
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
  const u = (pts, k) => `${OSRM}table/v1/driving/${pts.map(pt).join(';')}?${k}&annotations=duration,distance`;
  const S = items.map(x => x.s), n = S.length;
  const [o, r] = await Promise.all([getJSON(u([a, ...S], 'sources=0')), getJSON(u([...S, b], 'destinations=' + n))]);
  if (o?.code !== 'Ok' || r?.code !== 'Ok') throw Error('routing');
  return items.map((x, i) => {
    const t1 = o.durations[0][i + 1], t2 = r.durations[i][0], d1 = o.distances[0][i + 1], d2 = r.distances[i][0];
    return [t1, t2, d1, d2].some(v => v == null) ? null : { t1: t1 / 60, t: (t1 + t2) / 60, d1: d1 / 1609.34, d: (d1 + d2) / 1609.34 };
  });
}
const usable = () => DATA.list.filter(s => set.costco || !/costco/i.test(s.brand + s.name));

/* Near search: there and back from one point. */
async function nearItems(o, radius) {
  const avg = DATA.avg;
  let it = usable().map(s => ({ s, crow: miles(o.lat, o.lon, s.lat, s.lon) })).filter(x => x.crow <= radius);
  for (const x of it) { x.mi = x.crow * 2.6; x.min = x.mi / 28 * 60 + 1; x.arr = x.min / 2; x.est = true; }
  const score = x => (avg - x.s.p) * set.litres / 100 - x.mi / set.mpg * L_PER_GAL * x.s.p / 100;
  const keep = new Set([...it].sort((a, b) => a.crow - b.crow).slice(0, 40)); [...it].sort((a, b) => score(b) - score(a)).slice(0, 50).forEach(x => keep.add(x));
  it = [...keep];
  let live = false;
  if (it.length) try { (await legs(o, o, it)).forEach((l, i) => l && Object.assign(it[i], { mi: l.d, min: l.t * set.pace, arr: l.t1 * set.pace, est: false })); live = true; } catch { }
  return { it, live };
}
/* Route search: extra miles and minutes over driving straight there. */
async function routeItems(R, width, max) {
  let it = corridor(usable(), R.pts, width).map(x => ({ ...x, at: x.frac * R.mi })).filter(x => !max || x.at <= max);
  const avg = DATA.avg, score = x => (avg - x.s.p) * set.litres / 100 - x.off * .4;
  for (const x of it) { x.mi = x.off * 2.6; x.min = x.mi / 28 * 60 + 1; x.arr = x.frac * R.min * set.pace + x.min / 2; x.est = true; }
  const keep = new Set([...it].sort((a, b) => a.off - b.off).slice(0, 45)); [...it].sort((a, b) => score(b) - score(a)).slice(0, 45).forEach(x => keep.add(x));
  it = [...keep]; R.legs = R.legs || {};
  const need = it.filter(x => !R.legs[x.s.id]); let live = true;
  if (need.length) try { (await legs(R.a, R.b, need)).forEach((l, i) => { if (l) R.legs[need[i].s.id] = [l.t1, l.t, l.d].map(v => +v.toFixed(2)); }); } catch { live = false; }
  for (const x of it) { const l = R.legs[x.s.id]; if (l) Object.assign(x, { mi: Math.max(0, l[2] - R.mi), min: Math.max(0, l[1] - R.min) * set.pace, arr: l[0] * set.pace, est: false }); }
  return { it, live };
}

const leave = id => { const v = $(id).value; if (v === 'now') return new Date(); const d = new Date(+v); return d < new Date() ? new Date() : d; };
function fillTimes() {
  const now = new Date(), o = ['<option value="now">Now'], d = new Date(now); d.setMinutes(0, 0, 0);
  for (let i = 1; i <= 47; i++) { const t = new Date(d.getTime() + i * 36e5); o.push(`<option value="${+t}">${t.getDate() === now.getDate() ? 'Today' : t.toLocaleDateString('en-GB', { weekday: 'short' })} ${clock(t)}`); }
  for (const i of ['near-when', 'r-when']) { const v = $(i).value; $(i).innerHTML = o.join(''); if ([...$(i).options].some(x => x.value === v)) $(i).value = v; }
}
async function run(btn, fn) {
  if (busy) return;
  if (!DATA) { show('prices'); say('Load the price file first. It takes about a minute.'); return; }
  busy = true; const t = btn.textContent; btn.disabled = true; btn.textContent = 'Working it out…'; say(''); $('out').innerHTML = ''; view = null;
  try { await fn(); } catch (e) { say(e.message || 'Something went wrong. Try again.'); } finally { busy = false; btn.disabled = false; btn.textContent = t; }
}
let origin = null, showGone = store.get('gone', false);
const goNear = () => run($('near-go'), async () => {
  let o = origin;
  if ($('near-q').value.trim()) o = await resolve('near-q'); else if (!o || o.gps) o = await gps();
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
function render() {
  const v = view, out = $('out'); if (!v) { out.innerHTML = ''; return; }
  out.hidden = v.kind !== tab;
  if (!v.it.length) { out.innerHTML = '<h2>No diesel found</h2><p>Look further away and try again.</p>'; return; }
  for (const x of v.it) { x.eta = new Date(+v.when + x.arr * 6e4); x.o = openAt(x.s, x.eta); x.swap = false; }
  const ok = v.it.filter(x => x.o.state !== 'closed'), pool = ok.length ? ok : v.it;
  const least = pool.reduce((a, b) => b.min < a.min ? b : a);
  let base = v.base && v.it.find(x => x.s.id === v.base);
  if (!base) base = tescoFor(pool.filter(x => x.min <= least.min + 2).reduce((a, b) => b.s.p < a.s.p ? b : a), pool, set.tesco, set);
  const flat = x => ({ mi: x.mi, min: x.min, p: x.s.p });
  for (const x of v.it) x.c = compare(flat(x), flat(base), set);
  const steps = [base];
  for (const x of ladder(ok)) { if (x === base || x.c.net < STEP) continue; const y = tescoFor(x, ok, set.tesco, set), z = y.c.net > 0 ? y : x; z.swap = z !== x; if (!steps.includes(z)) steps.push(z); }
  const best = steps.reduce((a, b) => b.c.net > a.c.net ? b : a), win = best !== base;
  /* Listed as shut, but would beat every open option that takes as little time. */
  const risky = v.it.filter(x => x.o.state === 'closed' && x !== base && x.c.net >= STEP && !ok.some(y => y.min <= x.min + 1 && y.c.net >= x.c.net)).sort((a, b) => b.c.net - a.c.net).slice(0, 3);
  const top = [...steps, ...risky].sort((a, b) => a.min - b.min), rest = v.it.filter(x => !top.includes(x)).sort((a, b) => b.c.net - a.c.net);
  const where = v.kind === 'near' ? v.o.name : v.R.name;
  let h = `<h2>${win ? `Best pick saves ${gbp(best.c.net)}, for ${plural(Math.max(0, Math.round(best.c.dMin)), 'extra minute')}` : `No detour beats ${esc(base.s.name)} at ${base.s.p.toFixed(1)}p`}</h2>
  <p class="dim">${esc(where)}, ${set.litres} litres at ${set.mpg}mpg. Savings already take off the extra diesel you'd burn, compared with ${esc(base.s.name)}.</p>`;
  if (!v.live) h += `<p class="note">Drive times are rough estimates because the route service couldn't be reached. Check the detour before you commit.</p>`;
  if (v.o?.rough || v.R?.a.rough || v.R?.b.rough) h += '<p class="note">With no signal, that place is only roughly located.</p>';
  if (v.kind === 'near' && !v.o.gps && !places.some(p => p.name === v.o.name)) h += '<div class="chips"><button data-save="place">Save this place</button></div>';
  if (v.kind === 'route' && !routes.includes(v.R)) h += '<div class="chips"><button data-save="route">Save route for offline use</button></div>';
  h += top.map(x => card(x, base, win && x === best)).join('');
  if (rest.length) h += `<details><summary>${plural(rest.length, 'other station')}</summary>${rest.map(x => card(x, base)).join('')}</details>`;
  const n = v.gone.length;
  if (n) h += `<div class="chips"><button data-gone aria-pressed="${showGone}">${showGone ? 'Hide' : 'Show'} ${plural(n, 'permanently closed station')}</button></div>` + (showGone ? `<ul class="list dim">${v.gone.map(x => `<li><span>${esc(x.s.name)}, ${esc(x.s.city)} ${esc(x.s.pc)}</span><span>${x.d != null ? x.d.toFixed(1) + ' miles' : 'mile ' + Math.round(x.at)}</span></li>`).join('')}</ul>` : '');
  out.innerHTML = h;
}
function card(x, base, best) {
  const { s, c } = x, isB = x === base, shut = x.o.state === 'closed', m = Math.round(c.dMin), v = view;
  const time = m > 0 ? plural(m, 'extra minute') : m < 0 ? plural(-m, 'minute') + ' quicker' : 'no extra time';
  const net = isB ? 'Easiest stop: others are compared with this' : c.net >= .005 ? `Saves ${gbp(c.net)}, ${time}` : `Costs ${gbp(c.net)} more, ${time}`;
  const spot = v.kind === 'near' ? `${(x.mi / 2).toFixed(1)} miles away` : `${Math.round(x.at)} miles into the trip, ${x.min < 1 ? 'on your route' : Math.round(x.min) + ' min detour'}`;
  const tags = [[1, 'Motorway services'], [8, 'Toilets'], [16, 'Water'], [64, 'AdBlue pump']].filter(t => s.fl & t[0]).map(t => t[1]);
  if (isTesco(s)) tags.unshift('Clubcard points');
  if (/costco/i.test(s.brand + s.name)) tags.unshift('Costco members only');
  const dest = encodeURIComponent([s.name, s.a1, s.city, s.pc].filter(Boolean).join(', '));
  const title = s.brand && !s.name.toLowerCase().includes(s.brand.toLowerCase()) ? s.brand + ', ' + s.name : s.name;
  return `<article class="st${shut ? ' shut' : ''}${best ? ' best' : ''}"><div class="sign"><b>${s.p.toFixed(1)}</b><span>pence/litre</span></div><div class="body">
  <h3>${esc(title)}</h3><p class="net${c.net < -.005 ? ' bad' : ''}"${isB ? ' style="font-size:16px"' : ''}>${net}</p>
  ${shut ? `<p class="shutline">May be closed when you arrive at ${clock(x.eta)}. Ring first.</p>` : ''}
  ${x.swap ? '<p class="small"><b>Picked for your Clubcard:</b> another stop is only slightly cheaper.</p>' : ''}
  <p class="small">${esc(x.o.text)}${shut ? '' : `. You'd arrive about ${clock(x.eta)}`}${x.o.soon ? '. <b>Cutting it fine</b>' : ''}</p>
  <p class="small dim">${esc(s.city)}, ${x.est ? 'roughly ' : ''}${spot}</p>
  <details><summary>Details and directions</summary>
  ${isB ? '' : `<p class="small">At the pump: ${c.pump >= 0 ? 'saves' : 'costs'} ${gbp(c.pump)}${c.pump >= 0 ? '' : ' more'}. ${c.dMi >= 0 ? 'Extra' : 'Less'} driving: ${Math.abs(c.dMi).toFixed(1)} miles, ${gbp(c.fuel)} of diesel.${c.hour ? ` That's like earning ${gbp(c.hour)} an hour for the extra time.` : ''}</p>`}
  <p class="small">${esc([s.a1, s.city, s.pc].filter(Boolean).join(', '))}</p>${tags.length ? `<p class="small">${tags.join(', ')}</p>` : ''}${s.ts ? `<p class="small dim">Station last updated ${ago(s.ts)}</p>` : ''}
  <div class="acts"><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${dest}">Directions</a>${s.tel ? `<a class="btn" href="tel:${esc(s.tel.replace(/[^\d+]/g, ''))}">Call</a>` : ''}${isB ? '' : `<button data-base="${esc(s.id)}">Compare others with this</button>`}</div></details></div></article>`;
}
$('out').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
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
  tab = t; for (const x of ['near', 'route', 'van', 'prices']) $('v-' + x).hidden = x !== t;
  document.querySelectorAll('.tabs button').forEach(b => b.dataset.t === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('out').hidden = !(view && view.kind === t); say(''); fillTimes(); scrollTo(0, 0);
}
document.querySelector('.tabs').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.t); };
$('near-go').onclick = goNear; $('r-go').onclick = goRoute;
$('near-q').onkeydown = e => { if (e.key === 'Enter') goNear(); }; $('near-q').addEventListener('input', chips);
$('r-b').onkeydown = e => { if (e.key === 'Enter') goRoute(); };
$('r-gps').onclick = async () => { say('Finding you…'); try { const p = await gps(); $('r-a').value = p.name; chosen['r-a'] = { q: p.name, p }; say(''); } catch (e) { say(e.message); } };
for (const k of ['mpg', 'litres', 'pace']) { $(k).value = set[k]; $(k).onchange = () => { const v = +$(k).value, lim = { mpg: [10, 100], litres: [5, 150], pace: [1, 2] }[k]; if (!(v >= lim[0] && v <= lim[1])) { $(k).value = set[k]; say(`Enter a number from ${lim[0]} to ${lim[1]}.`); return; } say(''); set[k] = v; store.set('set', set); if (k === 'pace') view = null; render(); }; }
$('tesco').value = set.tesco; $('tesco').onchange = () => { set.tesco = +$('tesco').value; store.set('set', set); render(); };
$('costco').checked = set.costco; $('costco').onchange = () => { set.costco = $('costco').checked; store.set('set', set); view = null; };
$('pick').onclick = () => $('file').click();
$('file').onchange = async () => {
  const f = $('file').files[0]; if (!f) return; say('Reading the file…'); await new Promise(r => setTimeout(r, 30));
  try { const d = loadStations(await f.text()); DATA = d; view = null; $('out').innerHTML = ''; showAge(); say(''); try { await dbPut('data', d); navigator.storage?.persist?.(); say('Prices loaded. You can now search, even with no signal.'); } catch { say('Prices loaded for now, but your phone would not store them for offline use.'); } }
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
  chips(); fillTimes();
  try { DATA = await dbGet('data') || null; } catch { }
  showAge(); show(DATA ? 'near' : 'prices');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
})();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { showAge(); fillTimes(); } });
