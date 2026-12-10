"use client";
import * as React from "react";
import {
  Badge, Button, Card, Stepper, Switch, Label, Progress, Spinner,
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
  Sheet, SheetContent, SheetTitle, Tabs, TabsList, TabsTrigger, TabsContent, cn,
} from "@pixel3d/ui";
import { Globe, type GlobeFire } from "./globe";
import { BurnMap, type MapCell } from "./burn-map";
import { BREAKS, CASES, STAGES, caseOverrides, stageWords, type FireCase } from "@/lib/cases";
import { api, cellsOf, f1, fixedCount, knewCount, lessonCount, problemsOf, type ResultRow } from "@/lib/api";

type Step = "pick" | "run" | "result" | "learn";
const STEPS: Step[] = ["pick", "run", "result", "learn"];
const CALIFORNIA = { lat: 37.3, lon: -119.6 };

interface LiveFire { name: string; acres: number | null; contained: number | null; state: string; lat: number; lon: number }
interface Job { id: string; status: string; runKey?: string; error?: string; startedAt: string }
interface RunReq { fire: FireCase; defects: string[] }

/** The app's one surface: a dark, straight panel. */
function Panel({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <Card face="ink" className={cn("gap-5", className)} {...p} />;
}

export function WildfireApp() {
  const [step, setStep] = React.useState<Step>("pick");
  const [chosen, setChosen] = React.useState<FireCase | null>(null);
  const [rings, setRings] = React.useState<number[][][]>([]);
  const [result, setResult] = React.useState<ResultRow | null>(null);
  const [zoomed, setZoomed] = React.useState(false);
  const [run, setRun] = React.useState<RunReq | null>(null);

  React.useEffect(() => {
    if (!chosen) return;
    setRings([]);
    api(`/api/perimeter?fire=${encodeURIComponent(chosen.fire)}&state=US-CA&year=${chosen.year}`)
      .then((p) => setRings(p.rings || []))
      .catch(() => setRings([]));
  }, [chosen]);

  // the globe flies in, then hands over to the burn-area map
  React.useEffect(() => {
    if (step === "pick" || step === "learn") return setZoomed(false);
    const t = setTimeout(() => setZoomed(true), 1200);
    return () => clearTimeout(t);
  }, [step]);

  const restart = () => { setStep("pick"); setChosen(null); setResult(null); setRun(null); };
  const showMap = zoomed && chosen && (step === "run" || step === "result");

  return (
    <main className="relative h-dvh w-full">
      {showMap ? (
        <ResultMap chosen={chosen!} rings={rings} result={step === "result" ? result : null} />
      ) : (
        <GlobeStage chosen={chosen} setChosen={setChosen} step={step} />
      )}

      <header className="hud fixed inset-x-0 top-0 flex items-center justify-between gap-6 px-6 py-5">
        <button className="cursor-pointer text-left" onClick={restart}>
          <span className="block text-2xl font-extrabold tracking-tight">Wildfire Recovery</span>
          <span className="block text-base font-bold text-on-lid-soft">Plans the response to a fire, fixes bad data, and learns from every run</span>
        </button>
        <Stepper className="hidden max-w-xl lg:flex" steps={["Pick a fire", "Agent works", "The plan", "Did it learn?"]} current={STEPS.indexOf(step)} />
      </header>

      {step === "pick" && (
        <PickPanels
          chosen={chosen}
          setChosen={setChosen}
          onStart={(defects) => { setResult(null); setRun({ fire: chosen!, defects }); setStep("run"); }}
          onLast={(r) => { setResult(r); setStep("result"); }}
        />
      )}
      {step === "run" && run && <RunPanel key={run.fire.id + run.defects.join()} req={run} onDone={(r) => { setResult(r); setStep("result"); }} onCancel={() => setStep("pick")} />}
      {step === "result" && result && chosen && <ResultPanel fire={chosen} result={result} onNext={() => setStep("learn")} />}
      {step === "learn" && <LearnPanel current={result} fire={chosen} onRestart={restart} />}
    </main>
  );
}

/* ---------------------------------------------------------------- live fires, shared by globe + panel */

const liveStore = { fires: [] as LiveFire[], peek: null as { lat: number; lon: number } | null, subs: new Set<() => void>(), loading: false };
function useLive() {
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    liveStore.subs.add(force);
    if (!liveStore.fires.length && !liveStore.loading) {
      liveStore.loading = true;
      api("/api/fires/live")
        .then((d) => { liveStore.fires = d.fires || []; liveStore.subs.forEach((f) => f()); })
        .catch(() => {})
        .finally(() => (liveStore.loading = false));
    }
    return () => void liveStore.subs.delete(force);
  }, []);
  return {
    live: liveStore.fires,
    peekAt: liveStore.peek,
    peek: (f: { lat: number; lon: number } | null) => { liveStore.peek = f; liveStore.subs.forEach((s) => s()); },
  };
}

