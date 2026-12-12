import crypto from 'node:crypto';
const CFG = {
  port: Number(process.env.PORT || 4318),
  base: (process.env.SIM_BASE_URL || 'https://www.sim.ai').replace(/\/$/, ''),
  key: process.env.SIM_API_KEY || '',
  workspace: process.env.SIM_WORKSPACE_ID || '5b28bdca-7281-4829-8cb7-5d8c01ddea0b',
  agentWf: process.env.SIM_AGENT_WORKFLOW_ID || 'e7d0e221-b0e9-4258-a373-79e466b0998a',
  reviewerWf: process.env.SIM_REVIEWER_WORKFLOW_ID || '9ba58293-06ed-45df-9e65-81ad2a681e81',
  // "deployment" (async, needs the workflows deployed) or "draft" (sync, needs a personal key)
  runSource: process.env.SIM_RUN_SOURCE || 'draft',
  tables: {
    results: process.env.SIM_TABLE_RESULTS || 'tbl_c84f8f35efc44a568dd8ae66963d49de',
    runlog: process.env.SIM_TABLE_RUNLOG || 'tbl_84e583bb92574493ac5e0e48c0190d22',
    lessons: process.env.SIM_TABLE_LESSONS || 'tbl_6a7c0ef0b8684dab983a42626325fd37',
    // field crews' status per ICS 204 task and FEMA PDA site (written by the run, edited in Sim)
    tracker: process.env.SIM_TABLE_TRACKER || 'tbl_204add32e659462c882031111f6bbe6e',
  },
};

const CASES = [
  { id: 'eaton-2025', label: 'Eaton Fire · Jan 2025 · Altadena/Pasadena' },
  { id: 'palisades-2025', label: 'Palisades Fire · Jan 2025 · Pacific Palisades' },
];
const DEFECTS = [
  { id: 'latlon_swapped', label: 'Latitude/longitude swapped' },
  { id: 'duplicates', label: 'Duplicate structure records' },
  { id: 'label_leak', label: 'Ground-truth damage label leaked into inputs' },
  { id: 'vocab_drift', label: 'Structure-type vocabulary drift' },
  { id: 'truncated', label: 'Structure feed truncated' },
  { id: 'tracts_down', label: 'Census tracts API down (503)' },
  { id: 'facilities_down', label: 'Facilities API down' },
  { id: 'wrong_perimeter', label: 'Wrong fire perimeter selected' },
  { id: 'null_geometry', label: 'Structures missing coordinates' },
  { id: 'dead_structures_source', label: 'Structures source dead (404)' },
];

// ---------- jobs (one per run started from this console) ----------
const jobs = new Map(); // jobId -> job
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

async function startJob(kind, workflowId, input) {
  const job = { id: crypto.randomUUID(), kind, workflowId, input, status: 'starting', startedAt: new Date().toISOString(), runId: null, error: null, output: null, files: [], runKey: null };
  if (!CFG.key) throw httpErr(503, 'Analysis is unavailable until the site owner configures Sim.');
  jobs.set(job.id, job);
  if (CFG.runSource === 'draft' && kind === 'agent') {
    // Stream the run: Sim pushes each selected block output the moment that block finishes,
    // and Claude's thinking as it happens. That is the live feed the UI shows.
    job.status = 'running';
    job.runId = 'console-' + job.id;
    job.events = [];
    streamRun(job).catch((e) => { job.status = 'failed'; job.error = e.message; });
  } else if (CFG.runSource === 'draft') {
    job.status = 'running';
    job.runId = 'console-' + job.id;
    sim('POST', `/api/v2/workflows/${workflowId}/execute`, { input, run: { source: 'draft' } }, 60 * 60 * 1000, { 'X-Run-Id': job.runId })
      .then((r) => finishJob(job, r.data))
      .catch((e) => { job.status = 'failed'; job.error = e.message; });
  } else {
    const r = await sim('POST', `/api/v2/workflows/${workflowId}/execute`, { input, async: true });
    job.runId = r.data.runId;
    job.status = 'queued';
  }
  return job;
}

