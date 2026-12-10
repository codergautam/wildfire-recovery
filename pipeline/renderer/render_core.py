import json, os, csv, textwrap, base64, io, datetime
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages
from matplotlib.patches import Rectangle, Polygon
from PIL import Image
import numpy as np

plt.rcParams['font.family'] = 'sans-serif'
plt.rcParams['font.sans-serif'] = ['Arial', 'Liberation Sans', 'DejaVu Sans']
plt.rcParams['pdf.fonttype'] = 42
NL = chr(10)
INK = '#111111'
LABEL = '#222222'
SHADE = '#E6E6E6'
NAVY = '#1F3A5F'
RED = '#B3261E'
DRAFT = 'AUTOMATED DRAFT - PENDING FIELD VERIFICATION'
os.makedirs(OUT, exist_ok=True)
tag = D['run_key']
FIRE = str(D['fire'])
INCIDENT = FIRE.upper() + ' FIRE (' + str(D['year']) + ')'
SRC = {'dins': 'CAL FIRE DINS', 'usa_structures': 'FEMA USA Structures', 'osm': 'OpenStreetMap buildings'}.get(str(D.get('structure_source') or 'dins'), 'CAL FIRE DINS')
PERIM_SRC = str(D.get('perimeter_source') or 'NIFC WFIGS')
COUNTY = str(D.get('county') or '').strip()
if COUNTY.lower().endswith(' county'):
    COUNTY = COUNTY[:-7]
DECL = str(D.get('declaration') or '').strip()
PST = datetime.timezone(datetime.timedelta(hours=-8))
try:
    GEN = datetime.datetime.fromisoformat(str(D['generated']).replace('Z', '+00:00')).astimezone(PST)
except Exception:
    GEN = datetime.datetime.now(PST)
def fmt(dt):
    return dt.strftime('%m/%d/%Y %H%M') + ' PST'
OP_FROM = fmt(GEN)
OP_TO = fmt(GEN + datetime.timedelta(hours=24))
DATE = GEN.strftime('%m/%d/%Y')
TIME = GEN.strftime('%H%M')

IMGS = {}
for k in ('fema', 'calfire', 'uswfs'):
    try:
        IMGS[k] = np.asarray(Image.open(io.BytesIO(base64.b64decode(LOGOS[k]))).convert('RGB'))
    except Exception:
        pass

import re as _re
def scrub(s):
    # strip template tokens such as {REPLY_KEYWORD} or [INSERT X] that a writer may leave behind
    s = str(s if s is not None else '')
    s = _re.sub('[{][A-Za-z_ ]+[}] ?', '', s)
    s = _re.sub('[[](INSERT|PLACEHOLDER|TBD|TODO)[^]]*[]] ?', '', s, flags=_re.I)
    s = _re.sub(' {2,}', ' ', s)
    return s.strip()

def wrap(s, width_in, fs):
    n = max(8, int(width_in * 72 / (fs * 0.55)))
    out = []
    for part in str(s if s is not None else '').split(NL):
        out += textwrap.wrap(part, n) or ['']
    return out

def fit(s, width_in, fs):
    s = str(s if s is not None else '')
    n = max(4, int(width_in * 72 / (fs * 0.52)))
    return s if len(s) <= n else s[:n - 1] + '...'

class Page:
    def __init__(self, landscape=False):
        self.W, self.H = (11.0, 8.5) if landscape else (8.5, 11.0)
        self.fig = plt.figure(figsize=(self.W, self.H))
        self.ax = self.fig.add_axes([0, 0, 1, 1])
        self.ax.set_xlim(0, self.W)
        self.ax.set_ylim(self.H, 0)
        self.ax.axis('off')
    def t(self, x, y, s, fs=8, w='normal', ha='left', va='top', c=INK, **k):
        self.ax.text(x, y, s, fontsize=fs, weight=w, ha=ha, va=va, color=c, **k)
    def rect(self, x, y, w, h, fc='none', lw=0.8, ec='#000000', z=1):
        self.ax.add_patch(Rectangle((x, y), w, h, fc=fc, ec=ec, lw=lw, zorder=z))
    def line(self, x0, y0, x1, y1, lw=0.6, c='#000000', ls='-'):
        self.ax.plot([x0, x1], [y0, y1], color=c, lw=lw, ls=ls)
    def box(self, x, y, w, h, label, value=None, fs=8, w_val='normal', lines=None):
        self.rect(x, y, w, h)
        self.t(x + 0.05, y + 0.04, label, fs=6.5, w='bold', c=LABEL)
        if lines is None and value is not None:
            lines = wrap(value, w - 0.12, fs)
        if lines:
            lh = fs * 1.32 / 72
            maxn = max(1, int((h - 0.2) / lh))
            if len(lines) > maxn:
                lines = lines[:maxn]
                lines[-1] = lines[-1][:max(0, len(lines[-1]) - 3)] + '...'
            for i, ln in enumerate(lines):
                self.t(x + 0.08, y + 0.19 + i * lh, ln, fs=fs, w=w_val)
    def check(self, x, y, on, label, fs=7.5, s=0.11):
        self.rect(x, y, s, s, lw=0.7)
        if on:
            self.ax.plot([x + 0.02, x + s * 0.45, x + s - 0.01], [y + s * 0.55, y + s - 0.02, y + 0.01], color=INK, lw=1.1)
        self.t(x + s + 0.05, y - 0.005, label, fs=fs)
    def img(self, key, x, y, h):
        a = IMGS.get(key)
        if a is None:
            return 0
        w = h * a.shape[1] / a.shape[0]
        ax = self.fig.add_axes([x / self.W, 1 - (y + h) / self.H, w / self.W, h / self.H])
        ax.imshow(a, interpolation='lanczos')
        ax.axis('off')
        return w
    def header(self, title, form_no):
        W = self.W
        x = 0.4
        x += self.img('fema', x, 0.22, 0.42) + 0.12
        r = W - 0.4
        wb = self.img('uswfs', r - 0.42 * 145 / 170, 0.22, 0.42) if 'uswfs' in IMGS else 0
        self.img('calfire', r - wb - 0.1 - 0.42 * 131 / 170, 0.22, 0.42)
        self.t(W / 2, 0.40, INCIDENT + '  |  RECOVERY OPERATIONS', fs=8.5, w='bold', ha='center', c=NAVY)
        self.rect(0.4, 0.75, W - 0.8, 0.42, fc=SHADE, lw=1.2)
        self.t(0.55, 0.96, title, fs=12, w='bold', va='center')
        self.rect(W - 1.6, 0.75, 1.2, 0.42, fc='white', lw=1.2)
        self.t(W - 1.0, 0.96, form_no, fs=10, w='bold', ha='center', va='center')
        return 1.27
    def footer(self, form_no, pg, total=None):
        W, H = self.W, self.H
        self.line(0.4, H - 0.55, W - 0.4, H - 0.55, lw=0.8)
        self.t(0.4, H - 0.5, form_no, fs=7.5, w='bold')
        self.t(W / 2, H - 0.5, 'Page ' + str(pg) + ('' if total is None else ' of ' + str(total)), fs=7.5, ha='center')
        self.t(W - 0.4, H - 0.5, 'Prepared ' + OP_FROM, fs=6.5, ha='right')
        self.t(W / 2, H - 0.36, 'Source data: ' + SRC + ', ' + PERIM_SRC + ', US Census, OpenStreetMap, National Weather Service.', fs=5.8, ha='center', c='#555555')
        self.t(W / 2, H - 0.25, 'Damage levels are model screening estimates, not inspection results or a FEMA determination.', fs=5.8, ha='center', c='#555555')
    def save(self, pdf, name):
        pdf.savefig(self.fig)
        if PREVIEW:
            self.fig.savefig(os.path.join(PREVIEW, name + '.png'), dpi=110)
        plt.close(self.fig)

