import json, os, datetime
# expects globals: D (pdf_json dict), TR (list of tracker rows), OUT (dir)
L = chr(60)

def rowdata(r):
    return r.get('data', r) if isinstance(r, dict) else {}

rk = D.get('run_key', '')
tr = [rowdata(r) for r in (TR or [])]
tr = [r for r in tr if r.get('run_key') == rk]

pts = [[round(p[0], 5), round(p[1], 5), round(p[2], 3)] for p in (D.get('map') or {}).get('pts', [])]
per = [[[round(q[1], 5), round(q[0], 5)] for q in ring] for ring in (D.get('perimeter') or [])]

def cellinfo(c, label, kind):
    return {'label': label, 'kind': kind, 'cell': c.get('cell'), 'lat': c.get('lat'), 'lon': c.get('lon'),
            'structures': c.get('structures'), 'residential': c.get('residential'),
            'predicted_damaged': c.get('predicted_damaged'), 'mean_p': c.get('mean_p'),
            'people_at_risk': c.get('people_at_risk'), 'people_in_intact_homes': c.get('people_in_intact_homes'),
            'rescue_score': c.get('rescue_score'), 'utility_score': c.get('utility_score'),
            'heavy_neighbours': c.get('heavy_neighbours'),
            'facilities': [(f.get('name', '') + ' (' + f.get('kind', '') + ')') if isinstance(f, dict) else str(f) for f in (c.get('facilities') or [])][:6]}

cells = []
for i, c in enumerate((D.get('rescue') or [])[:10]):
    cells.append(cellinfo(c, 'R' + str(i + 1), 'rescue'))
for i, c in enumerate((D.get('utility') or [])[:5]):
    cells.append(cellinfo(c, 'U' + str(i + 1), 'utility'))
for i, c in enumerate(D.get('access') or []):
    cells.append(cellinfo(c, 'A' + str(i + 1), 'access'))
cellpos = {}
for c in (D.get('rescue') or []) + (D.get('utility') or []) + (D.get('access') or []):
    cellpos.setdefault(c.get('cell'), (c.get('lat'), c.get('lon')))

fac = [{'name': f.get('name'), 'kind': f.get('kind'), 'lat': f.get('lat'), 'lon': f.get('lon')}
       for f in (D.get('facilities') or []) if f.get('kind') in ('hospital', 'care_home')]

# tasks and PDA sites: tracker rows win, workflow data is the fallback
tasks = []
trt = {r.get('item_id'): r for r in tr if r.get('item_type') == 'ICS 204 task'}
for t in (D.get('tasks') or []):
    r = trt.get(t.get('task_id'), {})
    pos = cellpos.get(t.get('cell_id'), (None, None))
    tasks.append({'id': t.get('task_id'), 'cell': t.get('cell_id'), 'priority': t.get('priority'), 'title': t.get('title'),
                  'lat': r.get('lat', pos[0]), 'lon': r.get('lon', pos[1]),
                  'status': r.get('task_status') or 'Ready', 'assessor': r.get('assessor') or '',
                  'notes': r.get('notes') or '', 'updated': r.get('updated_at') or ''})
sites = []
trs = {r.get('item_id'): r for r in tr if r.get('item_type') == 'PDA site'}
for i, f in enumerate(D.get('fema') or []):
    r = trs.get(f.get('id'), {})
    sites.append({'id': f.get('id'), 'n': i + 1, 'address': f.get('address'), 'lat': f.get('lat'), 'lon': f.get('lon'),
                  'type': f.get('type'), 'est': f.get('est_level'), 'p': f.get('p'), 'cell': f.get('cell'),
                  'verified': r.get('verified_level') or 'Unverified', 'status': r.get('task_status') or 'Ready',
                  'assessor': r.get('assessor') or '', 'notes': r.get('notes') or '', 'updated': r.get('updated_at') or ''})

M = D.get('metrics') or {}
snap = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')
DATA = {'run_key': rk, 'fire': D.get('fire'), 'year': D.get('year'), 'status': D.get('status'), 'generated': D.get('generated'),
        'snapshot': snap, 'tracker_rows': len(tr), 'metrics': M, 'pts': pts, 'perimeter': per, 'cells': cells,
        'facilities': fac, 'tasks': tasks, 'sites': sites}