// One small, telling output per block. Sim streams each as soon as its block completes.
const LIVE_OUTPUTS = [
  'loadlessons.rowCount',
  'ingestcasedata.result.lessons_summary',
  'checkinputs.result.summary',
  'repairplan1.diagnosis', 'repairplan1.fixes',
  'fixandrecheck1.result.summary',
  'repairplan2.diagnosis', 'repairplan2.fixes',
  'fixandrecheck2.result.summary',
  'assessdamage.result.weights_source',
  'assessdamage.result.rows', // every scored building with its location: the map pops them in
  'criticreview.verdict', 'criticreview.rationale', 'criticreview.issues',
  'reviseandrecheck.result.metrics', 'reviseandrecheck.result.weights_changed',
  'writebriefing.brief',
  'geocodefemacandidates.result.geocoder',
  'composeoutputs.result.run_key', 'composeoutputs.result.status',
  'writerunlog.insertedCount',
  'writecaseresult.success',
  'renderpdfs.result.files',
  'buildtrackerrows.result.count',
  'writefieldtracker.insertedCount',
  'renderfieldmap.result.tasks',
  'listoutputfiles.result.count',
];

// blockId -> { name, type } from the workflow definition (stream frames carry only ids)
let blockInfo = null;
async function blocksOf(workflowId) {
  if (blockInfo) return blockInfo;
  const d = (await sim('GET', `/api/v2/workflows/${workflowId}/export`)).data;
  const blocks = (d.workflow && (d.workflow.state?.blocks || d.workflow.blocks)) || d.state?.blocks || {};
  blockInfo = Object.fromEntries(Object.values(blocks).map((b) => [b.id, { name: b.name, type: b.type }]));
  return blockInfo;
}

function pushEvent(job, ev) {
  const last = job.events[job.events.length - 1];
  // merge consecutive deltas from the same block into one growing event
  if (last && ev.kind === 'thinking' && last.kind === 'thinking' && last.block === ev.block) { last.text += ev.text; last.v++; return; }
  if (last && ev.kind === 'text' && last.kind === 'text' && last.block === ev.block) { last.text += ev.text; last.v++; return; }
  job.events.push({ seq: job.events.length, at: Date.now(), v: 0, ...ev });
}

