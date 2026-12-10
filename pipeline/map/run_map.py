"""Build the interactive Leaflet field map locally.

Usage: python map/run_map.py [pdf_json.json] [tracker_rows.json] [out_dir]
tracker_rows.json is a list of wf_field_tracker rows (each {"data": {...}} or a flat dict).
In Sim this runs in the "Render Field Map" block with D (pdf_json) and TR (tracker rows) injected.
map_core.py writes '~L~' in place of '<' because Sim's Python block templating rejects '<identifier'.
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'data', 'sample_pdf_json_eaton.json')
D = json.load(open(src))
D = json.loads(D) if isinstance(D, str) else D
TR = json.load(open(sys.argv[2])) if len(sys.argv) > 2 else []
OUT = sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, 'out')
exec(open(os.path.join(HERE, 'map_core.py')).read().replace('<', '~L~'))
print(RESULT)
