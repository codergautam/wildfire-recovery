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
  /** idle = just the outline; scan = Sim is working (outline breathes); done = columns rise */
  phase: "idle" | "scan" | "done";
  onPick?: (f: GlobeFire) => void;
  onHoverFire?: (f: GlobeFire | null, x: number, y: number) => void;
  onHoverCell?: (c: MapCell | null, x: number, y: number) => void;
  /** DOM labels that follow fires (keyed by fire id) */
  labelRefs?: React.RefObject<Record<string, HTMLElement | null>>;
}

const COLORS: Record<CellKind, string> = { rescue: "#ff3d8b", utility: "#36b8ff", access: "#ffd23f" };
const HALF_LAT = 0.0015, HALF_LON = 0.0018;
const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function EarthMap(props: EarthMapProps) {
  const { fires, selectedId, shot, rings, cells, phase } = props;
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
      renderWorldCopies: false,
    });
    map.current = m;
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
    const duration = reduced() ? 0 : 2600;
    if (shot.kind === "area") {
      const pts = shot.cells.length ? shot.cells.map((c) => [c.lon, c.lat]) : shot.rings.flat();
      if (pts.length) {
        const b = bounds(pts);
        const cam = m.cameraForBounds(b, { padding: pad, pitch: 55, bearing: -15, maxZoom: 14 });
        if (cam) return void m.flyTo({ ...cam, pitch: 55, bearing: -15, duration, curve: 1.6, essential: true });
      }
      return void m.flyTo({ center: [shot.center.lon, shot.center.lat], zoom: 12, pitch: 55, bearing: -15, padding: pad, duration, essential: true });
    }
    m.flyTo({ center: [shot.center.lon, shot.center.lat], zoom: shot.zoom, pitch: shot.kind === "fire" ? shot.pitch ?? 0 : 0, bearing: 0, padding: pad, duration, curve: 1.5, essential: true });
  }, [loaded, shotKey]); // eslint-disable-line react-hooks/exhaustive-deps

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
        const k = reduced() ? 1 : Math.min(1, (t - t0 - 900) / 1600);
        const e = 1 - Math.pow(1 - Math.max(0, k), 3);
        m.setPaintProperty("cells", "fill-extrusion-height", ["*", e * 900, ["/", ["get", "people"], maxPeople]]);
        m.setPaintProperty("burn-fill", "fill-opacity", 0.16);
        if (k < 1) raf = requestAnimationFrame(step);
      } else if (phase === "scan" && !reduced()) {
        m.setPaintProperty("burn-fill", "fill-opacity", 0.1 + 0.14 * (0.5 + 0.5 * Math.sin(t / 420)));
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