async function streamRun(job) {
  const info = await blocksOf(job.workflowId).catch(() => ({}));
  const nameOf = (id) => (info[id] && info[id].name) || id;
  const typeOf = (id) => (info[id] && info[id].type) || '';
  const res = await fetch(`${CFG.base}/api/v2/workflows/${job.workflowId}/execute`, {
    method: 'POST',
    headers: { 'X-API-Key': CFG.key, 'Content-Type': 'application/json', 'X-Sim-Stream-Protocol': 'agent-events-v1', 'X-Run-Id': job.runId },
    body: JSON.stringify({ input: job.input, stream: true, includeThinking: true, selectedOutputs: LIVE_OUTPUTS, run: { source: 'draft' } }),
  });
  if (!res.ok) throw new Error(`Sim ${res.status}: ${(await res.text()).slice(0, 300)}`);
  pushEvent(job, { kind: 'started' });
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const line = raw.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;
      const payload = line.slice(5).trim();
      if (payload === '"[DONE]"' || payload === '[DONE]') continue;
      let f; try { f = JSON.parse(payload); } catch { continue; }
      if (f.event === 'final') { finishJob(job, { status: 'completed', ...(f.data || {}), runId: job.runId }); pushEvent(job, { kind: 'done' }); continue; }
      if (f.event === 'error') { job.status = 'failed'; job.error = typeof f.error === 'string' ? f.error : JSON.stringify(f.error || f.data); pushEvent(job, { kind: 'error', text: job.error }); continue; }
      if (!f.blockId) continue;
      const block = nameOf(f.blockId), blockType = typeOf(f.blockId);
      if (f.event === 'thinking') pushEvent(job, { kind: 'thinking', block, blockType, text: typeof f.data === 'string' ? f.data : (f.data && (f.data.text || f.data.delta)) || '' });
      else if (f.event === 'tool') pushEvent(job, { kind: 'tool', block, blockType, text: f.name || '' });
      else if (f.event === 'chunk_reset') { /* intermediate turn text cleared; nothing to show */ }
      else if (typeof f.chunk === 'string') pushEvent(job, { kind: blockType === 'agent' ? 'output' : 'output', block, blockType, text: f.chunk });
    }
  }
  if (!TERMINAL.has(job.status)) { job.status = 'completed'; job.endedAt = new Date().toISOString(); }
  if (job.kind === 'agent' && !job.runKey) {
    const ev = job.events.find((e) => e.block === 'Compose Outputs' && /^[a-z0-9-]+-\d{14}$/.test(String(e.text).replace(/"/g, '')));
    if (ev) job.runKey = String(ev.text).replace(/"/g, '');
  }
}

function finishJob(job, d) {
  job.runId = job.runId || d.runId;
  job.status = d.status;
  job.error = d.error ? d.error.message || JSON.stringify(d.error) : null;
  job.output = d.output || null;
  job.files = d.files || (d.output && d.output.files) || [];
  job.endedAt = d.endedAt || new Date().toISOString();
  job.runKey = findRunKey(d.output) || job.runKey;
}

async function refreshJob(job) {
  if (!job.runId || TERMINAL.has(job.status) || CFG.runSource === 'draft') return job;
  const r = await sim('GET', `/api/v2/workflows/${job.workflowId}/runs/${job.runId}?includeOutput=true`);
  const d = r.data;
  if (TERMINAL.has(d.status)) finishJob(job, d);
  else job.status = d.status;
  return job;
}

function findRunKey(o) {
  if (!o || typeof o !== 'object') return null;
  if (typeof o.run_key === 'string') return o.run_key;
  for (const v of Object.values(o)) { const k = findRunKey(v); if (k) return k; }
  return null;
}

// ---------- Sim helpers ----------
async function sim(method, p, body, timeoutMs = 60000, extraHeaders = {}) {
  if (!CFG.key) throw httpErr(503, 'Analysis is unavailable until the site owner configures Sim.');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(CFG.base + p, {
      method,
      headers: { 'X-API-Key': CFG.key, ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    const text = await res.text();
    let j; try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text }; }
    if (!res.ok) throw httpErr(res.status, (j.error && (j.error.message || j.error.code)) || text.slice(0, 300));
    return j;
  } finally { clearTimeout(t); }
}

async function queryAll(table, predicate, sort, limit = 200) {
  const out = []; let cursor;
  do {
    const r = await sim('POST', `/api/v2/tables/${table}/query`, { workspaceId: CFG.workspace, ...(predicate ? { predicate } : {}), ...(sort ? { sort } : {}), limit: Math.min(limit - out.length, 1000), ...(cursor ? { cursor } : {}) });
    out.push(...r.data);
    cursor = r.nextCursor;
  } while (cursor && out.length < limit);
  return out;
}

function parseMaybe(v) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } }
function rowData(r) { const d = {}; for (const [k, v] of Object.entries(r.data || {})) d[k] = parseMaybe(v); d._id = r.id; d._createdAt = r.createdAt; return d; }

// Prediction rows are [id, p, inside, depth_km, density, class]; summarise instead of shipping ~160 KB per run.
function summarisePredictions(preds) {
  if (!Array.isArray(preds)) return null;
  const bins = Array.from({ length: 10 }, () => 0);
  const byClass = {};
  let inside = 0, dmg = 0;
  for (const p of preds) {
    const prob = Number(p[1]) || 0;
    bins[Math.min(9, Math.floor(prob * 10))]++;
    if (p[2]) inside++;
    if (prob >= 0.5) dmg++;
    const c = p[5] || 'other';
    byClass[c] = byClass[c] || { n: 0, sum: 0 };
    byClass[c].n++; byClass[c].sum += prob;
  }
  return { n: preds.length, inside, predicted_damaged: dmg, histogram: bins, by_class: Object.fromEntries(Object.entries(byClass).map(([k, v]) => [k, { n: v.n, mean_p: +(v.sum / v.n).toFixed(3) }])) };
}

// Never ship raw predictions to the browser; the summary is enough for the UI.
function slimResult(d) {
  const s = { ...d, prediction_summary: summarisePredictions(d.predictions) };
  delete s.predictions;
  return s;
}

// Find the run (and its Compose Outputs payload: brief, SMS, tasks, FEMA, perimeter) for a run_key.
const traceCache = new Map();
async function traceForRunKey(runKey) {
  if (traceCache.has(runKey)) return traceCache.get(runKey);
  let runId = null;
  for (const j of jobs.values()) if (j.runKey === runKey && j.runId) runId = j.runId;
  if (!runId) {
    // run_key ends in the run's UTC start time (YYYYMMDDHHMMSS); match it against recent runs.
    const m = runKey.match(/(\d{14})$/);
    const want = m ? Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8), +m[1].slice(8, 10), +m[1].slice(10, 12), +m[1].slice(12, 14)) : null;
    const logs = await sim('GET', `/api/v2/logs?workspaceId=${CFG.workspace}&workflowIds=${CFG.agentWf}&limit=100`);
    // runs started in the same second can collide; prefer the one that finished, then the closest start
    const near = want ? (logs.data || []).filter((l) => Math.abs(new Date(l.startedAt) - want) < 3000) : [];
    const owns = (l) => (l.files || []).some((f) => f && typeof f.name === 'string' && f.name.includes(runKey));
    near.sort((a, b) => owns(b) - owns(a) || (a.status === 'failed') - (b.status === 'failed') || Math.abs(new Date(a.startedAt) - want) - Math.abs(new Date(b.startedAt) - want));
    const hit = near[0];
    runId = hit && hit.runId;
  }
  if (!runId) return null;
  const log = await sim('GET', `/api/v2/logs/${runId}?includeWorkflowState=false`);
  const L = log.data || log;
  // Top-level spans are the workflow's blocks (model calls are their children).
  const root = (L.traceSpans || [])[0];
  const blocks = root && root.type === 'workflow' ? root.children || [] : L.traceSpans || [];
  const byName = (n) => blocks.find((s) => s.name === n);
  const out0 = (n) => { const s = byName(n); return s && s.output ? s.output.result || s.output : null; };
  // Logs truncate big strings (Compose Outputs' pdf_json), so read each piece from the block that made it.
  const brief = out0('Write Briefing') || {};
  const fema = out0('Geocode FEMA Candidates') || {};
  const lessonsLoaded = (out0('Ingest Case Data') || {}).lessons || [];
  const payload = (brief.brief || fema.fema) ? {
    generated: L.endedAt || L.startedAt,
    brief: brief.brief, sms: brief.sms, tasks: brief.tasks, fema: fema.fema, geocoder: fema.geocoder,
    lessons_loaded: Array.isArray(lessonsLoaded) ? lessonsLoaded.map((l) => (l.lesson_id ? l.lesson_id + ': ' + l.rule : JSON.stringify(l))) : [],
  } : null;
  const stages = blocks.map((s) => ({ name: s.name, type: s.type, status: s.status, durationMs: s.durationMs || s.duration, model: s.model || null }));
  const pdf = byName('Render PDFs');
  const fmap = byName('Render Field Map');
  const files = [];
  for (const f of [...(L.files && L.files.length ? L.files : (pdf && pdf.output && pdf.output.files) || []), ...((fmap && fmap.output && fmap.output.files) || [])]) {
    if (f && f.id && !files.some((x) => x.id === f.id)) files.push({ id: f.id, name: f.name, size: f.size, type: f.type });
  }
  const fileNames = (out0('Render PDFs') || {}).files || [];
  const out = { runId, status: L.status, totalDurationMs: L.totalDurationMs, input: L.workflowInput, payload, stages, files, fileNames, failure: L.failure || null };
  if (TERMINAL_LOG.has(L.status)) traceCache.set(runKey, out);
  return out;
}
const TERMINAL_LOG = new Set(['completed', 'failed', 'cancelled', 'success', 'error']);

