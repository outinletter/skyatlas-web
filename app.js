/* SkyAtlas web: a browser (PWA) version of the SkyAtlas Pilot iOS app.
   World map with FIR/UIR boundaries, international airports (METAR/TAF), capitals and country facts,
   terrain names, search, point info, and FIR crossing alerts. All aviation data is bundled in data/. */
'use strict';

// ---------- settings (localStorage, same keys as the iOS app's AppStorage) ----------
const DEF = {
  'layer.fir': true, 'layer.oceanic': true, 'layer.firLabels': true, 'layer.airports': true, 'layer.medium': true,
  'layer.capitals': true, 'layer.terrain': true, baseStyle: 'hybrid', disclaimerAccepted: false, textIndex: 2,
  'fir.level': 'country', 'fir.color': 'orange', 'offline.palette': 'navy', 'fir.highlight': true,
  'alert.on': false, 'alert.lead': 10, 'alert.sound': true, 'alert.flash': true, 'alert.haptic': true, 'alert.awake': true,
};
const S = {
  get(k) { const v = localStorage.getItem('sa.' + k); return v === null ? DEF[k] : JSON.parse(v); },
  set(k, v) { localStorage.setItem('sa.' + k, JSON.stringify(v)); },
};

const TEXT_FACTORS = [0.9, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0];
const FIR_COLORS = { orange: '#ff9500', yellow: '#ffcc00', magenta: '#ff40d9', white: '#ffffff' };
const CYAN = '#32ade6';
const PALETTES = {
  navy: { ocean: '#0a1f38', land: '#2b3d33', border: 'rgba(140,161,153,.9)', light: false },
  charcoal: { ocean: '#121214', land: '#2b2b2e', border: 'rgba(128,128,133,.9)', light: false },
  slate: { ocean: '#1a2b45', land: '#3d4d61', border: 'rgba(166,184,204,.9)', light: false },
  light: { ocean: '#ccE3f5', land: '#f0ede0', border: 'rgba(140,148,153,.9)', light: true },
};
let KO = (localStorage.getItem('lang') || navigator.language || '').toLowerCase().startsWith('ko');
const tl = (en, ko) => KO ? ko : en;
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtInt = n => Number(n).toLocaleString('en-US');

// ---------- geo helpers ----------
function flagEmoji(iso) {
  const up = (iso || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(up)) return '🏳️';
  return String.fromCodePoint(...[...up].map(c => 127397 + c.charCodeAt(0)));
}
function dms(v, pos, neg) {
  const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60;
  return `${v >= 0 ? pos : neg}${d}°${m.toFixed(1).padStart(4, '0')}′`;
}
const fmtPos = (lat, lon) => `${dms(lat, 'N', 'S')} ${dms(lon, 'E', 'W')}`;
const R2D = 180 / Math.PI, D2R = Math.PI / 180;
function distanceNM(a, b) {
  const la = a.lat * D2R, lb = b.lat * D2R, dl = (b.lon - a.lon) * D2R, dp = lb - la;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(la) * Math.cos(lb) * Math.sin(dl / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h))) / 1852;
}
function bearing(a, b) {
  const la = a.lat * D2R, lb = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
  const y = Math.sin(dl) * Math.cos(lb), x = Math.cos(la) * Math.sin(lb) - Math.sin(la) * Math.cos(lb) * Math.cos(dl);
  return Math.round((Math.atan2(y, x) * R2D + 360) % 360) % 360;
}
function destination(c, brg, meters) {
  const d = meters / 6371000, b = brg * D2R, la = c.lat * D2R, lo = c.lon * D2R;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return { lat: la2 * R2D, lon: ((lo2 * R2D + 540) % 360) - 180 };
}
const wrapLon = lon => ((lon + 540) % 360 + 360) % 360 - 180;

/** Polygon shape: rings of [lon, lat] plus a bounding box; even-odd point test like the app's FIR paths. */
function makeShape(geometry) {
  const polys = geometry.type === 'MultiPolygon' ? geometry.coordinates : geometry.type === 'Polygon' ? [geometry.coordinates] : [];
  const rings = [];
  let minX = 999, minY = 999, maxX = -999, maxY = -999;
  for (const p of polys) for (const r of p) {
    if (r.length < 3) continue;
    rings.push(r);
    for (const [x, y] of r) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  return { rings, polys, bbox: [minX, minY, maxX, maxY] };
}
function shapeContains(s, lon, lat) {
  const [a, b, c, d] = s.bbox;
  if (lon < a || lon > c || lat < b || lat > d) return false;
  let inside = false;
  for (const r of s.rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
/** Leaflet latlng rings for a shape, shifted by 360° steps for the copies beside the antimeridian. */
function toLatLngs(shape, shift) {
  return shape.polys.map(p => p.filter(r => r.length >= 3).map(r => r.map(([x, y]) => [y, x + shift])));
}

// ---------- data ----------
const D = { airports: [], capitals: [], firs: [], terrain: [], land: [], sectorParents: new Set(),
  countryInfo: {}, capitalInfo: {}, facts: {}, ko: {}, loaded: false };

async function loadData() {
  const j = f => fetch('data/' + f).then(r => { if (!r.ok) throw new Error(`Missing data file ${f}`); return r.json(); });
  const [airports, capitals, fir, terrain, land, ci, cap, facts, ko, firKo] = await Promise.all([
    j('airports.json'), j('capitals.json'), j('fir.geojson'), j('terrain.json'), j('land.geojson'),
    j('country_info.json'), j('capital_info.json'), j('country_facts.json'), j('ko_texts.json'), j('fir_ko.json')]);
  D.airports = airports;
  D.icaoCC = icaoPrefixes(airports);
  const koFir = koNamer(firKo);
  D.capitals = capitals.map(c => ({ ...c, id: `${c.name}|${c.iso}` }));
  D.firs = fir.features.map(f => {
    const p = f.properties, id = p.id;
    return { id, name: p.name || '', ko: koFir(p.name || ''), oceanic: !!p.oceanic, lat: p.lat, lon: p.lon, shape: makeShape(f.geometry),
      isSector: id.includes('-'), parentID: id.split('-')[0] };
  }).filter(f => f.shape.rings.length);
  D.sectorParents = new Set(D.firs.filter(f => f.isSector).map(f => f.parentID));
  D.terrain = terrain.map(t => ({ ...t, id: `${t.kind}|${t.name}|${t.lat}`, maxDelta: (t.kind === 'peak' || t.kind === 'depression' ? 1120 : 2240) / 2 ** t.z,
    isPoint: t.kind === 'peak' || t.kind === 'depression', displayName: KO && t.ko ? t.ko : t.name }));
  D.land = land.features.map(f => ({ shape: makeShape(f.geometry), capital: undefined }));
  D.countryInfo = ci; D.capitalInfo = cap; D.facts = facts; D.ko = ko;
  D.loaded = true;
}
const firName = f => KO && f.ko ? (f.name ? `${f.ko} (${f.name})` : f.ko) : f.name;
const firTitle = f => firName(f) ? `${f.id} · ${firName(f)}` : f.id;
/** Korean reading of a FIR name: known place names and common words are replaced, the rest stays as is. */
function koNamer({ places, terms }) {
  const rx = dict => new RegExp(`(^|[^A-Za-zÀ-ÿ'])(${Object.keys(dict).sort((a, b) => b.length - a.length)
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=[^A-Za-zÀ-ÿ']|$)`, 'g');
  const pr = rx(places), tr = rx(terms);
  return name => {
    const out = name.trim().replace(pr, (m, a, k) => a + places[k]).replace(tr, (m, a, k) => a + terms[k]);
    return /[가-힣]/.test(out) ? out : '';
  };
}
/** Country of each ICAO location prefix (2 letters, else 1), taken from the bundled airports. */
function icaoPrefixes(airports) {
  const count = {};
  for (const a of airports) for (const k of [a.icao.slice(0, 2), a.icao[0]]) {
    const m = count[k] ||= {}; m[a.cc] = (m[a.cc] || 0) + 1;
  }
  const out = {};
  for (const [k, m] of Object.entries(count)) out[k] = Object.entries(m).sort((x, y) => y[1] - x[1])[0][0];
  return out;
}
function isShown(f, level) {
  if (level === 'country') return !f.isSector;
  if (level === 'all') return true;
  return f.isSector || !D.sectorParents.has(f.id);
}
function firsAt(lat, lon, level = 'all') {
  lon = wrapLon(lon);
  return D.firs.filter(f => isShown(f, level) && shapeContains(f.shape, lon, lat));
}
function countryAt(lat, lon) {
  lon = wrapLon(lon);
  const area = D.land.find(a => shapeContains(a.shape, lon, lat));
  if (!area) return null;
  if (area.capital === undefined) area.capital = D.capitals.find(c => shapeContains(area.shape, c.lon, c.lat)) || null;
  return area.capital;
}
function nearestAirports(p, n) {
  return D.airports.map(a => ({ a, nm: distanceNM(p, a) })).sort((x, y) => x.nm - y.nm).slice(0, n);
}
const mapCode = a => a.iata || a.icao;

// ---------- map ----------
const SEOUL = [37.5665, 126.978];   // opening view when the current position is not available
const map = L.map('map', {
  zoomControl: false, attributionControl: true, worldCopyJump: true, minZoom: 2, maxZoom: 14,
  doubleClickZoom: false, zoomSnap: 0.25, zoomDelta: 1, wheelPxPerZoomLevel: 90, inertia: true,
  preferCanvas: true, center: SEOUL, zoom: 6,
});
map.attributionControl.setPrefix(false);
// Smaller canvas padding keeps the canvases under iPad Safari's canvas memory limit.
const firRenderer = L.canvas({ padding: 0.25, tolerance: 0 });
const landRenderer = L.canvas({ padding: 0.25, tolerance: 0, pane: 'tilePane' });

const BASES = {
  night: L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    subdomains: 'abcd', maxZoom: 19, updateWhenZooming: false, attribution: '© OpenStreetMap contributors © CARTO' }),
  hybrid: L.layerGroup([
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, updateWhenZooming: false, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' }),
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, updateWhenZooming: false }),
  ]),
};
let online = navigator.onLine;
let baseApplied = null, landLayer = null;
const effectiveStyle = () => online ? S.get('baseStyle') : 'offline';

