/* Data and sums. No screen code in here. */
const D2R = Math.PI / 180, L_PER_GAL = 4.54609;

function miles(a, b, c, d) {
  const x = (d - b) * D2R * Math.cos((a + c) / 2 * D2R), y = (c - a) * D2R;
  return Math.sqrt(x * x + y * y) * 3958.8;
}

function parseCSV(t) {
  const rows = []; let row = [], f = '', q = false;
  if (t.charCodeAt(0) === 65279) t = t.slice(1);
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.length > 1) rows.push(row);
      row = [];
    } else f += c;
  }
  if (f || row.length) { row.push(f); if (row.length > 1) rows.push(row); }
  return rows;
}

/* The feed has prices written as '0137.7000, 1399.0 and 1.339. All mean pence per litre. */
function cleanPrice(s) {
  let v = parseFloat(String(s || '').replace(/[^0-9.]/g, ''));
  if (!v) return null;
  if (v < 10) v *= 100;
  if (v >= 1000) v /= 10;
  return v >= 80 && v <= 400 ? Math.round(v * 10) / 10 : null;
}

const yes = s => /^(true|1|yes|y)$/i.test((s || '').trim());
const mins = s => { const m = /^(\d{1,2}):(\d\d)/.exec((s || '').trim()); return m ? +m[1] * 60 + +m[2] : null; };
const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const nice = s => (s || '').trim().toLowerCase().replace(/(^|[\s\-(/&.])([a-z])/g, (m, p, c) => p + c.toUpperCase())
  .replace(/\b(Bp|Mfg|Uk|Pfs|Tls|M\d+|A\d+)\b/g, m => m.toUpperCase()).replace(/'S\b/g, "'s");

/* Hours: [opens, closes] in minutes, 1 = 24 hours, 0 = not given or unclear. */
function hours(o, c, all) {
  if (yes(all)) return 1;
  const a = mins(o), b = mins(c);
  if (a === null || b === null || a === b) return 0;
  if (a === 0 && b >= 1438) return 1;
  return [a, b === 0 ? 1440 : b];
}

const SCHEMA = 5; /* raise when loadStations keeps something new; the stored CSV is then read again */
function loadStations(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw Error('That file is empty or is not a CSV.');
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (...ends) => { for (const e of ends) { const i = head.findIndex(h => h === e || h.endsWith('.' + e)); if (i >= 0) return i; } return -1; };
  const c = {
    id: col('node_id'), name: col('trading_name'), brand: col('brand_name'), mway: col('is_motorway_service_station'),
    sup: col('is_supermarket_service_station'), tel: col('public_phone_number'), temp: col('temporary_closure'),
    perm: col('permanent_closure'), pc: col('postcode'), a1: col('address_line_1'), city: col('city'), country: col('country'),
    lat: col('latitude'), lon: col('longitude'), price: col('fuel_price.b7s', 'b7s', 'b7_standard', 'fuel_price.b7_standard'), prem: col('fuel_price.b7p', 'b7p', 'b7_premium', 'fuel_price.b7_premium'), e10: col('fuel_price.e10', 'e10'),
    upd: col('latest_update_timestamp', 'forecourt_update_timestamp'), wc: col('customer_toilets'), water: col('water_filling'),
    f24: col('twenty_four_hour_fuel'), ad: col('adblue_pumps')
  };
  if (c.lat < 0 || c.lon < 0 || c.price < 0) throw Error('This does not look like the Fuel Finder CSV: it has no diesel price or location columns.');
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'bank_holiday'].map(d =>
    ['open_time', 'close_time', 'is_24_hours'].map(k => head.findIndex(h => h.includes('.' + d + '.') && h.endsWith(k))));
  const g = (r, i) => i < 0 ? '' : (r[i] || '').trim();
  const list = [], gone = [], skipped = { nofuel: 0, mixed: 0, closed: 0, place: 0, price: 0 };
  let asOf = 0;
  for (let n = 1; n < rows.length; n++) {
    const r = rows[n], ts = Date.parse(g(r, c.upd).replace(/\s*\(.*\)/, '')) || 0;
    if (ts > asOf && ts < Date.now() + 864e5) asOf = ts;
    const lat = parseFloat(g(r, c.lat)), lon = parseFloat(g(r, c.lon)), inUK = lat > 49 && lat < 61.5 && lon > -8.7 && lon < 2.2;
    if (yes(g(r, c.perm))) { skipped.closed++; if (inUK) gone.push({ name: nice(g(r, c.name)), brand: nice(g(r, c.brand)), city: nice(g(r, c.city)), pc: g(r, c.pc).toUpperCase(), lat, lon }); continue; }
    const P = [c.price, c.prem, c.e10].map(i => { const raw = g(r, i), v = cleanPrice(raw); if (v === null && parseFloat(raw.replace(/[^0-9.]/g, ''))) skipped.price++; return v || 0; });
    if (!P.some(Boolean)) { skipped.nofuel++; continue; }
    if (!inUK) { skipped.place++; continue; }
    const f = (i, bit) => yes(g(r, i)) ? bit : 0;
    list.push({
      id: g(r, c.id) || 'r' + n, name: nice(g(r, c.name)).replace(/\s*-\s*Petrol Filling Station$/, ''), brand: nice(g(r, c.brand)), pc: g(r, c.pc).toUpperCase(),
      a1: nice(g(r, c.a1)), city: nice(g(r, c.city)), scot: /scotland/i.test(g(r, c.country)), tel: g(r, c.tel), lat, lon, p: P[0], P, ts,
      fl: f(c.mway, 1) | f(c.sup, 2) | f(c.temp, 4) | f(c.wc, 8) | f(c.water, 16) | f(c.f24, 32) | f(c.ad, 64),
      h: days.map(d => hours(g(r, d[0]), g(r, d[1]), g(r, d[2])))
    });
  }
  if (!list.some(s => s.P[0])) throw Error('No stations with a diesel price were found in that file.');
  /* Drop prices far from the norm, and pins far from the other stations sharing their postcode district. */
  const mids = [0, 1, 2].map(i => median(list.map(s => s.P[i]).filter(Boolean)) || 0), groups = {};
  const out = s => s.pc.replace(/\s*\d[A-Z]{2}$/, '');
  for (const s of list) (groups[out(s)] = groups[out(s)] || []).push(s);
  const good = list.filter(s => {
    s.P = s.P.map((v, i) => { if (v && (v < mids[i] * .75 || v > mids[i] * 1.5)) { skipped.price++; return 0; } return v; });
    /* Diesel prices filed the wrong way round, or a lone "premium" price that is really standard diesel. */
    const [a, b] = s.P;
    if ((a && b && b < a) || (!a && b && mids[1] && Math.abs(b - mids[0]) < Math.abs(b - mids[1]))) { s.P[0] = b; s.P[1] = a; s.fl |= 128; skipped.mixed++; }
    s.p = s.P[0];
    if (!s.P.some(Boolean)) return false;
    const G = groups[out(s)];
    if (out(s) && G.length >= 3 && miles(s.lat, s.lon, median(G.map(x => x.lat)), median(G.map(x => x.lon))) > 40) { skipped.place++; return false; }
    return true;
  });
  return { schema: SCHEMA, list: good, gone, asOf, loadedAt: Date.now(), skipped, avgs: [0, 1, 2].map(i => { const a = good.map(s => s.P[i]).filter(Boolean); return a.length ? a.reduce((t, v) => t + v, 0) / a.length : 0; }) };
}

const HOL = new Set(('2026-01-01 2026-04-03 2026-04-06 2026-05-04 2026-05-25 2026-08-31 2026-12-25 2026-12-26 2026-12-28 ' +
  '2027-01-01 2027-03-26 2027-03-29 2027-05-03 2027-05-31 2027-08-30 2027-12-25 2027-12-26 2027-12-27 2027-12-28 ' +
  '2028-01-01 2028-01-03 2028-04-14 2028-04-17 2028-05-01 2028-05-29 2028-08-28 2028-12-25 2028-12-26').split(' '));
const SCOT = new Set('2026-01-02 2026-08-03 2026-11-30 2027-01-02 2027-01-04 2027-08-02 2027-11-30 2028-01-02 2028-01-04 2028-08-07 2028-11-30'.split(' '));
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const isHol = (s, d) => HOL.has(ymd(d)) || (s.scot && SCOT.has(ymd(d)));
const hm = m => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

/* Is station s open at time d? state: open, closed or unknown. */
function openAt(s, d) {
  if (s.fl & 4) return { state: 'closed', text: 'Marked temporarily closed' };
  const hol = isHol(s, d), now = d.getHours() * 60 + d.getMinutes();
  const pick = x => isHol(s, x) && s.h[7] ? s.h[7] : s.h[x.getDay()];
  const h = pick(d), y = pick(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1));
  const note = hol ? (s.h[7] ? ' (bank holiday hours)' : ' on a normal day; bank holiday hours not given') : '';
  if (Array.isArray(y) && y[1] < y[0] && now < y[1]) return { state: 'open', text: 'Open until ' + hm(y[1]) + note, soon: y[1] - now < 30 };
  if (h === 1) return { state: 'open', text: 'Open 24 hours' + note };
  if (h === 0) return s.fl & 32 ? { state: 'open', text: '24-hour fuel' } : { state: 'unknown', text: 'Opening hours not given' };
  const [o, c] = h, open = c > o ? now >= o && now < c : now >= o;
  if (open) { const left = (c > o ? c : c + 1440) - now; return { state: 'open', text: 'Open until ' + (c === 1440 ? 'midnight' : hm(c)) + note, soon: left < 30 }; }
  if (s.fl & 32) return { state: 'open', text: 'Shop closed, 24-hour fuel listed' };
  return { state: 'closed', text: 'Listed hours ' + hm(o) + '\u2013' + hm(c) + note };
}