// Fire perimeter straight from the public NIFC/WFIGS service (logs truncate it inside the run payload).
const perimCache = new Map();
async function perimeter(fire, state, year) {
  const k = [fire, state, year].join('|');
  if (perimCache.has(k)) return perimCache.get(k);
  const w = encodeURIComponent(`upper(poly_IncidentName)='${String(fire).toUpperCase().replace(/'/g, "''")}'`);
  const r = await fetch(`https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters/FeatureServer/0/query?where=${w}&outFields=poly_IncidentName,attr_POOState,attr_FireDiscoveryDateTime,poly_GISAcres&returnGeometry=true&outSR=4326&maxAllowableOffset=0.0005&f=json`);
  const j = await r.json();
  const feats = (j.features || []).filter((f) => (!state || f.attributes.attr_POOState === state) && (!year || !f.attributes.attr_FireDiscoveryDateTime || new Date(f.attributes.attr_FireDiscoveryDateTime).getUTCFullYear() === Number(year)));
  feats.sort((a, b) => (b.attributes.poly_GISAcres || 0) - (a.attributes.poly_GISAcres || 0));
  const rings = feats[0] && feats[0].geometry ? feats[0].geometry.rings : [];
  const out = { rings, acres: feats[0] ? feats[0].attributes.poly_GISAcres : null };
  perimCache.set(k, out);
  return out;
}
// Active US wildfires right now, from the public NIFC WFIGS current-incidents service.
let liveCache = { t: 0, v: null };
async function liveFires() {
  if (liveCache.v && Date.now() - liveCache.t < 5 * 60 * 1000) return liveCache.v;
  const w = encodeURIComponent("IncidentTypeCategory='WF' AND IncidentSize>=10");
  const r = await fetch(`https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query?where=${w}&outFields=IncidentName,IncidentSize,PercentContained,POOState,FireDiscoveryDateTime&returnGeometry=true&outSR=4326&orderByFields=IncidentSize%20DESC&resultRecordCount=400&f=json`);
  const j = await r.json();
  const fires = (j.features || []).filter((f) => f.geometry).map((f) => ({
    name: f.attributes.IncidentName, acres: f.attributes.IncidentSize, contained: f.attributes.PercentContained,
    state: f.attributes.POOState, started: f.attributes.FireDiscoveryDateTime, lat: +f.geometry.y.toFixed(4), lon: +f.geometry.x.toFixed(4),
  }));
  liveCache = { t: Date.now(), v: { fires, fetchedAt: new Date().toISOString() } };
  return liveCache.v;
}
// Every California fire CAL FIRE has published building inspections for (statewide DINS layer).
const DINS_ALL = 'https://services1.arcgis.com/jUJYIo9tSA7EHvfZ/arcgis/rest/services/POSTFIRE_MASTER_DATA_SHARE/FeatureServer/0';
let catalogCache = null;
async function fireCatalog() {
  if (catalogCache) return catalogCache;
  const stats = [
    { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'n' },
    { statisticType: 'avg', onStatisticField: 'LATITUDE', outStatisticFieldName: 'lat' },
    { statisticType: 'avg', onStatisticField: 'LONGITUDE', outStatisticFieldName: 'lon' },
    { statisticType: 'min', onStatisticField: 'INCIDENTSTARTDATE', outStatisticFieldName: 'start' },
    { statisticType: 'max', onStatisticField: 'COUNTY', outStatisticFieldName: 'county' },
  ];
  const r = await fetch(`${DINS_ALL}/query?where=1%3D1&groupByFieldsForStatistics=INCIDENTNAME,INCIDENTNUM&outStatistics=${encodeURIComponent(JSON.stringify(stats))}&f=json`);
  const j = await r.json();
  if (j.error) throw httpErr(502, 'CAL FIRE: ' + j.error.message);
  // merge rows that share a name and year (one fire logged under several incident numbers)
  const by = new Map();
  for (const f of j.features || []) {
    const a = f.attributes;
    if (!a.INCIDENTNAME || !a.start || !(a.lat > 30 && a.lat < 43)) continue;
    const year = new Date(a.start).getUTCFullYear();
    const k = a.INCIDENTNAME.trim() + '|' + year;
    const cur = by.get(k);
    if (cur) { const n = cur.buildings + a.n; cur.lat = (cur.lat * cur.buildings + a.lat * a.n) / n; cur.lon = (cur.lon * cur.buildings + a.lon * a.n) / n; cur.buildings = n; cur.start = Math.min(cur.start, a.start); }
    else by.set(k, { name: a.INCIDENTNAME.trim(), year, start: a.start, buildings: a.n, lat: a.lat, lon: a.lon, county: a.county || '' });
  }
  const fires = [...by.values()].map((f) => {
    const where = `INCIDENTNAME='${f.name.replace(/'/g, "''")}' AND INCIDENTSTARTDATE >= DATE '${f.year}-01-01' AND INCIDENTSTARTDATE < DATE '${f.year + 1}-01-01'`;
    // the workflow appends its own "?where=1=1…"; the trailing x= soaks that up so this filter wins
    return { ...f, lat: +f.lat.toFixed(4), lon: +f.lon.toFixed(4), structures_url: `${DINS_ALL}/query?where=${encodeURIComponent(where)}&outSR=4326&x=` };
  }).sort((a, b) => b.start - a.start);
  catalogCache = { fires, count: fires.length };
  return catalogCache;
}
function flattenSpans(spans, acc = []) { for (const s of spans || []) { acc.push(s); flattenSpans(s.children, acc); } return acc; }

