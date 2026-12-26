"""Builds prices.csv and meta.json for Pump Hunter from the open files at fuelpricetoday.co.uk/data.

Usage: build_prices.py OUT_DIR [previous meta.json] [--local DIR]
Exits 0 with nothing written when the source has not changed since the previous run.
"""
import csv, datetime, gzip, io, json, os, re, sys, urllib.error, urllib.request

BASE = 'https://fuelpricetoday.co.uk/data/'
AGENT = {'User-Agent': 'PumpHunter personal app (github.com/iansimpson888/Pump-Hunter)'}
DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
SHORT = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
FUELS = {'B7_STANDARD': 'b7s', 'B7_PREMIUM': 'b7p', 'E10': 'e10'}
KEEP_DAYS = 3         # drop a price not seen in the feed for longer than this
MIN_STATIONS = 6000   # refuse to publish a file that looks broken


def hours(text):
    """'Mo-Sa 06:00-23:00; Su 07:00-22:00; PH 08:00-20:00' -> {day: (open, close, all_day)}"""
    out = {}
    for part in filter(None, (p.strip() for p in text.split(';'))):
        if part == '24/7':
            out.update({d: ('', '', 'true') for d in DAYS})
            continue
        m = re.fullmatch(r'(PH|\w\w)(?:-(\w\w))? (\d\d:\d\d)-(\d\d:\d\d)', part)
        if not m:
            return {}                       # not understood: say "not given" rather than guess
        a, b, o, c = m.groups()
        full = o == '00:00' and c in ('24:00', '23:59')
        v = (o, c, 'true' if full else 'false')
        if a == 'PH':
            out['bank_holiday'] = v
            continue
        i, j = SHORT.index(a), SHORT.index(b or a)
        for k in range((j - i) % 7 + 1):
            out[DAYS[(i + k) % 7]] = v
    return out


def build(stations, histories, today):
    price, newest = {}, {}
    oldest = (today - datetime.timedelta(days=KEEP_DAYS)).isoformat()
    for rows in histories:
        for r in rows:
            f = FUELS.get(r['fuel'])
            if f and r['date'] >= oldest:
                k = (r['node_id'], f)
                if k not in price or r['date'] >= price[k][0]:
                    price[k] = (r['date'], r['price_ppl'])
                    newest[r['node_id']] = max(newest.get(r['node_id'], ''), r['price_last_updated'])
    head = ['node_id', 'trading_name', 'brand_name', 'postcode', 'address_line_1', 'city', 'country', 'latitude', 'longitude',
            'public_phone_number', 'is_motorway_service_station', 'is_supermarket_service_station', 'temporary_closure',
            'permanent_closure', 'customer_toilets', 'water_filling', 'twenty_four_hour_fuel', 'adblue_pumps',
            'latest_update_timestamp', 'b7s', 'b7p', 'e10']
    head += [f'opening_times.{d}.{k}' for d in DAYS + ['bank_holiday'] for k in ('open_time', 'close_time', 'is_24_hours')]
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\n')
    w.writerow(head)
    n = diesel = 0
    for s in stations:
        i = s['node_id']
        p = [price.get((i, f), ('', ''))[1] for f in ('b7s', 'b7p', 'e10')]
        if not any(p):
            continue
        sv, h, b = set(s['services'].split(';')), hours(s['opening_hours']), lambda x: '1' if x else ''
        # The address repeats the town and postcode at the end; the app shows those separately.
        addr = s['address']
        if s['town'] and addr.lower().endswith(' ' + s['town'].lower()):
            addr = addr[:-len(s['town']) - 1].rstrip(' ,')
        row = [i, s['name'], s['brand'], s['postcode'], addr, s['town'], s['nation'], s['latitude'], s['longitude'], s['phone'],
               b(s['motorway'] == '1'), b(s['supermarket'] == '1'), b(s['temporarily_closed'] == '1'), '',
               *(b(x in sv) for x in ('customer_toilets', 'water_filling', 'twenty_four_hour_fuel', 'adblue_pumps')), newest.get(i, ''), *p]
        for d in DAYS + ['bank_holiday']:
            row += h.get(d, ('', '', ''))
        w.writerow(row)
        n += 1
        diesel += bool(p[0])
    if diesel < MIN_STATIONS:
        raise SystemExit(f'Only {diesel} stations with diesel: not publishing.')
    return buf.getvalue(), {'stations': n, 'diesel': diesel, 'asOf': max(newest.values())}


def main():
    args = sys.argv[1:]
    local = args[args.index('--local') + 1] if '--local' in args else None
    out, prev = args[0], args[1] if len(args) > 1 and not args[1].startswith('--') else None

    def get(name, missing_ok=False):
        if local:
            path = os.path.join(local, name)
            return (open(path, 'rb').read(), '') if os.path.exists(path) or not missing_ok else (None, '')
        try:
            r = urllib.request.urlopen(urllib.request.Request(BASE + name, headers=AGENT), timeout=90)
            return r.read(), r.headers.get('last-modified', '')
        except urllib.error.HTTPError as e:
            if missing_ok and e.code == 404:
                return None, ''
            raise

    today = datetime.datetime.now(datetime.timezone.utc).date()
    if local and '--date' in args:
        today = datetime.date.fromisoformat(args[args.index('--date') + 1])
    this = f'history-{today:%Y-%m}.csv.gz'
    if prev and os.path.exists(prev) and not local:
        r = urllib.request.Request(BASE + this, headers=AGENT, method='HEAD')
        try:
            stamp = urllib.request.urlopen(r, timeout=60).headers.get('last-modified', '')
            if stamp and stamp == json.load(open(prev)).get('source'):
                print('Source unchanged since', stamp)
                return
        except (urllib.error.HTTPError, ValueError):
            pass
    read = lambda b: csv.DictReader(io.StringIO(b.decode('utf-8-sig')))
    names = [this]
    if today.day <= KEEP_DAYS:              # early in a month, last month's file still matters
        names.insert(0, f'history-{today.replace(day=1) - datetime.timedelta(days=1):%Y-%m}.csv.gz')
    hist, source = [], ''
    for nm in names:
        body, stamp = get(nm, missing_ok=len(names) > 1)
        if body:
            hist.append(read(gzip.decompress(body)))
            source = stamp
    text, meta = build(read(get('stations.csv')[0]), hist, today)
    meta.update(source=source, built=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
                credit='Contains public sector information licensed under the Open Government Licence v3.0. Data via fuelpricetoday.co.uk.')
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, 'prices.csv'), 'w', encoding='utf-8').write(text)
    json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), indent=1)
    print(meta)


if __name__ == '__main__':
    main()
