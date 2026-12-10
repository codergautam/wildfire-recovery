# Wildfire Recovery

The non-Sim code behind the Wildfire Recovery workflow: the renderer for the official-format PDFs and the interactive field map. The pipeline itself runs as a Sim workflow ("Wildfire Recovery Agent"). That workflow ingests public data, checks and repairs it, estimates damage, ranks priorities, and then hands a single JSON payload (`pdf_json`) to the code in this repo.

## What's here

| Path | What it is |
|---|---|
| `renderer/render_core.py` | Builds the four PDFs from `pdf_json` using only matplotlib, since Sim's Python sandbox has no reportlab. In Sim it runs inside the **Render PDFs** block. |
| `renderer/run_local.py` | Runs the renderer locally against a saved payload. |
| `map/map_core.py` | Builds the interactive Leaflet field map (`field_map_<run_key>.html`) from `pdf_json` and the field-tracker rows. In Sim it runs inside the **Render Field Map** block. |
| `map/run_map.py` | Builds the map locally. |
| `data/sample_pdf_json_eaton.json` | A real `pdf_json` payload from an Eaton Fire run. Use it to build the frontend without running Sim. |
| `data/sample_tracker_rows_palisades.json` | Rows from the `wf_field_tracker` Sim table for the Palisades run in `examples/palisades/`. Pass them to `run_map.py` together with a Palisades `pdf_json`; the map matches rows by `run_key`. |
| `examples/palisades/` | Full output set from a Palisades Fire run: 4 PDFs, task GeoJSON, SMS CSV and the field map HTML. |
| `assets/logos/` | Agency logos used in the PDF headers. `logos.json` holds them base64-encoded. |
| `docs/JUDGE_GUIDE.md` | How to run and test the workflow in Sim. |
| `sim_blocks/` | Source of the generic case lookup and building inventory code in the Ingest Case Data block. |
| `docs/briefing_prompt.txt` | System prompt for the Claude block that writes the brief, SMS text and field tasks. |