CSS = """
html,body{margin:0;height:100%;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d2433}
#top{position:absolute;top:0;left:0;right:0;height:58px;background:#14233c;color:#fff;display:flex;align-items:center;padding:0 16px;gap:18px;z-index:1000}
#top h1{font-size:16px;margin:0;font-weight:700;letter-spacing:.3px}
#top .sub{font-size:12px;opacity:.8}
#top .stat{font-size:12px;background:rgba(255,255,255,.1);padding:4px 8px;border-radius:4px}
#map{position:absolute;top:58px;left:0;right:340px;bottom:0}
#side{position:absolute;top:58px;right:0;width:340px;bottom:0;overflow:auto;background:#f7f8fa;border-left:1px solid #d5d9e0;font-size:12.5px}
#side h2{font-size:12px;text-transform:uppercase;letter-spacing:.6px;color:#55607a;margin:14px 14px 6px}
.item{margin:0 10px 6px;background:#fff;border:1px solid #e1e4ea;border-radius:6px;padding:7px 9px;cursor:pointer}
.item:hover{border-color:#8aa0c8}
.row{display:flex;justify-content:space-between;gap:6px;align-items:center}
.pill{font-size:10.5px;padding:1px 7px;border-radius:9px;color:#fff;white-space:nowrap}
.muted{color:#6b7488;font-size:11.5px}
.legend{background:#fff;padding:8px 10px;border-radius:6px;box-shadow:0 1px 4px rgba(0,0,0,.25);font-size:11.5px;line-height:18px}
.legend i{display:inline-block;width:11px;height:11px;margin-right:6px;vertical-align:-1px;border-radius:2px}
.lbl{background:#fff;border:2px solid #0B3D91;color:#0B3D91;font-weight:700;font-size:11px;border-radius:3px;text-align:center;line-height:16px}
.lbl.u{border-color:#6A1B9A;color:#6A1B9A;transform:rotate(0deg)}
.lbl.a{border-color:#6A1B9A;color:#fff;background:#6A1B9A}
.pop td{padding:1px 6px 1px 0;font-size:12px;vertical-align:top}
.pop b{font-size:13px}
.note{margin:10px 14px 16px;color:#55607a;font-size:11.5px;line-height:16px}
"""

