import { PROBLEM_WORDS } from "./cases";
import type { MapCell } from "@/components/burn-map";

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j as T;
}

export interface ResultRow {
  run_key: string;
  case_id: string;
  fire: string;
  created_at?: string;
  _createdAt: string;
  lessons_applied?: string[];
  defects_found?: string[];
  summary?: { status?: string; metrics?: Record<string, number>; degraded?: string[]; injected?: string[] };
  top_cells?: Record<string, any[]>;
  score?: { as_run?: { f1?: number } } | null;
}

export interface Problem { text: string; how: "knew" | "fixed" | "kept-going" | "open" }

/** What the agent ran into, in plain words. */
export function problemsOf(r: ResultRow): Problem[] {
  const out: Problem[] = [];
  const seen = new Set<string>();
  // the run status names anything it could not fix: "PARTIAL - unresolved input defects: A, B"
  const open = new Set(((r.summary?.status || "").split("unresolved input defects:")[1] || "").split(/[,\s]+/).filter(Boolean));
  for (const d of r.defects_found || []) {
    const [, code, status] = d.split(":");
    const text = PROBLEM_WORDS[code] || code.toLowerCase().replace(/_/g, " ");
    const how = status === "preempted_by_lesson" ? "knew" : open.has(code) ? "open" : "fixed";
    if (seen.has(text + how)) continue;
    seen.add(text + how);
    out.push({ text, how });
  }
  for (const s of r.summary?.degraded || []) {
    const name = { tracts: "Census data", facilities: "Facilities data", nws: "Weather alerts", structures: "Building data" }[s] || s;
    out.push({ text: `${name} was offline`, how: "kept-going" });
  }
  return out;
}

export const lessonCount = (r: ResultRow) => (r.lessons_applied || []).filter((l) => !/^Damage weights/i.test(l)).length;
export const knewCount = (r: ResultRow) => (r.defects_found || []).filter((d) => d.endsWith(":preempted_by_lesson")).length;
export const fixedCount = (r: ResultRow) => (r.defects_found || []).filter((d) => d.endsWith(":defect")).length;
export const f1 = (r: ResultRow) => r.score?.as_run?.f1 ?? null;

export function cellsOf(r: ResultRow): MapCell[] {
  const out: MapCell[] = [];
  for (const kind of ["rescue", "utility", "access"] as const) {
    (r.top_cells?.[kind] || []).forEach((c: any, i: number) => {
      if (typeof c?.lat !== "number" || typeof c?.lon !== "number") return;
      out.push({
        id: c.cell || `${kind}-${i}`,
        kind,
        lat: c.lat,
        lon: c.lon,
        people: Number(c.people_at_risk) || 0,
        structures: Number(c.structures) || 0,
        damaged: Number(c.predicted_damaged) || 0,
        facilities: (c.facilities || []).map((f: any) => (typeof f === "string" ? f : f?.name)).filter(Boolean),
        rank: i + 1,
      });
    });
  }
  return out;
}

// One connection carries the entire run, including the final result identifier.
export async function runWorkflow<T>(path: "/api/runs" | "/api/review", body: unknown, onEvents?: (events: T[]) => void) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.error || "Could not start the analysis.");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error("The connection closed before the analysis finished.");
      const lines = (pending + value).split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        const update = JSON.parse(line);
        if (update.events?.length) onEvents?.(update.events);
        if (update.status === "failed" || update.status === "cancelled") throw new Error(update.error || "Analysis stopped.");
        if (update.status === "completed") return update.runKey as string | null;
      }
    }
  } finally {
    await reader.cancel();
  }
}