/* ---------------------------------------------------------------- step 1: the globe */

function GlobeStage({ chosen, setChosen, step }: { chosen: FireCase | null; setChosen: (c: FireCase) => void; step: Step }) {
  const { live, peekAt } = useLive();
  const [hover, setHover] = React.useState<{ f: GlobeFire; x: number; y: number } | null>(null);
  const labels = React.useRef<Record<string, HTMLElement | null>>({});

  const fires: GlobeFire[] = React.useMemo(
    () => [
      ...live.map((f, i) => ({ id: "live-" + i, name: f.name, lat: f.lat, lon: f.lon, acres: f.acres })),
      ...CASES.map((c) => ({ id: c.id, name: c.name, lat: c.lat, lon: c.lon, pickable: true })),
    ],
    [live]
  );
  const liveById = React.useMemo(() => Object.fromEntries(live.map((f, i) => ["live-" + i, f])), [live]);
  const caseById = React.useMemo(() => Object.fromEntries(CASES.map((c) => [c.id, c])), []);
  const pick = (id: string) => {
    if (step === "pick" && caseById[id]) setChosen(caseById[id]);
  };
  const focus = chosen ? { lat: chosen.lat, lon: chosen.lon } : peekAt || CALIFORNIA;
  const dist = step === "run" || step === "result" ? 1.15 : chosen ? 1.45 : peekAt ? 1.7 : 1.75;
  const hl = hover ? liveById[hover.f.id] : null;
  const hc = hover ? caseById[hover.f.id] : null;

  return (
    <>
      <Globe shift={step === "pick" ? 200 : step === "learn" ? -280 : step === "run" ? -190 : 210} fires={fires} focus={focus} focusDistance={dist} selectedId={chosen?.id} onPick={(f) => pick(f.id)} onHover={(f, x, y) => setHover(f ? { f, x, y } : null)} labelRefs={labels} />
      <div className="hud fixed inset-0" style={{ pointerEvents: "none" }}>
        {chosen && step === "pick" && (
          <div ref={(el) => void (labels.current[chosen.id] = el)} className="absolute top-0 left-0" style={{ opacity: 0 }}>
            <div className="translate-x-4 -translate-y-11"><Badge tone="pink">{chosen.name}</Badge></div>
          </div>
        )}
        {hover && (hl || hc) && hover.f.id !== chosen?.id && (
          <div className="absolute top-0 left-0" style={{ transform: `translate(${hover.x + 14}px, ${hover.y - 18}px)` }}>
            {hl ? (
              <Badge tone="butter">{titleCase(hl.name)} · {fmtAcres(hl.acres)}{hl.contained != null ? ` · ${Math.round(hl.contained)}% contained` : ""}</Badge>
            ) : (
              <Badge tone="pink">{hc!.name} {hc!.year}</Badge>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function PickPanels({
  chosen, setChosen, onStart, onLast,
}: { chosen: FireCase | null; setChosen: (c: FireCase | null) => void; onStart: (defects: string[]) => void; onLast: (r: ResultRow) => void }) {
  const { live, peek } = useLive();
  const [results, setResults] = React.useState<ResultRow[]>([]);
  React.useEffect(() => void api<ResultRow[]>("/api/results").then(setResults).catch(() => {}), []);
  const acres = live.reduce((s, f) => s + (f.acres || 0), 0);
  const runsOf = (id: string) => results.filter((r) => r.case_id === id).length;

  return (
    <>
      <aside className="hud fixed top-28 bottom-6 left-6 flex w-[380px] flex-col gap-6">
        <Panel className="min-h-0 flex-[1.2]">
          <div>
            <h2 className="text-xl font-extrabold">Fires the agent can run</h2>
            <p className="text-base text-on-lid-soft">Past California fires with public CAL FIRE damage inspections, so each plan can be graded.</p>
          </div>
          <ul className="-mx-2 flex min-h-0 flex-col overflow-y-auto">
            {CASES.map((c) => (
              <li key={c.id}>
                <button
                  className={cn("flex w-full cursor-pointer items-center justify-between gap-3 px-2 py-2 text-left hover:bg-white/10", chosen?.id === c.id && "bg-white/15")}
                  onClick={() => { peek(null); setChosen(c); }}
                >
                  <span className="truncate text-base font-bold">{c.name} <span className="font-medium text-on-lid-soft">{c.year}</span></span>
                  <span className="shrink-0 text-base text-on-lid-soft">{runsOf(c.id) ? `${runsOf(c.id)} past runs` : c.place}</span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel className="min-h-0 flex-1">
          <div>
            <h2 className="text-xl font-extrabold">Burning in the US now</h2>
            <p className="text-base text-on-lid-soft">
              {live.length ? `${live.length} wildfires, ${fmtNum(Math.round(acres))} acres. Live from NIFC. View only: damage data comes after inspections.` : "Loading live fires…"}
            </p>
          </div>
          <ul className="-mx-2 flex min-h-0 flex-col overflow-y-auto">
            {live.slice(0, 15).map((f, i) => (
              <li key={i}>
                <button className="flex w-full cursor-pointer items-center justify-between gap-3 px-2 py-1.5 text-left hover:bg-white/10" onClick={() => { setChosen(null); peek(f); }}>
                  <span className="truncate text-base font-bold">{titleCase(f.name)} <span className="font-medium text-on-lid-soft">{f.state.replace("US-", "")}</span></span>
                  <span className="shrink-0 text-base tabular-nums text-on-lid-soft">{fmtAcres(f.acres)}{f.contained != null ? ` · ${Math.round(f.contained)}%` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      </aside>
      {chosen && <PickCard key={chosen.id} chosen={chosen} last={results.find((r) => r.case_id === chosen.id) || null} onStart={onStart} onBack={() => setChosen(null)} onLast={onLast} />}
    </>
  );
}

function PickCard({
  chosen, last, onStart, onBack, onLast,
}: { chosen: FireCase; last: ResultRow | null; onStart: (defects: string[]) => void; onBack: () => void; onLast: (r: ResultRow) => void }) {
  const [breakOn, setBreakOn] = React.useState(true);
  const [breakId, setBreakId] = React.useState(BREAKS[0].id);
  return (
    <section className="hud fixed right-6 bottom-6 w-full max-w-md">
      <Panel>
        <div>
          <h2 className="text-2xl font-extrabold">{chosen.name}, {chosen.year}</h2>
          <p className="text-base text-on-lid-soft">{chosen.place}. The agent pulls real building, census and map data for this fire, then writes a response plan on its own.</p>
        </div>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="break" className="text-lg font-bold">Break the data first</Label>
          <Switch id="break" checked={breakOn} onCheckedChange={setBreakOn} />
        </div>
        {breakOn && (
          <Select value={breakId} onValueChange={setBreakId}>
            <SelectTrigger aria-label="What to break"><SelectValue /></SelectTrigger>
            <SelectContent>{BREAKS.map((b) => <SelectItem key={b.id} value={b.id}>{b.label}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <Button size="lg" onClick={() => onStart(breakOn ? [breakId] : [])}>Start the agent</Button>
        <div className="flex justify-between">
          <Button variant="ghost" size="sm" onClick={onBack}>Back</Button>
          {last && <Button variant="ghost" size="sm" onClick={() => onLast(last)}>See its last plan</Button>}
        </div>
      </Panel>
    </section>
  );
}

/* ---------------------------------------------------------------- step 2: the agent works */

const TYPICAL_MS = 110_000;

function RunPanel({ req, onDone, onCancel }: { req: RunReq; onDone: (r: ResultRow) => void; onCancel: () => void }) {
  const [job, setJob] = React.useState<Job | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [stage, setStage] = React.useState("Start");
  const [now, setNow] = React.useState(Date.now());
  const started = React.useRef(Date.now());
  const done = React.useRef(onDone);
  done.current = onDone;

  React.useEffect(() => {
    let alive = true;
    started.current = Date.now();
    const body = { case_id: req.fire.id, inject_defect: req.defects, max_structures: 500, use_lessons: true, case_overrides: caseOverrides(req.fire) };
    api<Job>("/api/runs", { method: "POST", body: JSON.stringify(body) }).then((j) => alive && setJob(j)).catch((e) => alive && setErr(e.message));
    return () => void (alive = false);
  }, [req]);

  React.useEffect(() => {
    if (!job) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const j = await api<Job>(`/api/runs/${job.id}`);
        if (!alive) return;
        if (j.status === "failed" || j.status === "cancelled") return setErr(j.error || "The run stopped.");
        if (j.status === "completed" && j.runKey) {
          const r = await api<ResultRow>(`/api/results/${j.runKey}`);
          if (alive) done.current(r);
          return;
        }
        const live = await api<{ stages: { name: string }[] }>(`/api/live/${job.id}`).catch(() => ({ stages: [] }));
        const cur = live.stages[live.stages.length - 1];
        if (alive && cur?.name) setStage(cur.name);
      } catch { /* keep polling */ }
      if (alive) timer = setTimeout(tick, 2500);
    };
    timer = setTimeout(tick, 2500);
    return () => { alive = false; clearTimeout(timer); };
  }, [job]);

  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const elapsed = now - started.current;
  const byTime = Math.min(STAGES.length - 1, Math.floor((elapsed / TYPICAL_MS) * STAGES.length));
  const idx = Math.max(byTime, STAGES.indexOf(stageWords(stage)));
  const broke = BREAKS.find((b) => req.defects.includes(b.id));

  return (
    <section className="hud fixed top-28 right-6 bottom-6 flex w-full max-w-sm flex-col">
      <Panel className="min-h-0">
        {err ? (
          <>
            <h2 className="text-2xl font-extrabold">The run didn&apos;t finish</h2>
            <p className="text-base">{err}</p>
            <Button onClick={onCancel}>Back to the globe</Button>
          </>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-2xl font-extrabold">{req.fire.name}</h2>
              <span className="text-lg font-bold tabular-nums text-on-lid-soft">{fmtTime(elapsed)}</span>
            </div>
            <p className="text-base text-on-lid-soft">
              {broke ? `We broke the data: ${broke.label.toLowerCase()}. It has to notice and fix that on its own.` : "Clean data. Runs on its own in about two minutes."}
            </p>
            <Progress value={Math.min(96, (elapsed / TYPICAL_MS) * 100)} />
            <div className="min-h-0 overflow-y-auto">
              <Stepper orientation="vertical" steps={STAGES} current={idx} className="[&_li]:min-h-14" />
            </div>
          </>
        )}
      </Panel>
    </section>
  );
}

/* ---------------------------------------------------------------- step 3: the plan */

const KIND = {
  rescue: { tone: "pink" as const, word: "Search" },
  utility: { tone: "sky" as const, word: "Power" },
  access: { tone: "butter" as const, word: "Access" },
};

function ResultMap({ chosen, rings, result }: { chosen: FireCase; rings: number[][][]; result: ResultRow | null }) {
  const cells = React.useMemo(() => (result ? cellsOf(result) : []), [result]);
  const [hover, setHover] = React.useState<{ c: MapCell; x: number; y: number } | null>(null);
  return (
    <>
      <BurnMap rings={rings} center={{ lat: chosen.lat, lon: chosen.lon }} cells={cells} phase={result ? "done" : "scan"} onHover={(c, x, y) => setHover(c ? { c, x, y } : null)} />
      {hover && (
        <div className="hud fixed top-0 left-0" style={{ transform: `translate(${hover.x + 18}px, ${hover.y - 30}px)` }}>
          <Badge tone={KIND[hover.c.kind].tone}>
            {KIND[hover.c.kind].word} #{hover.c.rank} · {hover.c.people} people · {hover.c.structures} buildings{hover.c.facilities[0] ? ` · ${hover.c.facilities[0]}` : ""}
          </Badge>
        </div>
      )}
    </>
  );
}

function ResultPanel({ fire, result, onNext }: { fire: FireCase; result: ResultRow; onNext: () => void }) {
  const m = result.summary?.metrics || {};
  const problems = problemsOf(result);
  const cells = cellsOf(result);
  const rescue = cells.filter((c) => c.kind === "rescue").slice(0, 5);
  const power = cells.filter((c) => c.kind === "utility").slice(0, 3);
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <aside className="hud fixed top-28 bottom-6 left-6 flex w-[420px] flex-col">
        <Panel className="min-h-0">
          <div className="-mr-3 min-h-0 overflow-y-auto pr-3">
            <div className="flex flex-col gap-6">
              <div>
                <h2 className="text-2xl font-extrabold">{fire.name}: the plan</h2>
                <p className="text-base text-on-lid-soft">{fmtDate(result._createdAt)} · {fmtNum(m.structures)} buildings checked</p>
              </div>
              <dl className="grid grid-cols-3 gap-3">
                <Stat label="people at risk" value={fmtNum(m.people_at_risk)} />
                <Stat label="likely damaged" value={fmtNum(m.predicted_damaged)} />
                <Stat label="blocks mapped" value={fmtNum(m.cells)} />
              </dl>
              {problems.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-lg font-extrabold">What it ran into</h3>
                  <ul className="flex flex-col gap-2">
                    {problems.map((p, i) => (
                      <li key={i} className="flex items-center gap-3 text-base">
                        <Badge tone={p.how === "knew" ? "lime" : p.how === "fixed" ? "sky" : "butter"} className="w-28 shrink-0 justify-center">
                          {p.how === "knew" ? "Knew it" : p.how === "fixed" ? "Fixed" : "Kept going"}
                        </Badge>
                        {p.text}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <CellList title="Search here first" cells={rescue} />
              {power.length > 0 && <CellList title="Restore power here first" cells={power} />}
            </div>
          </div>
          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setOpen(true)}>Open the full plan</Button>
            <Button onClick={onNext}>Did it learn?</Button>
          </div>
        </Panel>
      </aside>
      <div className="hud fixed right-6 bottom-6 flex gap-3">
        <Badge tone="tomato">Burn area</Badge>
        <Badge tone="pink">Search first</Badge>
        <Badge tone="sky">Power first</Badge>
      </div>
      <PlanSheet runKey={result.run_key} open={open} onOpenChange={setOpen} />
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col bg-white/10 px-3 py-2">
      <dt className="order-2 text-sm font-bold text-on-lid-soft">{label}</dt>
      <dd className="text-2xl font-extrabold tabular-nums">{value}</dd>
    </div>
  );
}

function CellList({ title, cells }: { title: string; cells: MapCell[] }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-lg font-extrabold">{title}</h3>
      <ol className="flex flex-col">
        {cells.map((c) => (
          <li key={c.id + c.kind} className="flex items-baseline justify-between gap-3 border-b-2 border-dashed border-white/10 py-1.5 text-base last:border-0">
            <span className="truncate font-bold">{c.rank}. {c.facilities[0] || `${c.lat.toFixed(3)}, ${c.lon.toFixed(3)}`}</span>
            <span className="shrink-0 tabular-nums text-on-lid-soft">{c.people} people · {c.damaged}/{c.structures} hit</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

interface Trace {
  runId: string | null;
  files: { id: string; name: string }[];
  payload: { brief?: string; sms?: { cell_id: string; en: string }[]; tasks?: { task_id: string; title: string; instructions: string }[]; fema?: { address?: string; est_level?: string }[] } | null;
}

function PlanSheet({ runKey, open, onOpenChange }: { runKey: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [trace, setTrace] = React.useState<Trace | null>(null);
  const [err, setErr] = React.useState(false);
  React.useEffect(() => {
    if (!open || trace) return;
    api<Trace>(`/api/trace/${runKey}`).then(setTrace).catch(() => setErr(true));
  }, [open, runKey, trace]);
  const p = trace?.payload;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="max-w-2xl">
        <SheetTitle className="text-2xl font-extrabold">The response plan</SheetTitle>
        {!trace ? (
          err ? <p>Couldn&apos;t load the plan.</p> : <Spinner>Loading the plan</Spinner>
        ) : (
          <Tabs defaultValue="brief">
            <TabsList>
              <TabsTrigger value="brief" index={0}>Brief</TabsTrigger>
              <TabsTrigger value="tasks" index={1}>Field tasks</TabsTrigger>
              <TabsTrigger value="sms" index={2}>Texts</TabsTrigger>
              <TabsTrigger value="fema" index={3}>FEMA</TabsTrigger>
              <TabsTrigger value="files" index={4}>Files</TabsTrigger>
            </TabsList>
            <TabsContent value="brief" className="flex flex-col gap-4 text-base">
              {(p?.brief || "No brief in this run.").split(/\n\s*\n/).map((para, i) => <p key={i}>{para}</p>)}
            </TabsContent>
            <TabsContent value="tasks">
              <ol className="flex flex-col gap-4">
                {(p?.tasks || []).map((t) => <li key={t.task_id}><p className="text-lg font-extrabold">{t.title}</p><p className="text-base">{t.instructions}</p></li>)}
              </ol>
            </TabsContent>
            <TabsContent value="sms">
              <ul className="flex flex-col gap-4">{(p?.sms || []).slice(0, 8).map((s, i) => <li key={i} className="text-base">{s.en}</li>)}</ul>
            </TabsContent>
            <TabsContent value="fema">
              <ul className="flex flex-col gap-3">
                {(p?.fema || []).slice(0, 15).map((f, i) => <li key={i} className="text-base"><span className="font-extrabold">{f.address || "Address not found"}</span> · {f.est_level}</li>)}
              </ul>
            </TabsContent>
            <TabsContent value="files" className="flex flex-col items-start gap-3">
              {trace.runId && trace.files.map((f) => (
                <Button key={f.id} asChild variant="secondary" size="sm"><a href={`/api/files/${trace.runId}/${f.id}`} download={f.name}>{fileLabel(f.name)}</a></Button>
              ))}
            </TabsContent>
          </Tabs>
        )}
      </SheetContent>
    </Sheet>
  );
}

/* ---------------------------------------------------------------- step 4: did it learn? */

interface Lesson { lesson_id: string; kind: string; rule: string; source_case: string; active: boolean | string }

function LearnPanel({ current, fire, onRestart }: { current: ResultRow | null; fire: FireCase | null; onRestart: () => void }) {
  const [rows, setRows] = React.useState<ResultRow[] | null>(null);
  const [lessons, setLessons] = React.useState<Lesson[]>([]);
  const [reviewing, setReviewing] = React.useState(false);
  const load = React.useCallback(() => {
    api<ResultRow[]>("/api/results").then(setRows).catch(() => setRows([]));
    api<Lesson[]>("/api/lessons").then(setLessons).catch(() => {});
  }, []);
  React.useEffect(() => void load(), [load]);

  if (!rows) return <section className="hud fixed right-6 bottom-6"><Panel><Spinner>Loading</Spinner></Panel></section>;

  const byTime = [...rows].sort((a, b) => a._createdAt.localeCompare(b._createdAt));
  const first = byTime.find((r) => lessonCount(r) === 0 && f1(r) != null) || byTime[0];
  const cur = current && rows.find((r) => r.run_key === current.run_key);
  const later = (cur && f1(cur) != null ? cur : [...byTime].reverse().find((r) => lessonCount(r) > 0 && f1(r) != null)) || null;
  const rules = lessons.filter((l) => l.kind !== "weights" && String(l.active) !== "false").slice(0, 5);

  const review = async () => {
    if (!current) return;
    setReviewing(true);
    try {
      const truth = fire?.structures_url ? { truth_url: fire.structures_url } : {};
      const j = await api<Job>("/api/review", { method: "POST", body: JSON.stringify({ run_key: current.run_key, ...truth }) });
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const s = await api<Job>(`/api/runs/${j.id}`);
        if (["completed", "failed", "cancelled"].includes(s.status)) break;
      }
      load();
    } finally {
      setReviewing(false);
    }
  };

  return (
    <section className="hud fixed top-28 right-6 bottom-6 flex w-full max-w-xl flex-col gap-6 overflow-y-auto">
      <div className="grid gap-6 sm:grid-cols-2">
        {first && <ScoreCard row={first} title={`${first.fire}, first try`} line={`No memory yet. Had to fix ${fixedCount(first)} problems from scratch.`} />}
        {later && <ScoreCard row={later} title={`${later.fire}, with memory`} line={`Used ${lessonCount(later)} lessons. Knew ${knewCount(later)} problems before they hit.`} />}
      </div>
      {cur && f1(cur) == null && (
        <Panel>
          <p className="text-lg font-bold">This run used {lessonCount(cur)} lessons and already knew {knewCount(cur)} of its problems. Grade it against the real inspections to teach it more.</p>
          <Button onClick={review} loading={reviewing} disabled={reviewing}>{reviewing ? "Grading it…" : "Grade it against inspectors"}</Button>
        </Panel>
      )}
      {rules.length > 0 && (
        <Panel>
          <h2 className="text-xl font-extrabold">What it has learned so far</h2>
          <ul className="flex flex-col gap-3">
            {rules.map((l) => (
              <li key={l.lesson_id} className="text-base">
                <span className="font-bold">{firstSentence(l.rule)}</span>
                <span className="text-on-lid-soft"> · from {titleCase(l.source_case.split("-")[0])}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div><Button variant="secondary" onClick={onRestart}>Pick another fire</Button></div>
    </section>
  );
}

function ScoreCard({ row, title, line }: { row: ResultRow; title: string; line: string }) {
  const s = f1(row);
  return (
    <Panel>
      <h2 className="text-xl font-extrabold">{title}</h2>
      <div className="flex items-baseline gap-2">
        <span className="text-4xl font-extrabold tabular-nums">{s != null ? `${Math.round(s * 100)}%` : "–"}</span>
        <span className="text-base text-on-lid-soft">match with inspectors</span>
      </div>
      <Progress value={s != null ? s * 100 : undefined} />
      <p className="text-base">{line}</p>
    </Panel>
  );
}

/* ---------------------------------------------------------------- helpers */

const titleCase = (s: string) => s.toLowerCase().replace(/^\d+\s+/, "").replace(/(^|\s)\S/g, (m) => m.toUpperCase());
const fmtAcres = (a: number | null) => (a == null ? "size unknown" : a >= 1000 ? `${Math.round(a / 1000)}k ac` : `${Math.round(a)} ac`);
const fmtNum = (n?: number) => (n == null ? "–" : n.toLocaleString("en-US"));
const fmtTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
const fmtDate = (s: string) => new Date(s).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const firstSentence = (s: string) => (s.match(/^.*?[.!?](\s|$)/)?.[0] || s).trim();
function fileLabel(name: string) {
  const ext = name.split(".").pop()?.toUpperCase();
  const base = name.replace(/_[a-z]+-\d{4}-\d{14}\.\w+$/, "").replace(/_/g, " ");
  const nice: Record<string, string> = { "recovery plan": "Recovery plan", "field tasks": "Field tasks", "sms checkins": "Text check-ins", "fema ia prefill": "FEMA forms" };
  return `${nice[base] || base} (${ext})`;
}
