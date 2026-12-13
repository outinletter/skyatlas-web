# Precompute FIR detail data (country, neighbours, major airports) so the FIR sheet needs no work at open time.
import json, sys
W = sys.argv[1]
fir = json.load(open(W + '/data/fir.geojson'))['features']
airports = json.load(open(W + '/data/airports.json'))

def shape(g):
    polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']] if g['type'] == 'Polygon' else []
    rings = [r for p in polys for r in p if len(r) >= 3]
    xs = [x for r in rings for x, _ in r]; ys = [y for r in rings for _, y in r]
    return {'rings': rings, 'bbox': (min(xs), min(ys), max(xs), max(ys))} if rings else None

def contains(s, lon, lat):
    a, b, c, d = s['bbox']
    if lon < a or lon > c or lat < b or lat > d: return False
    inside = False
    for r in s['rings']:
        j = len(r) - 1
        for i in range(len(r)):
            xi, yi = r[i]; xj, yj = r[j]
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi: inside = not inside
            j = i
    return inside

wrap = lambda lon: ((lon + 540) % 360 + 360) % 360 - 180
F = []
for f in fir:
    p = f['properties']; s = shape(f['geometry'])
    if not s: continue
    F.append({'id': p['id'], 'sector': '-' in p['id'], 'parent': p['id'].split('-')[0], 'shape': s})
parents = {f['parent'] for f in F if f['sector']}
country_level = [f for f in F if not f['sector']]

# ICAO prefix -> country code, by majority of bundled airports
count = {}
for a in airports:
    for k in (a['icao'][:2], a['icao'][0]):
        m = count.setdefault(k, {}); m[a['cc']] = m.get(a['cc'], 0) + 1
cc_of = {k: max(m.items(), key=lambda kv: kv[1])[0] for k, m in count.items()}

large = sorted([a for a in airports if a.get('large')], key=lambda a: -(a.get('rt') or 0))
out = {}
for f in F:
    nb = set(); d = 0.08
    for r in f['shape']['rings']:
        step = max(1, len(r) // 160)
        for i in range(0, len(r), step):
            x, y = r[i]
            for dx, dy in ((d, 0), (-d, 0), (0, d), (0, -d)):
                lon, lat = wrap(x + dx), y + dy
                for g in country_level:
                    if g['id'] not in (f['id'], f['parent']) and g['parent'] != f['id'] and contains(g['shape'], lon, lat): nb.add(g['id'])
    ap = [a['icao'] for a in large if contains(f['shape'], a['lon'], a['lat'])][:8]
    e = out.setdefault(f['id'], {'cc': cc_of.get(f['id'][:2]) or cc_of.get(f['id'][0]) or '', 'nb': [], 'ap': []})
    e['nb'] = sorted(set(e['nb']) | nb)
    e['ap'] = list(dict.fromkeys(e['ap'] + ap))[:8]
json.dump(out, open(W + '/data/fir_info.json', 'w'), separators=(',', ':'))
print(len(out), 'FIRs;', out.get('RKRR'))
