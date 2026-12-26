/* Save and restore everything personal: settings, places, routes and AdBlue marks. Prices are left out. */
const BK = { set: () => set, places: () => places, routes: () => routes, adblue: () => abMarks };
const bkSay = t => { $('bk-msg').textContent = t; };
$('bk-save').onclick = () => {
  const data = { app: 'Pump Hunter', version: VERSION, saved: new Date().toISOString() }; for (const k in BK) data[k] = BK[k]();
  const a = document.createElement('a'), d = new Date(), url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.href = url; a.download = `Pump Hunter backup ${ymd(d)}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 6e4);
  bkSay('Saved to your Downloads folder. Copy it to Google Drive so it survives losing the phone.');
};
$('bk-load').onclick = () => $('bk-file').click();
const isPlace = p => p && typeof p.name === 'string' && Number.isFinite(p.lat) && Number.isFinite(p.lon);
const cleanPlace = p => ({ name: p.name.slice(0, 80), lat: p.lat, lon: p.lon });
/* Checks a backup and merges it in. Throws if it isn't one of ours. */
function mergeBackup(b) {
  if (b?.app !== 'Pump Hunter') throw Error('That is not a Pump Hunter backup.');
  const n = { places: 0, routes: 0, marks: 0 };
  for (const p of Array.isArray(b.places) ? b.places : []) if (isPlace(p) && !places.some(q => q.name === p.name)) { places.push(cleanPlace(p)); n.places++; }
  for (const r of Array.isArray(b.routes) ? b.routes : []) {
    const ok = r && typeof r.name === 'string' && isPlace(r.a) && isPlace(r.b) && Number.isFinite(r.mi) && Number.isFinite(r.min) && Array.isArray(r.pts) && r.pts.length > 1 && r.pts.every(q => Array.isArray(q) && q.every(Number.isFinite));
    if (!ok || routes.some(q => q.name === r.name)) continue;
    const legs = {}; for (const [k, l] of Object.entries(r.legs || {})) if (Array.isArray(l) && l.length === 3 && l.every(Number.isFinite)) legs[k] = l;
    routes.push({ name: r.name.slice(0, 160), a: cleanPlace(r.a), b: cleanPlace(r.b), mi: r.mi, min: r.min, pts: r.pts.map(q => [q[0], q[1]]), legs }); n.routes++;
  }
  for (const [k, m] of Object.entries(b.adblue || {})) if (typeof m?.ok === 'boolean' && Number.isFinite(m.on) && !(abMarks[k]?.on >= m.on)) { abMarks[k] = { ok: m.ok, on: m.on }; n.marks++; }
  const lim = { mpg: [10, 100], litres: [5, 150], cmpg: [10, 100], clitres: [5, 150], pace: [1, 2], favr: [1, 50], tesco: [0, 5], fuel: [0, 2] };
  for (const k in lim) if (Number.isFinite(b.set?.[k]) && b.set[k] >= lim[k][0] && b.set[k] <= lim[k][1]) set[k] = b.set[k];
  if (typeof b.set?.costco === 'boolean') set.costco = b.set.costco;
  if (typeof b.set?.fav === 'string') set.fav = b.set.fav.slice(0, 40);
  store.set('set', set); store.set('places', places); store.set('routes', routes); store.set('adblue', abMarks);
  return n;
}
$('bk-file').onchange = async () => {
  const f = $('bk-file').files[0]; $('bk-file').value = ''; if (!f) return;
  try {
    let b; try { b = JSON.parse(await f.text()); } catch { throw Error('That file could not be read as a backup.'); }
    const n = mergeBackup(b); view = null; $('out').innerHTML = '';
    for (const k of ['mpg', 'litres', 'cmpg', 'clitres', 'pace', 'favr', 'tesco']) $(k).value = set[k];
    $('costco').checked = set.costco; useFuel(); brands(); fuelButtons(); chips();
    bkSay(`Restored your settings, plus ${plural(n.places, 'new place')}, ${plural(n.routes, 'new route')} and ${plural(n.marks, 'AdBlue mark')}. Anything already here was kept.`);
  } catch (e) { bkSay(e.message + ' Nothing was changed.'); }
};