def table(make_page, cols, rows, fs=7, min_h=0.24, title=None, colors=None):
    # cols: list of (header, width, align); rows: list of lists of strings
    pages = 0
    i = 0
    while i < len(rows) or pages == 0:
        p, x0, y, ymax = make_page(pages)
        pages += 1
        if title:
            p.t(x0, y, title, fs=9, w='bold')
            y += 0.22
        xs = [x0]
        for c in cols:
            xs.append(xs[-1] + c[1])
        hh = 0.3
        p.rect(x0, y, xs[-1] - x0, hh, fc=SHADE, lw=0.9)
        for j, c in enumerate(cols):
            hl = wrap(c[0], c[1] - 0.08, 6.3)
            for k, ln in enumerate(hl[:2]):
                p.t(xs[j] + 0.04, y + 0.04 + k * 0.11, ln, fs=6.3, w='bold')
            if j:
                p.line(xs[j], y, xs[j], y + hh, lw=0.6)
        y += hh
        lh = fs * 1.3 / 72
        while i < len(rows):
            r = rows[i]
            cells = [wrap(v, cols[j][1] - 0.08, fs) for j, v in enumerate(r)]
            h = max(min_h, max(len(c) for c in cells) * lh + 0.09)
            if y + h > ymax:
                break
            if i % 2 == 1:
                p.rect(x0, y, xs[-1] - x0, h, fc='#F5F5F5', lw=0, ec='none', z=0)
            p.rect(x0, y, xs[-1] - x0, h, lw=0.5)
            for j, cl in enumerate(cells):
                col = colors(i, j) if colors else INK
                for k, ln in enumerate(cl):
                    if cols[j][2] == 'r':
                        p.t(xs[j + 1] - 0.05, y + 0.055 + k * lh, ln, fs=fs, ha='right', c=col)
                    else:
                        p.t(xs[j] + 0.05, y + 0.055 + k * lh, ln, fs=fs, c=col)
                if j:
                    p.line(xs[j], y, xs[j], y + h, lw=0.5)
            y += h
            i += 1
        p.finish_table(y)
        if i >= len(rows):
            break
    return pages

def draw_map(ax, D, highlight=None, labels=True, ms=3):
    pts = D['map']['pts']
    cats = [(0.8, 1.01, '#B30000', 'Very likely damaged'), (0.5, 0.8, '#F26B21', 'Likely damaged'), (0.25, 0.5, '#F7C548', 'Possibly damaged'), (-0.01, 0.25, '#3A8F3A', 'Damage unlikely')]
    for lo, hi, col, lab in cats[::-1]:
        sel = [p for p in pts if lo <= p[2] < hi]
        ax.scatter([p[0] for p in sel], [p[1] for p in sel], s=ms, c=col, linewidths=0, label=lab, zorder=2)
    for r in D.get('perimeter') or []:
        ax.plot([q[0] for q in r], [q[1] for q in r], color='#8B0000', lw=1.4, zorder=3)
    lat0 = sum(p[1] for p in pts) / max(1, len(pts)) if pts else 34
    ax.set_aspect(1 / np.cos(np.radians(lat0)))
    if labels:
        for i, c in enumerate(D['rescue'][:10]):
            ax.scatter([c['lon']], [c['lat']], marker='s', s=70, facecolors='none', edgecolors='#0B3D91', linewidths=1.4, zorder=4)
            ax.annotate('R' + str(i + 1), (c['lon'], c['lat']), xytext=(4, 4), textcoords='offset points', fontsize=6.5, color='#0B3D91', weight='bold', zorder=5)
        for i, c in enumerate(D['utility'][:5]):
            ax.scatter([c['lon']], [c['lat']], marker='D', s=40, facecolors='none', edgecolors='#6A1B9A', linewidths=1.2, zorder=4)
            ax.annotate('U' + str(i + 1), (c['lon'], c['lat']), xytext=(4, -9), textcoords='offset points', fontsize=6.5, color='#6A1B9A', weight='bold', zorder=5)
        for c in D['access']:
            ax.scatter([c['lon']], [c['lat']], marker='^', s=60, color='#6A1B9A', zorder=4)
        for f in D.get('facilities') or []:
            if f['kind'] in ('hospital', 'care_home'):
                ax.scatter([f['lon']], [f['lat']], marker='P', s=45, color='black', zorder=4)
    if highlight:
        ax.scatter([highlight[0]], [highlight[1]], marker='s', s=160, facecolors='none', edgecolors='#0B3D91', linewidths=2.2, zorder=6)
    ax.tick_params(labelsize=5.5)
    for s in ax.spines.values():
        s.set_linewidth(1.0)
    return lat0

def scalebar(ax, lat0, km=None):
    x0, x1 = ax.get_xlim()
    y0, y1 = ax.get_ylim()
    if km is None:
        span = (x1 - x0) * 111.32 * np.cos(np.radians(lat0)) * 0.1
        km = 0.5
        for v in (0.5, 1, 2, 5, 10, 20, 50):
            if v <= span:
                km = v
    dl = km / (111.32 * np.cos(np.radians(lat0)))
    bx = x0 + (x1 - x0) * 0.05
    by = y0 + (y1 - y0) * 0.05
    hh = (y1 - y0) * 0.008
    for k in range(4):
        ax.add_patch(Rectangle((bx + k * dl / 2, by), dl / 2, hh, fc='black' if k % 2 == 0 else 'white', ec='black', lw=0.6, zorder=7))
    ax.text(bx, by + hh * 2.2, '0', fontsize=6, ha='center', zorder=7)
    ax.text(bx + dl, by + hh * 2.2, '%g' % km, fontsize=6, ha='center', zorder=7)
    ax.text(bx + 2 * dl, by + hh * 2.2, '%g km' % (2 * km), fontsize=6, ha='center', zorder=7)

def cell_index():
    idx = {}
    for c in D['access'] + D['utility'] + D['rescue']:
        idx[c['cell']] = c
    return idx
CELLS = cell_index()
LBL = {}
for i, c in enumerate(D['access']):
    LBL[c['cell']] = 'A' + str(i + 1)
for i, c in enumerate(D['utility'][:5]):
    LBL[c['cell']] = 'U' + str(i + 1)
for i, c in enumerate(D['rescue']):
    LBL[c['cell']] = 'R' + str(i + 1)