// ---------- HTTP ----------
function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }
function send(res, status, obj) { const b = JSON.stringify(obj); res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(b); }
async function readBody(req) { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; }

const routes = [
  ['GET', /^\/api\/config$/, async () => ({ cases: CASES, defects: DEFECTS, runSource: CFG.runSource, hasKey: !!CFG.key, workspace: CFG.workspace, agentWorkflow: CFG.agentWf, simBase: CFG.base })],
  ['GET', /^\/api\/health$/, async () => { const m = await sim('GET', '/api/v2/meta'); return { ok: true, meta: m.data || m }; }],

  ['POST', /^\/api\/runs$/, async (req) => {
    const b = await readBody(req);
    const defects = Array.isArray(b.inject_defect) ? b.inject_defect : [];
    const input = {
      case_id: String(b.case_id || 'eaton-2025'),
      max_structures: Math.max(100, Math.min(20000, Number(b.max_structures) || 2500)),
      inject_defect: defects.length ? defects.join(',') : 'none',
      case_overrides: b.case_overrides && typeof b.case_overrides === 'object' ? b.case_overrides : {},
      use_lessons: b.use_lessons !== false,
    };
    const job = await startJob('agent', CFG.agentWf, input);
    return job;
  }],
  ['GET', /^\/api\/runs$/, async () => [...jobs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt))],
  ['GET', /^\/api\/runs\/([\w-]+)$/, async (req, m) => {
    const job = jobs.get(m[1]); if (!job) throw httpErr(404, 'unknown job');
    await refreshJob(job).catch((e) => { job.pollError = e.message; });
    if (job.status === 'completed' && !job.runKey && job.kind === 'agent') {
      // Fall back to the newest results row for this case written after the job started.
      const rows = await queryAll(CFG.tables.results, { field: 'case_id', op: 'eq', value: job.input.case_id }, [{ field: 'createdAt', direction: 'desc' }], 1);
      if (rows[0] && rows[0].createdAt >= job.startedAt) job.runKey = rows[0].data.run_key;
    }
    return job;
  }],
  ['POST', /^\/api\/review$/, async (req) => {
    const b = await readBody(req);
    if (!b.run_key) throw httpErr(400, 'run_key required');
    return startJob('review', CFG.reviewerWf, { run_key: String(b.run_key), human_feedback: String(b.human_feedback || ''), truth_url: String(b.truth_url || '') });
  }],

  ['GET', /^\/api\/results$/, async () => {
    const rows = await queryAll(CFG.tables.results, null, [{ field: 'createdAt', direction: 'desc' }], 40);
    return rows.map((r) => slimResult(rowData(r)));
  }],
  ['GET', /^\/api\/results\/([\w.-]+)$/, async (req, m) => {
    const rows = await queryAll(CFG.tables.results, { field: 'run_key', op: 'eq', value: m[1] }, null, 1);
    if (!rows.length) throw httpErr(404, 'no result row for ' + m[1]);
    return slimResult(rowData(rows[0]));
  }],
  ['GET', /^\/api\/runlog\/([\w.-]+)$/, async (req, m) => {
    const rows = await queryAll(CFG.tables.runlog, { field: 'run_key', op: 'eq', value: m[1] }, [{ field: 'createdAt', direction: 'asc' }], 1000);
    return rows.map(rowData);
  }],
  ['GET', /^\/api\/lessons$/, async () => (await queryAll(CFG.tables.lessons, null, [{ field: 'createdAt', direction: 'desc' }], 500)).map(rowData)],
  ['GET', /^\/api\/tracker\/([\w.-]+)$/, async (req, m) => {
    const rows = await queryAll(CFG.tables.tracker, { field: 'run_key', op: 'eq', value: m[1] }, [{ field: 'createdAt', direction: 'asc' }], 500);
    return rows.map((r) => ({ ...rowData(r), _updatedAt: r.updatedAt }));
  }],
  ['GET', /^\/api\/trace\/([\w.-]+)$/, async (req, m) => (await traceForRunKey(m[1])) || { runId: null, payload: null, stages: [], files: [] }],
  ['GET', /^\/api\/fires\/catalog$/, async () => fireCatalog()],
  ['GET', /^\/api\/fires\/live$/, async () => liveFires()],
  ['GET', /^\/api\/perimeter$/, async (req) => { const u = new URL(req.url, 'http://x'); return perimeter(u.searchParams.get('fire'), u.searchParams.get('state'), u.searchParams.get('year')); }],
  // Live feed of a streaming run: everything Sim has pushed since `from`.
  ['GET', /^\/api\/runs\/([\w-]+)\/events$/, async (req, m) => {
    const job = jobs.get(m[1]); if (!job) throw httpErr(404, 'unknown job');
    const from = Number(new URL(req.url, 'http://x').searchParams.get('from') || 0);
    const evs = job.events || [];
    // the last event may still be growing (thinking/text deltas), so always resend it
    const start = Math.max(0, Math.min(from, evs.length - 1));
    return { status: job.status, runKey: job.runKey, error: job.error, startedAt: job.startedAt, endedAt: job.endedAt || null, events: evs.slice(start) };
  }],
  ['GET', /^\/api\/live\/([\w-]+)$/, async (req, m) => {
    // Block-by-block progress for a running job, when Sim exposes spans mid-run.
    const job = jobs.get(m[1]); if (!job || !job.runId) return { stages: [] };
    const L = (await sim('GET', `/api/v2/logs/${job.runId}?includeWorkflowState=false`).catch(() => ({ data: {} }))).data || {};
    const root = (L.traceSpans || [])[0];
    const blocks = root && root.type === 'workflow' ? root.children || [] : L.traceSpans || [];
    return { stages: blocks.map((s) => ({ name: s.name, status: s.status, durationMs: s.durationMs || s.duration })) };
  }],
];

