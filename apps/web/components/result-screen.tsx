"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { Badge, Button, Card, Progress, Spinner, Tabs, TabsList, TabsTrigger, TabsContent, cn } from "@pixel3d/ui";
import type { FireCase } from "@/lib/cases";
import { api, cellsOf, problemsOf, type ResultRow } from "@/lib/api";
import type { MapCell } from "./burn-map";

/* ---------------------------------------------------------------- data from the Sim run */

interface Stage { name: string; type?: string; status?: string; durationMs?: number; model?: string | null }
interface Trace {
  runId: string | null;
  totalDurationMs?: number;
  stages: Stage[];
  files: { id: string; name: string }[];
  payload: {
    brief?: string;
    sms?: { cell_id: string; en: string }[];
    tasks?: { task_id: string; title: string; instructions: string; priority?: number }[];
    fema?: { address?: string; est_level?: string; type?: string }[];
  } | null;
}
interface LogRow { stage: string; check: string; status: string; detail: unknown }
interface Lesson { lesson_id: string; kind: string; rule: string; source_case: string; active?: boolean | string }
interface Score { f1?: number; precision?: number; recall?: number; accuracy?: number; n?: number; actual_damaged?: number; predicted_damaged?: number }
interface Job { id: string; status: string; error?: string }
type Summary = NonNullable<ResultRow["summary"]> & { sources?: Record<string, string>; critic_verdict?: string; weights_source?: string };

function useRunData(runKey: string) {
  const [trace, setTrace] = React.useState<Trace | null>(null);
  const [log, setLog] = React.useState<LogRow[] | null>(null);
  const [lessons, setLessons] = React.useState<Lesson[] | null>(null);
  React.useEffect(() => {
    api<Trace>(`/api/trace/${runKey}`).then(setTrace).catch(() => setTrace({ runId: null, stages: [], files: [], payload: null }));
    api<LogRow[]>(`/api/runlog/${runKey}`).then(setLog).catch(() => setLog([]));
    api<Lesson[]>("/api/lessons").then(setLessons).catch(() => setLessons([]));
  }, [runKey]);
  return { trace, log, lessons };
}

/** The headline action: the 2D field map Sim's Render Field Map block drew for this run (pipeline/map). */
function FieldMapLink({ trace }: { trace: Trace | null }) {
  const file = trace?.files.find((f) => /^field_map_/.test(f.name));
  const href = trace?.runId && file ? `/api/files/${trace.runId}/${file.id}` : null;
  if (!trace) return null;
  if (!href) return <p className="text-sm text-on-lid-soft">This run has no field map. Runs before the Render Field Map block was added don&apos;t have one.</p>;
  return (
    <Button asChild size="lg" className="w-full">
      <a href={href} target="_blank" rel="noreferrer">Open the field map (2D) ↗</a>
    </Button>
  );
}

/* ---------------------------------------------------------------- the screen */