function applyBase() {
  const style = effectiveStyle(), pal = S.get('offline.palette');
  const key = style + '|' + pal + '|' + D.loaded;
  if (key === baseApplied) return;
  baseApplied = key;
  Object.values(BASES).forEach(l => map.removeLayer(l));
  if (landLayer) { map.removeLayer(landLayer); landLayer = null; }
  if (style === 'offline') {
    const P = PALETTES[pal] || PALETTES.navy;
    map.getContainer().style.background = P.ocean;
    if (D.loaded) {
      landLayer = L.layerGroup();
      for (const a of D.land) for (const shift of shiftsFor(a.shape)) {
        L.polygon(toLatLngs(a.shape, shift), { renderer: landRenderer, interactive: false,
          color: P.border, weight: 0.7, fillColor: P.land, fillOpacity: 1 }).addTo(landLayer);
      }
      landLayer.addTo(map);
    }
  } else {
    map.getContainer().style.background = '#0a1f38';
    BASES[style].addTo(map);
  }
  $('#hudOffline').hidden = online;
}
/** Copies beside the antimeridian so Pacific views stay whole (the map keeps its center within ±180°). */
function shiftsFor(shape) {
  const s = [0];
  if (shape.bbox[0] < -60) s.push(360);
  if (shape.bbox[2] > 60) s.push(-360);
  return s;
}

let firLayer = null, firKey = null, hlLayer = null, hlKey = null;
function syncFIRs() {
  const on = S.get('layer.fir'), oce = S.get('layer.oceanic'), level = S.get('fir.level'), col = S.get('fir.color');
  const key = [D.loaded, on, oce, level, col].join('|');
  if (key === firKey) return;
  firKey = key; hlKey = null;
  if (firLayer) { map.removeLayer(firLayer); firLayer = null; }
  if (!D.loaded || !on) return syncHighlight();
  firLayer = L.layerGroup();
  const c = FIR_COLORS[col] || FIR_COLORS.orange;
  for (const f of D.firs) {
    if (!(oce || !f.oceanic) || !isShown(f, level)) continue;
    const color = f.oceanic ? CYAN : c;
    for (const shift of shiftsFor(f.shape)) {
      L.polygon(toLatLngs(f.shape, shift), { renderer: firRenderer, interactive: false, color, opacity: 0.9, weight: 1,
        fillColor: color, fillOpacity: 0.05 }).addTo(firLayer);
    }
  }
  firLayer.addTo(map);
  syncHighlight();
}
let highlightFIRs = [];
function syncHighlight() {
  const regions = S.get('fir.highlight') ? highlightFIRs : [];
  const key = regions.map(r => r.id).join(',') + S.get('fir.color');
  if (key === hlKey) return;
  hlKey = key;
  if (hlLayer) { map.removeLayer(hlLayer); hlLayer = null; }
  if (!regions.length) return;
  hlLayer = L.layerGroup();
  for (const r of regions) {
    const theme = r.oceanic ? CYAN : (FIR_COLORS[S.get('fir.color')] || FIR_COLORS.orange);
    for (const shift of shiftsFor(r.shape)) {
      L.polygon(toLatLngs(r.shape, shift), { renderer: firRenderer, interactive: false, color: theme, weight: 3,
        lineJoin: 'round', fillColor: theme, fillOpacity: 0.16 }).addTo(hlLayer);
    }
  }
  hlLayer.addTo(map);
}

// ---------- markers (own collision layout, like the app's refreshAnnotations) ----------
const measureCtx = document.createElement('canvas').getContext('2d');
const scale = () => TEXT_FACTORS[Math.max(0, Math.min(6, S.get('textIndex')))];
function textWidth(t, px, weight = 700) {
  measureCtx.font = `${weight} ${px}px -apple-system, BlinkMacSystemFont, system-ui, sans-serif`;
  return Math.ceil(measureCtx.measureText(t).width);
}
const markers = new Map();   // key -> { marker, sig }
const nearLon = lon => lon + Math.round((map.getCenter().lng - lon) / 360) * 360;
function capitalPriority(pop) { const t = Math.min(Math.max((Math.log10(Math.max(pop, 1)) - 4.5) / 3, 0), 1); return 600 + t * 340; }
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inflate = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });

function refreshMarkers() {
  if (!D.loaded) return;
  const sc = scale(), b = map.getBounds(), delta = b.getNorth() - b.getSouth();
  const size = map.getSize(), padX = size.x * 0.2, padY = size.y * 0.2;
  const inView = p => p.x > -padX && p.x < size.x + padX && p.y > -padY && p.y < size.y + padY;
  const pt = (lat, lon) => map.latLngToContainerPoint([lat, nearLon(lon)]);
  const fs = 13.5 * sc;
  const wanted = new Map();
  const placed = [];

  if (S.get('layer.capitals')) {
    const d = 26 * Math.min(sc, 1.3);
    const cands = D.capitals.map(c => ({ c, p: pt(c.lat, c.lon) })).filter(o => inView(o.p))
      .sort((x, y) => capitalPriority(y.c.pop) - capitalPriority(x.c.pop));
    for (const { c, p } of cands) {
      const box = inflate({ x: p.x - d / 2, y: p.y - d / 2, w: d + 4 + textWidth(c.name, fs) + 12, h: d }, 2);
      if (placed.some(r => hit(r, box))) continue;
      placed.push(box);
      wanted.set('C-' + c.id, { kind: 'capital', item: c, d, o: { x: 0, y: 0 }, z: 3000 });
    }
  }
  const capRects = placed.slice();
  if (S.get('layer.airports')) {
    const minRoutes = delta > 40 ? 150 : delta > 25 ? 80 : delta > 12 ? 30 : delta > 5 ? 10 : 0;
    const medium = S.get('layer.medium');
    const cands = D.airports.filter(a => (a.large || (medium && delta < 25)) && (a.rt || 0) >= minRoutes)
      .map(a => ({ a, p: pt(a.lat, a.lon) })).filter(o => inView(o.p))
      .sort((x, y) => (y.a.large - x.a.large) || ((y.a.rt || 0) - (x.a.rt || 0)));
    const airRects = [];
    for (const { a, p } of cands) {
      const d = (a.large ? 23 : 20) * Math.min(sc, 1.3);
      const w = d + textWidth(mapCode(a), fs) + 4;
      const box = o => inflate({ x: p.x + o.x - d / 2, y: p.y + o.y - d / 2, w, h: d }, 1);
      if (airRects.some(r => hit(r, box({ x: 0, y: 0 })))) continue;
      let chosen = null;
      const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]];
      search: for (const dist of [0, d * 1.3, d * 2.3, d * 3.3]) {
        for (const [dx, dy] of dist === 0 ? [[0, 0]] : dirs) {
          const o = { x: dx * dist, y: dy * dist }, bx = box(o);
          if (!capRects.some(r => hit(r, bx)) && !airRects.some(r => hit(r, bx))) { chosen = o; break search; }
        }
      }
      if (!chosen) continue;
      airRects.push(box(chosen));
      wanted.set('A-' + a.icao, { kind: 'airport', item: a, d, o: chosen, z: 2000 + (a.rt || 0) });
    }
    placed.push(...airRects);
  }
  const level = S.get('fir.level'), oce = S.get('layer.oceanic');
  if (S.get('layer.fir') && S.get('layer.firLabels') && delta < 60) {
    const px = 13 * sc * 0.92;
    for (const f of D.firs) {
      if (!(oce || !f.oceanic) || !isShown(f, level)) continue;
      const p = pt(f.lat, f.lon);
      if (!inView(p)) continue;
      const w = textWidth(f.id, px, 800), box = { x: p.x - w / 2, y: p.y - px * 0.7, w, h: px * 1.4 };
      if (placed.some(r => hit(r, box))) continue;
      placed.push(box);
      wanted.set('F-' + f.id, { kind: 'fir', item: f, z: 500 });
    }
  }
  if (S.get('layer.terrain')) {
    for (const t of D.terrain) {
      if (!(delta < t.maxDelta)) continue;
      const p = pt(t.lat, t.lon);
      if (!inView(p)) continue;
      const text = terrainText(t), px = (t.isPoint ? 12.5 : 14) * sc * 0.92;
      const w = textWidth(text, px, 600) + (t.isPoint ? 16 : 0), box = { x: p.x - w / 2, y: p.y - px * 0.7, w, h: px * 1.4 };
      if (placed.some(r => hit(r, box))) continue;
      placed.push(box);
      wanted.set('T-' + t.id, { kind: 'terrain', item: t, z: 400 });
    }
  }

  for (const [k, m] of markers) if (!wanted.has(k)) { map.removeLayer(m.marker); markers.delete(k); }
  for (const [k, w] of wanted) {
    const it = w.item, lat = it.lat, lon = nearLon(it.lon);
    const sig = [k, sc, w.o ? w.o.x : 0, w.o ? w.o.y : 0, S.get('fir.color')].join('|');
    const cur = markers.get(k);
    if (cur && cur.sig === sig) { const ll = cur.marker.getLatLng(); if (ll.lng !== lon) cur.marker.setLatLng([lat, lon]); continue; }
    if (cur) map.removeLayer(cur.marker);
    const marker = L.marker([lat, lon], { icon: iconFor(w, sc), keyboard: false, zIndexOffset: w.z * 10, riseOnHover: false })
      .on('click', e => { L.DomEvent.stop(e); onPick(w.kind, it); });
    marker.addTo(map);
    markers.set(k, { marker, sig });
  }
}
function terrainText(t) { return t.displayName; }
const TERRAIN_COLORS = { range: '#e6b380', desert: '#ffde73', plateau: '#f29973', plain: '#a6ed99' };

