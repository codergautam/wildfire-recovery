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

export const caseOverrides = (c: FireCase) =>
  c.structures_url ? { fire: c.fire, year: c.year, state: "US-CA", structures_url: c.structures_url } : {};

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