## Run locally

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r pipeline/requirements.txt
python pipeline/renderer/run_local.py                 # PDFs plus page previews go to out/
python pipeline/map/run_map.py data/sample_pdf_json_eaton.json   # out/field_map_<run_key>.html
```

## Outputs

| File | Format it follows |
|---|---|
| `recovery_plan_<run_key>.pdf` | Incident Action Plan: cover, ICS 202 objectives, incident map, Attachments A (search and welfare priority), B (utility restoration and access) and C (data-quality log) |
| `field_tasks_<run_key>.pdf` / `.geojson` | One ICS 204 Assignment List per field task, plus task polygons |
| `sms_checkins_<run_key>.pdf` / `.csv` | One ICS 213 General Message per welfare text, in English and Spanish |
| `fema_ia_prefill_<run_key>.pdf` | FEMA IA Preliminary Damage Assessment summary and site worksheets |
| `field_map_<run_key>.html` | Interactive Leaflet map that reads the field tracker |

## Data contract: `pdf_json`

Top-level keys the renderer and map read:

- **Run info:** `run_key`, `generated` (ISO time), `fire`, `year`, `case_id`, `status`
- **Text from the Claude briefing block:**
  - `brief` (string)
  - `sms[]`: `{cell_id, en, es}`
  - `tasks[]`: `{task_id, cell_id, priority, title, instructions}`
- **`fema[]`:** IA PDA sites: `{id (DINS), lat, lon, type, cls, p, est_level, cell, inside, depth_km, address}`
- **`rescue[]`, `utility[]`, `access[]`:** ranked 400 m areas: `{cell, lat, lon, structures, residential, predicted_damaged, mean_p, people_at_risk, people_in_intact_homes, facilities[], rescue_score, utility_score, heavy_neighbours}`. The rank gives the label: rescue areas are R1..Rn, utility areas U1..U5, isolated pockets A1..An.
- **Map layers:**
  - `map.pts[]`: `[lon, lat, p]` for every sampled structure (p = screening probability of damage)
  - `perimeter[]`: rings of `[lon, lat]`
  - `facilities[]`: `{name, kind, lat, lon}`
- **Summary:**
  - `metrics`: structures, inside_perimeter, predicted_damaged, people_at_risk, cells, …
  - `flags`, `weights`, `weights_source`
  - `log[]`: `[stage, check, status, detail]`
  - `lessons_loaded`, `lessons_applied`, `sources`, `degraded`, `alerts`

Damage colours use DINS-style bands on `p`: ≥0.8 red, 0.5–0.8 orange, 0.25–0.5 yellow, below 0.25 green.

## Field tracker (Sim table `wf_field_tracker`)

At the end of each run the workflow inserts one row per ICS 204 task and one row per IA PDA site. Assessors edit rows in the Sim table UI. The map reads them.

| Column | Type | Notes |
|---|---|---|
| run_key | string | Links a row to its run |
| item_type | select | `PDA site` or `ICS 204 task` |
| item_id | string | DINS id or task id (T-01…) |
| cell, address, lat, lon | | Location |
| model_estimate, model_p, priority | | Screening level and probability, or the task title |
| verified_level | select | Unverified, Destroyed, Major, Minor, Affected, Inaccessible, No damage |
| task_status | select | Ready, Assigned, Completed, Validated |
| assessor, notes, updated_at | | Written by the field team |

## Building a better frontend

`map/map_core.py` produces a single self-contained HTML file. Everything it needs sits in `window.__DATA__`: `pts`, `perimeter`, `cells`, `facilities`, `tasks` and `sites`, with tracker status already merged in. A richer frontend can use the same shape.

To keep the map live, the frontend needs a backend that reads `wf_field_tracker`. Sim's API only accepts browser requests from sim.ai (CORS), so a page on another origin can't call it directly. Two options:

1. **Proxy:** a small server-side proxy that holds a Sim API key and calls `POST /api/v2/tables/{tableId}/query`.
2. **Deployed Sim workflow:** a workflow that returns the tracker rows as JSON.

Until then, refresh the map by running the Sim workflow from the **Load Field Tracker** block, using the original run as the source run.

## Running any California fire

`case_id` takes `<fire>-<year>`, for example `park-2024` or `camp-2018`. `eaton-2025` and `palisades-2025` keep their dedicated DINS layers. For any other fire the **Ingest Case Data** block (source in `sim_blocks/ingest_case_lookup_and_structures.js`) does this:

1. **Perimeter:** looks up the incident name in NIFC WFIGS. If WFIGS has no California perimeter for that year (WFIGS history starts around 2020), it falls back to CAL FIRE's historic perimeter layer (FRAP).
2. **Buildings:** tries the CAL FIRE statewide DINS dataset (`POSTFIRE_MASTER_DATA_SHARE`) by incident name and year. If that has nothing, it uses FEMA USA Structures inside the perimeter box plus 2 km, then OpenStreetMap buildings (tiled Overpass queries with a 90 s budget) as a last resort. A non-DINS run is logged as a degraded source, and the PDFs name the building source that was used.
3. **County and declaration:** the county comes from the perimeter record. The FEMA declaration number is left blank unless the case defines one.

`case_overrides` can force a source with `{"structure_source": "dins" | "usa_structures" | "osm"}` or set `fire`, `year`, `county` and `declaration`.

The **Wildfire Case Reviewer** scores against DINS only when at least 30 structures match inspection records. Otherwise it skips the accuracy metrics and weight fitting.

Tested: `park-2024` (DINS statewide, 2,102 structures, COMPLETE), `camp-2018` forced onto USA Structures (CAL FIRE historic perimeter, 28,521 buildings, COMPLETE) and an `eaton-2025` regression (COMPLETE).

## Sim workflow notes

- Python code inside a Sim `py` template can't contain backslashes, backticks, `${` (except block references) or `<identifier`. That's why `map_core.py` writes `<` as `~L~` and the regexes avoid escapes.
- Renderer errors route to a Claude Haiku fallback block, which still produces a text summary.
