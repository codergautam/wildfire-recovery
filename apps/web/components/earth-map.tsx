"use client";
import * as React from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { satelliteStyle } from "./satellite";
import type { GlobeFire } from "./globe";
import type { MapCell, CellKind } from "./burn-map";

/** Where the camera should be. One map, so changing this is always a smooth flight, never a swap. */
export type Shot =
  | { kind: "overview"; center: { lat: number; lon: number }; zoom: number; padLeft?: number; padRight?: number }
  | { kind: "fire"; center: { lat: number; lon: number }; zoom: number; padLeft?: number; padRight?: number; pitch?: number }
  | { kind: "area"; rings: number[][][]; cells: MapCell[]; center: { lat: number; lon: number }; padLeft?: number; padRight?: number };

export interface EarthMapProps {
  fires: GlobeFire[];
  selectedId?: string | null;
  shot: Shot;
  rings: number[][][];
  cells: MapCell[];
  /** buildings Sim scored, [lon, lat, inside 0|1]; they pop onto the map when Sim sends them */
  buildings?: [number, number, number][];
  /** idle = just the outline; scan = Sim is working (outline breathes); done = columns rise */
  phase: "idle" | "scan" | "done";
  onPick?: (f: GlobeFire) => void;
  onHoverFire?: (f: GlobeFire | null, x: number, y: number) => void;
  onHoverCell?: (c: MapCell | null, x: number, y: number) => void;
  /** DOM labels that follow fires (keyed by fire id) */
  labelRefs?: React.RefObject<Record<string, HTMLElement | null>>;
}

