"use client";
import * as React from "react";
import {
  Badge, Button, Card, Input, Switch, Label, Progress, Spinner,
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
  Sheet, SheetContent, SheetTitle, Tabs, TabsList, TabsTrigger, TabsContent, cn,
} from "@pixel3d/ui";
import type { GlobeFire } from "./globe";
import type { MapCell } from "./burn-map";
import { EarthMap, type Shot } from "./earth-map";
import { ResultScreen } from "./result-screen";
import { BREAKS, CASES, PROBLEM_WORDS, SIM_BLOCKS, caseOverrides, catalogCase, liveCase, type CatalogFire, type FireCase } from "@/lib/cases";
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
  const [run, setRun] = React.useState<RunReq | null>(null);
  const [buildings, setBuildings] = React.useState<[number, number, number][]>([]);

  React.useEffect(() => {
    if (!chosen) return;
    setRings([]);
    api(`/api/perimeter?fire=${encodeURIComponent(chosen.fire)}&state=US-CA&year=${chosen.year}`)
      .then((p) => setRings(p.rings || []))
      .catch(() => setRings([]));
  }, [chosen]);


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

  const restart = () => { setStep("pick"); setChosen(null); setResult(null); setRun(null); setBuildings([]); };

  return (
    <main className="relative h-dvh w-full">
      <MapStage chosen={chosen} setChosen={setChosen} step={step} rings={rings} result={step === "result" ? result : null} buildings={step === "run" || step === "result" ? buildings : []} />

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
      {step === "run" && run && <RunPanel key={run.fire.id + run.defects.join()} req={run} onBuildings={setBuildings} onDone={(r) => { setResult(r); setStep("result"); }} onCancel={() => setStep("pick")} />}
      {step === "result" && result && chosen && (
        <>
          <ResultScreen fire={chosen} result={result} onRestart={restart} />
          <MapLegend />
        </>
      )}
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
    // the globe of fires stays clickable around the search box
    <section className="hud pointer-events-none fixed inset-0 flex items-start justify-start px-6 pt-[14vh] md:px-10" style={{ pointerEvents: "none" }}>
      <div className="pointer-events-auto flex w-full max-w-xl flex-col gap-6 drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)]">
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

/** One continuous map for every step: the camera flies between shots instead of swapping maps. */
function MapStage({ chosen, setChosen, step, rings, result, buildings }: { chosen: FireCase | null; setChosen: (c: FireCase) => void; step: Step; rings: number[][][]; result: ResultRow | null; buildings: [number, number, number][] }) {
  const { all: base } = useCaFires();
  const all = React.useMemo(() => (chosen && !base.some((c) => c.id === chosen.id) ? [...base, chosen] : base), [base, chosen]);
  const [hover, setHover] = React.useState<{ f: GlobeFire; x: number; y: number } | null>(null);
  const [hoverCell, setHoverCell] = React.useState<{ c: MapCell; x: number; y: number } | null>(null);
  const labels = React.useRef<Record<string, HTMLElement | null>>({});
  const byId = React.useMemo(() => Object.fromEntries(all.map((c) => [c.id, c])), [all]);
  const fires: GlobeFire[] = React.useMemo(() => all.map((c) => ({ id: c.id, name: c.name, lat: c.lat, lon: c.lon, pickable: true })), [all]);
  const cells = React.useMemo(() => (result ? cellsOf(result) : []), [result]);
  const pick = (id: string) => { if (step === "pick" && byId[id]) setChosen(byId[id]); };

  const wide = typeof window !== "undefined" && window.innerWidth > 900;
  const shot: Shot = React.useMemo(() => {
    if (!chosen || step === "learn") return { kind: "overview", center: CALIFORNIA, zoom: 4.8, padLeft: step === "learn" ? 0 : wide ? 560 : 0, padRight: step === "learn" && wide ? 600 : 0 };
    if (step === "pick") return { kind: "fire", center: { lat: chosen.lat, lon: chosen.lon }, zoom: 9, pitch: 35, padRight: wide ? 420 : 0 };
    // run: the panel sits on the right; result: on the left
    return { kind: "area", rings, cells, center: { lat: chosen.lat, lon: chosen.lon }, padRight: step === "run" && wide ? 480 : 40, padLeft: step === "result" && wide ? 460 : 40 };
  }, [chosen, step, rings, cells, wide]);

  return (
    <>
      <EarthMap
        fires={fires}
        selectedId={chosen?.id}
        shot={shot}
        rings={chosen ? rings : []}
        cells={cells}
        buildings={buildings}
        phase={step === "result" && cells.length ? "done" : step === "run" ? "scan" : "idle"}
        onPick={(f) => pick(f.id)}
        onHoverFire={(f, x, y) => setHover(f ? { f, x, y } : null)}
        onHoverCell={(c, x, y) => setHoverCell(c ? { c, x, y } : null)}
        labelRefs={labels}
      />
      <div className="hud fixed inset-0" style={{ pointerEvents: "none" }}>
        {chosen && step === "pick" && (
          <div ref={(el) => void (labels.current[chosen.id] = el)} className="absolute top-0 left-0 transition-opacity duration-300" style={{ opacity: 0 }}>
            <div className="translate-x-4 -translate-y-11"><Badge tone="pink">{chosen.name}</Badge></div>
          </div>
        )}
        {hover && byId[hover.f.id] && hover.f.id !== chosen?.id && (
          <div className="absolute top-0 left-0" style={{ transform: `translate(${hover.x + 14}px, ${hover.y - 18}px)` }}>
            <Badge tone="paper">{byId[hover.f.id].name} {byId[hover.f.id].year}</Badge>
          </div>
        )}
        {hoverCell && (
          <div className="absolute top-0 left-0" style={{ transform: `translate(${hoverCell.x + 18}px, ${hoverCell.y - 30}px)` }}>
            <Badge tone={KIND[hoverCell.c.kind].tone}>
              {KIND[hoverCell.c.kind].word} #{hoverCell.c.rank} · {hoverCell.c.people} people · {hoverCell.c.structures} buildings{hoverCell.c.facilities[0] ? ` · ${hoverCell.c.facilities[0]}` : ""}
            </Badge>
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

interface LiveEvent { seq: number; at: number; v: number; kind: "started" | "output" | "thinking" | "text" | "tool" | "done" | "error"; block?: string; blockType?: string; text?: string }
interface LiveFeed { status: string; runKey?: string | null; error?: string | null; startedAt: string; endedAt?: string | null; events: LiveEvent[] }

function RunPanel({ req, onDone, onCancel, onBuildings }: { req: RunReq; onDone: (r: ResultRow) => void; onCancel: () => void; onBuildings?: (b: [number, number, number][]) => void }) {
  const [job, setJob] = React.useState<Job | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [events, setEvents] = React.useState<LiveEvent[]>([]);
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

  // the live feed: everything Sim has pushed so far, polled fast enough to feel instant
  React.useEffect(() => {
    if (!job) return;
    let alive = true, timer: ReturnType<typeof setTimeout>;
    let have: LiveEvent[] = [];
    started.current = new Date(job.startedAt).getTime();
    const tick = async () => {
      try {
        const f = await api<LiveFeed>(`/api/runs/${job.id}/events?from=${Math.max(0, have.length - 1)}`);
        if (!alive) return;
        if (f.events.length) {
          const first = f.events[0].seq;
          have = [...have.slice(0, first), ...f.events];
          setEvents(have);
        }
        if (f.status === "failed" || f.status === "cancelled") return setErr(f.error || "The run stopped.");
        if (f.status === "completed") {
          const s = await api<Job>(`/api/runs/${job.id}`);
          if (s.runKey) {
            const r = await api<ResultRow>(`/api/results/${s.runKey}`);
            // let the last step land on screen before the camera moves on
            setTimeout(() => alive && done.current(r), 1400);
            return;
          }
        }
      } catch { /* keep polling */ }
      if (alive) timer = setTimeout(tick, 600);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [job]);

  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);

  const assess = events.find((e) => e.kind === "output" && e.block === "Assess Damage");
  const sentBuildings = React.useRef(false);
  React.useEffect(() => {
    if (!assess || sentBuildings.current) return;
    const raw = String(assess.text || "");
    const i = raw.indexOf("[[");
    if (i < 0) return;
    try {
      const rows = JSON.parse(raw.slice(i, raw.lastIndexOf("]]") + 2)) as unknown[][];
      // rows: [id, lon, lat, inside, depth_km, density, class, ...]
      onBuildings?.(rows.filter((r) => typeof r[1] === "number" && typeof r[2] === "number").map((r) => [r[1] as number, r[2] as number, Number(r[3]) || 0]));
      sentBuildings.current = true;
    } catch { /* partial text; try again on the next update */ }
  }, [assess, onBuildings]);
  const elapsed = now - started.current;
  const steps = buildSteps(events, started.current, now);
  const current = steps.find((s) => s.state === "running");
  const doneCount = steps.filter((s) => s.state === "done").length;
  const listRef = React.useRef<HTMLOListElement>(null);
  React.useEffect(() => {
    const el = listRef.current?.querySelector("[data-current]");
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [doneCount]);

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
              <h2 className="text-xl font-extrabold">{req.fire.name} · live from Sim</h2>
              <span className="text-lg font-bold tabular-nums text-on-lid-soft">{fmtTime(elapsed)}</span>
            </div>
            <Progress value={(doneCount / SIM_BLOCKS.length) * 100} />
            <ol ref={listRef} className="-mx-2 flex min-h-0 flex-col gap-1 overflow-y-auto pr-1">
              {steps.map((s) => (
                <li
                  key={s.name}
                  {...(s.state === "running" ? { "data-current": "" } : {})}
                  className={cn(
                    "flex flex-col gap-1 px-2 py-2 transition-all duration-500",
                    s.state === "pending" && "opacity-35",
                    s.state === "running" && "bg-white/10",
                    s.fresh && "animate-[fadein_500ms_ease-out]"
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span className={cn("size-3 shrink-0 transition-colors duration-500", s.state === "done" ? "bg-lime" : s.state === "running" ? "animate-pulse bg-butter" : "bg-white/20")} />
                    <span className="min-w-0 flex-1 truncate text-base font-bold">{s.name}</span>
                    {s.state === "done" && s.ms != null && <span className="shrink-0 text-sm tabular-nums text-on-lid-soft">{fmtSecs(s.ms)}</span>}
                    {s.state === "running" && <span className="shrink-0 text-sm tabular-nums text-on-lid-soft">{fmtSecs(s.ms || 0)}</span>}
                    <span className={cn("shrink-0 px-2 text-sm font-extrabold", s.kind === "Claude" ? "bg-pink text-ink" : "bg-white/10")}>{s.kind}</span>
                  </div>
                  {s.state === "running" && (
                    <div className="flex flex-col gap-1.5 pl-6">
                      <p className="text-sm text-on-lid-soft">{s.kind === "Claude" ? `Claude is working: ${s.does.toLowerCase()}` : s.does}</p>
                    </div>
                  )}
                  {s.state === "done" && s.summary && (
                    <p className={cn("pl-6 text-sm", s.kind === "Claude" ? "border-l-4 border-pink pl-3 ml-6 text-on" : "text-on-lid-soft")}>{s.summary}</p>
                  )}
                </li>
              ))}
            </ol>
            <div className="flex items-center justify-between gap-3 text-sm text-on-lid-soft">
              <span>{current ? `Now: ${current.name}` : doneCount ? "Wrapping up" : "Starting the workflow"}</span>
              <a href={SIM_URL} target="_blank" rel="noreferrer" className="font-bold text-on underline underline-offset-4">Open in Sim</a>
            </div>
          </>
        )}
      </Panel>
    </section>
  );
}

interface LiveStep { name: string; kind: string; does: string; typical: number; state: "done" | "running" | "pending"; ms?: number; summary?: string; fresh?: boolean }

/** Sim pushes a block's output when the block finishes; the next block in order is the one running. */
function buildSteps(events: LiveEvent[], t0: number, now: number): LiveStep[] {
  const outByBlock = new Map<string, LiveEvent>();
  for (const e of events) if (e.kind === "output" && e.block) outByBlock.set(e.block, e);
  const started = events.some((e) => e.kind === "started");
  const finished = events.some((e) => e.kind === "done");
  let prevAt = t0;
  let runningSet = false;
  return SIM_BLOCKS.map((b) => {
    const ev = outByBlock.get(b.name);
    if (ev) {
      const ms = Math.max(0, ev.at - prevAt);
      prevAt = ev.at;
      return { name: b.name, kind: b.kind, does: b.does, typical: b.s, state: "done" as const, ms, summary: summarize(b.name, ev.text || ""), fresh: now - ev.at < 1500 };
    }
    if (finished) return { name: b.name, kind: b.kind, does: b.does, typical: b.s, state: "done" as const };
    if (started && !runningSet) {
      runningSet = true;
      return { name: b.name, kind: b.kind, does: b.does, typical: b.s, state: "running" as const, ms: now - prevAt };
    }
    return { name: b.name, kind: b.kind, does: b.does, typical: b.s, state: "pending" as const };
  });
}

/** Turn a block's raw Sim output into one plain line. */
function summarize(block: string, raw: string): string {
  const text = raw.trim();
  const json = (() => { try { return JSON.parse(text); } catch { return null; } })();
  const problems = (s: { defects?: { code?: string; sev?: string }[] } | null) => {
    const ds = (s?.defects || []).filter((d) => d.code);
    if (!ds.length) return "No problems found in the data.";
    return `Found ${ds.length} problem${ds.length > 1 ? "s" : ""}: ${ds.map((d) => (PROBLEM_WORDS[d.code!] || d.code!.toLowerCase().replace(/_/g, " ")).toLowerCase()).join(", ")}.`;
  };
  if (block === "Load Lessons") return `Loaded ${text} lessons from past fires.`;
  if (block === "Ingest Case Data") { const n = (text.match(/^- /gm) || []).length; return n ? `Pulled the public data. ${n} lessons apply to this fire.` : "Pulled CAL FIRE, NIFC, census and OpenStreetMap data."; }
  if (/^(Check Inputs|Fix and Recheck)/.test(block)) return problems(json);
  if (/^Repair Plan/.test(block)) return firstSentences(text.split(/\n\s*[\[{]/)[0], 2);
  if (block === "Assess Damage") return /learned/.test(text) ? "Scored every building using weights it learned from past fires." : "Scored every building's damage risk.";
  if (block === "Critic Review") { const [verdict, ...rest] = text.split("\n"); return `${verdict.trim() === "approve" ? "Approved" : "Revised"}: ${firstSentences(rest.join(" "), 1)}`; }
  if (block === "Revise and Recheck") {
    const m = (() => { try { return JSON.parse(text.split(/\n(?=[\[{"])/)[0]); } catch { return json; } })() as Record<string, number> | null;
    return m && m.predicted_damaged != null ? `${fmtNum(m.predicted_damaged)} buildings likely damaged, ${fmtNum(m.people_at_risk)} people at risk.` : "Applied the critic's corrections.";
  }
  if (block === "Write Briefing") return firstSentences(text, 2);
  if (block === "Geocode FEMA Candidates") return text.replace(/"/g, "") === "ok" ? "Found street addresses for the FEMA forms." : `Geocoder: ${text.slice(0, 80)}`;
  if (block === "Compose Outputs") return "Assembled the plan.";
  if (block === "Write Run Log") return `Logged ${text} checks and fixes to Sim.`;
  if (block === "Write Case Result") return "Saved the result to a Sim table.";
  if (block === "Render PDFs") { const n = Array.isArray(json) ? json.length : (text.match(/\.pdf/g) || []).length; return `Rendered ${n} files.`; }
  if (block === "Build Tracker Rows") return `Prepared ${text} rows for field crews.`;
  if (block === "Write Field Tracker") return `Logged ${text} tasks and sites for field crews.`;
  if (block === "Render Field Map") return "Drew the interactive field map.";
  if (block === "List Output Files") return `${text} files ready.`;
  return firstSentences(text, 1);
}
const firstSentences = (s: string, n: number) => (s.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+/g) || [s]).slice(0, n).join(" ").trim().slice(0, 320);
const fmtSecs = (ms: number) => (ms < 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 100) / 10}s`);

/* ---------------------------------------------------------------- step 3: the plan */

const KIND = {
  rescue: { tone: "pink" as const, word: "Search" },
  utility: { tone: "sky" as const, word: "Power" },
  access: { tone: "butter" as const, word: "Access" },
};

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
              <CellList title="Search here first" cells={rescue} />
              {power.length > 0 && <CellList title="Restore power here first" cells={power} />}
              <SimRecord runKey={result.run_key} />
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
        <Badge tone="butter">Buildings Sim scored</Badge>
        <Badge tone="pink">Search first · taller = more people</Badge>
        <Badge tone="sky">Power first</Badge>
      </div>
      <PlanSheet runKey={result.run_key} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** What the 3D map shows on the result screen. */
function MapLegend() {
  return (
    <div className="hud fixed right-6 bottom-6 flex flex-wrap justify-end gap-3">
      <Badge tone="tomato">Burn area</Badge>
      <Badge tone="butter">Buildings Sim scored</Badge>
      <Badge tone="pink">Search first · taller = more people</Badge>
      <Badge tone="sky">Power first</Badge>
    </div>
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