def _street(a):
    parts = [x.strip() for x in str(a or '').split(',')]
    if not parts or not parts[0] or parts[0].lower().startswith('unnamed'):
        return ''
    st = parts[0]
    toks = st.split(' ', 1)
    if len(toks) == 2 and toks[0].replace('-', '').isdigit():
        st = toks[1]
    return st
def _near(lat, lon):
    best, bd = '', 1e9
    for f in D.get('fema') or []:
        d = (f['lat'] - lat) ** 2 + ((f['lon'] - lon) * 0.83) ** 2
        if d < bd and _street(f.get('address')):
            best, bd = _street(f.get('address')), d
    if best and bd < 0.0055 ** 2:
        return best
    for f in D.get('facilities') or []:
        d = (f['lat'] - lat) ** 2 + ((f['lon'] - lon) * 0.83) ** 2
        if d < bd and f.get('name') and not str(f.get('name')).lower().startswith('unnamed'):
            best, bd = f['name'], d
    return best if bd < 0.0055 ** 2 else ''
NAME = {}
for k, c in CELLS.items():
    NAME[k] = _near(c['lat'], c['lon'])
def area(cid, near=True):
    lab = 'Area ' + LBL.get(cid, '')
    if not LBL.get(cid):
        c = CELLS.get(cid)
        lab = 'area at %.4f, %.4f' % (c['lat'], c['lon']) if c else 'the assigned area'
    if near and NAME.get(cid):
        lab += ' (near ' + NAME[cid] + ')'
    return lab
def facs(c):
    out = []
    for f in c.get('facilities') or []:
        f = str(f)
        if ': ' in f:
            k, v = f.split(': ', 1)
            out.append(v + ' (' + k.replace('_', ' ') + ')')
        else:
            out.append(f)
    return out
JARGON = [('ground-truth', 'verify'), ('Ground-truth', 'Verify'), ('ground truth', 'field check'), ('rescue score', 'priority ranking'), ('utility score', 'restoration ranking'),
          ('neighbouring cells', 'surrounding blocks'), ('neighboring cells', 'surrounding blocks'), ('neighbouring', 'surrounding'), ('grid cells', 'areas'), ('grid cell', 'area'), ('the validator', 'the data checks'), ('The validator', 'The data checks'),
          ('Critic verdict', 'Review result'), ('critic verdict', 'review result'), ('the critic', 'the review'), ('The critic', 'The review'), ('mean p ', 'average damage probability '), ('Mean p ', 'Average damage probability ')]
def clean(s):
    s = scrub(s)
    s = _re.sub('(?:the |a )?(?:grid )?cell (C-[0-9]+_[0-9]+)', lambda m_: area(m_.group(1), near=False), s)
    s = _re.sub('C-[0-9]+_[0-9]+', lambda m_: area(m_.group(0), near=False), s)
    for a, b in JARGON:
        s = s.replace(a, b)
    s = _re.sub('[A-Z]{3,}(?:_[A-Z0-9]+)+', lambda m_: m_.group(0).replace('_', ' ').lower(), s)
    s = _re.sub('(?<![A-Za-z])cells(?![A-Za-z])', 'areas', s)
    s = _re.sub('(?<![A-Za-z])cell(?![A-Za-z])', 'area', s)
    s = s.replace('Area Area', 'Area').replace('area Area', 'Area').replace('areas Area', 'Areas')
    return s