const COLORS: Record<CellKind, string> = { rescue: "#ff3d8b", utility: "#36b8ff", access: "#ffd23f" };
// slim columns (a ~400 m grid cell is drawn ~200 m wide) so the ground and buildings stay readable
const HALF_LAT = 0.0008, HALF_LON = 0.00095;
const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function EarthMap(props: EarthMapProps) {
  const { fires, selectedId, shot, rings, cells, phase, buildings = [] } = props;
  const box = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<maplibregl.Map | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const live = React.useRef(props);
  live.current = props;

  React.useEffect(() => {
    if (!box.current) return;
    const s = live.current.shot;
    const m = new maplibregl.Map({
      container: box.current,
      style: satelliteStyle(),
      center: [s.center.lon, s.center.lat],
      zoom: "zoom" in s ? s.zoom : 4.6,
      attributionControl: { compact: true },
      maxPitch: 70,
      maxZoom: 18,
      renderWorldCopies: false,
    });
    // smoother, finer wheel/trackpad zoom
    m.scrollZoom.setWheelZoomRate(1 / 320);
    m.scrollZoom.setZoomRate(1 / 90);
    map.current = m;
    if (process.env.NODE_ENV !== "production") (window as unknown as { __wfMap?: maplibregl.Map }).__wfMap = m;
    m.on("load", () => {
      // fires: visible from orbit, fade away as the camera reaches the burn area
      m.addSource("fires", { type: "geojson", data: firesGeo(live.current.fires, live.current.selectedId) });
      // zoom must be the top-level input, so the fade wraps the per-fire value
      const fade = (v: unknown) => ["interpolate", ["linear"], ["zoom"], 8.5, v, 10.5, 0] as unknown as number;
      m.addLayer({ id: "fire-glow", type: "circle", source: "fires", paint: { "circle-radius": ["case", ["get", "selected"], 18, 9], "circle-color": "#ff3d8b", "circle-opacity": fade(["case", ["get", "selected"], 0.45, 0.2]), "circle-blur": 0.6, "circle-pitch-alignment": "map" } });
      m.addLayer({ id: "fire-dot", type: "circle", source: "fires", paint: { "circle-radius": ["case", ["get", "selected"], 8, 4.5], "circle-color": "#ff3d8b", "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5, "circle-opacity": fade(1), "circle-stroke-opacity": fade(1), "circle-pitch-alignment": "map" } });
      // the burn area and the agent's ranked blocks
      m.addSource("burn", { type: "geojson", data: ringsGeo(live.current.rings) });
      m.addLayer({ id: "burn-fill", type: "fill", source: "burn", paint: { "fill-color": "#ff5a36", "fill-opacity": 0.16 } }, "fire-glow");
      m.addLayer({ id: "burn-line", type: "line", source: "burn", paint: { "line-color": "#ff5a36", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1, 12, 2.5] } }, "fire-glow");
      m.addSource("cells", { type: "geojson", data: cellsGeo([]) });
      m.addLayer({ id: "cells", type: "fill-extrusion", source: "cells", paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-height": 0, "fill-extrusion-opacity": 0.9 } });
      m.addSource("bldg", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "bldg", type: "circle", source: "bldg", paint: { "circle-radius": 0, "circle-color": ["case", ["==", ["get", "inside"], 1], "#ffd23f", "#cdd1d8"], "circle-stroke-color": "#141414", "circle-stroke-width": 0.6, "circle-opacity": 0.95, "circle-pitch-alignment": "map" } }, "cells");
      m.addSource("scan", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "scan-glow", type: "line", source: "scan", paint: { "line-color": "#36b8ff", "line-width": 18, "line-blur": 14, "line-opacity": 0.55 } });
      m.addLayer({ id: "scan", type: "line", source: "scan", paint: { "line-color": "#bfe8ff", "line-width": 2 } });
      setLoaded(true);
    });

    const fireAt = (e: maplibregl.MapMouseEvent) => {
      const p = 10;
      const f = m.queryRenderedFeatures([[e.point.x - p, e.point.y - p], [e.point.x + p, e.point.y + p]], { layers: ["fire-dot"] })[0];
      return f && m.getZoom() < 10 ? live.current.fires.find((x) => x.id === f.properties?.id) || null : null;
    };
    const cellAt = (e: maplibregl.MapMouseEvent) => {
      const f = m.queryRenderedFeatures(e.point, { layers: ["cells"] })[0];
      return f ? live.current.cells.find((x) => x.id === f.properties?.id) || null : null;
    };
    m.on("mousemove", (e) => {
      if (!m.getLayer("cells")) return;
      const r = box.current!.getBoundingClientRect();
      const f = fireAt(e), c = f ? null : cellAt(e);
      m.getCanvas().style.cursor = f || c ? "pointer" : "";
      live.current.onHoverFire?.(f, r.left + e.point.x, r.top + e.point.y);
      live.current.onHoverCell?.(c, r.left + e.point.x, r.top + e.point.y);
    });
    m.on("mouseout", () => { live.current.onHoverFire?.(null, 0, 0); live.current.onHoverCell?.(null, 0, 0); });
    m.on("click", (e) => { const f = fireAt(e); if (f) live.current.onPick?.(f); });
    m.on("render", () => {
      const refs = live.current.labelRefs?.current;
      if (!refs) return;
      const r = box.current!.getBoundingClientRect();
      const c = m.getCenter();
      for (const f of live.current.fires) {
        const el = refs[f.id];
        if (!el) continue;
        const p = m.project([f.lon, f.lat]);
        const show = angularDeg(c.lat, c.lng, f.lat, f.lon) < 80 && m.getZoom() < 10;
        el.style.transform = `translate(${r.left + p.x}px, ${r.top + p.y}px)`;
        el.style.opacity = show ? "1" : "0";
      }
    });
    return () => { m.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (loaded) (map.current?.getSource("fires") as maplibregl.GeoJSONSource | undefined)?.setData(firesGeo(fires, selectedId));
  }, [loaded, fires, selectedId]);

  React.useEffect(() => {
    if (loaded) (map.current?.getSource("burn") as maplibregl.GeoJSONSource | undefined)?.setData(ringsGeo(rings));
  }, [loaded, rings]);

  // the camera: every change is one continuous flight
  const shotKey = JSON.stringify(shot.kind === "area" ? { ...shot, rings: shot.rings.length, cells: shot.cells.length } : shot);
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const pad = { top: 90, bottom: 60, left: shot.padLeft ?? 40, right: shot.padRight ?? 40 };
    // always animate (the user asked for it); with reduce-motion on, a shorter, flatter glide instead of the swoop
    const calm = reduced();
    const duration = calm ? 1500 : 2600;
    if (shot.kind === "area") {
      const pts = shot.cells.length ? shot.cells.map((c) => [c.lon, c.lat]) : shot.rings.flat();
      if (pts.length) {
        const b = bounds(pts);
        const cam = m.cameraForBounds(b, { padding: pad, pitch: 60, bearing: -20, maxZoom: 15.5 });
        // a touch closer than a tight fit: the burn area should fill the view
        if (cam) return void m.flyTo({ ...cam, zoom: (cam.zoom ?? 12) + 0.35, pitch: 60, bearing: -20, duration, curve: calm ? 1 : 1.6, essential: true });
      }
      return void m.flyTo({ center: [shot.center.lon, shot.center.lat], zoom: 12, pitch: 55, bearing: -15, padding: pad, duration, essential: true });
    }
    if (shot.kind === "fire" && live.current.rings.length) {
      const cam = m.cameraForBounds(bounds(live.current.rings.flat()), { padding: pad, pitch: 45, bearing: -10, maxZoom: 14 });
      if (cam) return void m.flyTo({ ...cam, pitch: 45, bearing: -10, duration, curve: calm ? 1 : 1.5, essential: true });
    }
    m.flyTo({ center: [shot.center.lon, shot.center.lat], zoom: shot.zoom, pitch: shot.kind === "fire" ? shot.pitch ?? 0 : 0, bearing: 0, padding: pad, duration, curve: calm ? 1 : 1.5, essential: true });
  }, [loaded, shotKey, shot.kind === "fire" ? rings.length : 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // rank labels on the top places, so the map reads "search #1 here" without hovering
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded || phase !== "done") return;
    const top = [
      ...cells.filter((c) => c.kind === "rescue").sort((a, b) => a.rank - b.rank).slice(0, 5),
      ...cells.filter((c) => c.kind === "utility").sort((a, b) => a.rank - b.rank).slice(0, 3),
    ];
    const markers = top.map((c, i) => {
      const el = document.createElement("div");
      const color = c.kind === "rescue" ? "#ff3d8b" : "#36b8ff";
      el.style.cssText = `font:800 13px/1 var(--font-p3d, system-ui);color:#141414;background:${color};padding:4px 7px;border:2px solid #141414;white-space:nowrap;pointer-events:none;opacity:0;transform:translateY(6px);transition:opacity .4s ${1.6 + i * 0.12}s, transform .4s ${1.6 + i * 0.12}s`;
      el.textContent = `${c.kind === "rescue" ? "Search" : "Power"} #${c.rank}`;
      requestAnimationFrame(() => { el.style.opacity = "1"; el.style.transform = "none"; });
      return new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -14] }).setLngLat([c.lon, c.lat]).addTo(m);
    });
    return () => markers.forEach((mk) => mk.remove());
  }, [loaded, phase, cells]);

  // buildings pop in, nearest the fire's middle first, as soon as Sim sends its scored building list
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const src = m.getSource("bldg") as maplibregl.GeoJSONSource;
    if (!buildings.length) { src.setData({ type: "FeatureCollection", features: [] }); m.setPaintProperty("bldg", "circle-radius", 0); return; }
    const cx = buildings.reduce((a, b) => a + b[0], 0) / buildings.length, cy = buildings.reduce((a, b) => a + b[1], 0) / buildings.length;
    const sorted = [...buildings].sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    src.setData({
      type: "FeatureCollection",
      features: sorted.map((b, i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [b[0], b[1]] }, properties: { inside: b[2], k: i / sorted.length } })),
    });
    let raf = 0;
    const t0 = performance.now(), span = 1800;
    const tick = (t: number) => {
      const p = Math.min(1.25, (t - t0) / span); // wave front, in the same 0..1 units as k
      // each building springs from 0 to a little over full size, then settles, as the wave passes it
      m.setPaintProperty("bldg", "circle-radius", [
        "interpolate", ["linear"], ["zoom"],
        10, ["*", 2.2, ["min", 1, ["max", 0, ["*", 4, ["-", p, ["get", "k"]]]]]],
        15, ["*", 5, ["min", 1, ["max", 0, ["*", 4, ["-", p, ["get", "k"]]]]]],
      ] as unknown as number);
      if (p < 1.25) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loaded, buildings]);

  // while Sim works: a scan beam sweeps the burn area and the camera slowly orbits it
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const src = m.getSource("scan") as maplibregl.GeoJSONSource;
    const pts = rings.flat();
    if (phase !== "scan" || !pts.length) { src.setData({ type: "FeatureCollection", features: [] }); return; }
    const [[x0, y0], [x1, y1]] = bounds(pts);
    let raf = 0, last = performance.now(), userMoving = false;
    const hold = () => { userMoving = true; }, release = () => { userMoving = false; };
    m.on("dragstart", hold); m.on("dragend", release);
    const tick = (t: number) => {
      const u = ((t / 2600) % 1);
      const x = x0 + (x1 - x0) * u;
      src.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[x, y0 - (y1 - y0) * 0.05], [x, y1 + (y1 - y0) * 0.05]] } } as unknown as GeoJSON.FeatureCollection);
      const dt = t - last; last = t;
      if (!userMoving && !m.isMoving()) m.setBearing(m.getBearing() + dt * 0.0025);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); m.off("dragstart", hold); m.off("dragend", release); src.setData({ type: "FeatureCollection", features: [] }); };
  }, [loaded, phase, rings]);

  // columns rise once the plan is in; while Sim works the outline breathes
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    (m.getSource("cells") as maplibregl.GeoJSONSource).setData(cellsGeo(phase === "done" ? cells : []));
    const maxPeople = Math.max(1, ...cells.map((c) => c.people));
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      if (phase === "done") {
        const k = Math.min(1, (t - t0 - 900) / (reduced() ? 1000 : 1600));
        const e = 1 - Math.pow(1 - Math.max(0, k), 3);
        m.setPaintProperty("cells", "fill-extrusion-height", ["*", e * 520, ["/", ["get", "people"], maxPeople]]);
        m.setPaintProperty("burn-fill", "fill-opacity", 0.16);
        if (k < 1) raf = requestAnimationFrame(step);
      } else if (phase === "scan") {
        m.setPaintProperty("burn-fill", "fill-opacity", 0.1 + 0.14 * (0.5 + 0.5 * Math.sin(t / (reduced() ? 900 : 420))));
        raf = requestAnimationFrame(step);
      } else {
        m.setPaintProperty("burn-fill", "fill-opacity", 0.16);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [loaded, cells, phase]);

  return (
    <div className="fixed inset-0" style={{ background: "#0b1020" }}>
      <div ref={box} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}

function bounds(pts: number[][]): [[number, number], [number, number]] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of pts) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [[a, b], [c, d]];
}
function firesGeo(fires: GlobeFire[], sel?: string | null): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: fires.map((f) => ({ type: "Feature", geometry: { type: "Point", coordinates: [f.lon, f.lat] }, properties: { id: f.id, selected: f.id === sel } })) };
}
function ringsGeo(rings: number[][][]): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: rings.length ? [{ type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates: rings.map((r) => [r]) } }] : [] };
}
function cellsGeo(cells: MapCell[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: cells.map((c) => ({
      type: "Feature",
      properties: { id: c.id, people: c.people, color: COLORS[c.kind] },
      geometry: { type: "Polygon", coordinates: [[[c.lon - HALF_LON, c.lat - HALF_LAT], [c.lon + HALF_LON, c.lat - HALF_LAT], [c.lon + HALF_LON, c.lat + HALF_LAT], [c.lon - HALF_LON, c.lat + HALF_LAT], [c.lon - HALF_LON, c.lat - HALF_LAT]]] },
    })),
  };
}
function angularDeg(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180;
  const c = Math.sin(lat1 * r) * Math.sin(lat2 * r) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return Math.acos(Math.min(1, Math.max(-1, c))) / r;
}
