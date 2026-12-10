const CASES = {
  'eaton-2025': { fire: 'Eaton', year: 2025, state: 'US-CA', county: 'Los Angeles', declaration: 'DR-4856-CA  California Wildfires and Straight-line Winds', structures_url: 'https://services1.arcgis.com/jUJYIo9tSA7EHvfZ/arcgis/rest/services/DINS_2025_Eaton_Public_View/FeatureServer/0/query' },
  'palisades-2025': { fire: 'Palisades', year: 2025, state: 'US-CA', county: 'Los Angeles', declaration: 'DR-4856-CA  California Wildfires and Straight-line Winds', structures_url: 'https://services1.arcgis.com/jUJYIo9tSA7EHvfZ/arcgis/rest/services/DINS_2025_Palisades_Public_View/FeatureServer/0/query' }
};
const DINS_MASTER = 'https://services1.arcgis.com/jUJYIo9tSA7EHvfZ/arcgis/rest/services/POSTFIRE_MASTER_DATA_SHARE/FeatureServer/0/query';
const CAL_PERIMS = 'https://services1.arcgis.com/jUJYIo9tSA7EHvfZ/arcgis/rest/services/California_Historic_Fire_Perimeters/FeatureServer/0/query';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
function titleCase(s) { return String(s || '').split(' ').filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }).join(' '); }
function parseCase(id) {
  const raw = String(id || '').trim().toLowerCase();
  const m = raw.match(/^(.+?)[-_ ]+((?:19|20)[0-9][0-9])$/);
  return { fire: titleCase((m ? m[1] : raw).replace(/[-_]+/g, ' ')), year: m ? Number(m[2]) : null, state: 'US-CA', county: null };
}
const C = Object.assign({ perimeter_url: 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters/FeatureServer/0/query' }, CASES[caseId] || parseCase(caseId), (ov && typeof ov === 'object') ? ov : {});
C.case_id = caseId; C.max_structures = maxS;
if (!C.fire) throw new Error('Pass case_id as fire-year (for example park-2024 or camp-2018), or case_overrides with fire and year.');
const runKey = caseId + '-' + new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
const status = {};
let perims = [];
try {
  const w = encodeURIComponent("upper(poly_IncidentName)='" + String(C.fire).toUpperCase().replace(/'/g, "''") + "'");
  const j = await getJSON(C.perimeter_url + '?where=' + w + '&outFields=poly_IncidentName,poly_GISAcres,attr_FireDiscoveryDateTime,attr_POOState,attr_POOCounty&returnGeometry=true&outSR=4326&maxAllowableOffset=0.0003&f=json');
  perims = (j.features || []).map(function (f, i) { const a = f.attributes; return { index: i, name: a.poly_IncidentName, acres: a.poly_GISAcres, discovered: a.attr_FireDiscoveryDateTime ? new Date(a.attr_FireDiscoveryDateTime).toISOString().slice(0, 10) : null, state: a.attr_POOState, county: a.attr_POOCounty, source: 'NIFC WFIGS', rings: f.geometry ? f.geometry.rings : [] }; });
  status.perimeter = perims.length ? 'ok (' + perims.length + ' candidates named ' + C.fire + ')' : 'empty';
} catch (e) { status.perimeter = 'error: ' + e.message; }
const yearMatch = function (p) { return !C.year || (p.discovered && Number(p.discovered.slice(0, 4)) === Number(C.year)); };
if (C.state === 'US-CA' && !perims.some(function (p) { return p.state === C.state && yearMatch(p) && (p.rings || []).length; })) {
  try {
    let w = "upper(FIRE_NAME)='" + String(C.fire).toUpperCase().replace(/'/g, "''") + "'";
    if (C.year) w += ' AND YEAR_=' + Number(C.year);
    const j = await getJSON(CAL_PERIMS + '?where=' + encodeURIComponent(w) + '&outFields=FIRE_NAME,YEAR_,GIS_ACRES,UNIT_ID,ALARM_DATE&returnGeometry=true&outSR=4326&maxAllowableOffset=0.0003&f=json');
    const add = (j.features || []).filter(function (f) { return f.geometry && f.geometry.rings; }).map(function (f, i) { const a = f.attributes; return { index: perims.length + i, name: a.FIRE_NAME, acres: a.GIS_ACRES, discovered: a.ALARM_DATE ? new Date(a.ALARM_DATE).toISOString().slice(0, 10) : (a.YEAR_ ? a.YEAR_ + '-01-01' : null), state: 'US-CA', county: null, source: 'CAL FIRE FRAP', rings: f.geometry.rings }; });
    perims = perims.concat(add);
    status.perimeter = (status.perimeter || '') + '; CAL FIRE historic perimeters: ' + add.length + ' candidates';
  } catch (e) { status.perimeter = (status.perimeter || '') + '; CAL FIRE historic perimeters error: ' + e.message; }
}
const bestPer = perims.filter(function (p) { return p.state === C.state && (p.rings || []).length; }).sort(function (a, b) { return (yearMatch(b) - yearMatch(a)) || ((b.acres || 0) - (a.acres || 0)); })[0] || null;
if (!C.county && bestPer && bestPer.county) C.county = bestPer.county;
if (!C.structures_url && !C.structure_source) {
  let w = "upper(INCIDENTNAME)='" + String(C.fire).toUpperCase().replace(/'/g, "''") + "'";
  if (C.year) w += " AND INCIDENTSTARTDATE >= DATE '" + C.year + "-01-01' AND INCIDENTSTARTDATE < DATE '" + (Number(C.year) + 1) + "-01-01'";
  try {
    const cj = await getJSON(DINS_MASTER + '?where=' + encodeURIComponent(w) + '&returnCountOnly=true&f=json', null, 2);
    if (cj.count > 0) { C.structures_url = DINS_MASTER; C.structures_where = w; C.structures_extra = '&outSR=4326'; C.structure_source = 'dins'; status.dins = 'ok (' + cj.count + ' CAL FIRE DINS inspections in the statewide dataset)'; }
    else status.dins = 'none: no CAL FIRE DINS inspections found for ' + C.fire + (C.year ? ' ' + C.year : '');
  } catch (e) { status.dins = 'error: ' + e.message; }
}
if (C.structures_url && !C.structure_source) C.structure_source = 'dins';
if (!C.structure_source) C.structure_source = 'usa_structures';
function osmType(b) {
  b = String(b || 'yes').toLowerCase();
  if (/^(static_caravan|mobile_home|caravan)$/.test(b)) return 'Mobile Home Single Wide';
  if (/^(apartments|dormitory|terrace|semidetached_house)$/.test(b)) return 'Multi Family Residence Multi Story';
  if (/^(school|kindergarten|college|university)$/.test(b)) return 'School';
  if (/^(church|chapel|mosque|temple|synagogue)$/.test(b)) return 'Church';
  if (/^(commercial|retail|office|industrial|warehouse|hotel|hospital|public|civic|government|fire_station|supermarket|service)$/.test(b)) return 'Commercial Building Single Story';
  if (/^(garage|garages|shed|barn|carport|hut|greenhouse|roof|outbuilding|farm_auxiliary|stable|storage_tank|shelter|cowshed)$/.test(b)) return 'Utility Misc Structure';
  return 'Single Family Residence Single Story';
}
const USA_STRUCT = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query';
function perBox(per, pad) { let x0 = 999, y0 = 999, x1 = -999, y1 = -999; per.rings.forEach(function (r) { r.forEach(function (q) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }); }); return [x0 - pad, y0 - pad, x1 + pad, y1 + pad]; }
function usaType(cls, occ) {
  cls = String(cls || ''); occ = String(occ || '');
  if (/manufactured/i.test(occ)) return 'Mobile Home Single Wide';
  if (/multi/i.test(occ)) return 'Multi Family Residence Multi Story';
  if (/nursing/i.test(occ)) return 'Multi Family Residence Single Story';
  if (cls === 'Residential') return 'Single Family Residence Single Story';
  if (cls === 'Education') return 'School';
  if (cls === 'Assembly') return 'Church';
  if (/^(Commercial|Government|Industrial)$/.test(cls)) return 'Commercial Building Single Story';
  if (cls === 'Agriculture') return 'Utility Misc Structure';
  return 'Other';
}
async function fetchUsaStructures(per, max) {
  if (!per) throw new Error('no perimeter to bound the building search');
  const bb = perBox(per, 0.02);
  const g = '?geometry=' + bb.join(',') + '&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects';
  const cnt = await getJSON(USA_STRUCT + g + '&returnCountOnly=true&f=json', null, 2);
  const total = cnt.count || 0; if (!total) return { list: [], total: 0, fetched: 0, sr: 4326 };
  const PG = 2000; const pages = []; for (let off = 0; off < Math.min(total, 120000); off += PG) pages.push(off);
  const res = [];
  for (let k = 0; k < pages.length; k += 6) {
    const chunk = await Promise.all(pages.slice(k, k + 6).map(function (off) { return getJSON(USA_STRUCT + g + '&outFields=BUILD_ID,OCC_CLS,PRIM_OCC,LATITUDE,LONGITUDE&returnGeometry=false&orderByFields=OBJECTID&resultOffset=' + off + '&resultRecordCount=' + PG + '&f=json', null, 2); }));
    chunk.forEach(function (c) { res.push(c); });
  }
  let all = [];
  res.forEach(function (j) { (j.features || []).forEach(function (f) { const a = f.attributes; if (num(a.LONGITUDE) && num(a.LATITUDE)) all.push({ id: 'usa-' + a.BUILD_ID, x: a.LONGITUDE, y: a.LATITUDE, type: usaType(a.OCC_CLS, a.PRIM_OCC) }); }); });
  const fetched = all.length;
  if (all.length > max) { const step = all.length / max; const s = []; for (let k = 0; k < max; k++) s.push(all[Math.floor(k * step)]); all = s; }
  return { list: all, total: total, fetched: fetched, sr: 4326 };
}
function inRing(pt, ring) { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]; if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) c = !c; } return c; }
async function overpassTile(box, mi) {
  const q = '[out:json][timeout:60];way["building"](' + box.join(',') + ');out tags center;';
  let last = null;
  for (let t = 0; t < 2; t++) {
    const m = OVERPASS[(mi + t) % OVERPASS.length];
    try {
      const r = await fetch(m, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'wildfire-recovery-agent' }, body: 'data=' + encodeURIComponent(q) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text();
      if (txt.charAt(0) !== '{') throw new Error('server busy');
      return { els: JSON.parse(txt).elements || [], via: m.split('/')[2] };
    } catch (e) { last = m.split('/')[2] + ': ' + e.message; }
  }
  throw new Error(last);
}
async function fetchOsmBuildings(per, max) {
  if (!per) throw new Error('no perimeter to bound the building search');
  let x0 = 999, y0 = 999, x1 = -999, y1 = -999;
  per.rings.forEach(function (r) { r.forEach(function (q) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }); });
  const pad = 0.02, T = 0.08; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const tiles = [];
  for (let ty = y0; ty < y1; ty += T) for (let tx = x0; tx < x1; tx += T) {
    const bx = [ty, tx, Math.min(ty + T, y1), Math.min(tx + T, x1)];
    const cx = (bx[1] + bx[3]) / 2, cy = (bx[0] + bx[2]) / 2;
    const keep = per.rings.some(function (r) { return inRing([cx, cy], r) || r.some(function (q) { return q[0] >= bx[1] - pad && q[0] <= bx[3] + pad && q[1] >= bx[0] - pad && q[1] <= bx[2] + pad; }); });
    if (keep) tiles.push(bx);
  }
  if (tiles.length > 60) throw new Error('perimeter too large for tiled OpenStreetMap search (' + tiles.length + ' tiles)');
  const seen = {}; let all = []; const vias = {}; let failed = 0; let lastErr = '';
  const t0 = Date.now();
  for (let k = 0; k < tiles.length; k += 2) {
    if (Date.now() - t0 > 90000) { failed += tiles.length - k; lastErr = 'time budget reached'; break; }
    const res = await Promise.all(tiles.slice(k, k + 2).map(function (bx, i) { return overpassTile(bx, (k + i) % OVERPASS.length).catch(function (e) { failed++; lastErr = e.message; return null; }); }));
    res.forEach(function (r) { if (!r) return; vias[r.via] = 1; r.els.forEach(function (e) { if (!e.center) return; const id = 'osm-' + e.type.charAt(0) + e.id; if (seen[id]) return; seen[id] = 1; all.push({ id: id, x: e.center.lon, y: e.center.lat, type: osmType((e.tags || {}).building) }); }); });
  }
  if (!all.length) throw new Error('no buildings returned (' + failed + ' of ' + tiles.length + ' tiles failed; ' + lastErr + ')');
  const fetched = all.length;
  if (all.length > max) { const step = all.length / max; const s = []; for (let k = 0; k < max; k++) s.push(all[Math.floor(k * step)]); all = s; }
  return { list: all, total: fetched, fetched: fetched, sr: 4326, via: Object.keys(vias).join(', '), tiles: tiles.length, failed: failed };
}
let st = { list: [], total: 0, fetched: 0, sr: null };
if (C.structure_source === 'usa_structures') {
  try { st = await fetchUsaStructures(bestPer, maxS); status.structures = st.list.length ? 'ok via FEMA USA Structures (' + st.fetched + ' buildings within 2 km of the perimeter box, ' + st.list.length + ' sampled; no CAL FIRE DINS inspections for this fire)' : 'empty'; }
  catch (e) { status.structures = 'error: FEMA USA Structures unavailable (' + e.message + ')'; }
  if (!st.list.length) C.structure_source = 'osm';
}
if (C.structure_source === 'osm') {
  try { st = await fetchOsmBuildings(bestPer, maxS); status.structures = (status.structures ? status.structures + '; ' : '') + (st.list.length ? 'ok via OpenStreetMap building footprints (' + st.fetched + ' buildings within 2 km of the perimeter from ' + st.tiles + ' map tiles' + (st.failed ? ', ' + st.failed + ' tiles unavailable' : '') + ', ' + st.list.length + ' sampled; no CAL FIRE DINS inspections for this fire)' : 'empty'); }
  catch (e) { status.structures = (status.structures ? status.structures + '; ' : '') + 'error: OpenStreetMap buildings unavailable (' + e.message + ')'; }
}
if (C.structure_source === 'dins') {
  try { st = await fetchStructures(C.structures_url, maxS, C.structures_where, C.structures_extra); status.structures = st.list.length ? 'ok (' + st.fetched + ' CAL FIRE DINS records fetched, ' + st.list.length + ' sampled, native wkid ' + st.sr + ')' : 'empty'; } catch (e) { status.structures = 'error: ' + e.message; }
}
C.perimeter_source = bestPer ? bestPer.source : 'NIFC WFIGS';
