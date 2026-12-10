"""Render the four official-format PDFs locally from a saved pdf_json payload.

Usage: python renderer/run_local.py [path/to/pdf_json.json] [out_dir]
In Sim, the same render_core.py runs inside the "Render PDFs" Python block with
D, LOGOS, OUT and PREVIEW injected by the block header.
"""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'data', 'sample_pdf_json_eaton.json')
D = json.load(open(src))
D = json.loads(D) if isinstance(D, str) else D
LOGOS = json.load(open(os.path.join(ROOT, 'assets', 'logos', 'logos.json')))
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'out')
PREVIEW = os.path.join(OUT, 'preview')
os.makedirs(PREVIEW, exist_ok=True)
exec(open(os.path.join(HERE, 'render_core.py')).read())