function iconFor(w, sc) {
  const fs = 13.5 * sc;
  if (w.kind === 'capital') {
    const c = w.item, d = w.d;
    // The tap area covers the label too, so tapping the name opens the info like the flag does.
    const lw = textWidth(c.name.replace(/\s+/g, ' '), fs) + 14;
    return L.divIcon({ className: 'pin', iconSize: [d + 4 + lw, d], iconAnchor: [d / 2, d / 2],
      html: `<div class="disc cap" style="width:${d}px;height:${d}px;font-size:${d * 0.58}px">${flagEmoji(c.iso)}</div>` +
        `<div class="lbl capital" style="left:${d + 4}px;top:50%;transform:translateY(-50%);font-size:${fs}px">${esc(c.name.replace(/\s+/g, ' '))}</div>` });
  }
  if (w.kind === 'airport') {
    const a = w.item, d = w.d, lw = textWidth(mapCode(a), fs) + 6;
    return L.divIcon({ className: 'pin', iconSize: [d + lw, d], iconAnchor: [d / 2 - w.o.x, d / 2 - w.o.y],
      html: `<div class="disc" style="width:${d}px;height:${d}px;box-shadow:none"><span class="plane" style="font-size:${d * 0.8}px">✈︎</span></div>` +
        `<div class="lbl air" style="left:${d}px;top:50%;transform:translateY(-50%);font-size:${fs}px">${esc(mapCode(a))}</div>` });
  }
  if (w.kind === 'fir') {
    const f = w.item, color = f.oceanic ? CYAN : FIR_COLORS[S.get('fir.color')];
    return L.divIcon({ className: '', iconSize: [0, 0],
      html: `<div class="alabel" style="color:${color};font-size:${13 * sc * 0.92}px">${esc(f.id)}</div>` });
  }
  const t = w.item;
  if (t.isPoint) {
    const peak = t.kind === 'peak';
    const elev = t.elev != null ? ` ${fmtInt(t.elev)}m` : '';
    return L.divIcon({ className: '', iconSize: [0, 0],
      html: `<div class="alabel peak" style="color:#fff;font-size:${12.5 * sc * 0.92}px"><span style="color:${peak ? '#c69c6d' : '#aeaeb2'}">${peak ? '▲' : '▼'}</span> ${esc(t.displayName)}<span style="opacity:.8;font-weight:600">${elev}</span></div>` });
  }
  return L.divIcon({ className: '', iconSize: [0, 0],
    html: `<div class="alabel terr" style="color:${TERRAIN_COLORS[t.kind] || '#f0f0f0'};font-size:${14 * sc * 0.92}px">${esc(t.displayName)}</div>` });
}

// ---------- HUD ----------
$('#hudFirs').onclick = e => {
  const el = e.target.closest('.firline'), f = el && D.firs.find(x => x.id === el.dataset.id);
  if (f) onPick('fir', f);
};
let userPos = null;   // {lat, lon, speed, heading}
let centerCountry = null;
function updateHUD() {
  if (!D.loaded) return;
  const c = map.getCenter(), level = S.get('fir.level');
  const firs = firsAt(c.lat, c.lng, level);
  const col = FIR_COLORS[S.get('fir.color')];
  $('#hudFirs').innerHTML = firs.length ? firs.slice(0, 3).map(f =>
    `<div class="firline" data-id="${esc(f.id)}"><i style="background:${f.oceanic ? CYAN : col}"></i><div><b>${esc(f.id)}</b>${firName(f) ? `<span> ${esc(firName(f))}</span>` : ''}</div></div>`).join('')
    : `<div class="muted strong">${tl('FIR: none / unknown', 'FIR: 없음 / 미상')}</div>`;
  centerCountry = countryAt(c.lat, wrapLon(c.lng));
  $('#hudCountry').textContent = centerCountry ? `${flagEmoji(centerCountry.iso)} ${regionName(centerCountry.iso) || centerCountry.country} · ${centerCountry.name.replace(/\s+/g, ' ')}` : '';
  const p = userPos || { lat: c.lat, lon: c.lng };
  const regions = firsAt(p.lat, p.lon, level);
  if (regions.map(r => r.id).join() !== highlightFIRs.map(r => r.id).join()) { highlightFIRs = regions; syncHighlight(); }
}
function updateGPS(state) {
  const g = $('#gps');
  g.className = state === 'on' ? 'on' : state === 'wait' ? 'wait' : '';
  g.textContent = state === 'off' ? '⊘' : '◉';
  g.title = state === 'on' ? 'GPS receiving' : state === 'wait' ? 'Searching for GPS' : 'GPS off';
}

// ---------- location ----------
let watchId = null, meMarker = null, wantsCenter = false, gpsDenied = false, quietCenter = false;
function startLocation() {
  if (!('geolocation' in navigator)) { alert('Location is not available in this browser.'); return; }
  if (watchId !== null) return;
  updateGPS('wait');
  watchId = navigator.geolocation.watchPosition(pos => {
    const c = pos.coords;
    userPos = { lat: c.latitude, lon: c.longitude, speed: c.speed, heading: c.heading };
    updateGPS('on');
    const ll = [c.latitude, nearLon(c.longitude)];
    if (!meMarker) meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [18, 18] }), interactive: false, zIndexOffset: 90000 }).addTo(map);
    else meMarker.setLatLng(ll);
    if (wantsCenter) { wantsCenter = false; map.setView(ll, 6); }
    updateHUD();
    alertHandle(userPos);
  }, err => {
    updateGPS('off');
    if (err.code === 1) {
      gpsDenied = true;
      navigator.geolocation.clearWatch(watchId); watchId = null;
      if (wantsCenter && !quietCenter) alert('Location is off. Allow location for this site (Settings › Privacy & Security › Location Services › Safari Websites) to see your position on the map.');
      wantsCenter = false;
    }
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}
function locate() {
  wantsCenter = true; quietCenter = false;
  if (userPos) { wantsCenter = false; map.setView([userPos.lat, nearLon(userPos.lon)], 6); }
  gpsDenied = false;
  startLocation();
}