/* What station s costs or saves against the comparison station b. */
function compare(s, b, set) {
  const dMi = s.mi - b.mi, dMin = s.min - b.min;
  const fuel = dMi / set.mpg * L_PER_GAL * s.p / 100;
  const pump = (b.p - s.p) * set.litres / 100, net = pump - fuel;
  return { dMi, dMin, fuel, pump, net, hour: dMin >= 1 && net > 0 ? net / dMin * 60 : null };
}

const STEP = .5; /* a longer detour must save at least this many pounds more to be listed */
/* Options where each longer detour buys a worthwhile extra saving. Of two within a minute, keep the better. */
function ladder(list) {
  const res = []; let best = -Infinity;
  for (const x of [...list].sort((a, b) => a.min - b.min || b.c.net - a.c.net))
    if (x.c.net >= best + STEP) { res.push(x); best = x.c.net; }
  return res.filter((x, i) => !res.slice(i + 1).some(y => y.min - x.min < 1));
}
const norm = t => ' ' + String(t || '').toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
const isBrand = (s, b) => !!b && (norm(s.brand).includes(norm(b)) || norm(s.name).includes(norm(b)));
/* The favourite-brand station to use in place of x: at most 2 minutes longer and `margin` pounds worse a fill. */
function favFor(x, list, margin, set) {
  if (!margin || !set.fav || isBrand(x.s, set.fav)) return x;
  let r = x, top = -Infinity;
  for (const y of list) {
    if (!isBrand(y.s, set.fav) || y.min > x.min + 2) continue;
    const n = compare({ mi: y.mi, min: y.min, p: y.s.p }, { mi: x.mi, min: x.min, p: x.s.p }, set).net;
    if (n >= -margin - 1e-9 && n > top) { r = y; top = n; }
  }
  return r;
}