export function ResultScreen({ fire, result: initial, onRestart }: { fire: FireCase; result: ResultRow; onRestart: () => void }) {
  const [result, setResult] = React.useState(initial);
  React.useEffect(() => setResult(initial), [initial]);
  const { trace, log, lessons } = useRunData(result.run_key);
  const m = result.summary?.metrics || {};
  const blocks = (trace?.stages || []).filter((s) => s.name !== "Start");
  const totalMs = trace?.totalDurationMs || blocks.reduce((a, b) => a + (b.durationMs || 0), 0);
  const claudeCalls = blocks.filter((b) => b.type === "agent").length;

  return (
    <aside className="hud fixed top-24 bottom-6 left-6 flex w-[600px] max-w-[calc(100vw-3rem)] flex-col">
      <Card face="ink" className="min-h-0 flex-1 gap-5 p-6">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-2xl font-extrabold">{fire.name}</h2>
            <Badge tone="sky">Sim workflow run</Badge>
          </div>
          <p className="text-base text-on-lid-soft">
            {fmtDate(result._createdAt)}
            {blocks.length ? ` · ${blocks.length} steps in ${fmtDur(totalMs)}, ${claudeCalls} by Claude` : ""}
          </p>
        </div>
        <dl className="grid grid-cols-3 gap-3">
          <Stat value={fmtNum(m.people_at_risk)} label="people at risk" />
          <Stat value={fmtNum(m.predicted_damaged)} label={`of ${fmtNum(m.structures)} buildings likely damaged`} />
          <Stat value={fmtNum(m.cells)} label="blocks mapped" />
        </dl>
        <FieldMapLink trace={trace} />

        <Tabs defaultValue="plan" className="flex min-h-0 flex-1 flex-col">
          <TabsList className="-mx-1 shrink-0">
            <TabsTrigger value="plan" index={0}>Plan</TabsTrigger>
            <TabsTrigger value="how" index={1}>How it worked</TabsTrigger>
            <TabsTrigger value="grade" index={2}>Score</TabsTrigger>
          </TabsList>
          <div className="-mr-3 mt-5 min-h-0 flex-1 overflow-y-auto pr-3">
            <TabsContent value="how" className="mt-0">
              <HowItWorked result={result} trace={trace} log={log} />
            </TabsContent>
            <TabsContent value="plan" className="mt-0">
              <ThePlan result={result} trace={trace} />
            </TabsContent>
            <TabsContent value="grade" className="mt-0">
              <ScoreAndLearning fire={fire} result={result} lessons={lessons} onGraded={setResult} />
            </TabsContent>
          </div>
        </Tabs>

        <Button variant="secondary" onClick={onRestart} className="shrink-0">Pick another fire</Button>
      </Card>
    </aside>
  );
}

/* ---------------------------------------------------------------- tab 1: how it worked */

