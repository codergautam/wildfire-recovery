# Wildfire Recovery

A frontend for an autonomous post-wildfire recovery agent built in [Sim](https://www.sim.ai)
(Sim x Anthropic hackathon). Pick a fire, watch the agent work unattended on public data
(CAL FIRE inspections, NIFC perimeters, census, OpenStreetMap, NWS), and see what it found,
fixed and learned, on a 3D map.

## Run it

Needs **Node 22+** and **pnpm** (`corepack enable` gives you pnpm if you don't have it).

```bash
pnpm install
pnpm dev
```

Open **http://localhost:3002**.

`pnpm dev` starts both parts:

| Part | Where | Port |
|---|---|---|
| `apps/web` | Next.js app (UI, 3D globe and burn map) | 3002 |
| `apps/server` | Small Node backend that talks to Sim | 4318 |

The web app proxies `/api/*` to the backend, so the Sim API key never reaches the browser.

## Configuration

`apps/server/.env` is committed with a working key so the repo runs as-is.
**This repo must stay private.** The key is a personal, full-access Sim key: anyone with it can run
workflows on that account. Rotate it in Sim (Settings → Sim API keys) after the hackathon.

| Variable | What it is |
|---|---|
| `SIM_API_KEY` | Sim API key with access to the team workspace |
| `SIM_RUN_SOURCE` | `draft` runs the saved workflow (no deploy needed). `deployment` uses async runs, and needs both workflows deployed |
| `SIM_WORKSPACE_ID`, `SIM_AGENT_WORKFLOW_ID`, `SIM_REVIEWER_WORKFLOW_ID`, `SIM_TABLE_*` | The team's Sim workspace, workflows and tables |
| `PORT` | Backend port (4318). If you change it, set `WILDFIRE_API=http://localhost:<port>` for the web app |

## Layout

```
apps/web       Next.js 16 app (React 19, three.js via @react-three/fiber)
apps/server    server.mjs: zero-dependency Node proxy to the Sim API
packages/ui    @pixel3d/ui: sticker / pixel-art component library the UI is built on
```

## Backend routes

- `POST /api/runs` starts the agent: `{case_id, inject_defect[], max_structures, use_lessons}`. `GET /api/runs/:id` polls it, and `GET /api/live/:id` reports block-by-block progress.
- `POST /api/review {run_key}` runs the reviewer. It scores a run against CAL FIRE inspections and writes lessons.
- Reading results:
  - `GET /api/results` and `GET /api/results/:runKey` return run results.
  - `GET /api/runlog/:runKey` and `GET /api/lessons` return the run log and lessons.
  - `GET /api/trace/:runKey` returns the brief, SMS, tasks, FEMA forms and output files (including the field map HTML from `pipeline/map`).
  - `GET /api/tracker/:runKey` returns the `wf_field_tracker` rows (ICS 204 tasks and FEMA PDA sites, with what field crews entered).
- `GET /api/perimeter?fire=&state=&year=` returns the fire perimeter. `GET /api/files/:runId/:fileId` downloads a PDF, CSV or GeoJSON.

A run takes about 2 minutes and writes rows to the team's shared Sim tables.