JS = """
var D = window.__DATA__;
function dmgCol(p){return p>=0.8?'#B30000':p>=0.5?'#F26B21':p>=0.25?'#F7C548':'#3A8F3A';}
var VCOL={'Destroyed':'#B30000','Major':'#F26B21','Minor':'#F7C548','Affected':'#9ACD32','No damage':'#3A8F3A','Inaccessible':'#555','Unverified':'#fff'};
var SCOL={'Ready':'#8a94a6','Assigned':'#1f6feb','Completed':'#2da44e','Validated':'#0b5d2a'};
function esc(s){return String(s==null?'':s).replace(/[&]/g,'&amp;').replace(/[<]/g,'&lt;').replace(/[>]/g,'&gt;');}
function tbl(rows){var h='<table class=pop>';rows.forEach(function(r){if(r[1]!==undefined&&r[1]!==null&&r[1]!=='')h+='<tr><td class=muted>'+r[0]+'</td><td>'+r[1]+'</td></tr>';});return h+'</table>';}
var map=L.map('map',{preferCanvas:true});
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'}).addTo(map);
var cv=L.canvas({padding:.3});
var gS=L.layerGroup(),gP=L.layerGroup(),gC=L.layerGroup(),gF=L.layerGroup(),gT=L.layerGroup(),gX=L.layerGroup();
D.pts.forEach(function(p){L.circleMarker([p[1],p[0]],{renderer:cv,radius:3,stroke:false,fillOpacity:.85,fillColor:dmgCol(p[2])}).bindTooltip('Damage probability '+p[2].toFixed(2)).addTo(gS);});
var bounds=[];
D.perimeter.forEach(function(r){var pl=L.polyline(r,{color:'#8B0000',weight:2.2}).addTo(gP);bounds=bounds.concat(r);});
var taskByCell={};D.tasks.forEach(function(t){(taskByCell[t.cell]=taskByCell[t.cell]||[]).push(t);});
var markers={};
D.cells.forEach(function(c){
  if(c.lat==null)return;
  var ts=taskByCell[c.cell]||[];var st=ts.length?ts[0].status:null;
  var cls=c.kind==='rescue'?'lbl':c.kind==='utility'?'lbl u':'lbl a';
  var ring=st?'box-shadow:0 0 0 3px '+SCOL[st]+';':'';
  var ic=L.divIcon({className:'',html:'<div class="'+cls+'" style="width:24px;'+ring+'">'+c.label+'</div>',iconSize:[28,20],iconAnchor:[14,10]});
  var h='<b>'+c.label+' &middot; '+(c.kind==='rescue'?'Rescue priority cell':c.kind==='utility'?'Utility / critical-service cell':'Isolated pocket')+'</b>'+tbl([
    ['Structures',c.structures],['Residential',c.residential],['Predicted damaged',c.predicted_damaged],['Avg. damage probability',c.mean_p],
    ['People at risk',c.people_at_risk],['People in intact homes',c.people_in_intact_homes],['Priority score',c.rescue_score],['Restoration score',c.utility_score],
    ['Heavy neighbours',c.heavy_neighbours],['Facilities',(c.facilities||[]).map(esc).join('<br>')]]);
  ts.forEach(function(t){h+='<div style="margin-top:6px"><span class=pill style="background:'+SCOL[t.status]+'">'+t.status+'</span> <b>'+esc(t.id)+'</b> '+esc(t.title)+(t.assessor?'<div class=muted>Assessor: '+esc(t.assessor)+'</div>':'')+(t.notes?'<div class=muted>'+esc(t.notes)+'</div>':'')+'</div>';});
  markers[c.cell]=L.marker([c.lat,c.lon],{icon:ic,zIndexOffset:1000}).bindPopup(h,{maxWidth:320}).addTo(gC);
});
D.facilities.forEach(function(f){L.circleMarker([f.lat,f.lon],{radius:6,color:'#000',weight:2,fillColor:f.kind==='hospital'?'#fff':'#ddd',fillOpacity:1}).bindPopup('<b>'+esc(f.name)+'</b><br><span class=muted>'+(f.kind==='hospital'?'Hospital':'Care home / nursing facility')+'</span>').addTo(gF);});
var siteM={};
D.sites.forEach(function(s){
  if(s.lat==null)return;
  var v=s.verified,col=VCOL[v]||'#fff';
  var m=L.circleMarker([s.lat,s.lon],{radius:8,color:'#14233c',weight:2.5,fillColor:col,fillOpacity:v==='Unverified'?.4:1,dashArray:v==='Unverified'?'3 3':null});
  m.bindPopup('<b>PDA site '+s.n+'</b>'+tbl([['Address',esc(s.address)],['Type',esc(s.type)],['Screening estimate',esc(String(s.est||'').replace(' - estimated',''))],['Damage probability',Math.round(100*s.p)+'%'],['Verified level','<b>'+v+'</b>'],
    ['Task status','<span class=pill style="background:'+SCOL[s.status]+'">'+s.status+'</span>'],['Assessor',esc(s.assessor)],['Notes',esc(s.notes)],['Updated',esc(s.updated)]]),{maxWidth:320}).addTo(gX);
  siteM[s.id]=m;
});
gS.addTo(map);gP.addTo(map);gF.addTo(map);gX.addTo(map);gC.addTo(map);
L.control.layers(null,{'Structures (estimated damage)':gS,'Fire perimeter':gP,'Priority cells (R / U / A)':gC,'Hospitals and care homes':gF,'IA PDA sites':gX},{collapsed:false,position:'topleft'}).addTo(map);
if(D.pts.length)map.fitBounds(D.pts.map(function(p){return[p[1],p[0]];}),{padding:[20,20]});else if(bounds.length)map.fitBounds(bounds);
L.control.scale({imperial:true}).addTo(map);
var lg=L.control({position:'bottomleft'});lg.onAdd=function(){var d=L.DomUtil.create('div','legend');d.innerHTML=
 '<b>Estimated damage (screening)</b><br><i style="background:#B30000"></i>Destroyed &ge; 0.8<br><i style="background:#F26B21"></i>Major 0.5 - 0.8<br><i style="background:#F7C548"></i>Minor / Affected 0.25 - 0.5<br><i style="background:#3A8F3A"></i>No damage likely<br>'+
 '<b>Task status (tracker)</b><br>'+Object.keys(SCOL).map(function(k){return '<i style="background:'+SCOL[k]+'"></i>'+k;}).join('<br>')+
 '<br><span class=muted>Rings on R/U/A labels and PDA site fills come from the field tracker.</span>';return d;};lg.addTo(map);
function pill(t,c){return '<span class=pill style="background:'+c+'">'+t+'</span>';}
var side=document.getElementById('side'),h='';
h+='<h2>ICS 204 field tasks</h2>';
D.tasks.forEach(function(t){h+='<div class=item data-cell="'+esc(t.cell)+'"><div class=row><b>'+esc(t.id)+'</b>'+pill(t.status,SCOL[t.status]||'#888')+'</div><div>'+esc(t.title)+'</div>'+(t.assessor?'<div class=muted>'+esc(t.assessor)+'</div>':'')+'</div>';});
h+='<h2>IA PDA sites</h2>';
D.sites.forEach(function(s){var v=s.verified;h+='<div class=item data-site="'+esc(s.id)+'"><div class=row><b>'+s.n+'. '+esc((s.address||'').split(',')[0])+'</b>'+pill(v,v==='Unverified'?'#8a94a6':(VCOL[v]||'#888'))+'</div><div class=muted>Screening: '+esc(String(s.est||'').replace(' - estimated',''))+' &middot; '+s.status+'</div></div>';});
h+='<div class=note>Damage levels are model screening estimates, not inspection results or a FEMA determination. Verified levels and task status come from the wf_field_tracker table as of '+esc(D.snapshot)+' ('+D.tracker_rows+' rows for this run).</div>';
side.innerHTML=h;
side.addEventListener('click',function(e){var el=e.target.closest('.item');if(!el)return;var c=el.getAttribute('data-cell'),s=el.getAttribute('data-site');
 var m=c?markers[c]:siteM[s];if(m){map.setView(m.getLatLng(),16);m.openPopup();}});
"""

