# Wildfire Recovery Agent: judge guide

Two Sim workflows and three tables in "Devesh's Workspace".

| Piece | What it does |
|---|---|
| **Wildfire Recovery Agent** | Takes one case ID and runs unattended. It ingests public data, checks and repairs it (validator, then Claude repair plan, then fix and recheck, twice), estimates damage per building, ranks rescue, utility and access priorities, then critiques its own output and revises it. It writes PDFs, GeoJSON and CSV files. |
| **Wildfire Case Reviewer** | Scores a finished case against CAL FIRE damage inspections (DINS). It fits calibrated weights, and Claude Opus writes manager feedback plus lessons to memory. |
| `wf_lessons` | Memory. Every new case loads the active lessons from this table. |
| `wf_run_log` | One row per check, fix, recheck and lesson pre-emption, for every run. |
| `wf_case_results` | One row per run: metrics, the weights used, top cells, predictions, and the reviewer's score and feedback. |

## Run a case (inputs on the Start block)

- `case_id`: `eaton-2025` or `palisades-2025`. Any other DINS-style fire works through `case_overrides`, e.g.
  `{"fire":"Park","year":2024,"state":"US-CA","structures_url":"https://.../FeatureServer/0/query"}`.
- `max_structures`: sample size (default 2500). The full feeds hold 12k-18k structures.
- `use_lessons`: set it to `false` to see the run with memory switched off.
- `inject_defect`: plant one or more problems, comma-separated:

| Defect | What the agent should do |
|---|---|
| `latlon_swapped` | Detect LATLON_SWAPPED and swap x and y back. |
| `duplicates` | Detect DUPLICATE_IDS and dedupe. |
| `label_leak` | Detect LABEL_LEAK, a post-fire DAMAGE label in the inputs, and drop it before assessment. |
| `vocab_drift` | Detect TYPE_VOCAB (structure types turned into codes) and map them back. |
| `truncated` | Detect COUNT_MISMATCH and refetch. |
| `wrong_perimeter` | Detect PERIMETER_MISMATCH (wrong state, far away) and auto-pick the correct one. |
| `null_geometry` | Detect NULL_GEOMETRY and drop those records. |
| `tracts_down`, `facilities_down` | Mark the source degraded and continue with the documented fallbacks. |
| `dead_structures_source` | Detect STRUCT_EMPTY and refetch. |

Two defects occur in the real data without being planted: DINS geometry comes in Web Mercator, and fire names are ambiguous (for example, "Eaton" also matches a 2020 Florida fire).

## Where to look

- **Outputs** (run files):
  - `recovery_plan_*.pdf`: brief, map, rescue grid, utility order, cut-off pockets and the audit trail.
  - `field_tasks_*.pdf` and `.geojson`: Tasking Manager-style task cards.
  - `sms_checkins_*.pdf` and `.csv`: EN/ES templates. Nothing is sent.
  - `fema_ia_prefill_*.pdf`: one worksheet per likely-destroyed home, with an address from reverse geocoding.
- **`wf_run_log`**: filter by `run_key`. Statuses are `defect`, `fix_applied`, `recheck_pass`, `preempted_by_lesson`, `warning`.
- **`wf_case_results.review_feedback`**: the manager's sign-off notes.

## How it learns

1. Case A (Eaton) runs with empty memory. It hits CRS_PROJECTED and PERIMETER_AMBIGUOUS, and Claude repairs both. The damage model starts from a naive "inside the perimeter = burned" prior. The self-check flags OVERPREDICT_INSIDE, and the critic revises the weights.
2. The reviewer scores case A against inspections and stores:
   - calibrated damage weights;
   - data lessons, e.g. "DINS is EPSG:3857: reproject" and "ambiguous name: auto-pick";
   - process lessons.
3. Case B (Palisades) runs with no prompt changes. The log shows `preempted_by_lesson` for the same defects before any repair agent sees them, and the assessment uses the learned weights. Score case B with the reviewer to see the accuracy difference.

## Failure handling

- Every HTTP source retries with backoff. Overpass tries four mirrors, and the geocoder falls back to coordinates.
- A failed source becomes a `SOURCE_DOWN_*` warning. Claude either repairs the source or accepts it as degraded with a fallback.
- Unresolved blocking defects never stop the run. It finishes as `PARTIAL`, and the report names those defects.
- If the PDF renderer fails, the error port sends the run to a Claude Haiku fallback that diagnoses the error and still delivers the brief as text.
- Damage figures are labelled as screening estimates pending field inspection. FEMA worksheets say "estimate only".

## Measured results (2,500 structures per case, scored against CAL FIRE DINS inspections)

| Run | F1 | Brier | Accuracy |
|---|---|---|---|
| Case A, Eaton, empty memory | 0.742 | 0.159 | 0.742 |
| Case B, Palisades, **memory off** | 0.710 | 0.199 | 0.708 |
| Case B, Palisades, **memory on** (lessons from Eaton only) | **0.769** | **0.180** | **0.734** |

On case B with memory on, the agent pre-empted `CRS_PROJECTED` and `PERIMETER_AMBIGUOUS` from stored lessons (`preempted_by_lesson` in `wf_run_log`) before any repair agent ran.

Planted-defect test: Eaton with `label_leak,duplicates,vocab_drift,wrong_perimeter,tracts_down`.
- **Caught:** all 5 planted defects. Claude repaired them in one pass and every recheck passed.
- **Memory:** the CRS problem was pre-empted from a stored lesson.
- **Self-review:** the self-check flagged over-prediction. When the critic's response didn't clear the flag, the run recalibrated automatically (`AUTO_RECALIBRATE`) and rechecked before it finished.
- **Runtime:** about 2 to 2.5 minutes per case.

Known limits:
- The damage model is a screening proxy (perimeter, depth, density, structure type), not imagery.
- The fallback band for the recalibration target (62-72% of in-perimeter structures damaged) comes from the reviewed fires.
- If the reviewer is run without a `run_key`, it scores the most recent case.

## Interactive field map and live tracker

- **Tracker table `wf_field_tracker`** (Sim → Tables). At the end of every run the workflow inserts one row per ICS 204 task and one per IA PDA site. Each row has run_key, item type, id, cell, address, lat/lon, model estimate, verified_level, task_status, assessor, notes and updated_at. Assessors edit verified_level (Destroyed / Major / Minor / Affected / Inaccessible / No damage), task_status (Ready / Assigned / Completed / Validated), assessor and notes directly in the Sim table UI.
- **Field map `field_map_<run_key>.html`** (a run output file next to the PDFs). It is a Leaflet map with structures coloured by estimated damage (DINS colours), the fire perimeter, R1-R10 rescue cells, U1-U5 utility cells, isolated pockets, hospitals and care homes, and every PDA site. Clicking a cell or site opens its stats, tracker status, assessor and notes. The side panel lists every task and site. The PDF map in the IAP stays as the print fallback.
- **Refreshing the map after field edits:** run the workflow from the block **Load Field Tracker**, using the original run as the source run (Run from block). It re-reads the tracker and re-renders the map in about 3 seconds, with no new rows and no model rerun. Task rings and site fills then show the current tracker state, and the header shows the snapshot time.
- The map cannot poll Sim directly, because Sim's API only accepts browser calls from sim.ai. Refreshing re-renders the map from the table instead.
