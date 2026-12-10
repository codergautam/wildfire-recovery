"use client";
import * as React from "react";
import {
  Badge, Button, Card, Input, Switch, Label, Progress, Spinner,
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
  Sheet, SheetContent, SheetTitle, Tabs, TabsList, TabsTrigger, TabsContent, cn,
} from "@pixel3d/ui";
import { Globe, type GlobeFire } from "./globe";
import { BurnMap, type MapCell } from "./burn-map";
import { BREAKS, CASES, SIM_BLOCKS, caseOverrides, catalogCase, liveCase, type CatalogFire, type FireCase } from "@/lib/cases";
import { api, cellsOf, f1, fixedCount, knewCount, lessonCount, problemsOf, type ResultRow } from "@/lib/api";

type Step = "pick" | "run" | "result" | "learn";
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

  // #run=<run_key> opens a past run's result straight away (handy for demos)
  React.useEffect(() => {
    const key = decodeURIComponent((location.hash.match(/run=([\w.-]+)/) || [])[1] || "");
    if (!key) return;
    Promise.all([api<ResultRow>(`/api/results/${key}`), loadCatalog()]).then(([r, cat]) => {
      const year = Number((key.match(/-(\d{4})-\d{14}$/) || [])[1]);
      const f = cat.find((x) => x.year === year && key.startsWith(x.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")));
      if (!f) return;
      setChosen(catalogCase(f));
      setResult(r);
      setStep("result");
    }).catch(() => {});
  }, []);

  const restart = () => { setStep("pick"); setChosen(null); setResult(null); setRun(null); };
  const showMap = zoomed && chosen && (step === "run" || step === "result");

  return (
    <main className="relative h-dvh w-full">
      {showMap ? (
        <ResultMap chosen={chosen!} rings={rings} result={step === "result" ? result : null} />
      ) : chosen || step === "learn" ? (
        <GlobeStage chosen={chosen} setChosen={setChosen} step={step} />
      ) : null}

      <header className="hud fixed top-0 right-0 left-0 flex items-center gap-4 bg-gradient-to-b from-black/70 to-transparent px-6 pt-5 pb-10">
        <button className="cursor-pointer text-left" onClick={restart}>
          <span className="block text-2xl font-extrabold tracking-tight">California Wildfire Recovery</span>

        </button>
        <Badge tone="sky">A Sim workflow</Badge>
      </header>

      {step === "pick" && !chosen && <SearchStart onPick={setChosen} />}
      {step === "pick" && chosen && (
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

/* ---------------------------------------------------------------- start: search any fire */

let catalogMemo: Promise<CatalogFire[]> | null = null;
const loadCatalog = () => (catalogMemo ||= api<{ fires: CatalogFire[] }>("/api/fires/catalog").then((d) => d.fires).catch((e) => { catalogMemo = null; throw e; }));

function SearchStart({ onPick }: { onPick: (c: FireCase) => void }) {
  const [fires, setFires] = React.useState<CatalogFire[] | null>(null);
  const [err, setErr] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [hi, setHi] = React.useState(0);
  const { burning } = useCaFires();
  React.useEffect(() => void loadCatalog().then(setFires).catch(() => setErr(true)), []);

  const matches = React.useMemo(() => {
    const list: FireCase[] = [
      ...burning.filter((b) => !q || b.name.toLowerCase().includes(q.toLowerCase())),
      ...(fires || []).filter((f) => {
        if (!q.trim()) return true;
        const t = q.toLowerCase().trim();
        return `${f.name} ${f.year} ${f.county}`.toLowerCase().includes(t);
      }).map(catalogCase),
    ];
    return list.slice(0, 8);
  }, [fires, burning, q]);
  React.useEffect(() => setHi(0), [q]);

  return (
    <section className="hud fixed inset-0 flex items-start justify-center px-6 pt-[18vh]">
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <div>
          <h1 className="text-5xl font-extrabold tracking-tight">Pick a California fire</h1>
          <p className="mt-3 text-lg text-on-lid-soft">
            {err ? "Couldn't reach CAL FIRE. Try again." : "Pick a fire and our Sim workflow pulls the public data, fixes problems, and writes the response plan."}
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <Input
            autoFocus
            aria-label="Search fires"
            placeholder="Search any California fire: Camp, Tubbs, Eaton…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(matches.length - 1, h + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
              if (e.key === "Enter" && matches[hi]) onPick(matches[hi]);
            }}
            className="text-xl"
          />
          {matches.length > 0 && (
            <Panel className="gap-0 p-2">
              <ul role="listbox">
                {matches.map((c, i) => (
                  <li key={c.id} role="option" aria-selected={i === hi}>
                    <button
                      className={cn("flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3 text-left", i === hi ? "bg-white/15" : "hover:bg-white/10")}
                      onMouseEnter={() => setHi(i)}
                      onClick={() => onPick(c)}
                    >
                      <span className="truncate text-lg font-bold">
                        {c.name} <span className="font-medium text-on-lid-soft">{c.year}{c.place ? ` · ${c.place}` : ""}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-base tabular-nums text-on-lid-soft">
                        null
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- step 1: the globe */

/** Only fires the agent can actually run: ones with published CAL FIRE building inspections. */
function useCaFires() {
  const [catalog, setCatalog] = React.useState<FireCase[]>([]);
  React.useEffect(() => void loadCatalog().then((f) => setCatalog(f.map(catalogCase))).catch(() => {}), []);
  const burning: FireCase[] = [];
  return { burning, all: catalog };
}

function GlobeStage({ chosen, setChosen, step }: { chosen: FireCase | null; setChosen: (c: FireCase) => void; step: Step }) {
  const { all: base } = useCaFires();
  const all = React.useMemo(() => (chosen && !base.some((c) => c.id === chosen.id) ? [...base, chosen] : base), [base, chosen]);
  const [hover, setHover] = React.useState<{ f: GlobeFire; x: number; y: number } | null>(null);
  const labels = React.useRef<Record<string, HTMLElement | null>>({});
  const byId = React.useMemo(() => Object.fromEntries(all.map((c) => [c.id, c])), [all]);
  const fires: GlobeFire[] = React.useMemo(
    () => all.map((c) => ({ id: c.id, name: c.name, lat: c.lat, lon: c.lon, acres: c.live?.acres, pickable: !c.live })),
    [all]
  );
  const pick = (id: string) => {
    if (step === "pick" && byId[id]) setChosen(byId[id]);
  };
  const focus = chosen ? { lat: chosen.lat, lon: chosen.lon } : CALIFORNIA;
  const dist = step === "run" || step === "result" ? 1.15 : chosen ? 1.45 : 1.62;
  const hc = hover ? byId[hover.f.id] : null;

  return (
    <>
      <Globe shift={chosen && step === "pick" ? -200 : 0} fires={fires} focus={focus} focusDistance={dist} selectedId={chosen?.id} onPick={(f) => pick(f.id)} onHover={(f, x, y) => setHover(f ? { f, x, y } : null)} labelRefs={labels} />
      <div className="hud fixed inset-0" style={{ pointerEvents: "none" }}>
        {chosen && step === "pick" && (
          <div ref={(el) => void (labels.current[chosen.id] = el)} className="absolute top-0 left-0" style={{ opacity: 0 }}>
            <div className="translate-x-4 -translate-y-11"><Badge tone="pink">{chosen.name}</Badge></div>
          </div>
        )}
        {hover && hc && hover.f.id !== chosen?.id && (
          <div className="absolute top-0 left-0" style={{ transform: `translate(${hover.x + 14}px, ${hover.y - 18}px)` }}>
            <Badge tone={hc.live ? "butter" : "paper"}>{hc.name} {hc.live ? `· burning · ${fmtAcres(hc.live.acres)}` : hc.year}</Badge>
          </div>
        )}
      </div>
    </>
  );
}

function PickPanels({
  chosen, setChosen, onStart, onLast,
}: { chosen: FireCase | null; setChosen: (c: FireCase | null) => void; onStart: (defects: string[]) => void; onLast: (r: ResultRow) => void }) {
  const [results, setResults] = React.useState<ResultRow[]>([]);
  React.useEffect(() => void api<ResultRow[]>("/api/results").then(setResults).catch(() => {}), []);

  return (
    <>
      {chosen && <PickCard key={chosen.id} chosen={chosen} last={results.find((r) => r.case_id === chosen.id) || null} onStart={onStart} onBack={() => setChosen(null)} onLast={onLast} />}
    </>
  );
}

function PickCard({
  chosen, last, onStart, onBack, onLast,
}: { chosen: FireCase; last: ResultRow | null; onStart: (defects: string[]) => void; onBack: () => void; onLast: (r: ResultRow) => void }) {
  return (
    <section className="hud fixed right-6 bottom-6 w-full max-w-sm">
      <Panel>
        <div>
          <h2 className="text-2xl font-extrabold">{chosen.name}</h2>
          <p className="text-base text-on-lid-soft">
            {chosen.live
              ? `${fmtAcres(chosen.live.acres)}${chosen.live.contained != null ? `, ${Math.round(chosen.live.contained)}% contained` : ""}. No building inspections yet.`
              : `${chosen.place ? chosen.place + ", " : ""}${chosen.year}${chosen.buildings ? ` · ${fmtNum(chosen.buildings)} buildings inspected` : ""}`}
          </p>
        </div>
        <Button size="lg" onClick={() => onStart([])}>Run the Sim workflow</Button>
        <div className="flex justify-between">
          <Button variant="ghost" size="sm" onClick={onBack}>Change fire</Button>
          {last && <Button variant="ghost" size="sm" onClick={() => onLast(last)}>Last run</Button>}
        </div>
      </Panel>
    </section>
  );
}

/* ---------------------------------------------------------------- step 2: the Sim workflow runs */

const startedRuns = new WeakMap<RunReq, Promise<Job>>();
const SIM_URL = "https://www.sim.ai/workspace/5b28bdca-7281-4829-8cb7-5d8c01ddea0b/w/e7d0e221-b0e9-4258-a373-79e466b0998a";
const TOTAL_S = SIM_BLOCKS.reduce((s, b) => s + b.s, 0);

function RunPanel({ req, onDone, onCancel }: { req: RunReq; onDone: (r: ResultRow) => void; onCancel: () => void }) {
  const [job, setJob] = React.useState<Job | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [spans, setSpans] = React.useState<{ name: string; status: string; durationMs?: number }[]>([]);
  const [now, setNow] = React.useState(Date.now());
  const started = React.useRef(Date.now());
  const done = React.useRef(onDone);
  done.current = onDone;

  React.useEffect(() => {
    let alive = true;
    started.current = Date.now();
    const body = { case_id: req.fire.id, inject_defect: req.defects, max_structures: 500, use_lessons: true, case_overrides: caseOverrides(req.fire) };
    // one POST per request object, even when React runs this effect twice in dev
    let p = startedRuns.get(req);
    if (!p) { p = api<Job>("/api/runs", { method: "POST", body: JSON.stringify(body) }); startedRuns.set(req, p); }
    p.then((j) => alive && setJob(j)).catch((e) => alive && setErr(e.message));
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
        const live = await api<{ stages: { name: string; status: string; durationMs?: number }[] }>(`/api/live/${job.id}`).catch(() => ({ stages: [] }));
        if (alive && live.stages.length) setSpans(live.stages);
      } catch { /* keep polling */ }
      if (alive) timer = setTimeout(tick, 2000);
    };
    timer = setTimeout(tick, 2000);
    return () => { alive = false; clearTimeout(timer); };
  }, [job]);

  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const elapsed = (now - started.current) / 1000;
  // Only what Sim reports: blocks that have started, with their real status and duration.
  const kindOf = (name: string) => SIM_BLOCKS.find((b) => b.name === name);
  const rows = spans.filter((sp) => sp.name && sp.name !== "Start").map((sp) => ({
    name: sp.name,
    kind: kindOf(sp.name)?.kind || "Code",
    does: kindOf(sp.name)?.does || "",
    state: sp.status === "success" ? "done" : sp.status === "error" ? "error" : "running",
    ms: sp.durationMs,
  }));
  const broke = BREAKS.find((b) => req.defects.includes(b.id));

  return (
    <section className="hud fixed top-24 right-6 bottom-6 flex w-full max-w-md flex-col">
      <Panel className="min-h-0 gap-4">
        {err ? (
          <>
            <h2 className="text-2xl font-extrabold">The run stopped</h2>
            <p className="text-base">{err}</p>
            <Button onClick={onCancel}>Back</Button>
          </>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-xl font-extrabold">{req.fire.name} · running in Sim</h2>
              <span className="text-lg font-bold tabular-nums text-on-lid-soft">{fmtTime(elapsed * 1000)}</span>
            </div>
            {broke && <p className="text-base text-on-lid-soft">Data broken on purpose: {broke.label.toLowerCase()}.</p>}
            {rows.length ? (
              <ol className="-mx-2 flex min-h-0 flex-col overflow-y-auto">
                {rows.map((b) => (
                  <li key={b.name} className={cn("flex items-center gap-3 px-2 py-1.5", b.state === "running" && "bg-white/10")}>
                    <span className={cn("size-3 shrink-0", b.state === "done" ? "bg-lime" : b.state === "error" ? "bg-tomato" : "animate-pulse bg-butter")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-bold">{b.name}</span>
                      {b.state === "running" && b.does && <span className="block text-sm text-on-lid-soft">{b.does}</span>}
                    </span>
                    {b.ms != null && b.state === "done" && <span className="shrink-0 text-sm tabular-nums text-on-lid-soft">{(b.ms / 1000).toFixed(1)}s</span>}
                    <span className={cn("shrink-0 px-2 text-sm font-extrabold", b.kind === "Claude" ? "bg-pink text-ink" : "bg-white/10")}>{b.kind}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="flex flex-col gap-3">
                <Progress />
                <p className="text-base text-on-lid-soft">Sim is running the workflow. It reports each block here as Sim logs it; a run takes about two minutes.</p>
              </div>
            )}
            <a href={SIM_URL} target="_blank" rel="noreferrer" className="text-base font-bold underline underline-offset-4">Open the workflow in Sim</a>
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
                        <Badge tone={p.how === "knew" ? "lime" : p.how === "fixed" ? "sky" : p.how === "open" ? "tomato" : "butter"} className="w-28 shrink-0 justify-center">
                          {p.how === "knew" ? "Knew it" : p.how === "fixed" ? "Fixed" : p.how === "open" ? "Flagged" : "Kept going"}
                        </Badge>
                        {p.text}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <SimRecord runKey={result.run_key} />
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

/** What actually happened inside Sim: Claude's decisions (run log) and real block timings (trace). */
interface LogRow { stage: string; check: string; status: string; detail: unknown }
function SimRecord({ runKey }: { runKey: string }) {
  const [log, setLog] = React.useState<LogRow[] | null>(null);
  const [stages, setStages] = React.useState<{ name: string; durationMs?: number; type?: string }[]>([]);
  React.useEffect(() => {
    api<LogRow[]>(`/api/runlog/${runKey}`).then(setLog).catch(() => setLog([]));
    api<{ stages: { name: string; durationMs?: number; type?: string }[] }>(`/api/trace/${runKey}`).then((t) => setStages(t.stages || [])).catch(() => {});
  }, [runKey]);
  const said = (log || []).filter((r) => ["REPAIR_PLAN", "CRITIC_VERDICT", "WEIGHTS_REVISED"].includes(r.check)).slice(0, 3);
  const total = stages.reduce((a, b) => a + (b.durationMs || 0), 0);
  const claude = stages.filter((b) => b.type === "agent").length;
  if (!log) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-lg font-extrabold">Inside the Sim run</h3>
      {stages.length > 0 && (
        <p className="text-base text-on-lid-soft">{stages.length} blocks in {Math.round(total / 1000)}s, {claude} of them Claude calls.</p>
      )}
      <ul className="flex flex-col gap-2">
        {said.map((r, i) => (
          <li key={i} className="text-base">
            <span className="font-bold">{r.check === "REPAIR_PLAN" ? "Claude, repair plan:" : r.check === "CRITIC_VERDICT" ? `Claude, self-review (${r.status}):` : "Weights changed:"}</span>{" "}
            {firstSentence(String(r.detail)).slice(0, 220)}
          </li>
        ))}
      </ul>
    </div>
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
  const mapFile = trace?.files.find((f) => /^field_map_/.test(f.name));
  const mapHref = trace?.runId && mapFile ? `/api/files/${trace.runId}/${mapFile.id}` : null;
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
              <TabsTrigger value="crews" index={5}>Field crews</TabsTrigger>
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
                <Button key={f.id} asChild variant="secondary" size="sm"><a href={`/api/files/${trace.runId}/${f.id}`} {...(/\.html$/.test(f.name) ? { target: "_blank", rel: "noreferrer" } : { download: f.name })}>{fileLabel(f.name)}</a></Button>
              ))}
            </TabsContent>
            <TabsContent value="crews">
              <CrewsTab runKey={runKey} mapHref={mapHref} />
            </TabsContent>
          </Tabs>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** Live status from the wf_field_tracker Sim table: crews edit it there, this reads it back. */
interface TrackerRow { item_type: string; item_id: string; model_estimate?: string; address?: string; verified_level?: string; task_status?: string; assessor?: string; notes?: string }
const TASK_TONE: Record<string, "lime" | "sky" | "paper"> = { Validated: "lime", Completed: "lime", Assigned: "sky", Ready: "paper" };

function CrewsTab({ runKey, mapHref }: { runKey: string; mapHref: string | null }) {
  const [rows, setRows] = React.useState<TrackerRow[] | null>(null);
  const [err, setErr] = React.useState(false);
  const load = React.useCallback(() => {
    setErr(false);
    api<TrackerRow[]>(`/api/tracker/${runKey}`).then(setRows).catch(() => setErr(true));
  }, [runKey]);
  React.useEffect(() => void load(), [load]);
  if (err) return <p className="text-base">Couldn&apos;t load the field tracker.</p>;
  if (!rows) return <Spinner>Loading the field tracker</Spinner>;
  const tasks = rows.filter((r) => r.item_type === "ICS 204 task");
  const sites = rows.filter((r) => r.item_type === "PDA site");
  const done = tasks.filter((t) => t.task_status === "Completed" || t.task_status === "Validated").length;
  const checked = sites.filter((s) => s.verified_level && s.verified_level !== "Unverified").length;
  if (!rows.length) return <p className="text-base">This run has no field tracker. Runs from before the tracker was added don&apos;t have one.</p>;
  return (
    <div className="flex flex-col gap-5">
      <p className="text-base text-on-lid-soft">{done}/{tasks.length} tasks done · {checked}/{sites.length} FEMA sites checked. Crews update this in the Sim table.</p>
      <div className="flex gap-3">
        {mapHref && <Button asChild size="sm"><a href={mapHref} target="_blank" rel="noreferrer">Open field map</a></Button>}
        <Button variant="secondary" size="sm" onClick={load}>Refresh</Button>
      </div>
      <ol className="flex flex-col">
        {tasks.map((t) => (
          <li key={t.item_id} className="flex items-baseline justify-between gap-3 border-b-2 border-dashed border-white/10 py-2 text-base last:border-0">
            <span className="min-w-0">
              <span className="font-bold">{t.item_id} · {t.model_estimate}</span>
              {(t.assessor || t.notes) && <span className="block text-on-lid-soft">{[t.assessor, t.notes].filter(Boolean).join(": ")}</span>}
            </span>
            <Badge tone={TASK_TONE[t.task_status || ""] || "paper"}>{t.task_status || "Ready"}</Badge>
          </li>
        ))}
      </ol>
      {sites.length > 0 && (
        <ul className="flex flex-col gap-2">
          {sites.map((s) => (
            <li key={s.item_id} className="text-base">
              <span className="font-bold">{s.address || s.item_id}</span> · model says {s.model_estimate}
              {" · "}{!s.verified_level || s.verified_level === "Unverified" ? "not checked yet" : `crew says ${s.verified_level}`}
            </li>
          ))}
        </ul>
      )}
    </div>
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
  const nice: Record<string, string> = { "recovery plan": "Recovery plan", "field tasks": "Field tasks", "sms checkins": "Text check-ins", "fema ia prefill": "FEMA forms", "field map": "Field map" };
  return `${nice[base] || base} (${ext})`;
}
