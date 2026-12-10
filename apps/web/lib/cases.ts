export interface FireCase {
  id: string;
  fire: string;
  name: string;
  place: string;
  lat: number;
  lon: number;
  year: number;
  /** CAL FIRE damage inspection layer; set for fires beyond the two built into the agent */
  structures_url?: string;
  /** burning right now: no inspections published yet */
  live?: { acres: number | null; contained: number | null };
  buildings?: number;
  county?: string;
}

const DINS = (svc: string) => `https://services1.arcgis.com/jUJYIo9tSA7EHvfZ/arcgis/rest/services/${svc}/FeatureServer/0/query`;

/** Past fires with public CAL FIRE building inspections, so the agent can be graded. */
export const CASES: FireCase[] = [
  { id: "eaton-2025", fire: "Eaton", name: "Eaton Fire", place: "Altadena", lat: 34.2, lon: -118.1, year: 2025 },
  { id: "palisades-2025", fire: "Palisades", name: "Palisades Fire", place: "Pacific Palisades", lat: 34.07, lon: -118.55, year: 2025 },
  { id: "park-2024", fire: "Park", name: "Park Fire", place: "Butte & Tehama", lat: 40.185, lon: -121.752, year: 2024, structures_url: DINS("DINS_2024_Park_Public_View") },
  { id: "franklin-2024", fire: "Franklin", name: "Franklin Fire", place: "Malibu", lat: 34.045, lon: -118.695, year: 2024, structures_url: DINS("DINS_2024_Franklin_Public_View") },
  { id: "borel-2024", fire: "Borel", name: "Borel Fire", place: "Kern County", lat: 35.501, lon: -118.52, year: 2024, structures_url: DINS("DINS_2024_Borel_Public_View") },
  { id: "mosquito-2022", fire: "Mosquito", name: "Mosquito Fire", place: "Placer & El Dorado", lat: 39.019, lon: -120.639, year: 2022, structures_url: DINS("Mosquito_2022_DINS_Public_View") },
  { id: "mckinney-2022", fire: "McKinney", name: "McKinney Fire", place: "Siskiyou County", lat: 41.811, lon: -122.834, year: 2022, structures_url: DINS("McKinney_2022_DINS_Public_View") },
  { id: "caldor-2021", fire: "Caldor", name: "Caldor Fire", place: "El Dorado County", lat: 38.727, lon: -120.251, year: 2021, structures_url: DINS("Caldor2021_DINS_Public_View") },
  { id: "dixie-2021", fire: "Dixie", name: "Dixie Fire", place: "Plumas & Butte", lat: 40.25, lon: -121.011, year: 2021, structures_url: DINS("Dixie2021_DINS_Public_View") },
];

// Burning fires have no inspection layer yet; the agent then works from the outline, census and facilities.
const NO_INSPECTIONS = DINS("DINS_not_yet_published");
export const caseOverrides = (c: FireCase) =>
  c.live ? { fire: c.fire, year: c.year, state: "US-CA", structures_url: NO_INSPECTIONS }
  : c.structures_url ? { fire: c.fire, year: c.year, state: "US-CA", structures_url: c.structures_url } : {};

export function liveCase(f: { name: string; lat: number; lon: number; acres: number | null; contained: number | null; started?: number }): FireCase {
  const year = f.started ? new Date(f.started).getUTCFullYear() : new Date().getUTCFullYear();
  const name = f.name.toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());
  return { id: `${f.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${year}`, fire: f.name, name: `${name} Fire`, place: "", lat: f.lat, lon: f.lon, year, live: { acres: f.acres, contained: f.contained } };
}