function decodeLine(str) {
  const pts = []; let i = 0, la = 0, lo = 0;
  const next = () => { let r = 0, s = 0, b; do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < str.length) { la += next(); lo += next(); pts.push([la / 1e5, lo / 1e5]); }
  return pts;
}
function thin(pts, gap) {
  const o = [pts[0]];
  for (const p of pts) if (miles(p[0], p[1], ...o[o.length - 1]) >= gap) o.push(p);
  const l = pts[pts.length - 1]; if (o[o.length - 1] !== l) o.push(l);
  return o.map(p => [+p[0].toFixed(4), +p[1].toFixed(4)]);
}
/* Stations within `width` miles of a line, with how far along the line they sit. */
function corridor(list, pts, width) {
  const cum = [0]; let a = 90, b = -90, c = 180, d = -180;
  pts.forEach((p, i) => { if (i) cum.push(cum[i - 1] + miles(...pts[i - 1], ...p)); a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); });
  const pad = width / 60 + .01, padLon = pad / Math.cos(b * D2R), res = [];
  for (const s of list) {
    if (s.lat < a - pad || s.lat > b + pad || s.lon < c - padLon || s.lon > d + padLon) continue;
    let bd = 1e9, bi = 0, bt = 0; const k = Math.cos(s.lat * D2R);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], vx = (q[1] - p[1]) * k, vy = q[0] - p[0], wx = (s.lon - p[1]) * k, wy = s.lat - p[0];
      const L = vx * vx + vy * vy, t = L ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / L)) : 0;
      const e = (wx - t * vx) ** 2 + (wy - t * vy) ** 2;
      if (e < bd) { bd = e; bi = i; bt = t; }
    }
    const off = Math.sqrt(bd) * D2R * 3958.8;
    if (off <= width) res.push({ s, off, frac: (cum[bi - 1] + bt * (cum[bi] - cum[bi - 1])) / (cum[cum.length - 1] || 1) });
  }
  return res;
}
if (typeof module !== 'undefined') module.exports = { parseCSV, cleanPrice, hours, loadStations, openAt, compare, ladder, favFor, isBrand, norm, decodeLine, thin, corridor, miles, nice };