export const port = CFG.port;
export async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  try {
    // File download proxy (binary).
    const fm = url.pathname.match(/^\/api\/files\/([\w-]+)\/([\w-]+)$/);
    if (req.method === 'GET' && fm) {
      if (!CFG.key) throw httpErr(503, 'SIM_API_KEY is not set');
      const r = await fetch(`${CFG.base}/api/v2/workflows/${CFG.agentWf}/runs/${fm[1]}/files/${fm[2]}`, { headers: { 'X-API-Key': CFG.key } });
      if (!r.ok) throw httpErr(r.status, 'file download failed: HTTP ' + r.status);
      const disp = r.headers.get('content-disposition') || 'attachment';
      const name = (disp.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i) || [])[1] || '';
      let type = r.headers.get('content-type') || 'application/octet-stream';
      if (/\.pdf$/i.test(name)) type = 'application/pdf';
      // ?inline=1 opens PDFs in the browser instead of downloading them; HTML (the field map) always opens
      const inline = url.searchParams.get('inline') === '1' || /^text\/html/.test(type);
      res.writeHead(200, { 'Content-Type': type, 'Content-Disposition': inline ? `inline${name ? `; filename="${name}"` : ''}` : disp });
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    for (const [method, re, fn] of routes) {
      const m = url.pathname.match(re);
      if (!m || req.method !== method) continue;
      const result = await fn(req, m);
      if (method === 'POST' && req.headers.accept === 'application/x-ndjson') {
        return await streamJob(result, res);
      }
      return send(res, 200, result);
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    if (res.headersSent) return res.end();
    send(res, e.status || 500, { error: e.message });
  }
}

// Keep the invocation alive for the entire job. Separate requests may land on different workers.
async function streamJob(job, res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform' });
  let from = 0;
  try {
    while (!res.destroyed) {
      if (TERMINAL.has(job.status) && job.kind === 'agent' && !job.runKey && job.status === 'completed') {
        const rows = await queryAll(CFG.tables.results, { field: 'case_id', op: 'eq', value: job.input.case_id }, [{ field: 'createdAt', direction: 'desc' }], 1);
        if (rows[0]?.createdAt >= job.startedAt) job.runKey = rows[0].data.run_key;
        if (!job.runKey) throw new Error('No result was saved for this run.');
      }
      const { id, status, startedAt, runKey, error, events = [] } = job;
      res.write(JSON.stringify({ id, status, startedAt, runKey, error, events: events.slice(from) }) + '\n');
      if (TERMINAL.has(status)) break;
      from = Math.max(0, events.length - 1);
      await new Promise(resolve => setTimeout(resolve, CFG.runSource === 'draft' ? 500 : 2000));
      await refreshJob(job);
    }
  } catch (e) {
    res.write(JSON.stringify({ status: 'failed', error: e.message, events: [] }) + '\n');
  } finally {
    jobs.delete(job.id);
    res.end();
  }
}