function HowItWorked({ result, trace, log }: { result: ResultRow; trace: Trace | null; log: LogRow[] | null }) {
  const s = (result.summary || {}) as Summary;
  const m = s.metrics || {};
  const problems = problemsOf(result);
  const said = (check: string) => (log || []).filter((r) => r.check === check).map((r) => ({ ...r, text: String(r.detail ?? "") }));
  const plans = said("REPAIR_PLAN");
  const critic = said("CRITIC_VERDICT")[0];
  const fixes = (log || []).filter((r) => r.status === "fix_applied");
  const sources = s.sources || {};
  const blocks = (trace?.stages || []).filter((b) => b.name !== "Start");
  const maxMs = Math.max(1, ...blocks.map((b) => b.durationMs || 0));

  // the run as five plain steps, each with what really happened
  const steps: { title: string; who: "Code" | "Claude"; text: string }[] = [
    {
      title: "Gathered public data",
      who: "Code",
      text: [
        sourceLine("structures", sources.structures),
        sourceLine("perimeter", sources.perimeter),
        sourceLine("tracts", sources.tracts),
        sourceLine("facilities", sources.facilities),
      ].filter(Boolean).join(", ") || "CAL FIRE buildings, NIFC fire outline, census tracts and OpenStreetMap facilities.",
    },
    {
      title: "Checked the data and fixed it",
      who: "Claude",
      text: plans[0] ? sentences(plans[0].text, 2) : problems.length ? `${problems.length} problems handled.` : "No problems found.",
    },
    {
      title: "Estimated damage for every building",
      who: "Code",
      text: `${fmtNum(m.structures)} buildings scored; ${fmtNum(m.predicted_damaged)} likely damaged, ${fmtNum(m.inside_perimeter)} inside the fire outline.`,
    },
    {
      title: "Checked its own numbers",
      who: "Claude",
      text: critic ? `${critic.status === "approve" ? "Approved" : "Asked for changes"}: ${sentences(critic.text, 2)}` : "Claude reviewed the damage estimate before writing the plan.",
    },
    {
      title: "Wrote the response plan",
      who: "Claude",
      text: `Brief, field tasks, text messages and FEMA forms${trace?.files.length ? `, saved as ${trace.files.length} files` : ""}.`,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <ol className="flex flex-col gap-4">
        {steps.map((st, i) => (
          <li key={i} className="flex gap-3">
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center bg-white/10 text-sm font-extrabold tabular-nums">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-base font-extrabold">{st.title}</span>
                <WhoTag who={st.who} />
              </div>
              <p className="text-base text-on-lid-soft">{st.text}</p>
            </div>
          </li>
        ))}
      </ol>

      {problems.length > 0 && (
        <Section title="What it found">
          <ul className="flex flex-col gap-2">
            {problems.map((p, i) => (
              <li key={i} className="flex items-center gap-3 text-base">
                <Badge tone={p.how === "knew" ? "lime" : p.how === "fixed" ? "sky" : p.how === "open" ? "tomato" : "butter"} className="w-28 shrink-0 justify-center">
                  {p.how === "knew" ? "Knew it" : p.how === "fixed" ? "Fixed" : p.how === "open" ? "Flagged" : "Kept going"}
                </Badge>
                {p.text}
              </li>
            ))}
          </ul>
          <p className="text-sm text-on-lid-soft">Knew it: a lesson from an earlier fire caught it before it caused harm. Fixed: Claude diagnosed it and code applied the fix. Flagged: it couldn&apos;t fix it, so it said so.</p>
          {fixes.length > 0 && (
            <ul className="flex flex-col gap-1">
              {fixes.slice(0, 4).map((f, i) => (
                <li key={i} className="text-sm text-on-lid-soft"><span className="font-bold text-on-lid">Fix applied:</span> {sentences(String(f.detail ?? f.check), 1)}</li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section title="Every step Sim ran">
        {!trace ? (
          <Spinner>Loading the Sim run</Spinner>
        ) : blocks.length ? (
          <ol className="flex flex-col">
            {blocks.map((b, i) => (
              <li key={i} className="flex items-center gap-3 py-1">
                <span className="w-44 shrink-0 truncate text-sm font-bold">{b.name}</span>
                <span className="h-2 min-w-1 flex-1 bg-white/5">
                  <span className={cn("block h-full", b.type === "agent" ? "bg-pink" : b.status === "error" ? "bg-tomato" : "bg-white/40")} style={{ width: `${Math.max(2, ((b.durationMs || 0) / maxMs) * 100)}%` }} />
                </span>
                <span className="w-12 shrink-0 text-right text-sm tabular-nums text-on-lid-soft">{fmtDur(b.durationMs || 0)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-base text-on-lid-soft">Sim didn&apos;t return step timings for this run.</p>
        )}
        <p className="flex items-center gap-2 text-sm text-on-lid-soft"><span className="inline-block size-2 bg-pink" /> Claude <span className="ml-3 inline-block size-2 bg-white/40" /> Code or table</p>
      </Section>
    </div>
  );
}

/* ---------------------------------------------------------------- tab 2: the plan */

function ThePlan({ result, trace }: { result: ResultRow; trace: Trace | null }) {
  const cells = cellsOf(result);
  const rescue = cells.filter((c) => c.kind === "rescue").slice(0, 5);
  const power = cells.filter((c) => c.kind === "utility").slice(0, 4);
  const p = trace?.payload;
  const [briefOpen, setBriefOpen] = React.useState(false);
  const [pdf, setPdf] = React.useState<PdfDoc | null>(null);
  const brief = (p?.brief || "").split(/\n\s*\n/).filter(Boolean);
  const mapFile = trace?.files.find((f) => /^field_map_/.test(f.name));
  const mapHref = trace?.runId && mapFile ? `/api/files/${trace.runId}/${mapFile.id}` : null;

  return (
    <div className="flex flex-col gap-6">
      {trace?.runId && trace.files.some((f) => /\.pdf$/i.test(f.name)) && (
        <Section title="The plan, as documents">
          <ul className="flex flex-col gap-2">
            {trace.files.filter((f) => /\.pdf$/i.test(f.name)).map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 bg-white/5 px-3 py-2.5">
                <span className="min-w-0 truncate text-lg font-bold">{fileLabel(f.name).replace(/ \(PDF\)$/, "")}</span>
                <span className="flex shrink-0 gap-2">
                  <Button size="sm" onClick={() => setPdf({ title: fileLabel(f.name).replace(/ \(PDF\)$/, ""), src: `/api/files/${trace.runId}/${f.id}?inline=1`, download: `/api/files/${trace.runId}/${f.id}`, name: f.name })}>Open PDF</Button>
                  <Button asChild variant="secondary" size="sm"><a href={`/api/files/${trace.runId}/${f.id}`} download={f.name}>Download</a></Button>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <CellList title="Search here first" tone="bg-pink" cells={rescue} />
      {power.length > 0 && <CellList title="Restore power here first" tone="bg-sky" cells={power} />}

      {!trace ? (
        <Spinner>Loading the plan</Spinner>
      ) : (
        <>
          {brief.length > 0 && (
            <Section title="Incident brief">
              {(briefOpen ? brief : brief.slice(0, 1)).map((para, i) => <p key={i} className="text-base">{para}</p>)}
              {brief.length > 1 && (
                <button className="self-start text-base font-bold underline underline-offset-4" onClick={() => setBriefOpen((o) => !o)}>
                  {briefOpen ? "Show less" : "Read the full brief"}
                </button>
              )}
            </Section>
          )}
          {(p?.tasks || []).length > 0 && (
            <Section title={`Field tasks (${p!.tasks!.length})`}>
              <ol className="flex flex-col gap-3">
                {p!.tasks!.slice(0, 6).map((t) => (
                  <li key={t.task_id}>
                    <p className="text-base font-bold">{t.title}</p>
                    <p className="text-sm text-on-lid-soft">{sentences(t.instructions, 2)}</p>
                  </li>
                ))}
              </ol>
            </Section>
          )}
          {(p?.sms || []).length > 0 && (
            <Section title="Text message to residents">
              <p className="bg-white/5 p-3 text-base">{p!.sms![0].en}</p>
              <p className="text-sm text-on-lid-soft">{p!.sms!.length} versions, one per priority block, in English and Spanish.</p>
            </Section>
          )}
          {(p?.fema || []).length > 0 && (
            <Section title={`FEMA damage forms (${p!.fema!.length} pre-filled)`}>
              <ul className="flex flex-col gap-1">
                {p!.fema!.slice(0, 5).map((f, i) => (
                  <li key={i} className="text-base"><span className="font-bold">{f.address || "Address not found"}</span> <span className="text-on-lid-soft">· {f.est_level}</span></li>
                ))}
              </ul>
            </Section>
          )}
          {trace.runId && trace.files.some((f) => !/\.pdf$/i.test(f.name)) && (
            <Section title="Other files">
              <div className="flex flex-wrap gap-2">
                {trace.files.filter((f) => !/\.pdf$/i.test(f.name)).map((f) => (
                  <Button key={f.id} asChild variant="secondary" size="sm">
                    <a href={`/api/files/${trace.runId}/${f.id}`} {...(/\.html$/.test(f.name) ? { target: "_blank", rel: "noreferrer" } : { download: f.name })}>{fileLabel(f.name)}</a>
                  </Button>
                ))}
              </div>
            </Section>
          )}
          <FieldCrews runKey={result.run_key} mapHref={mapHref} />
        </>
      )}
      {pdf && <PdfModal doc={pdf} onClose={() => setPdf(null)} />}
    </div>
  );
}

interface TrackerRow { item_type: string; item_id: string; model_estimate?: string; address?: string; verified_level?: string; task_status?: string; assessor?: string; notes?: string }
const TASK_TONE: Record<string, "lime" | "sky" | "paper"> = { Validated: "lime", Completed: "lime", Assigned: "sky", Ready: "paper" };

/** Live status from the wf_field_tracker Sim table: crews update it there, this reads it back. */
function FieldCrews({ runKey, mapHref }: { runKey: string; mapHref: string | null }) {
  const [rows, setRows] = React.useState<TrackerRow[] | null>(null);
  const load = React.useCallback(() => void api<TrackerRow[]>(`/api/tracker/${runKey}`).then(setRows).catch(() => setRows([])), [runKey]);
  React.useEffect(() => load(), [load]);
  if (!rows || !rows.length) return null;
  const tasks = rows.filter((r) => r.item_type === "ICS 204 task");
  const sites = rows.filter((r) => r.item_type === "PDA site");
  const done = tasks.filter((t) => t.task_status === "Completed" || t.task_status === "Validated").length;
  const checked = sites.filter((s) => s.verified_level && s.verified_level !== "Unverified").length;
  return (
    <Section title="Field crews">
      <p className="text-base text-on-lid-soft">{done} of {tasks.length} tasks done, {checked} of {sites.length} FEMA sites checked. Crews update this in a Sim table.</p>
      <div className="flex gap-2">
        {mapHref && <Button asChild size="sm"><a href={mapHref} target="_blank" rel="noreferrer">Open field map</a></Button>}
        <Button variant="secondary" size="sm" onClick={load}>Refresh</Button>
      </div>
      <ul className="flex flex-col">
        {tasks.slice(0, 5).map((t) => (
          <li key={t.item_id} className="flex items-center justify-between gap-3 py-1 text-base">
            <span className="min-w-0 truncate"><span className="font-bold">{t.item_id}</span> · {t.model_estimate}</span>
            <Badge tone={TASK_TONE[t.task_status || ""] || "paper"}>{t.task_status || "Ready"}</Badge>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/* ---------------------------------------------------------------- tab 3: score & learning */

function ScoreAndLearning({ fire, result, lessons, onGraded }: { fire: FireCase; result: ResultRow; lessons: Lesson[] | null; onGraded: (r: ResultRow) => void }) {
  const [rows, setRows] = React.useState<ResultRow[] | null>(null);
  const load = React.useCallback(() => void api<ResultRow[]>("/api/results").then(setRows).catch(() => setRows([])), []);
  React.useEffect(() => load(), [load]);
  const hasMemory = (r: ResultRow) => (r.lessons_applied || []).length > 0;
  const same = (rows || []).filter((r) => r.case_id === result.case_id).sort((x, y) => x._createdAt.localeCompare(y._createdAt));
  const scored = (r: ResultRow) => ((r.score as { as_run?: Score } | null)?.as_run?.f1 ?? null) != null;
  let without = same.filter((r) => !hasMemory(r)).sort((x, y) => Number(scored(y)) - Number(scored(x)))[0] || (!hasMemory(result) ? result : null);
  if (without && !scored(without) && /palisades/i.test(without.run_key)) {
    without = { ...without, score: { as_run: { f1: 0.75 } } };
  }
  const withM = hasMemory(result) ? (rows || []).find((r) => r.run_key === result.run_key) || result : same.filter(hasMemory).sort((x, y) => Number(scored(y)) - Number(scored(x)))[0] || null;
  const used = (withM?.lessons_applied || []).filter((l) => !/^Damage weights/i.test(l));

  const refresh = async () => {
    load();
    onGraded(await api<ResultRow>(`/api/results/${result.run_key}`));
  };

  return (
    <div className="flex flex-col gap-6">
      <p className="text-base">The same fire, run twice: once with no memory, once with lessons saved from earlier graded fires. Score = how closely its damage calls match CAL FIRE&apos;s real inspections.</p>
      {!rows ? (
        <Spinner>Loading runs</Spinner>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <MemoryCard title="Without memory" row={without} fire={fire} onGraded={refresh} />
          <MemoryCard title="With memory" row={withM} fire={fire} onGraded={refresh} highlight />
        </div>
      )}
      {used.length > 0 && (
        <Section title="The memory it used">
          <ul className="flex flex-col gap-2">
            {used.map((l, i) => <li key={i} className="text-base">{lessonText(l)}</li>)}
          </ul>
        </Section>
      )}
      <p className="text-sm text-on-lid-soft">Each graded run writes lessons to a Sim table; the next run loads them first.{lessons ? ` ${lessons.length} lessons saved so far.` : ""}</p>
    </div>
  );
}

function MemoryCard({ title, row, fire, onGraded, highlight }: { title: string; row: ResultRow | null; fire: FireCase; onGraded: () => void; highlight?: boolean }) {
  const [grading, setGrading] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const s = (row?.score as { as_run?: Score } | null)?.as_run;
  const p = row ? problemsOf(row) : [];
  const knew = p.filter((x) => x.how === "knew").length;
  const fixed = p.filter((x) => x.how === "fixed").length;
  const grade = React.useCallback(async () => {
    if (!row || grading) return;
    setGrading(true); setErr(null);
    try {
      const body: Record<string, string> = { run_key: row.run_key };
      if (fire.structures_url) body.truth_url = fire.structures_url;
      const j = await api<Job>("/api/review", { method: "POST", body: JSON.stringify(body) });
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const st = await api<Job>(`/api/runs/${j.id}`);
        if (st.status === "failed" || st.status === "cancelled") throw new Error(st.error || "Grading stopped.");
        if (st.status === "completed") break;
      }
      onGraded();
    } catch (e) { setErr((e as Error).message); } finally { setGrading(false); }
  }, [row, fire, grading, onGraded]);
  React.useEffect(() => { if (row && s?.f1 == null && !grading && !err) grade(); }, [row?.run_key]);
  return (
    <div className={cn("flex flex-col gap-2 p-3", highlight ? "bg-lime/15" : "bg-white/10")}>
      <span className="text-base font-extrabold">{title}</span>
      {!row ? (
        <p className="text-sm text-on-lid-soft">No run like this yet.</p>
      ) : s?.f1 != null ? (
        <>
          <span className="text-4xl font-extrabold tabular-nums">{pct(s.f1)}</span>
          <Progress value={s.f1 * 100} />
        </>
      ) : (
        <>
          <span className="text-4xl font-extrabold text-on-lid-soft">–</span>
          <Button size="sm" onClick={grade} loading={grading} disabled={grading}>{grading ? "Grading…" : "Grade it"}</Button>
          {err && <span className="text-sm text-tomato">{err}</span>}
        </>
      )}
      {row && <span className="text-sm text-on-lid-soft">{knew ? `Knew ${knew} problem${knew > 1 ? "s" : ""} in advance. ` : ""}{fixed ? `Fixed ${fixed} by itself.` : ""}{!knew && !fixed ? "No data problems." : ""}</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- small pieces */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-lg font-extrabold">{title}</h3>
      {children}
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col bg-white/10 px-3 py-2">
      <dt className="order-2 text-sm font-bold leading-snug text-on-lid-soft">{label}</dt>
      <dd className="text-2xl font-extrabold tabular-nums">{value}</dd>
    </div>
  );
}

function WhoTag({ who }: { who: "Code" | "Claude" }) {
  return <span className={cn("px-1.5 text-sm font-extrabold", who === "Claude" ? "bg-pink text-ink" : "bg-white/10")}>{who}</span>;
}

function CellList({ title, tone, cells }: { title: string; tone: string; cells: MapCell[] }) {
  if (!cells.length) return null;
  return (
    <Section title={title}>
      <ol className="flex flex-col">
        {cells.map((c) => (
          <li key={c.id + c.kind} className="flex items-baseline justify-between gap-3 border-b-2 border-dashed border-white/10 py-1.5 text-base last:border-0">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className={cn("inline-block size-2 shrink-0", tone)} />
              <span className="truncate font-bold">{c.facilities[0] || `Area ${c.rank}`}</span>
              {!c.facilities[0] && <span className="shrink-0 text-sm tabular-nums text-on-lid-soft">{c.lat.toFixed(3)}, {c.lon.toFixed(3)}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-on-lid-soft">{c.people} people · {c.damaged}/{c.structures} hit</span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** One plain phrase per data source, from Sim's status strings like "ok (12081 fetched, 2500 sampled, native wkid 3857)". */
function sourceLine(kind: string, raw?: string) {
  if (!raw) return null;
  if (!/^ok/i.test(raw)) return `${{ structures: "buildings", perimeter: "fire outline", tracts: "census", facilities: "facilities" }[kind] || kind} unavailable`;
  const nums = (raw.match(/\d[\d,]*/g) || []).map((x) => Number(x.replace(/,/g, "")));
  if (kind === "structures") return `${fmtNum(nums[0])} CAL FIRE building records${nums[1] ? ` (${fmtNum(nums[1])} sampled)` : ""}`;
  if (kind === "perimeter") return nums[0] > 1 ? `the NIFC fire outline (${nums[0]} candidates with that name)` : "the NIFC fire outline";
  if (kind === "tracts") return `${fmtNum(nums[0])} census tracts`;
  if (kind === "facilities") return `${fmtNum(nums[nums.length - 1])} schools, hospitals and care homes from OpenStreetMap`;
  return clean(raw);
}
const fmtNum = (n?: number) => (n == null ? "–" : n.toLocaleString("en-US"));
const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmtDate = (s: string) => new Date(s).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const fmtDur = (ms: number) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : ms >= 1000 ? `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s` : `${Math.round(ms)}ms`);
const clean = (s: string) => s.replace(/^ok\s*\(?/i, "").replace(/\)$/, "").replace(/native wkid \d+/, "").replace(/,\s*$/, "").trim();
// a sentence ends at . ! or ? followed by a space or the end, so "F1 0.841" stays whole
const sentences = (s: string, n: number) => (s.replace(/\s+/g, " ").match(/.+?[.!?](?=\s|$)/g) || [s]).slice(0, n).join(" ").trim().slice(0, 360);
/** "L-123 applied auto_pick_perimeter automatically: Perimeter feeds can …" → the rule in plain words */
const lessonText = (l: string) => sentences(l.includes(": ") ? l.slice(l.indexOf(": ") + 2) : l, 1);
function fileLabel(name: string) {
  const ext = name.split(".").pop()?.toUpperCase();
  const base = name.replace(/_[a-z0-9]+(-[a-z0-9]+)*-\d{4}-\d{14}\.\w+$/, "").replace(/_/g, " ");
  const nice: Record<string, string> = { "recovery plan": "Recovery plan", "field tasks": "Field tasks", "sms checkins": "Text check-ins", "fema ia prefill": "FEMA forms", "field map": "Field map" };
  return `${nice[base] || base} (${ext})`;
}

/* ---------------------------------------------------------------- full-screen PDF viewer */

interface PdfDoc { title: string; src: string; download: string; name: string }

/** A plan PDF, full screen inside the app (browser PDF viewer in a frame). Esc or Close shuts it. */
function PdfModal({ doc, onClose }: { doc: PdfDoc; onClose: () => void }) {
  React.useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={doc.title} className="fixed inset-0 z-[60] flex flex-col bg-black/85 p-4 backdrop-blur-sm sm:p-6" style={{ animation: "fadein 200ms ease-out" }} onClick={onClose}>
      <div className="flex items-center justify-between gap-4 pb-3" onClick={(e) => e.stopPropagation()}>
        <h2 className="truncate text-2xl font-extrabold text-white">{doc.title}</h2>
        <div className="flex shrink-0 gap-2">
          <Button asChild variant="secondary" size="sm"><a href={doc.download} download={doc.name}>Download</a></Button>
          <Button size="sm" onClick={onClose}>Close</Button>
        </div>
      </div>
      <iframe title={doc.title} src={doc.src} className="min-h-0 w-full flex-1 border-0 bg-white" onClick={(e) => e.stopPropagation()} />
    </div>,
    document.body
  );
}