M2 = D.get('metrics') or {}
done = sum(1 for t in tasks if t['status'] in ('Completed', 'Validated'))
ver = sum(1 for s in sites if s['verified'] != 'Unverified')
title = (str(D.get('fire') or '') + ' Fire (' + str(D.get('year') or '') + ') - Field Map').strip()
head = ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        '<title>' + title + '</title>'
        '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">'
        '<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>'
        '<style>' + CSS + '</style></head><body>'
        '<div id="top"><div><h1>' + title.upper() + '</h1><div class="sub">Recovery operations field map &middot; run ' + rk + '</div></div>'
        '<div class="stat">' + str(M2.get('structures', '')) + ' structures sampled</div>'
        '<div class="stat">' + str(M2.get('predicted_damaged', '')) + ' predicted damaged</div>'
        '<div class="stat">Tasks done ' + str(done) + ' / ' + str(len(tasks)) + '</div>'
        '<div class="stat">PDA sites verified ' + str(ver) + ' / ' + str(len(sites)) + '</div>'
        '<div class="stat">Tracker snapshot ' + snap + '</div></div>'
        '<div id="map"></div><div id="side"></div>')
blob = json.dumps(DATA, separators=(',', ':')).replace(L + '/', L + chr(92) + '/')
html = head + '<script>window.__DATA__=' + blob + ';</script><script>' + JS + '</script></body></html>'
html = html.replace('~L~', L)
os.makedirs(OUT, exist_ok=True)
fn = os.path.join(OUT, 'field_map_' + rk + '.html')
open(fn, 'w').write(html)
RESULT = {'file': os.path.basename(fn), 'tasks': len(tasks), 'sites': len(sites), 'tracker_rows': len(tr), 'tasks_done': done, 'sites_verified': ver}