def seg(t):
    t = str(t)
    gsm = all(ord(ch) < 128 for ch in t)
    n = len(t)
    if gsm:
        k = 1 if n <= 160 else -(-n // 153)
    else:
        k = 1 if n <= 70 else -(-n // 67)
    return str(n) + ' characters, ' + str(k) + ' SMS segment' + ('' if k == 1 else 's') + ('' if gsm else ', Unicode')
def n0(v):
    try:
        return '{:,}'.format(int(v))
    except Exception:
        return str(v)

# ---------------- 1. INCIDENT ACTION PLAN ----------------
files = []
p1 = os.path.join(OUT, 'recovery_plan_' + tag + '.pdf')
pg = [0]
def nextpg():
    pg[0] += 1
    return pg[0]
m = D['metrics']
with PdfPages(p1) as pdf:
    # Cover
    p = Page()
    y = p.header('INCIDENT ACTION PLAN', 'IAP')
    p.t(4.25, y + 0.45, INCIDENT, fs=24, w='bold', ha='center', c=NAVY)
    p.t(4.25, y + 0.95, 'Post-Fire Recovery Operations  |  ' + (COUNTY + ' County, ' if COUNTY else '') + 'California', fs=11, ha='center')
    p.box(0.9, y + 1.35, 3.3, 0.5, 'OPERATIONAL PERIOD FROM', OP_FROM, fs=10, w_val='bold')
    p.box(4.3, y + 1.35, 3.3, 0.5, 'OPERATIONAL PERIOD TO', OP_TO, fs=10, w_val='bold')
    ax = p.fig.add_axes([0.9 / 8.5, 1 - (y + 6.35) / 11, 6.7 / 8.5, 4.75 / 11])
    lat0 = draw_map(ax, D, labels=False, ms=1.6)
    ax.set_xticks([]); ax.set_yticks([])
    p.t(4.25, y + 6.45, 'Fire perimeter (' + PERIM_SRC + ') and structures colored by estimated damage', fs=7, ha='center', c='#444444')
    st = 'Pending Incident Commander approval and field verification'
    if str(D['status']).startswith('PARTIAL'):
        st += '; ' + str(D['status']).replace('PARTIAL - ', '').replace('_', ' ').lower()
    p.box(0.9, y + 6.75, 6.7, 0.42, 'PLAN STATUS', st, fs=8.5, w_val='bold')
    p.box(0.9, y + 7.25, 3.3, 0.62, 'PREPARED BY (PLANNING SECTION CHIEF)', 'Signature: ______________________')
    p.box(4.3, y + 7.25, 3.3, 0.62, 'APPROVED BY (INCIDENT COMMANDER)', 'Signature: ______________________')
    p.footer('IAP Cover', nextpg())
    p.save(pdf, 'iap_01_cover')

    # ICS 202
    p = Page()
    y = p.header('INCIDENT OBJECTIVES', 'ICS 202')
    p.box(0.4, y, 4.2, 0.5, '1. Incident Name:', INCIDENT, fs=9.5, w_val='bold')
    p.box(4.6, y, 3.5, 0.5, '2. Operational Period:', 'From: ' + OP_FROM + NL + 'To:   ' + OP_TO, fs=7.5)
    y += 0.5
    R = D['rescue']; U = D['utility']; A = D['access']
    objs = []
    if R:
        objs.append('Complete search and welfare checks in priority Areas R1-R' + str(min(10, len(R))) + ' (Attachment A), starting with ' + area(R[0]['cell']) + ', about ' + n0(R[0]['people_at_risk']) + ' residents.' + (' Areas R11-R' + str(len(R)) + ' follow next operational period.' if len(R) > 10 else ''))
    objs.append('Field-verify the ' + str(len(D['fema'])) + ' highest-probability residential sites on the IA PDA worksheet first, then the remaining ' + n0(m['predicted_damaged'] - len(D['fema'])) + ' structures screened as likely damaged.')
    if U:
        objs.append('Restore power and water in the order in Attachment B, beginning with ' + ', '.join(area(c['cell']) for c in U[:3]) + '.')
    if A:
        objs.append('Confirm road access to ' + str(len(A)) + ' possibly isolated pockets (Attachment B) and clear debris or downed lines blocking egress.')
    else:
        objs.append('No isolated pockets were detected; confirm egress routes along the perimeter edge during field verification.')
    objs.append('Send welfare check-in text messages (English and Spanish) to ' + str(len(D['sms'])) + ' priority areas after Public Information Officer approval (ICS 213s issued separately).')
    if D.get('degraded'):
        objs.append('Restore unavailable data sources (' + ', '.join(str(x).split(':')[0] for x in D['degraded']) + ') and update this plan when they return.')
    ol = []
    for i, o in enumerate(objs):
        w = wrap(o, 7.2, 8)
        ol.append(str(i + 1) + '. ' + w[0])
        ol += ['    ' + z for z in w[1:]]
    p.box(0.4, y, 7.7, 0.32 + len(ol) * 0.148, '3. Objective(s):', lines=ol)
    y += 0.32 + len(ol) * 0.148
    p.box(0.4, y, 7.7, 2.3, '4. Operational Period Command Emphasis:', clean(D.get('brief') or ''), fs=7.3)
    y += 2.3
    sa = 'Structures screened: ' + n0(m['structures']) + '   |   Inside perimeter: ' + n0(m['inside_perimeter']) + '   |   Likely damaged: ' + n0(m['predicted_damaged']) + NL + 'Residents in screened areas (est.): ' + n0(m['people_at_risk']) + '   |   Active NWS alerts: ' + str(len(D.get('alerts') or [])) + '   |   Planning areas: ' + n0(m['cells']) + ' (400 m squares)   |   Possibly isolated pockets: ' + str(m['access_limited_cells']) + NL
    sa += 'Safety: treat all lines as energized; burned structures may have unstable walls and chimneys; ash contains hazardous materials (respirator, gloves, boots).'
    p.box(0.4, y, 7.7, 1.27, 'General Situational Awareness', sa, fs=7.2)
    y += 1.27
    p.rect(0.4, y, 7.7, 0.38)
    p.t(0.45, y + 0.04, '5. Site Safety Plan Required?', fs=6.5, w='bold')
    p.check(2.3, y + 0.05, True, 'Yes')
    p.check(2.85, y + 0.05, False, 'No')
    p.t(3.5, y + 0.04, 'Approved Site Safety Plan(s) Located at: Incident Command Post, Safety Officer', fs=7)
    y += 0.38
    p.rect(0.4, y, 7.7, 1.15)
    p.t(0.45, y + 0.04, '6. Incident Action Plan (checked items are part of this IAP; items marked (sep.) are issued as separate documents):', fs=6.5, w='bold')
    items = [('ICS 202 Incident Objectives', True), ('ICS 203', False), ('ICS 204 Assignment Lists (sep.)', True), ('ICS 205', False), ('ICS 205A', False), ('ICS 206', False), ('ICS 207', False), ('ICS 208', False), ('Map/Chart', True), ('Weather Forecast/Tides/Currents', False), ('ICS 213 General Messages (sep.)', True), ('IA PDA Worksheet (sep.)', True), ('Attachment A: Rescue priorities', True), ('Attachment B: Utility and access', True), ('Attachment C: Data quality log', True)]
    for k, (lab, on) in enumerate(items):
        p.check(0.55 + (k % 3) * 2.55, y + 0.25 + (k // 3) * 0.17, on, lab, fs=6.8)
    y += 1.15
    p.box(0.4, y, 3.85, 0.55, '7. Prepared by:', 'Name: ________________________' + NL + 'Position/Title: Planning Section Chief   Signature: __________', fs=7)
    p.box(4.25, y, 3.85, 0.55, '8. Approved by Incident Commander:', 'Name: ________________________' + NL + 'Signature: ______________  Date/Time: __________', fs=7)
    p.footer('ICS 202', nextpg())
    p.save(pdf, 'iap_02_ics202')

    # Map (landscape)
    p = Page(landscape=True)
    W, H = p.W, p.H
    p.rect(0.35, 0.35, W - 0.7, H - 1.0, lw=1.4)
    ax = p.fig.add_axes([0.45 / W, 1 - (H - 0.75) / H, 7.6 / W, (H - 1.25) / H])
    lat0 = draw_map(ax, D, labels=True, ms=3.2)
    scalebar(ax, lat0)
    ax.grid(True, lw=0.3, color='#BBBBBB')
    px = 8.2
    p.line(px, 0.35, px, H - 0.65, lw=1.4)
    p.img('fema', px + 0.12, 0.5, 0.36)
    p.img('calfire', px + 1.62, 0.47, 0.42)
    p.img('uswfs', px + 2.05, 0.47, 0.42)
    p.t(px + 0.12, 1.05, INCIDENT, fs=12, w='bold', c=NAVY)
    p.t(px + 0.12, 1.32, 'Damage Screening and', fs=10, w='bold')
    p.t(px + 0.12, 1.5, 'Priority Map', fs=10, w='bold')
    p.line(px, 1.95, W - 0.35, 1.95, lw=0.8)
    p.t(px + 0.12, 2.05, 'LEGEND', fs=8, w='bold')
    leg = [('#B30000', 'o', 'Very likely damaged (p 0.8 or more)'), ('#F26B21', 'o', 'Likely damaged (p 0.5 - 0.8)'), ('#F7C548', 'o', 'Possibly damaged (p 0.25 - 0.5)'), ('#3A8F3A', 'o', 'Damage unlikely (p under 0.25)')]
    yy = 2.32
    for col, mk, lab in leg:
        p.ax.scatter([px + 0.22], [yy], s=22, c=col, marker=mk)
        p.t(px + 0.4, yy - 0.06, lab, fs=7)
        yy += 0.21
    p.line(px + 0.12, yy, px + 0.34, yy, lw=1.6, c='#8B0000')
    p.t(px + 0.4, yy - 0.06, 'Fire perimeter (' + PERIM_SRC + ')', fs=7)
    yy += 0.21
    p.ax.scatter([px + 0.22], [yy], s=45, marker='s', facecolors='none', edgecolors='#0B3D91', linewidths=1.3)
    p.t(px + 0.4, yy - 0.06, 'R1-R10: search and welfare priority area', fs=7)
    yy += 0.21
    p.ax.scatter([px + 0.22], [yy], s=30, marker='D', facecolors='none', edgecolors='#6A1B9A', linewidths=1.2)
    p.t(px + 0.4, yy - 0.06, 'U1-U5: utility restoration priority', fs=7)
    yy += 0.21
    if D['access']:
        p.ax.scatter([px + 0.22], [yy], s=35, marker='^', color='#6A1B9A')
        p.t(px + 0.4, yy - 0.06, 'Possibly isolated pocket', fs=7)
        yy += 0.21
    if any(f['kind'] in ('hospital', 'care_home') for f in D.get('facilities') or []):
        p.ax.scatter([px + 0.22], [yy], s=35, marker='P', color='black')
        p.t(px + 0.4, yy - 0.06, 'Hospital / care facility (OSM)', fs=7)
        yy += 0.21
    yy += 0.14
    nx, ny = W - 0.8, yy + 0.25
    p.ax.add_patch(Polygon([[nx, ny - 0.3], [nx - 0.12, ny + 0.1], [nx, ny], [nx + 0.12, ny + 0.1]], closed=True, fc='black', ec='black'))
    p.t(nx, ny - 0.48, 'N', fs=10, w='bold', ha='center')
    notes = ['Map date: ' + OP_FROM, 'Coordinate system: WGS 1984 (EPSG:4326)', 'Areas: 400 m planning squares', 'Structures: ' + SRC + ', ' + n0(m['structures']) + ' sampled', 'Damage: screening probability (p), not inspected', 'Facilities: OpenStreetMap', 'Prepared by: Planning Section, Situation Unit', 'Planning aid only; verify on the ground.']
    yy += 0.75
    p.t(px + 0.12, yy, 'MAP NOTES', fs=8, w='bold')
    for k, ln in enumerate(notes):
        p.t(px + 0.12, yy + 0.2 + k * 0.16, ln, fs=6.5)
    p.footer('IAP Map', nextpg())
    p.save(pdf, 'iap_03_map')

    def mk_portrait(title, form):
        def f(k):
            pp = Page()
            yy = pp.header(title, form)
            pp.form = form
            def finish(ylast):
                pp.footer(form, nextpg())
                pp.save(pdf, 'iap_' + form.replace(' ', '_') + '_' + str(k))
            pp.finish_table = finish
            return pp, 0.4, yy + 0.05, 10.2
        return f
    cols = [('Area', 0.45, 'l'), ('Near', 1.25, 'l'), ('Latitude', 0.65, 'r'), ('Longitude', 0.75, 'r'), ('Structures', 0.65, 'r'), ('Likely damaged', 0.65, 'r'), ('Avg. damage prob.', 0.65, 'r'), ('Residents (est.)', 0.65, 'r'), ('Care / critical facilities', 1.5, 'l'), ('Priority score', 0.65, 'r')]
    rows = [['R' + str(i + 1), NAME.get(c['cell']) or '-', '%.4f' % c['lat'], '%.4f' % c['lon'], str(c['structures']), str(c['predicted_damaged']), '%.2f' % c['mean_p'], n0(c['people_at_risk']), '; '.join(facs(c)) or '-', '%.1f' % c['rescue_score']] for i, c in enumerate(R)]
    table(mk_portrait('ATTACHMENT A: SEARCH, RESCUE AND WELFARE PRIORITY LIST', 'Att. A'), cols, rows, title='Ranked 400 m areas. Score weighs residents in likely-damaged homes, care facilities and nearby heavy damage.')
    cols = [('Order', 0.5, 'l'), ('Near', 1.25, 'l'), ('Latitude', 0.65, 'r'), ('Longitude', 0.75, 'r'), ('Structures', 0.65, 'r'), ('Residents in intact homes', 0.85, 'r'), ('Avg. damage prob.', 0.65, 'r'), ('Critical facilities', 1.65, 'l'), ('Priority score', 0.7, 'r')]
    rows = [[LBL.get(c['cell']) or ('U' + str(i + 1)), NAME.get(c['cell']) or '-', '%.4f' % c['lat'], '%.4f' % c['lon'], str(c['structures']), n0(c['people_in_intact_homes']), '%.2f' % c['mean_p'], '; '.join(facs(c)) or '-', '%.1f' % c['utility_score']] for i, c in enumerate(U)]
    if A:
        rows += [['', '', '', '', '', '', '', '', '']] + [['A' + str(i + 1), NAME.get(c['cell']) or '-', '%.4f' % c['lat'], '%.4f' % c['lon'], str(c['structures']), n0(c['people_in_intact_homes']), '%.2f' % c['mean_p'], 'Surrounded by heavy damage (' + str(c['heavy_neighbours']) + ' adjacent areas)', '-'] for i, c in enumerate(A)]
    else:
        rows += [['-', 'Isolated pockets', '', '', '', '', '', 'None found (no intact residential area surrounded by heavy damage)', '']]
    table(mk_portrait('ATTACHMENT B: UTILITY RESTORATION ORDER AND ACCESS', 'Att. B'), cols, rows, title='Restore first where people can return soonest: intact homes near the burn and critical facilities.')
    SC = {'pass': '#1B7F3B', 'recheck_pass': '#1B7F3B', 'defect': RED, 'fix_applied': '#0B3D91', 'preempted_by_lesson': '#6A1B9A', 'warning': '#C05600', 'fix_failed': RED}
    RES = {'pass': 'Passed', 'recheck_pass': 'Passed on recheck', 'defect': 'Problem found', 'fix_applied': 'Corrected', 'preempted_by_lesson': 'Handled (earlier review)', 'warning': 'Warning', 'fix_failed': 'Not corrected', 'info': 'Note', 'ok': 'Passed'}
    STG = {'check_0': 'Input check', 'check_1': 'Recheck 1', 'check_2': 'Recheck 2', 'fix_1': 'Correction 1', 'fix_2': 'Correction 2', 'self_review': 'Plan review', 'auto_recalibrate': 'Calibration'}
    def hum(x):
        x = str(x)
        return x.replace('_', ' ').strip().capitalize()
    def det(x):
        x = clean(str(x)).replace('"', '').replace('{', '').replace('}', '').replace(':', ': ').replace(',', ', ').replace('  ', ' ')
        x = x.replace('| ops: ', '').replace('| ops:', '').replace('case(s)', 'cases')
        x = _re.sub('(?:from |by )?lessons? L-[0-9A-Za-z-]+', 'from an earlier review', x)
        x = _re.sub('L-[0-9]{6,}[0-9A-Za-z-]*', 'an earlier review', x)
        x = _re.sub('(?<![A-Za-z])p(?![A-Za-z(])', 'damage probability', x)
        x = x.replace('lesson', 'earlier review rule')
        return x.strip(' |')
    logrows = [[STG.get(str(r[0]).lower(), hum(r[0])), clean(hum(r[1])), RES.get(str(r[2]), hum(r[2])), det(r[3])] for r in D['log'] if not str(r[1]).startswith('lesson')]
    nl = len(D.get('lessons_loaded') or [])
    pre = [['Setup', 'Earlier reviews', 'Note', 'Model settings carried over from ' + str(nl) + ' rules learned in earlier reviewed runs.' if nl else 'No earlier reviewed runs were available.']]
    ws = str(D.get('weights_source') or '')
    if str(D.get('case_id', '')) and str(D.get('case_id')) in ws:
        pre.append(['Setup', 'Calibration source', 'Warning', 'Damage weights include calibration from an earlier reviewed run of this same fire; treat accuracy figures as optimistic.'])
    allrows = pre + logrows
    SC = {'Passed': '#1B7F3B', 'Passed on recheck': '#1B7F3B', 'Problem found': RED, 'Corrected': '#0B3D91', 'Handled (earlier review)': '#6A1B9A', 'Warning': '#C05600', 'Not corrected': RED}
    table(mk_portrait('ATTACHMENT C: DATA QUALITY AND DECISION LOG', 'Att. C'), [('Stage', 0.95, 'l'), ('Check', 1.4, 'l'), ('Result', 1.05, 'l'), ('Detail', 4.3, 'l')], allrows, fs=6.3, min_h=0.2, title='Data checks, corrections and plan reviews completed before this plan was issued.', colors=lambda i, j: SC.get(allrows[i][2], INK) if j == 2 else INK)
files.append(p1)

# ---------------- 2. ICS 204 ASSIGNMENT LISTS ----------------
p2 = os.path.join(OUT, 'field_tasks_' + tag + '.pdf')
SPECIAL = 'Treat all downed or sagging lines as energized; stay 30 ft away and report to the utility liaison. Burned structures may have unstable walls, chimneys and floors: do not enter a structure marked unsafe. Ash and debris contain hazardous materials: wear an N95 or P100 respirator, gloves, eye protection and boots. Report anyone sheltering in place to the Division/Group Supervisor immediately. Record damage using FEMA PDA categories (Destroyed, Major, Minor, Affected, No Damage, Inaccessible).'
with PdfPages(p2) as pdf:
    tasks = D['tasks']
    for n, tk in enumerate(tasks):
        p = Page()
        y = p.header('ASSIGNMENT LIST', 'ICS 204')
        c = CELLS.get(tk.get('cell_id'))
        p.box(0.4, y, 3.4, 0.5, '1. Incident Name:', INCIDENT, fs=9, w_val='bold')
        p.box(3.8, y, 4.3, 0.5, '2. Operational Period:', 'From: ' + OP_FROM + '   To: ' + OP_TO, fs=7.5)
        y += 0.5
        p.rect(0.4, y, 7.7, 0.5)
        p.t(0.45, y + 0.04, '3.', fs=6.5, w='bold')
        grp = 'Utility Assessment' if (LBL.get(tk.get('cell_id'), 'R')[0] == 'U' or 'utilit' in str(tk.get('title')).lower()) else 'Damage and Welfare'
        fields = [('Branch:', 'Recovery Operations'), ('Division:', '______________'), ('Group:', grp), ('Staging Area:', '______________')]
        for k, (a, b) in enumerate(fields):
            p.t(0.65 + k * 1.9, y + 0.06, a, fs=6.5, w='bold')
            p.t(0.65 + k * 1.9, y + 0.24, b, fs=8.5)
        y += 0.5
        p.rect(0.4, y, 7.7, 0.62)
        p.t(0.45, y + 0.04, '4. Operations Personnel:', fs=6.5, w='bold')
        for k, a in enumerate(['Operations Section Chief:', 'Branch Director:', 'Division/Group Supervisor:']):
            p.t(0.6, y + 0.2 + k * 0.13, a + ' ____________________', fs=7)
            p.t(4.4, y + 0.2 + k * 0.13, 'Contact #: ________________', fs=7)
        y += 0.62
        p.rect(0.4, y, 7.7, 1.25)
        p.t(0.45, y + 0.04, '5. Resources Assigned:', fs=6.5, w='bold')
        rc = [('Resource Identifier', 1.6), ('Leader', 1.5), ('# of Persons', 0.8), ('Contact (phone/radio)', 1.6), ('Reporting Location / Remarks', 2.2)]
        xx = 0.4
        yt = y + 0.2
        p.rect(0.4, yt, 7.7, 0.25, fc=SHADE, lw=0.5)
        for a, w in rc:
            p.t(xx + 0.04, yt + 0.06, a, fs=6, w='bold')
            xx += w
            p.line(xx, yt, xx, y + 1.25, lw=0.5)
        for k in range(4):
            p.line(0.4, yt + 0.25 + (k + 1) * 0.2, 8.1, yt + 0.25 + (k + 1) * 0.2, lw=0.4)
        y += 1.25
        wa_h = 3.05
        p.rect(0.4, y, 7.7, wa_h)
        p.t(0.45, y + 0.04, '6. Work Assignments:', fs=6.5, w='bold')
        p.t(0.55, y + 0.24, str(tk.get('task_id')) + '  |  Priority ' + str(tk.get('priority')) + '  |  ' + clean(tk.get('title')), fs=9.5, w='bold', c=NAVY)
        ins = wrap(clean(tk.get('instructions')), 4.4, 8)
        for k, ln in enumerate(ins[:12]):
            p.t(0.55, y + 0.5 + k * 0.148, ln, fs=8)
        yy = y + 0.6 + min(12, len(ins)) * 0.148
        if c:
            facts = [area(tk.get('cell_id')), '400 m square centered on %.5f, %.5f' % (c['lat'], c['lon']), 'Structures: ' + str(c['structures']) + '   Likely damaged: ' + str(c['predicted_damaged']) + '   Residents (est.): ' + n0(c['people_at_risk'])]
            if c['facilities']:
                facts += wrap('Facilities: ' + '; '.join(facs(c)), 4.4, 7.2)
            for k, ln in enumerate(facts):
                p.t(0.55, yy + k * 0.15, ln, fs=7.2, c='#333333')
        if c:
            ax = p.fig.add_axes([5.15 / 8.5, 1 - (y + wa_h - 0.12) / 11, 2.85 / 8.5, (wa_h - 0.3) / 11])
            draw_map(ax, D, highlight=(c['lon'], c['lat']), labels=False, ms=0.8)
            d = 0.012
            ax.set_xlim(c['lon'] - d * 2.2, c['lon'] + d * 2.2)
            ax.set_ylim(c['lat'] - d * 1.9, c['lat'] + d * 1.9)
            ax.set_xticks([]); ax.set_yticks([])
            ax.set_title('Locator: ' + area(tk.get('cell_id'), near=False) + ' (blue square)', fontsize=6)
        y += wa_h
        p.box(0.4, y, 7.7, 1.05, '7. Special Instructions:', SPECIAL, fs=7.2)
        y += 1.05
        p.rect(0.4, y, 7.7, 0.72)
        p.t(0.45, y + 0.04, '8. Communications (radio and/or phone contact numbers needed for this assignment):', fs=6.5, w='bold')
        for k in range(2):
            p.t(0.6, y + 0.24 + k * 0.2, 'Name/Function: ______________________   Primary Contact: indicate cell, pager, or radio (frequency/system/channel): ______________________', fs=6.6)
        y += 0.72
        p.box(0.4, y, 7.7, 0.45, '9. Prepared by:', 'Name: ____________________   Position/Title: Resources Unit Leader   Signature: ____________   Date/Time: ' + OP_FROM, fs=7)
        y += 0.45
        p.box(0.4, y, 3.85, 0.45, '10. Reviewed by (PSC):', 'Name: ______________  Signature: ________  Date/Time: ______', fs=6.6)
        p.box(4.25, y, 3.85, 0.45, '11. Reviewed by (OSC):', 'Name: ______________  Signature: ________  Date/Time: ______', fs=6.6)
        p.footer('ICS 204  |  ' + str(tk.get('task_id')), n + 1, len(tasks))
        p.save(pdf, 'ics204_' + str(n))
files.append(p2)
gj = {'type': 'FeatureCollection', 'features': []}
for tk in D['tasks']:
    c = CELLS.get(tk.get('cell_id'))
    if c:
        d = 0.0022
        gj['features'].append({'type': 'Feature', 'properties': {'taskId': tk.get('task_id'), 'title': clean(tk.get('title')), 'priority': tk.get('priority'), 'instructions': clean(tk.get('instructions')), 'status': 'READY'}, 'geometry': {'type': 'Polygon', 'coordinates': [[[c['lon'] - d, c['lat'] - d], [c['lon'] + d, c['lat'] - d], [c['lon'] + d, c['lat'] + d], [c['lon'] - d, c['lat'] + d], [c['lon'] - d, c['lat'] - d]]]}})
p3 = os.path.join(OUT, 'field_tasks_' + tag + '.geojson')
open(p3, 'w').write(json.dumps(gj))
files.append(p3)

# ---------------- 3. ICS 213 GENERAL MESSAGES ----------------
p4 = os.path.join(OUT, 'sms_checkins_' + tag + '.pdf')
with PdfPages(p4) as pdf:
    sms = D['sms']
    for n, s in enumerate(sms):
        p = Page()
        y = p.header('GENERAL MESSAGE', 'ICS 213')
        c = CELLS.get(s.get('cell_id'))
        p.box(0.4, y, 7.7, 0.45, '1. Incident Name (Optional):', INCIDENT, fs=9, w_val='bold')
        y += 0.45
        p.box(0.4, y, 5.0, 0.45, '2. To (Name and Position):', 'Public Information Officer / Mass Notification Coordinator', fs=8.5)
        p.box(5.4, y, 2.7, 0.45, '3. From (Name and Position):', 'Planning Section Chief', fs=8.5)
        y += 0.45
        p.box(0.4, y, 4.6, 0.45, '4. Subject:', 'Welfare check-in text: ' + area(s.get('cell_id')), fs=8.5)
        p.box(5.0, y, 1.55, 0.45, '5. Date:', DATE, fs=8.5)
        p.box(6.55, y, 1.55, 0.45, '6. Time:', TIME, fs=8.5)
        y += 0.45
        en = scrub(s.get('en'))
        es = scrub(s.get('es'))
        msg = ['Request approval to send the welfare check-in below through the county mass-notification system to registered numbers in ' + area(s.get('cell_id')) + '.']
        if c:
            msg.append('Target area: 400 m square centered on %.5f, %.5f. Residential structures: %s. Estimated residents: %s.' % (c['lat'], c['lon'], c['residential'], n0(c['people_at_risk'])))
        msg.append('Replies: SAFE (SALVO) = household accounted for, log in tracker. HELP (AYUDA) = route to dispatch with the reported address and number of people.')
        lines = []
        for mm in msg:
            lines += wrap(mm, 7.4, 8.2)
        lines += ['', 'ENGLISH (' + seg(en) + '):']
        lines += ['    ' + z for z in wrap(en, 7.0, 8.2)]
        lines += ['', 'SPANISH / ESPAÑOL (' + seg(es) + '):']
        lines += ['    ' + z for z in wrap(es, 7.0, 8.2)]
        p.box(0.4, y, 7.7, 2.9, '7. Message:', lines=lines, fs=8.2)
        y += 2.9
        p.box(0.4, y, 7.7, 0.5, '8. Approved by:', 'Name: ______________________   Signature: ______________________   Position/Title: ______________________', fs=7.5)
        y += 0.5
        p.box(0.4, y, 7.7, 2.7, '9. Reply:', None)
        y += 2.7
        p.box(0.4, y, 7.7, 0.5, '10. Replied by:', 'Name: ________________   Position/Title: ________________   Signature: ________________   Date/Time: __________', fs=7.2)
        p.footer('ICS 213', n + 1, len(sms))
        p.save(pdf, 'ics213_' + str(n))
files.append(p4)
p5 = os.path.join(OUT, 'sms_checkins_' + tag + '.csv')
with open(p5, 'w', newline='') as fh:
    w = csv.writer(fh)
    w.writerow(['area', 'near', 'latitude', 'longitude', 'message_en', 'message_es'])
    for s in D['sms']:
        c = CELLS.get(s.get('cell_id')) or {}
        w.writerow([LBL.get(s.get('cell_id'), ''), NAME.get(s.get('cell_id'), ''), c.get('lat'), c.get('lon'), scrub(s.get('en')), scrub(s.get('es'))])
files.append(p5)

# ---------------- 4. IA PRELIMINARY DAMAGE ASSESSMENT ----------------
p6 = os.path.join(OUT, 'fema_ia_prefill_' + tag + '.pdf')
F = D['fema']
def lvl(f):
    s = str(f.get('est_level'))
    return 'Destroyed' if s.startswith('Destroyed') else ('Major' if s.startswith('Major') else ('Minor' if s.startswith('Minor') else ('Affected' if s.startswith('Affected') else 'Inaccessible')))
def kind(f):
    return {'sfr': 'Single family', 'multi': 'Multi-family', 'mobile': 'Mobile home'}.get(f.get('cls'), 'Other')
with PdfPages(p6) as pdf:
    p = Page(landscape=True)
    y = p.header('INDIVIDUAL ASSISTANCE PRELIMINARY DAMAGE ASSESSMENT', 'IA PDA')
    p.box(0.4, y, 3.6, 0.48, 'Disaster / Declaration:', DECL or 'DR-______  (pending declaration)', fs=7.5, w_val='bold')
    p.box(4.0, y, 1.6, 0.48, 'State:', 'California', fs=8.5)
    p.box(5.6, y, 1.8, 0.48, 'County:', COUNTY or '______', fs=8.5)
    p.box(7.4, y, 3.2, 0.48, 'Incident:', INCIDENT, fs=8.5)
    y += 0.48
    p.rect(0.4, y, 3.6, 0.48)
    p.t(0.45, y + 0.04, 'Assessment Type:', fs=6.5, w='bold')
    p.check(0.55, y + 0.25, False, 'Joint PDA')
    p.check(1.5, y + 0.25, False, 'Local IDA')
    p.check(2.45, y + 0.25, False, 'Other: ________')
    p.box(4.0, y, 3.4, 0.48, 'Assessment Date / Team:', '____/____/______   Team: ____________________', fs=7.5)
    p.box(7.4, y, 3.2, 0.48, 'Worksheet prepared:', OP_FROM + ', pre-filled from remote screening', fs=7.5)
    y += 0.65
    p.t(0.4, y, 'PRE-FILLED SITES BY SCREENING LEVEL (' + str(len(F)) + ' of ' + n0(m['predicted_damaged']) + ' structures screened as likely damaged)', fs=9, w='bold')
    y += 0.22
    cats = ['Destroyed', 'Major', 'Minor', 'Affected', 'Inaccessible']
    kinds = ['Single family', 'Multi-family', 'Mobile home', 'Other']
    cols = [('Structure type', 1.9, 'l')] + [(c_, 1.0, 'r') for c_ in cats] + [('Total', 0.9, 'r'), ('% Insured', 0.9, 'r'), ('Primary residence', 1.1, 'r')]
    rows = []
    for kd in kinds:
        cnt = [sum(1 for f in F if kind(f) == kd and lvl(f) == c_) for c_ in cats]
        rows.append([kd] + [str(v) for v in cnt] + [str(sum(cnt)), '', ''])
    tot = [sum(1 for f in F if lvl(f) == c_) for c_ in cats]
    rows.append(['TOTAL'] + [str(v) for v in tot] + [str(len(F)), '', ''])
    holder = {}
    def mk_sum(k):
        def fin(yl):
            holder['y'] = yl
        p.finish_table = fin
        return p, 0.4, y, 7.5
    table(mk_sum, cols, rows, fs=7.5)
    y = holder['y'] + 0.25
    defs = 'DESTROYED: total loss, not economically feasible to repair, or a permanent imminent threat to the structure.   MAJOR: substantial structural damage that requires extensive repairs before the home can be occupied.   MINOR: non-structural damage, repairable; home may be occupied while repaired.   AFFECTED: mostly cosmetic damage; home is habitable.   INACCESSIBLE: site cannot be reached to assess.'
    p.box(0.4, y, 10.2, 0.75, 'Damage category definitions (FEMA Preliminary Damage Assessment Guide)', defs, fs=7)
    y += 0.75
    scr = 'Screening across the sampled area: ' + n0(m['predicted_damaged']) + ' of ' + n0(m['structures']) + ' structures are likely damaged (screening probability 0.5 or higher). The ' + str(len(F)) + ' residential sites with the highest probability are listed for first verification. Screening levels are for planning; assessors record the verified level, insurance and residence status on the site worksheets.'
    p.box(0.4, y + 0.1, 10.2, 0.6, 'Screening note', scr, fs=7.3)
    p.footer('IA PDA Summary', 1, (len(F) + 8) // 9 + 1)
    p.save(pdf, 'pda_01_summary')
    per = 9
    npg = (len(F) + per - 1) // per
    for k in range(npg):
        p = Page(landscape=True)
        y = p.header('IA PDA SITE WORKSHEET', 'IA PDA')
        cols = [('#', 0.3), ('Address', 1.95), ('Lat / Lon', 0.95), ('Structure type', 1.15), ('Screening', 1.05), ('Verified damage level', 2.0), ('Own / Rent', 0.65), ('Prim. res.', 0.65), ('Insured', 0.6), ('Notes / DINS id', 0.35)]
        cols[-1] = (cols[-1][0], 10.2 - sum(w for _, w in cols[:-1]))
        xs = [0.4]
        for _, w in cols:
            xs.append(xs[-1] + w)
        p.rect(0.4, y, 10.2, 0.34, fc=SHADE, lw=0.9)
        for j, (a, w) in enumerate(cols):
            p.t(xs[j] + 0.04, y + 0.06, a, fs=6.4, w='bold')
            if j:
                p.line(xs[j], y, xs[j], y + 0.34, lw=0.6)
        sub = ['D', 'Ma', 'Mi', 'Af', 'In']
        for q, sb in enumerate(sub):
            p.t(xs[5] + 0.12 + q * 0.38, y + 0.21, sb, fs=6, w='bold')
        y += 0.34
        rh = 0.62
        for i, f in enumerate(F[k * per:(k + 1) * per]):
            num = k * per + i + 1
            if i % 2:
                p.rect(0.4, y, 10.2, rh, fc='#F5F5F5', lw=0, ec='none', z=0)
            p.rect(0.4, y, 10.2, rh, lw=0.5)
            for j in range(1, len(cols)):
                p.line(xs[j], y, xs[j], y + rh, lw=0.5)
            p.t(xs[0] + 0.05, y + 0.06, str(num), fs=7.5, w='bold')
            for q, ln in enumerate(wrap(str(f.get('address') or '').replace(', California, ', ', CA ').replace(', California', ', CA'), cols[1][1] - 0.1, 7.2)[:3]):
                p.t(xs[1] + 0.05, y + 0.06 + q * 0.14, ln, fs=7.2)
            p.t(xs[2] + 0.05, y + 0.06, '%.5f' % f['lat'], fs=7)
            p.t(xs[2] + 0.05, y + 0.2, '%.5f' % f['lon'], fs=7)
            for q, ln in enumerate(wrap(str(f.get('type') or '').capitalize(), cols[3][1] - 0.1, 7)[:3]):
                p.t(xs[3] + 0.05, y + 0.06 + q * 0.13, ln, fs=7)
            p.t(xs[4] + 0.05, y + 0.06, lvl(f), fs=7.5, w='bold', c=RED if lvl(f) == 'Destroyed' else '#C05600')
            p.t(xs[4] + 0.05, y + 0.22, 'Probability %d%%' % round(100 * f['p']), fs=6.8)
            p.t(xs[4] + 0.05, y + 0.37, ('%.2f km inside perimeter' % f['depth_km']) if f.get('inside') else 'Outside perimeter', fs=6.0, c='#444444')
            for q in range(5):
                p.check(xs[5] + 0.12 + q * 0.38, y + 0.08, False, '', s=0.13)
            p.t(xs[5] + 0.08, y + 0.36, 'Habitable:', fs=6.3)
            p.check(xs[5] + 0.65, y + 0.37, False, 'Y', fs=6.3)
            p.check(xs[5] + 1.0, y + 0.37, False, 'N', fs=6.3)
            p.check(xs[6] + 0.06, y + 0.08, False, 'O', fs=6.5)
            p.check(xs[6] + 0.06, y + 0.3, False, 'R', fs=6.5)
            p.check(xs[7] + 0.06, y + 0.08, False, 'Y', fs=6.5)
            p.check(xs[7] + 0.06, y + 0.3, False, 'N', fs=6.5)
            p.check(xs[8] + 0.06, y + 0.08, False, 'Y', fs=6.5)
            p.check(xs[8] + 0.06, y + 0.3, False, 'N', fs=6.5)
            dup = sum(1 for g in F if g.get('address') == f.get('address')) > 1
            if dup:
                p.t(xs[9] + 0.05, y + 0.06, 'Address shared; confirm on site', fs=5.8, c=RED)
            p.t(xs[9] + 0.05, y + 0.2, ('DINS ' if SRC == 'CAL FIRE DINS' else 'Bldg ') + str(f.get('id'))[:18], fs=5.4, c='#555555')
            p.t(xs[9] + 0.05, y + 0.32, str(f.get('id'))[18:], fs=5.4, c='#555555')
            y += rh
        p.t(0.4, y + 0.12, 'D = Destroyed   Ma = Major   Mi = Minor   Af = Affected   In = Inaccessible.   Assessor signature: ______________________   Date: __________', fs=7)
        p.footer('IA PDA Site Worksheet  |  sheet ' + str(k + 1) + ' of ' + str(npg), k + 2, npg + 1)
        p.save(pdf, 'pda_02_sheet_' + str(k))
files.append(p6)
print('wrote', files)