/** The Sim workflow's blocks in run order, with typical seconds (measured on a real 500-building Sim run) and what each does. */
export const SIM_BLOCKS: { name: string; kind: "Claude" | "Code" | "Table"; s: number; does: string }[] = [
  { name: "Load Lessons", kind: "Table", s: 0.8, does: "Reads what it learned from past fires" },
  { name: "Ingest Case Data", kind: "Code", s: 42, does: "Pulls CAL FIRE, NIFC, census and OpenStreetMap data" },
  { name: "Check Inputs", kind: "Code", s: 0.2, does: "Tests the data for known problems" },
  { name: "Repair Plan 1", kind: "Claude", s: 3, does: "Claude diagnoses what's wrong and picks fixes" },
  { name: "Fix and Recheck 1", kind: "Code", s: 0.2, does: "Applies the fixes, checks again" },
  { name: "Repair Plan 2", kind: "Claude", s: 3.5, does: "Claude reviews anything still broken" },
  { name: "Fix and Recheck 2", kind: "Code", s: 0.2, does: "Second round of fixes" },
  { name: "Assess Damage", kind: "Code", s: 0.2, does: "Scores every building's damage risk" },
  { name: "Critic Review", kind: "Claude", s: 9, does: "Claude checks its own numbers" },
  { name: "Revise and Recheck", kind: "Code", s: 0.2, does: "Applies the critic's corrections" },
  { name: "Write Briefing", kind: "Claude", s: 28, does: "Claude writes the brief, field tasks and texts" },
  { name: "Geocode FEMA Candidates", kind: "Code", s: 22, does: "Finds addresses for FEMA forms" },
  { name: "Compose Outputs", kind: "Code", s: 0.2, does: "Assembles the plan" },
  { name: "Write Run Log", kind: "Table", s: 0.3, does: "Logs every check and fix to a Sim table" },
  { name: "Write Case Result", kind: "Table", s: 0.3, does: "Saves the run to Sim tables" },
  { name: "Render PDFs", kind: "Code", s: 11, does: "Renders the plan as PDFs" },
  { name: "Build Tracker Rows", kind: "Code", s: 0.1, does: "Turns tasks and FEMA sites into tracker rows" },
  { name: "Write Field Tracker", kind: "Table", s: 0.3, does: "Logs every task and FEMA site for field crews" },
  { name: "Render Field Map", kind: "Code", s: 0.6, does: "Draws the interactive field map" },
  { name: "List Output Files", kind: "Code", s: 0.1, does: "Collects the files it produced" },
];

/** Ways to break the input data before the agent sees it (sent as inject_defect). */
export const BREAKS = [
  { id: "latlon_swapped", label: "Swap map coordinates" },
  { id: "duplicates", label: "Copy buildings twice" },
  { id: "wrong_perimeter", label: "Use the wrong fire outline" },
  { id: "tracts_down", label: "Take census data offline" },
  { id: "label_leak", label: "Leak the answers into the data" },
];

/** Plain words for what the agent's checks found. */
export const PROBLEM_WORDS: Record<string, string> = {
  CRS_PROJECTED: "Map coordinates in the wrong format",
  PERIMETER_AMBIGUOUS: "Several fire outlines with one name",
  PERIMETER_MISMATCH: "Wrong fire outline",
  DUPLICATE_IDS: "Buildings listed twice",
  LABEL_LEAK: "Answers leaked into the data",
  TYPE_VOCAB: "Building types named inconsistently",
  TRUNCATED: "Building list cut short",
  NULL_GEOMETRY: "Buildings missing locations",
  LATLON_SWAPPED: "Map coordinates swapped",
};

/** Plain words for each workflow block, in run order. */
export const STAGE_WORDS: [RegExp, string][] = [
  [/^(Start|Load Lessons)/, "Remembering past fires"],
  [/^Ingest/, "Pulling public fire data"],
  [/^Check Inputs/, "Checking the data"],
  [/^(Repair Plan|Fix and Recheck)/, "Fixing what's wrong"],
  [/^Assess Damage/, "Estimating damage"],
  [/^(Critic Review|Revise and Recheck)/, "Double-checking itself"],
  [/^Write Briefing/, "Writing the response plan"],
  [/^Geocode FEMA/, "Filling FEMA forms"],
  [/./, "Saving the files"],
];
export const STAGES = STAGE_WORDS.map(([, w]) => w);
export const stageWords = (name: string) => (STAGE_WORDS.find(([re]) => re.test(name)) || STAGE_WORDS[STAGE_WORDS.length - 1])[1];

export interface CatalogFire { name: string; year: number; start?: number; buildings: number; county: string; lat: number; lon: number; structures_url: string }

/** Any fire from the statewide CAL FIRE inspection layer. Eaton/Palisades keep the agent's own ids so past runs and lessons line up. */
export function catalogCase(f: CatalogFire): FireCase {
  const id = `${f.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${f.year}`;
  const native = CASES.find((c) => c.id === id && !c.structures_url);
  const pretty = /fire$|cmplx$|complex$/i.test(f.name) ? f.name.replace(/Cmplx$/, "Complex") : `${f.name} Fire`;
  return native
    ? { ...native, buildings: f.buildings, county: f.county }
    : { id, fire: f.name, name: pretty, place: f.county ? `${f.county} County` : "", lat: f.lat, lon: f.lon, year: f.year, structures_url: f.structures_url, buildings: f.buildings, county: f.county };
}
