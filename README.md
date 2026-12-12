# California Wildfire Recovery

**An autonomous recovery agent for California wildfires, built as a [Sim](https://www.sim.ai) workflow with Claude.**
Built for the Anthropic x Sim hackathon by Prathyek Poojary, Gautam Anand, Devesh Aggarwal and Suhurrith Adhikari.

Pick any CAL FIRE fire. The Sim workflow pulls the public data, finds and fixes problems in it, estimates
damage building by building, ranks which blocks need help first, and writes the response plan: FEMA
forms, field tasks, SMS alerts and a field map. Every graded run teaches the next one.

**Live:** https://wildfire-recovery-five.vercel.app

![Search any California fire](docs/screenshots/search.jpg)

## What it does

1. **Gathers public data.** CAL FIRE damage inspections, the NIFC fire perimeter, census tracts,
   schools, hospitals and care homes from OpenStreetMap, and NWS weather.
2. **Checks the data and fixes it.** Claude reviews the inputs, finds problems (wrong coordinates,
   missing fields, mismatched names), and repairs them or flags them before going on.
3. **Estimates damage.** Every building is scored inside the burn area.
4. **Ranks priorities.** Blocks are ordered for search first and power first, weighted by who lives there.
5. **Writes the plan.** Official-format PDFs, ICS 204 field tasks, FEMA PDA sites, SMS text and an
   interactive field map.

The whole run takes about two minutes, and every step is shown live on the map as Sim finishes it.

| The plan | How it worked |
|---|---|
| ![Plan tab with PDFs](docs/screenshots/plan.jpg) | ![Each step the Sim workflow ran](docs/screenshots/how-it-worked.jpg) |

## It learns

A second Sim workflow, the **Case Reviewer**, grades a run against CAL FIRE's real inspection results
and writes lessons to a Sim table. The next run loads those lessons first, so it knows about problems
in advance instead of finding them the hard way. The Score tab compares the same fire run with and
without memory.

![Score with and without memory](docs/screenshots/score.jpg)

## Field map

Each run produces a 2D field map for crews: estimated damage per structure, the fire perimeter,
priority cells, critical facilities, FEMA PDA sites and live task status from the field tracker.

![Field map](docs/screenshots/field-map.jpg)

## Run it locally

Needs **Node 22+** and **pnpm** (`corepack enable` gives you pnpm if you don't have it).

```bash
pnpm install
pnpm dev
```

Open **http://localhost:3002**. `pnpm dev` starts both parts:

| Part | What it is | Port |
|---|---|---|
| `apps/web` | Next.js app: search, satellite globe, burn map, results | 3002 |
| `apps/server` | Small Node backend that talks to Sim | 4318 |

The web app proxies `/api/*` to the backend, so the Sim API key never reaches the browser.

## Deploying

The web app deploys to Vercel with `apps/web` as the root directory. The backend keeps the Sim key,
so it runs on its own machine and is exposed to Vercel through a Cloudflare tunnel. Set
`WILDFIRE_API` on Vercel to the backend's public URL. `.vercelignore` keeps `apps/server` and all
`.env` files out of the upload.

## Configuration

`apps/server/.env` is committed with a working key so the repo runs as-is.
**This repo must stay private.** The key is a personal, full-access Sim key: anyone with it can run
workflows on that account. Rotate it in Sim (Settings → Sim API keys) after the hackathon.

| Variable | What it is |
|---|---|
| `SIM_API_KEY` | Sim API key with access to the team workspace |
| `SIM_RUN_SOURCE` | `draft` runs the saved workflow (no deploy needed). `deployment` uses async runs and needs both workflows deployed |
| `SIM_WORKSPACE_ID`, `SIM_AGENT_WORKFLOW_ID`, `SIM_REVIEWER_WORKFLOW_ID`, `SIM_TABLE_*` | The team's Sim workspace, workflows and tables |
| `PORT` | Backend port (4318). If you change it, set `WILDFIRE_API=http://localhost:<port>` for the web app |

## Repo layout

```
apps/web       Next.js 16 app (React 19, MapLibre satellite globe, three.js)
apps/server    server.mjs: zero-dependency Node proxy to the Sim API
packages/ui    @pixel3d/ui: the sticker / pixel-art component library the UI is built on
pipeline       Non-Sim code the workflow runs: PDF renderer, field map builder, sample data
```

See [`pipeline/README.md`](pipeline/README.md) for the renderer and map code, and
[`pipeline/docs/JUDGE_GUIDE.md`](pipeline/docs/JUDGE_GUIDE.md) for running the workflow in Sim.

## Backend routes

- **Runs:** `POST /api/runs` starts the agent (`{case_id, inject_defect[], max_structures, use_lessons}`).
  `GET /api/runs/:id` polls it, and `GET /api/live/:id` reports block-by-block progress.
- **Grading:** `POST /api/review {run_key}` runs the reviewer, which scores a run against CAL FIRE
  inspections and writes lessons.
- **Results:**
  - `GET /api/results` and `GET /api/results/:runKey` return run results.
  - `GET /api/runlog/:runKey` and `GET /api/lessons` return the run log and lessons.
  - `GET /api/trace/:runKey` returns the brief, SMS, tasks, FEMA forms and output files.
  - `GET /api/tracker/:runKey` returns field tracker rows (ICS 204 tasks and FEMA PDA sites).
- **Maps and files:** `GET /api/fires/catalog` lists every CAL FIRE fire.
  `GET /api/perimeter?fire=&state=&year=` returns a perimeter, and `GET /api/files/:runId/:fileId`
  downloads a PDF, CSV, GeoJSON or the field map.

A run takes about 2 minutes and writes rows to the team's shared Sim tables.