// ---------- FIR crossing alerts (foreground only on the web) ----------
const AE = { last: null, lastAt: {} };
let audioCtx = null;
function unlockAudio() {
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch {}
}
function beep() {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  [0, 0.28].forEach((dt, i) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = i ? 1046 : 880;
    g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(0.35, t + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.24);
    o.connect(g).connect(audioCtx.destination); o.start(t + dt); o.stop(t + dt + 0.26);
  });
}
function alertHandle(p) {
  if (!S.get('alert.on') || !D.loaded) return;
  const here = firsAt(p.lat, p.lon, 'country'), now = new Set(here.map(f => f.id)), old = AE.last;
  AE.last = now;
  if (old && (now.size !== old.size || [...now].some(id => !old.has(id)))) announceCrossing(here, old, now);
  warnAhead(p, now);
}
function announceCrossing(here, old, now) {
  const entered = here.filter(f => !old.has(f.id));
  const cutoff = Date.now() - 120e3;
  const fresh = entered.filter(f => (AE.lastAt[f.id] || 0) < cutoff);
  if (!fresh.length) {
    if (!entered.length && !now.size && old.size) fire('Leaving FIR', [...old].sort().join(' · '));
    return;
  }
  fresh.forEach(f => AE.lastAt[f.id] = Date.now());
  const from = [...old].sort().join(' · ');
  fire(from ? `FIR boundary crossed: ${from} →` : 'Entering FIR', 'Now in ' + fresh.map(firTitle).join('\n'));
}
function warnAhead(p, current) {
  const lead = S.get('alert.lead');
  if (!(lead > 0) || !(p.speed >= 25) || p.heading == null || isNaN(p.heading)) return;
  for (let t = 30; t <= lead * 60; t += 30) {
    const q = destination(p, p.heading, p.speed * t);
    const incoming = firsAt(q.lat, q.lon, 'country').filter(f => !current.has(f.id));
    if (incoming.length) {
      const key = 'ahead|' + incoming.map(f => f.id).sort().join(',');
      if ((AE.lastAt[key] || 0) < Date.now() - 600e3) {
        AE.lastAt[key] = Date.now();
        fire(`FIR change ahead in ~${Math.max(1, Math.round(t / 60))} min`, incoming.map(firTitle).join('\n'));
      }
      return;
    }
  }
}
let bannerTimer = null;
function fire(title, detail) {
  $('#bTitle').textContent = title; $('#bDetail').textContent = detail;
  $('#banner').hidden = false;
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => $('#banner').hidden = true, 12000);
  if (S.get('alert.haptic') && navigator.vibrate) navigator.vibrate([120, 80, 120]);
  if (S.get('alert.sound')) beep();
  if (S.get('alert.flash')) runFlash();
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body: detail, icon: 'icon-192.png' }); } catch {}
  }
}
function runFlash() {
  const f = $('#flash');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 2000); return; }
  let i = 0;
  const step = () => { f.classList.add('on'); setTimeout(() => { f.classList.remove('on'); if (++i < 4) setTimeout(step, 280); }, 320); };
  step();
}
let wakeLock = null;
async function updateAwake() {
  const want = S.get('alert.on') && S.get('alert.awake') && !document.hidden;
  try {
    if (want && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); }
    if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
function onAlertToggle() {
  AE.last = null; AE.lastAt = {};
  if (S.get('alert.on')) {
    startLocation();
    unlockAudio();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }
  updateAwake();
}

// ---------- sheets ----------
const sheet = { stack: [] };
function openSheet(title, render, opts = {}) {
  sheet.stack = opts.push ? [...sheet.stack, { title, render, opts }] : [{ title, render, opts }];
  sheet.openedAt = Date.now();
  drawSheet();
}
// A tap anywhere outside the panel closes it (map markers and the top bar open their own panels instead).
document.addEventListener('click', e => {
  if (!sheet.stack.length || !S.get('disclaimerAccepted') || Date.now() - sheet.openedAt < 400) return;
  // A button inside the panel that redraws it is already gone from the page when this runs, so it counts as inside.
  if (!e.target.isConnected || e.target.closest('#sheet, #top, .leaflet-marker-icon')) return;
  closeSheet();
});
function drawSheet() {
  const top = sheet.stack[sheet.stack.length - 1];
  if (!top) { $('#sheet').hidden = true; return; }
  $('#sheet').hidden = false;
  $('#sheet').classList.toggle('full', !!top.opts.full);
  $('#sheetTitle').textContent = top.title;
  const left = $('#sheetLeft');
  const lb = top.opts.left || (sheet.stack.length > 1 ? { label: '‹ Back', act: () => { sheet.stack.pop(); drawSheet(); } } : null);
  left.hidden = !lb; left.textContent = lb ? lb.label : ''; left.onclick = lb ? lb.act : null;
  $('#sheetDone').hidden = !!top.opts.noDone;
  const body = $('#sheetBody');
  body.innerHTML = '';
  body.scrollTop = 0;
  top.render(body);
}
function closeSheet() { sheet.stack = []; drawSheet(); }
$('#sheetDone').onclick = closeSheet;

const row = (k, v) => `<div class="row"><span>${esc(k)}</span><span class="v">${esc(v)}</span></div>`;
const sec = t => `<div class="sec">${esc(t)}</div>`;

function onPick(kind, item, opts = {}) {
  try { pick(kind, item, opts); } catch (e) { console.error(e); alert('Could not open this item: ' + e.message); }
}
function pick(kind, item, opts) {
  if (opts.recenter) {
    if (kind === 'airport') flyTo(item.lat, item.lon, 1.2);
    else if (kind === 'capital') flyTo(item.lat, item.lon, 3);
    else if (kind === 'fir') flyTo(item.lat, item.lon, 15);
    else if (kind === 'terrain') flyTo(item.lat, item.lon, Math.min(item.maxDelta * 0.6, 12));
  }
  const push = !!opts.push;
  if (kind === 'airport') openSheet(item.icao, b => airportDetail(b, item), { push });
  else if (kind === 'capital') openSheet(item.name.replace(/\s+/g, ' '), b => capitalDetail(b, item), { push });
  else if (kind === 'fir') openSheet('FIR ' + item.id, b => firDetail(b, item), { push });
  else if (kind === 'terrain') openSheet(item.displayName, b => terrainDetail(b, item), { push });
  else if (kind === 'point') openSheet(tl('Point info', '지점 정보'), b => pointDetail(b, item), { push });
}
/** Center on a point with a given latitude span (degrees), like the app's focus requests. */
function flyTo(lat, lon, delta) {
  const h = map.getSize().y || 600;
  const z = Math.log2(h / 256 * 170 / Math.max(delta, 0.01));
  if (!isFinite(z)) return;
  // A long flyTo loads map tiles at every zoom it passes, which can run iPad Safari out of memory.
  const to = [lat, nearLon(lon)], zoom = Math.max(2, Math.min(13, z));
  map.setView(to, zoom, { animate: Math.abs(zoom - map.getZoom()) <= 3 && map.getBounds().pad(0.5).contains(to) });
}

// --- Airport + weather
const WX_KEY = icao => 'wx.' + icao;
async function fetchWx(icao) {
  const get = async kind => {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(`https://aviationweather.gov/api/data/${kind}?ids=${encodeURIComponent(icao)}&format=json`, { signal: ctl.signal, cache: 'no-store' });
      if (r.status === 204) return [];
      if (!r.ok) throw Object.assign(new Error(tl(`Weather service error (${r.status}). Try again later.`, `기상 서비스 오류(${r.status}). 잠시 후 다시 시도해 주세요.`)), { server: true });
      const txt = await r.text();
      try { return JSON.parse(txt) || []; } catch { return []; }
    } finally { clearTimeout(t); }
  };
  try {
    const [m, t] = await Promise.all([get('metar'), get('taf')]);
    const rep = { metar: m[0]?.rawOb || null, taf: t[0]?.rawTAF || null, category: m[0]?.fltCat || null,
      obsTime: m[0]?.obsTime ? m[0].obsTime * 1000 : null, fetchedAt: Date.now(), fromCache: false };
    if (rep.metar || rep.taf) localStorage.setItem(WX_KEY(icao), JSON.stringify(rep));
    return rep;
  } catch (e) {
    if (e.server) throw e;
    const saved = localStorage.getItem(WX_KEY(icao));
    if (saved) return { ...JSON.parse(saved), fromCache: true };
    throw new Error(navigator.onLine ? tl('Could not reach the weather service. Try again later.', '기상 서비스에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.') : tl('No internet connection. Weather needs a network.', '인터넷 연결이 없어요. 기상 정보는 네트워크가 필요해요.'));
  }
}
const isStale = r => r.fromCache || Date.now() - (r.obsTime || r.fetchedAt) > 30 * 60e3;
function age(ms) {
  const s = Math.max(60, (Date.now() - ms) / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return [d && `${d}d`, h && `${h}h`, !d && m && `${m}m`].filter(Boolean).slice(0, 2).join(' ');
}
const CAT_COLORS = { VFR: '#30d158', MVFR: '#0a84ff', IFR: '#ff453a', LIFR: '#bf5af2' };
function airportDetail(body, a) {
  const head = a.iata ? `${a.icao}(${a.iata})` : a.icao;
  const elev = a.elev != null ? `${a.elev}ft(${Math.round(a.elev * 0.3048)}m)` : '';
  body.innerHTML = `<div class="group"><div class="txt">
      <div style="display:flex;align-items:baseline;gap:10px"><div class="big" style="flex:1">${esc(head)}</div><div class="flag">${flagEmoji(a.cc)}</div></div>
      ${elev ? `<div class="sub" style="font-size:1.15em;font-weight:500">${elev}</div>` : ''}
      <div class="strong" style="margin-top:4px">${esc(a.name)}</div>
      <div class="sub">${esc([a.city, KO ? regionName(a.cc) || a.country : a.country].filter(Boolean).join(', '))}</div></div>
      ${row(tl('Position', '위치'), fmtPos(a.lat, a.lon))}</div>
    ${sec(tl('Weather (METAR / TAF)', '기상 (METAR / TAF)'))}<div class="group" id="wx"></div>
    <div class="foot">${tl('Reference only. Not for operational use.', '참고용입니다. 운항에 사용하지 마세요.')}</div>`;
  const box = $('#wx', body);
  const render = state => {
    if (state.loading) { box.innerHTML = '<div class="row" style="justify-content:flex-start"><div class="spin" style="width:18px;height:18px;border-width:2px"></div><span class="sub">' + tl('Loading…', '불러오는 중…') + '</span></div>'; return; }
    if (state.error) {
      box.innerHTML = `<div class="txt"><div class="sub">⚠︎ ${esc(state.error)}</div><button class="pill" style="margin-top:8px">${tl('Try again', '다시 시도')}</button></div>`;
      $('button', box).onclick = () => load(true); return;
    }
    const r = state.r, stale = isStale(r);
    let h = '';
    if (r.fromCache) h += `<div class="txt"><div class="oldwx">⚠︎ ${tl('OLD WEATHER — NOT CURRENT', '지난 기상 — 현재 아님')}<div style="font-weight:500;font-size:.85em">${tl(`Offline. Saved ${age(r.fetchedAt)} ago (${new Date(r.fetchedAt).toLocaleString()}). Conditions have likely changed.`, `오프라인. ${age(r.fetchedAt)} 전(${new Date(r.fetchedAt).toLocaleString('ko-KR')}) 저장본이에요. 지금은 달라졌을 수 있어요.`)}</div></div></div>`;
    if (stale && !r.fromCache) h += `<div class="txt stale">⏱ ${tl('Observation is over 30 minutes old.', '관측한 지 30분이 넘었어요.')}</div>`;
    if (!r.metar && !r.taf) h += `<div class="txt sub">${tl('No report available for this airport.', '이 공항의 보고가 없어요.')}</div>`;
    if (r.metar) h += `<div class="txt">${r.category ? `<span class="cat" style="background:${stale ? '#8e8e93' : (CAT_COLORS[r.category] || '#8e8e93')}">${esc(r.category)}${stale ? ' · OLD' : ''}</span>` : ''}<div class="raw ${stale ? 'dim' : ''}" style="margin-top:4px">${esc(r.metar)}</div></div>`;
    if (r.taf) h += `<div class="txt" style="border-top:.5px solid #3a3a3c"><div class="raw ${stale ? 'dim' : ''}">${esc(r.taf)}</div></div>`;
    h += `<div class="row"><span class="sub">${tl('Updated', '업데이트')} ${new Date(r.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (${age(r.fetchedAt)} ${tl('ago', '전')})</span><button class="pill">↻ ${tl('Refresh', '새로고침')}</button></div>`;
    box.innerHTML = h;
    $('.row button', box).onclick = () => load(true);
  };
  // A report fetched once is kept until the user taps Refresh (no automatic re-fetch), as in the app.
  const load = async force => {
    const saved = localStorage.getItem(WX_KEY(a.icao));
    if (!force && saved) return render({ r: JSON.parse(saved) });
    render({ loading: true });
    try { render({ r: await fetchWx(a.icao) }); } catch (e) { render({ error: e.message }); }
  };
  load(false);
}

// --- Capital + country facts (Korean from the bundled translations)
function shortCountrySummary(text) {
  let out = '';
  for (const s of text.split('. ')) {
    if (out && out.length + s.length > 420) break;
    out += (out ? ' ' : '') + (s.endsWith('.') ? s : s + '.');
  }
  return out;
}
const cap1 = s => s.replace(/\b\w/g, c => c.toUpperCase());
function capitalDetail(body, c) {
  const ci = D.countryInfo[c.country], capInfo = D.capitalInfo[c.id], f = D.facts[c.iso];
  const countryText = ci ? shortCountrySummary(ci.summary) : null;
  const curFirst = v => v.split('; ')[0];
  const draw = () => {
    const ko = KO;
    const L2 = (en, k) => ko ? k : en;
    const shown = t => ko ? (D.ko[t] || t) : t;
    const name = c.name.replace(/\s+/g, ' ');
    let h = `<div class="group"><div class="row" style="justify-content:flex-start"><div class="flag" style="font-size:3.2em">${flagEmoji(c.iso)}</div>
      <div><div class="strong">${esc(ko ? regionName(c.iso) || c.country : c.country)}</div><div class="sub">${esc(L2('Capital: ', '수도: ') + name)}</div></div></div>
      ${c.pop > 0 ? row(L2('Capital population', '수도 인구'), fmtInt(c.pop)) : ''}</div>`;
    if (f) {
      h += sec(L2('Key facts (latest data)', '주요 정보 (최신)')) + '<div class="group">';
      if (f.gov) h += row(L2('Government', '정부 형태'), ko ? shown(f.gov) : cap1(f.gov));
      if (f.head) h += row(L2('Head of state', '국가원수'), shown(f.head));
      if (f.hog) h += row(L2('Head of government', '정부수반'), shown(f.hog));
      if (f.pop) h += row(L2('Population', '인구') + (f.popYear ? ` (${f.popYear})` : ''), fmtInt(f.pop));
      if (f.area) h += row(L2('Land area', '국토 면적'), `${fmtInt(f.area)} km²`);
      if (f.gdp) h += row('GDP' + (f.gdpYear ? ` (${f.gdpYear})` : ''), 'US$' + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(f.gdp));
      if (f.gdpPc) h += row(L2('GDP per capita', '1인당 GDP'), 'US$' + fmtInt(f.gdpPc));
      if (f.life) h += row(L2('Life expectancy', '기대수명'), ko ? `${f.life.toFixed(1)}세` : `${f.life.toFixed(1)} years`);
      if (f.lang) h += row(L2('Languages', '언어'), shown(f.lang));
      if (f.cur) h += row(L2('Currency', '통화'), shown(curFirst(f.cur)));
      if (f.tel) h += row(L2('Calling code', '국가 번호'), f.tel);
      if (f.side) h += row(L2('Driving side', '주행 방향'), ko ? (f.side.toLowerCase() === 'left' ? '좌측' : '우측') : cap1(f.side));
      h += '</div>';
    }
    const wiki = (title, info, text) => info ? sec(title) + `<div class="group"><div class="txt">${esc(shown(text || info.summary))}</div>
      <div class="row"><a href="${esc(info.url)}" target="_blank" rel="noopener" class="sub" style="color:#0a84ff">${ko ? '출처: 위키백과 (CC BY-SA)' : 'Source: Wikipedia (CC BY-SA)'}</a></div></div>` : '';
    h += wiki(L2('About the country', '국가 소개'), ci, countryText);
    h += wiki(L2('About the capital', '수도 소개'), capInfo);
    h += `<div style="margin-top:12px"><button class="primary" id="more">${ko ? '자세히 보기 (최신 정보)' : 'More details (latest)'}</button></div>`;
    body.innerHTML = h;
    $('#more', body).onclick = () => openSheet(c.name.replace(/\s+/g, ' ') + (ko ? ' 자세히' : ' details'), b => capitalMore(b, c), { push: true });
  };
  draw();
}

// --- Capital "more details": fetched live from Wikipedia and Wikidata, kept for offline use
const MORE_KEY = id => 'more.' + id;
async function getJSON(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const wikiSummary = (lang, title) => getJSON(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
const WD = 'https://www.wikidata.org/w/api.php?format=json&origin=*&action=wbgetentities';
async function fetchCapitalMore(c) {
  const url = D.capitalInfo[c.id]?.url || '';
  const enTitle = decodeURIComponent(url.split('/wiki/')[1] || '') || c.name.trim();
  const en = await wikiSummary('en', enTitle);
  const qid = en.wikibase_item;
  const ent = qid ? (await getJSON(`${WD}&ids=${qid}&props=claims|sitelinks&sitefilter=kowiki`)).entities?.[qid] : null;
  const claims = ent?.claims || {};
  const when = x => x.qualifiers?.P585?.[0]?.datavalue?.value?.time || '';
  // Current value: preferred rank first, never deprecated or ended (P582), newest point in time (P585) first.
  const latest = p => {
    const ok = (claims[p] || []).filter(x => x.mainsnak?.datavalue && x.rank !== 'deprecated' && !x.qualifiers?.P582);
    const pool = ok.some(x => x.rank === 'preferred') ? ok.filter(x => x.rank === 'preferred') : ok;
    return pool.sort((a, b) => when(b).localeCompare(when(a)))[0] || null;
  };
  const amount = (x, unit) => x && (!unit || (x.mainsnak.datavalue.value.unit || '').endsWith(unit)) ? Number(x.mainsnak.datavalue.value.amount) : null;
  const pop = latest('P1082'), hog = latest('P6'), tz = latest('P421'), web = latest('P856');
  const ids = [hog, tz].filter(Boolean).map(x => x.mainsnak.datavalue.value.id);
  const labels = ids.length ? (await getJSON(`${WD}&ids=${ids.join('|')}&props=labels&languages=ko|en`)).entities : {};
  const label = x => { const e = x && labels[x.mainsnak.datavalue.value.id]; return e ? (e.labels.ko || e.labels.en)?.value || '' : ''; };
  const labelEn = x => { const e = x && labels[x.mainsnak.datavalue.value.id]; return e ? (e.labels.en || e.labels.ko)?.value || '' : ''; };
  const koTitle = ent?.sitelinks?.kowiki?.title;
  const ko = koTitle ? await wikiSummary('ko', koTitle).catch(() => null) : null;
  return {
    text: ko?.extract || en.extract || '', textKo: !!ko?.extract, textEn: en.extract || '',
    urlEn: en.content_urls?.mobile?.page || en.content_urls?.desktop?.page || url, revisedEn: en.timestamp || null,
    url: (ko || en).content_urls?.mobile?.page || (ko || en).content_urls?.desktop?.page || url,
    revised: (ko || en).timestamp || null, thumb: en.thumbnail?.source || null,
    pop: amount(pop), popYear: pop ? when(pop).slice(1, 5) : '', area: amount(latest('P2046'), 'Q712226'),
    elev: amount(latest('P2044'), 'Q11573'), hog: label(hog), tz: label(tz), hogEn: labelEn(hog), tzEn: labelEn(tz), web: web?.mainsnak.datavalue.value || '',
    fetchedAt: Date.now(),
  };
}
function capitalMore(body, c) {
  const render = state => {
    if (state.loading) { body.innerHTML = '<div class="group"><div class="row" style="justify-content:flex-start"><div class="spin" style="width:18px;height:18px;border-width:2px"></div><span class="sub">' + tl('Fetching the latest details…', '최신 정보를 가져오는 중…') + '</span></div></div>'; return; }
    if (state.error) {
      body.innerHTML = `<div class="group"><div class="txt"><div class="sub">⚠︎ ${esc(state.error)}</div><button class="pill" style="margin-top:8px">${tl('Try again', '다시 시도')}</button></div></div>`;
      $('button', body).onclick = () => load(true); return;
    }
    const m0 = state.m, en = !KO && m0.textEn;
    const m = en ? { ...m0, text: m0.textEn, textKo: false, url: m0.urlEn || m0.url, revised: m0.revisedEn, hog: m0.hogEn || m0.hog, tz: m0.tzEn || m0.tz } : m0;
    const date = t => t ? new Date(t).toLocaleDateString(KO ? 'ko-KR' : 'en-US') : '';
    body.innerHTML = `${m.thumb ? `<img src="${esc(m.thumb)}" alt="" style="width:100%;max-height:240px;object-fit:cover;border-radius:12px;margin-bottom:10px">` : ''}
      ${sec(tl('Latest data (Wikidata)', '최신 정보 (위키데이터)'))}<div class="group">
        ${m.pop ? row(tl('City population', '도시 인구') + (m.popYear ? ` (${m.popYear})` : ''), fmtInt(m.pop)) : ''}
        ${m.area ? row(tl('Area', '면적'), `${fmtInt(Math.round(m.area))} km²`) : ''}${m.elev != null ? row(tl('Elevation', '해발 고도'), `${fmtInt(Math.round(m.elev))} m`) : ''}
        ${m.hog ? row(tl('Mayor / head', '시장·행정 수반'), m.hog) : ''}${m.tz ? row(tl('Time zone', '시간대'), m.tz) : ''}
        ${m.web ? `<div class="row"><span>${tl('Official website', '공식 웹사이트')}</span><a class="v" href="${esc(m.web)}" target="_blank" rel="noopener" style="color:#0a84ff">${esc(m.web.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a></div>` : ''}</div>
      ${m.text ? sec(KO ? (m.textKo ? '도시 소개 (한국어 위키백과)' : '도시 소개 (영어 위키백과)') : 'About the city (Wikipedia)') + `<div class="group"><div class="txt">${esc(m.text)}</div>
        <div class="row"><a href="${esc(m.url)}" target="_blank" rel="noopener" class="sub" style="color:#0a84ff">${tl('Source: Wikipedia (CC BY-SA)', '출처: 위키백과 (CC BY-SA)')}${m.revised ? ` · ${tl(`revised ${date(m.revised)}`, `${date(m.revised)} 수정본`)}` : ''}</a></div></div>` : ''}
      <div class="row"><span class="sub">${m.fromCache ? tl('⚠︎ Offline: saved copy · ', '⚠︎ 오프라인: 저장된 정보 · ') : ''}${tl(`fetched ${date(m.fetchedAt)}`, `${date(m.fetchedAt)} 가져옴`)}</span><button class="pill">↻ ${tl('Refresh', '새로고침')}</button></div>
      <div class="foot">${tl('Public information from Wikipedia and Wikidata, not verified in real time.', '위키백과·위키데이터의 공개 정보이며 실시간 검증된 자료는 아닙니다.')}</div>`;
    $('.row > button.pill', body).onclick = () => load(true);
  };
  const load = async force => {
    const saved = localStorage.getItem(MORE_KEY(c.id));
    const m0 = saved && JSON.parse(saved);
    if (!force && m0 && Date.now() - m0.fetchedAt < 7 * 864e5) return render({ m: m0 });
    render({ loading: true });
    try {
      const m = await fetchCapitalMore(c);
      localStorage.setItem(MORE_KEY(c.id), JSON.stringify(m));
      render({ m });
    } catch (e) {
      if (m0) render({ m: { ...m0, fromCache: true } });
      else render({ error: navigator.onLine ? tl('Could not fetch the latest details. Try again later.', '최신 정보를 가져오지 못했어요. 잠시 후 다시 시도해 주세요.') : tl('No internet connection. More details need a network.', '인터넷 연결이 없어요. 자세히 보기는 네트워크가 필요해요.') });
    }
  };
  load(false);
}

// --- Save every capital's details (text and photo) for offline use: in the background when online, at most weekly.
const MORE_ALL = 'more.all', IMG_CACHE = 'skyatlas-img', WEEK = 7 * 864e5;
const moreAll = { running: false, done: 0, total: 0, failed: 0 };
async function saveImage(url) {
  if (!url || !('caches' in window)) return;
  const c = await caches.open(IMG_CACHE);
  if (await c.match(url)) return;
  const r = await fetch(url, { mode: 'cors' });
  if (r.ok) await c.put(url, r);
}
async function saveAllCapitals(force = false) {
  if (moreAll.running || !navigator.onLine || !D.loaded) return;
  if (!force && Date.now() - Number(localStorage.getItem(MORE_ALL) || 0) < WEEK) return;
  Object.assign(moreAll, { running: true, done: 0, failed: 0, total: D.capitals.length });
  moreAllProgress();
  const queue = D.capitals.slice();
  const worker = async () => {
    for (let c; (c = queue.shift());) {
      try {
        const saved = JSON.parse(localStorage.getItem(MORE_KEY(c.id)) || 'null');
        let m = saved;
        if (force || !saved || Date.now() - saved.fetchedAt >= WEEK) { m = await fetchCapitalMore(c); localStorage.setItem(MORE_KEY(c.id), JSON.stringify(m)); }
        await saveImage(m.thumb).catch(() => {});
      } catch { moreAll.failed++; }
      moreAll.done++; moreAllProgress();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  moreAll.running = false;
  if (moreAll.failed < moreAll.total / 10) localStorage.setItem(MORE_ALL, String(Date.now()));
  moreAllProgress();
}
function moreAllText() {
  if (moreAll.running) return `저장 중 ${moreAll.done}/${moreAll.total}`;
  const last = Number(localStorage.getItem(MORE_ALL) || 0);
  return (last ? `${new Date(last).toLocaleDateString('ko-KR')} 전체 저장됨` : '아직 전체 저장 전') + (moreAll.failed ? ` · ${moreAll.failed}곳 실패` : '');
}
function moreAllProgress() { const el = document.getElementById('moreAll'); if (el) el.textContent = moreAllText(); }
const KIND_NAMES = { range: 'Mountain range', desert: 'Desert', plateau: 'Plateau', plain: 'Plain / basin / valley',
  coast: 'Peninsula / cape', peak: 'Peak', depression: 'Depression' };
const KIND_NAMES_KO = { range: '산맥', desert: '사막', plateau: '고원', plain: '평야 / 분지 / 계곡', coast: '반도 / 곶', peak: '산봉우리', depression: '저지대' };
function terrainDetail(body, t) {
  body.innerHTML = `<div class="group">${row(tl('Name', '이름'), KO && t.ko ? `${t.ko} (${t.name})` : t.name)}${row(tl('Type', '유형'), (KO ? KIND_NAMES_KO : KIND_NAMES)[t.kind] || t.kind)}
    ${t.elev != null ? row(t.kind === 'peak' ? tl('Elevation', '고도') : tl('Elevation (below sea level)', '고도 (해수면 아래)'), `${fmtInt(Math.round(t.elev / 0.3048))} ft / ${fmtInt(t.elev)} m`) : ''}
    ${row(tl('Position', '위치'), fmtPos(t.lat, t.lon))}</div>
    <div class="foot">${t.isPoint ? tl('Elevations are approximate (Natural Earth). Use official charts for obstacle and terrain clearance.', '고도는 근사치입니다(Natural Earth). 장애물·지형 회피에는 공식 차트를 사용하세요.')
      : tl('Area names mark an approximate center point, not an exact boundary.', '지역 이름은 대략적인 중심점이며 정확한 경계가 아닙니다.')}</div>`;
}
const REGION_KO = new Intl.DisplayNames(['ko'], { type: 'region' });
const koRegion = iso => { try { return iso ? REGION_KO.of(iso) : ''; } catch { return ''; } };
const REGION_EN = new Intl.DisplayNames(['en'], { type: 'region' });
const regionName = iso => { try { return iso ? (KO ? REGION_KO : REGION_EN).of(iso) : ''; } catch { return ''; } };
// ICAO location-indicator regions by first letter.
const ICAO_AREA = { A: '서태평양 남부', B: '그린란드·아이슬란드', C: '캐나다', D: '서아프리카', E: '북유럽', F: '중남부 아프리카',
  G: '서아프리카·마그레브', H: '동·북동 아프리카', K: '미국 본토', L: '남유럽·지중해', M: '중미·카리브', N: '남태평양',
  O: '중동·서남아시아', P: '북태평양·알래스카', R: '동아시아(한·일·대만·필리핀)', S: '남미', T: '카리브 동부',
  U: '러시아·구소련', V: '남아시아·동남아 대륙부', W: '동남아 해양부', Y: '호주', Z: '중국·몽골·북한' };
const ICAO_AREA_EN = { A: 'Southwest Pacific', B: 'Greenland / Iceland', C: 'Canada', D: 'West Africa', E: 'Northern Europe', F: 'Central / southern Africa',
  G: 'West Africa / Maghreb', H: 'East / northeast Africa', K: 'Contiguous US', L: 'Southern Europe / Mediterranean', M: 'Central America / Caribbean', N: 'South Pacific',
  O: 'Middle East / southwest Asia', P: 'North Pacific / Alaska', R: 'East Asia (Korea, Japan, Taiwan, Philippines)', S: 'South America', T: 'Eastern Caribbean',
  U: 'Russia / former USSR', V: 'South Asia / mainland Southeast Asia', W: 'Maritime Southeast Asia', Y: 'Australia', Z: 'China / Mongolia / North Korea' };
function firDetail(body, f) {
  const cc = D.icaoCC[f.id.slice(0, 2)] || D.icaoCC[f.id[0]], country = regionName(cc), area = (KO ? ICAO_AREA : ICAO_AREA_EN)[f.id[0]];
  const parent = f.isSector ? D.firs.find(x => x.id === f.parentID && !x.isSector) : null;
  body.innerHTML = `<div class="group">${row(tl('Identifier', '식별부호'), f.id)}${firName(f) ? row(tl('Name', '이름'), firName(f)) : ''}
    ${row(tl('Type', '유형'), f.oceanic ? tl('Oceanic FIR', '해양 FIR (Oceanic)') : f.isSector ? tl('Sector (part of a FIR)', '섹터 (FIR 하위 구역)') : 'FIR / UIR')}
    ${country ? row(tl('Country', '국가'), `${flagEmoji(cc)} ${country}`) : ''}${area ? row(tl('ICAO region', 'ICAO 지역'), `${f.id[0]} · ${area}`) : ''}
    ${row(tl('Center', '중심 위치'), fmtPos(f.lat, f.lon))}</div>
    <div id="fl"></div>
    <div class="foot">${tl('Boundaries are approximate, from community data (VATSIM). Always use the official AIP and charts for flight planning.', '경계는 커뮤니티 데이터(VATSIM) 기준의 근사치입니다. 비행 계획에는 반드시 공식 AIP와 차트를 사용하세요.')}</div>`;
  const list = (title, items, label, kind) => {
    if (!items.length) return;
    $('#fl', body).insertAdjacentHTML('beforeend', sec(title));
    const g = document.createElement('div'); g.className = 'group';
    for (const it of items) {
      const b = document.createElement('button'); b.className = 'row btn'; b.textContent = label(it);
      b.onclick = () => onPick(kind, it, { push: true });
      g.appendChild(b);
    }
    $('#fl', body).appendChild(g);
  };
  list(tl('Parent FIR', '상위 FIR'), parent ? [parent] : [], firTitle, 'fir');
}
function pointDetail(body, p) {
  const firs = firsAt(p.lat, p.lon), near = nearestAirports(p, 5);
  body.innerHTML = `<div class="group">${row(tl('Position', '위치'), fmtPos(p.lat, p.lon))}${row(tl('Decimal', '십진수'), `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`)}</div>
    ${sec(tl('FIR / UIR here', '이 지점의 FIR / UIR'))}<div class="group" id="pf">${firs.length ? '' : `<div class="row sub">${tl('None / unknown', '없음 / 미상')}</div>`}</div>
    ${sec(tl('Nearest airports', '가까운 공항'))}<div class="group" id="pa"></div>`;
  for (const f of firs) {
    const b = document.createElement('button'); b.className = 'row btn';
    b.textContent = firTitle(f) + (f.oceanic ? tl('  (oceanic)', '  (해양)') : '');
    b.onclick = () => onPick('fir', f, { push: true });
    $('#pf', body).appendChild(b);
  }
  for (const { a, nm } of near) {
    const b = document.createElement('button'); b.className = 'row btn col';
    b.innerHTML = `<span>${esc(a.icao)} · ${esc(a.name)}</span><span class="sub">${Math.round(nm)} NM · ${String(bearing(p, a)).padStart(3, '0')}° ${tl('true', '진방위')}</span>`;
    b.onclick = () => onPick('airport', a, { push: true });
    $('#pa', body).appendChild(b);
  }
}

// --- Search
function searchSheet() {
  openSheet('Search', body => {
    body.innerHTML = `<input id="q" type="search" placeholder="RKSI, ICN, Seoul, France…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><div id="res"></div>`;
    const q = $('#q', body), res = $('#res', body);
    const run = () => {
      const s = q.value.trim().toLowerCase();
      if (s.length < 2) { res.innerHTML = '<div class="empty">🌐<br><b>Search the world</b><br>Airport (ICAO/IATA/name), capital, country or FIR code.</div>'; return; }
      const caps = D.capitals.filter(c => c.name.toLowerCase().includes(s) || c.country.toLowerCase().includes(s) || (koRegion(c.iso) || '').includes(q.value.trim()));
      const airs = D.airports.filter(a => a.icao.toLowerCase().startsWith(s) || a.iata.toLowerCase() === s
        || a.name.toLowerCase().includes(s) || a.city.toLowerCase().includes(s)).slice(0, 30);
      const ters = D.terrain.filter(t => t.name.toLowerCase().includes(s) || t.ko.includes(q.value.trim())).slice(0, 20);
      const firs = D.firs.filter(f => f.id.toLowerCase().startsWith(s) || f.name.toLowerCase().includes(s) || f.ko.includes(q.value.trim())).slice(0, 20);
      if (!caps.length && !airs.length && !ters.length && !firs.length) { res.innerHTML = `<div class="empty">No results for “${esc(q.value)}”</div>`; return; }
      res.innerHTML = '';
      const group = (title, items, html, kind) => {
        if (!items.length) return;
        res.insertAdjacentHTML('beforeend', sec(title));
        const g = document.createElement('div'); g.className = 'group';
        for (const it of items) {
          const b = document.createElement('button'); b.className = 'row btn'; b.innerHTML = html(it);
          b.onclick = () => { document.activeElement?.blur(); closeSheet(); setTimeout(() => onPick(kind, it, { recenter: true }), 300); };
          g.appendChild(b);
        }
        res.appendChild(g);
      };
      group('Capitals', caps, c => `<span class="flag" style="font-size:1.5em">${flagEmoji(c.iso)}</span><div><div>${esc(c.name.replace(/\s+/g, ' '))}</div><div class="sub">${esc(c.country)}</div></div>`, 'capital');
      group('Airports', airs, a => `<span style="font-size:1.3em">${flagEmoji(a.cc)}</span><div><div>${esc(a.name)}</div><div class="sub">${esc([a.icao, a.iata, a.city].filter(Boolean).join(' · '))}</div></div>`, 'airport');
      group('Terrain', ters, t => `<div><div>${esc(t.displayName)}</div><div class="sub">${esc(KIND_NAMES[t.kind] || t.kind)}</div></div>`, 'terrain');
      group('FIR / UIR', firs, f => `<div>${esc(firTitle(f))}</div>`, 'fir');
    };
    q.addEventListener('input', run);
    run();
    setTimeout(() => q.focus(), 60);
  }, { full: true, left: { label: 'Close', act: closeSheet }, noDone: true });
}

// --- Layers & settings
function layersSheet() {
  openSheet('Layers', body => {
    const tog = (key, label, dep) => `<label class="row"><span>${label}</span><input type="checkbox" class="tog" data-k="${key}" ${S.get(key) ? 'checked' : ''} ${dep && !S.get(dep) ? 'disabled' : ''}></label>`;
    const seg = (key, opts, title) => `<div class="segwrap">${title ? `<div class="sub">${title}</div>` : ''}<div class="seg" data-k="${key}">${opts.map(([v, l]) =>
      `<button data-v='${JSON.stringify(v)}' class="${S.get(key) === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
    body.innerHTML = `${sec('Base map')}<div class="group">${seg('baseStyle', [['night', 'Map'], ['hybrid', 'Satellite']])}</div>
      ${sec('Overlays')}<div class="group">${tog('layer.fir', 'FIR boundaries')}${tog('layer.oceanic', 'Oceanic FIR / UIR', 'layer.fir')}
        ${tog('layer.firLabels', 'FIR labels', 'layer.fir')}${tog('layer.airports', 'Major airports')}
        ${tog('layer.medium', 'Regional airports (zoom in)', 'layer.airports')}${tog('layer.capitals', 'Capitals and flags')}${tog('layer.terrain', 'Terrain names and peaks')}</div>
      ${sec('Gestures')}<div class="group"><div class="txt sub">Double-tap zooms in at that point. Double-tap and hold, then drag down to zoom in or up to zoom out. Two-finger tap zooms out. Press and hold the map for point info.</div></div>
      ${sec('FIR and colors')}<div class="group">${seg('fir.level', [['country', 'Country FIR'], ['detailed', 'Detailed sectors'], ['all', 'All']])}
        ${tog('fir.highlight', 'Highlight current FIR')}
        ${seg('fir.color', [['orange', 'Orange'], ['yellow', 'Yellow'], ['magenta', 'Magenta'], ['white', 'White']], 'FIR line color')}
        ${seg('offline.palette', [['navy', 'Navy'], ['charcoal', 'Charcoal'], ['slate', 'Slate'], ['light', 'Light']], 'Offline map colors')}</div>
      <div class="foot">Country FIR shows one region per FIR. Detailed sectors replaces it with sub-sectors where available.</div>
      ${sec('Alerts')}<div class="group">${tog('alert.on', 'FIR crossing alert')}
        ${seg('alert.lead', [[0, 'Off'], [5, '5 min'], [10, '10 min'], [15, '15 min']], 'Early warning')}
        ${tog('alert.sound', 'Sound', 'alert.on')}${tog('alert.flash', 'Flashing screen border', 'alert.on')}
        ${'vibrate' in navigator ? tog('alert.haptic', 'Haptic', 'alert.on') : ''}${tog('alert.awake', 'Keep screen on', 'alert.on')}
        <button class="row btn" id="testAlert" style="color:#0a84ff">Test alert</button></div>
      <div class="foot">While your position is tracked, SkyAtlas alerts when you cross into another country-level FIR, and warns ahead of time along your current track (needs about 50 kt or more). On the web this works while SkyAtlas is open on screen. Boundaries are approximate; not for navigation.</div>
      ${sec('오프라인 저장')}<div class="group"><div class="row"><span>수도 자세히 보기 (글·사진)</span><span class="v" id="moreAll">${moreAllText()}</span></div>
        <button class="row btn" id="saveAll" style="color:#0a84ff">지금 전체 다시 저장</button></div>
      <div class="foot">온라인일 때 모든 수도의 최신 정보와 사진을 자동으로 받아 두고, 일주일마다 새로 받아요.</div>
      ${sec('About')}<div class="group"><button class="row btn" id="showDisc" style="color:#0a84ff">Safety notice</button>
        <div class="row"><a href="https://outinletter.github.io/privacy-policy/skyatlas.html" target="_blank" rel="noopener">Privacy Policy</a></div>
        <div class="txt foot">Offline: all aviation data is built in and saved for offline use after the first visit. Without a network the map switches to a built-in offline base map (country shapes only). Weather needs a network and shows the last saved report when offline.</div>
        <div class="txt foot">Data: OurAirports (public domain), OpenFlights routes (ODbL, used to pick international airports), VATSIM community FIR boundaries (VAT-Spy data project, CC BY-SA 4.0, simplified), Natural Earth (public domain), Wikipedia (CC BY-SA, country summaries), Wikidata (CC0) and World Bank (CC BY 4.0) for country facts, aviationweather.gov (NOAA). Base maps: © OpenStreetMap contributors, © CARTO, Esri.</div></div>`;
    body.querySelectorAll('.tog').forEach(el => el.onchange = () => {
      S.set(el.dataset.k, el.checked);
      if (el.dataset.k === 'alert.on') onAlertToggle();
      if (el.dataset.k === 'alert.awake') updateAwake();
      applyAll(); drawSheet();
    });
    body.querySelectorAll('.seg').forEach(g => g.querySelectorAll('button').forEach(b => b.onclick = () => {
      S.set(g.dataset.k, JSON.parse(b.dataset.v)); applyAll(); drawSheet();
    }));
    $('#testAlert', body).onclick = () => { unlockAudio(); fire('Test alert', 'This is how a FIR crossing alert looks and sounds.'); };
    $('#showDisc', body).onclick = () => disclaimer(true);
    $('#saveAll', body).onclick = () => navigator.onLine ? saveAllCapitals(true) : alert('인터넷에 연결된 상태에서 저장할 수 있어요.');
  }, { full: true });
}
function disclaimer(fromLayers) {
  openSheet('', body => {
    body.innerHTML = `<div style="padding:8px 4px"><div class="warnicon">⚠︎</div><h2 style="margin:6px 0 12px">Safety notice</h2>
      <p>SkyAtlas is a situational-awareness reference. It is not certified navigation equipment and does not replace official aeronautical information (AIP, NOTAM, charts), ATC instructions, or approved flight-planning tools.</p>
      <p>FIR/UIR boundaries are community data and approximate. Airport data may be outdated or incomplete. Weather comes from NOAA aviationweather.gov and may be delayed.</p>
      <p class="strong">The pilot in command is responsible for the safe conduct of the flight.</p>
      <button class="primary" id="ok">I understand</button></div>`;
    $('#ok', body).onclick = () => { S.set('disclaimerAccepted', true); if (fromLayers) { sheet.stack.pop(); drawSheet(); } else closeSheet(); };
  }, { full: true, push: !!fromLayers, noDone: !S.get('disclaimerAccepted') });
}

// ---------- tools ----------
$('#btnTools').onclick = () => {
  const l = $('#toolList'); l.hidden = !l.hidden;
  $('#btnTools').innerHTML = l.hidden ? TB_ICON('<path d="M4 7h16M4 12h16M4 17h16"/>') : TB_ICON('<path d="M6 6l12 12M18 6 6 18"/>');
  $('#btnTools').setAttribute('aria-label', l.hidden ? 'Show tools' : 'Hide tools');
};
const TB_ICON = inner => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
$('#toolList').onclick = e => {
  const act = e.target.closest('button')?.dataset.act;
  if (act === 'layers') layersSheet();
  if (act === 'search') searchSheet();
  if (act === 'locate') locate();
  if (act === 'about') aboutSheet();
  if (act === 'lang') {
    KO = !KO; localStorage.setItem('lang', KO ? 'ko' : 'en');
    for (const t of D.terrain || []) t.displayName = KO && t.ko ? t.ko : t.name;
    applyLang(); refreshMarkers(); updateHUD(); drawSheet();
  }
  if (act === 'bigger' || act === 'smaller') {
    S.set('textIndex', Math.max(0, Math.min(6, S.get('textIndex') + (act === 'bigger' ? 1 : -1))));
    applyText(); refreshMarkers();
  }
};
function applyText() {
  const i = S.get('textIndex');
  document.documentElement.style.setProperty('--ts', TEXT_FACTORS[i]);
  $('[data-act=bigger]').disabled = i >= 6;
  $('[data-act=smaller]').disabled = i <= 0;
}
// Shows the language it switches to, drawn at the same size as the other tool icons.
function applyLang() { $('[data-act=lang]').innerHTML = TB_ICON(`<rect x="2" y="4" width="20" height="16" rx="4"/><text x="12" y="16" text-anchor="middle" font-size="${KO ? 10 : 11}" font-weight="700" fill="currentColor" stroke="none" font-family="-apple-system,BlinkMacSystemFont,system-ui,sans-serif">${KO ? 'EN' : '한'}</text>`); }
function aboutSheet() {
  openSheet(tl('About', '앱 정보'), body => {
    body.innerHTML = `<div class="group"><div class="row"><span>${tl('Developer', '개발자')}</span><span class="v">BS Jeon</span></div>
      <a class="row" href="https://apps.apple.com/app/id6843771385" target="_blank" rel="noopener" style="justify-content:flex-start;gap:10px;color:inherit;text-decoration:none">
        <img src="icon-152.png" alt="" width="32" height="32" style="border-radius:8px"><span style="flex:1">SkyAtlas Pilot<div class="sub">${tl('Get the iOS app on the App Store', 'App Store에서 iOS 앱 보기')}</div></span><span style="color:#0a84ff">›</span></a></div>
      ${sec(tl('Features', '주요 기능'))}<div class="group">${FEATURES.map(([en, ko, enD, koD]) =>
        `<div class="row col"><span class="strong">${esc(tl(en, ko))}</span><span class="sub">${esc(tl(enD, koD))}</span></div>`).join('')}</div>
      <div class="foot">${tl('Reference only. Not for navigation or operational use.', '참고용이며 항법·운항에는 사용하지 마세요.')}</div>`;
  });
}
// What the app does, shown on the About page: [English title, Korean title, English text, Korean text].
const FEATURES = [
  ['FIR / UIR map', 'FIR / UIR 지도', 'Flight information regions worldwide, oceanic FIRs and detailed sectors. Tap a region for its identifier, country and ICAO region; the FIR you are in is highlighted.',
    '전 세계 비행정보구역(FIR/UIR), 해양 FIR, 세부 섹터를 지도에 표시해요. 구역을 누르면 식별부호·국가·ICAO 지역을 보여 주고, 지금 있는 FIR을 강조해요.'],
  ['FIR crossing alerts', 'FIR 통과 알림', 'While your position is tracked, alerts when you enter another FIR and warns 5, 10 or 15 minutes ahead along your track (about 50 kt or more), with sound, screen flash and haptics.',
    '위치를 추적하는 동안 다른 FIR에 들어가면 알리고, 진행 방향을 따라 5·10·15분 전에 미리 알려 줘요(약 50kt 이상). 소리·화면 테두리 깜빡임·진동을 고를 수 있어요.'],
  ['Capitals and countries', '수도·국가 정보', 'Capital and flag on the map, with population, government, GDP, languages, currency and more. More details fetch the latest from Wikipedia and Wikidata.',
    '지도에 수도와 국기를 표시하고 인구·정부 형태·GDP·언어·통화 등을 보여 줘요. 자세히 보기는 위키백과·위키데이터에서 최신 정보를 가져와요.'],
  ['Airports and weather', '공항·기상', 'International airports with ICAO/IATA codes, elevation and position, plus the latest METAR and TAF.',
    '국제공항의 ICAO/IATA 코드·표고·위치와 최신 METAR·TAF를 보여 줘요.'],
  ['Terrain', '지형', 'Mountain ranges, deserts, plateaus and peaks with elevation, shown as you zoom in.',
    '산맥·사막·고원과 봉우리 표고를 줌에 맞춰 보여 줘요.'],
  ['Search and point info', '검색·지점 정보', 'Search FIRs, airports, capitals, countries and terrain in Korean or English. Press and hold the map for the FIRs there and the nearest airports with distance and bearing.',
    'FIR·공항·수도·국가·지형을 한국어나 영어로 검색해요. 지도를 길게 누르면 그 지점의 FIR과 가까운 공항의 거리·방위를 보여 줘요.'],
  ['Offline', '오프라인', 'Aviation data is built in. Capital details and photos are saved weekly, and the last weather report stays available offline.',
    '항공 데이터는 앱에 들어 있어요. 수도 자세히 보기의 글·사진은 매주 저장하고, 마지막 기상 보고도 오프라인에서 볼 수 있어요.'],
  ['Korean / English', '한국어 / 영어', 'Switch the language of all info panels from the tools bar.', '도구 막대에서 모든 정보 화면의 언어를 바꿀 수 있어요.'],
];
applyLang();
$('#bClose').onclick = () => $('#banner').hidden = true;

function applyAll() { applyBase(); syncFIRs(); refreshMarkers(); updateHUD(); }

// ---------- gestures: long press = point info, one-finger zoom, two-finger tap = zoom out ----------
(function gestures() {
  const el = map.getContainer();
  let lp = null, lastTap = { t: 0, x: 0, y: 0 }, zoomDrag = null, two = null;
  const xy = t => ({ x: t.clientX, y: t.clientY });
  const pointAt = (x, y) => { const r = el.getBoundingClientRect(); return map.containerPointToLatLng([x - r.left, y - r.top]); };
  el.addEventListener('touchstart', e => {
    unlockAudio();
    if (e.touches.length === 2) { clearTimeout(lp?.timer); lp = null; two = { t: Date.now(), moved: false, p: [...e.touches].map(xy) }; return; }
    if (e.touches.length !== 1) return;
    const p = xy(e.touches[0]);
    if (Date.now() - lastTap.t < 300 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 40) {
      zoomDrag = { y0: p.y, z0: map.getZoom(), p, moved: false };
      map.dragging.disable();
      e.preventDefault();
      return;
    }
    lp = { p, timer: setTimeout(() => {
      const ll = pointAt(p.x, p.y);
      lp = null;
      if (navigator.vibrate) navigator.vibrate(15);
      onPick('point', { lat: ll.lat, lon: wrapLon(ll.lng) });
    }, 550) };
  }, { passive: false });
  el.addEventListener('touchmove', e => {
    if (zoomDrag && e.touches.length === 1) {
      e.preventDefault();
      const dy = e.touches[0].clientY - zoomDrag.y0;
      if (Math.abs(dy) > 4) zoomDrag.moved = true;
      if (zoomDrag.moved) {
        const r = el.getBoundingClientRect();
        map.setZoomAround([zoomDrag.p.x - r.left, zoomDrag.p.y - r.top], zoomDrag.z0 + dy / 120, { animate: false });
      }
      return;
    }
    if (lp && e.touches.length === 1) { const q = xy(e.touches[0]); if (Math.hypot(q.x - lp.p.x, q.y - lp.p.y) > 10) { clearTimeout(lp.timer); lp = null; } }
    if (two && e.touches.length === 2) { const q = [...e.touches].map(xy); if (q.some((v, i) => Math.hypot(v.x - two.p[i].x, v.y - two.p[i].y) > 12)) two.moved = true; }
  }, { passive: false });
  el.addEventListener('touchend', e => {
    if (lp) { clearTimeout(lp.timer); lp = null; }
    if (zoomDrag) {
      if (e.touches.length === 0) {
        const z = zoomDrag; zoomDrag = null; map.dragging.enable();
        if (!z.moved) { const r = el.getBoundingClientRect(); map.setZoomAround([z.p.x - r.left, z.p.y - r.top], Math.round(map.getZoom()) + 1); }
        lastTap.t = 0;
      }
      return;
    }
    if (two && e.touches.length === 0) {
      if (!two.moved && Date.now() - two.t < 280) map.zoomOut(1);
      two = null; lastTap.t = 0; return;
    }
    if (e.changedTouches.length === 1 && e.touches.length === 0) { const p = xy(e.changedTouches[0]); lastTap = { t: Date.now(), ...p }; }
  });
  el.addEventListener('touchcancel', () => { if (lp) clearTimeout(lp.timer); lp = null; zoomDrag = null; two = null; map.dragging.enable(); });
  // Desktop: double-click zooms in, right-click shows point info.
  map.on('dblclick', e => { if (!('ontouchstart' in window)) map.setZoomAround(e.containerPoint, Math.round(map.getZoom()) + 1); });
  map.on('contextmenu', e => onPick('point', { lat: e.latlng.lat, lon: wrapLon(e.latlng.lng) }));
})();

// ---------- startup ----------
let moveTimer = null;
map.on('moveend zoomend', () => { clearTimeout(moveTimer); moveTimer = setTimeout(() => { refreshMarkers(); updateHUD(); }, 30); });
window.addEventListener('online', () => { online = true; applyBase(); saveAllCapitals(); });
window.addEventListener('offline', () => { online = false; applyBase(); });
document.addEventListener('visibilitychange', updateAwake);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
applyText();
applyBase();
if (!S.get('disclaimerAccepted')) disclaimer(false);

loadData().then(() => {
  $('#loading').hidden = true;
  applyBase(); syncFIRs(); refreshMarkers(); updateHUD();
  if (S.get('alert.on')) onAlertToggle();
  setTimeout(() => saveAllCapitals(), 5000);
}).catch(err => {
  $('#loading').innerHTML = `<div style="font-size:30px">⚠︎</div><div class="strong">Could not load map data</div><div class="sub">${esc(err.message)}</div><button class="primary" onclick="location.reload()">Try again</button>`;
});
// Ask once whether location may be used, so the HUD can show your FIR.
// Open at the current position; the map stays on Seoul when location is off or unavailable.
if ('geolocation' in navigator) { wantsCenter = true; quietCenter = true; startLocation(); } else updateGPS('off');
map.on('dragstart', () => { wantsCenter = false; });

if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
