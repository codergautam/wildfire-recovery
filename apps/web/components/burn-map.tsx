"use client";
import * as React from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { satelliteStyle } from "./satellite";

export type CellKind = "rescue" | "utility" | "access";
export interface MapCell {
  id: string;
  kind: CellKind;
  lat: number;
  lon: number;
  people: number;
  structures: number;
  damaged: number;
  facilities: string[];
  rank: number;
}

export interface BurnMapProps {
  rings: number[][][];
  center: { lat: number; lon: number };
  cells: MapCell[];
  /** scan = agent is working (outline pulses); done = columns rise */
  phase: "scan" | "done";
  onHover?: (c: MapCell | null, x: number, y: number) => void;
}

const COLORS: Record<CellKind, string> = { rescue: "#ff3d8b", utility: "#36b8ff", access: "#ffd23f" };
// The agent ranks a ~400 m grid (cell ids step ~0.0037° lat, ~0.0044° lon); draw each as a column a bit smaller than that.
const HALF_LAT = 0.0015, HALF_LON = 0.0018;

/** Tilted 3D satellite view of the burn area: real imagery, the fire outline, and ranked cells as columns. */
export function BurnMap({ rings, center, cells, phase, onHover }: BurnMapProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<maplibregl.Map | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const live = React.useRef({ cells, onHover });
  live.current = { cells, onHover };

  React.useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({
      container: box.current,
      style: { ...satelliteStyle({ labels: true }), projection: { type: "mercator" } },
      center: [center.lon, center.lat],
      zoom: 11.5,
      pitch: 55,
      bearing: -15,
      maxPitch: 70,
      attributionControl: { compact: true },
    });
    map.current = m;
    m.on("load", () => {
      m.addSource("burn", { type: "geojson", data: ringsGeo(rings) });
      m.addLayer({ id: "burn-fill", type: "fill", source: "burn", paint: { "fill-color": "#ff5a36", "fill-opacity": 0.16 } });
      m.addLayer({ id: "burn-line", type: "line", source: "burn", paint: { "line-color": "#ff5a36", "line-width": 2.5 } });
      m.addSource("cells", { type: "geojson", data: cellsGeo([]) });
      m.addLayer({
        id: "cells",
        type: "fill-extrusion",
        source: "cells",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": 0,
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.9,
        },
      });
      setLoaded(true);
      fit(m, rings, center, live.current.cells);
    });
    m.on("mousemove", "cells", (e) => {
      const id = e.features?.[0]?.properties?.id;
      const c = live.current.cells.find((x) => x.id === id) || null;
      m.getCanvas().style.cursor = c ? "pointer" : "";
      const r = box.current!.getBoundingClientRect();
      live.current.onHover?.(c, r.left + e.point.x, r.top + e.point.y);
    });
    m.on("mouseleave", "cells", () => {
      m.getCanvas().style.cursor = "";
      live.current.onHover?.(null, 0, 0);
    });
    return () => {
      m.remove();
      map.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // outline: new fire → new outline and camera
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    (m.getSource("burn") as maplibregl.GeoJSONSource).setData(ringsGeo(rings));
    fit(m, rings, center, live.current.cells);
  }, [loaded, rings, center.lat, center.lon]); // eslint-disable-line react-hooks/exhaustive-deps

  // columns: grow from the ground once the agent has results
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    (m.getSource("cells") as maplibregl.GeoJSONSource).setData(cellsGeo(cells));
    if (cells.length) fit(m, rings, center, cells);
    const maxPeople = Math.max(1, ...cells.map((c) => c.people));
    let raf = 0;
    const t0 = performance.now();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const step = () => {
      const k = phase === "done" ? (reduce ? 1 : Math.min(1, (performance.now() - t0) / 1400)) : 0;
      const ease = 1 - Math.pow(1 - k, 3);
      // tallest column ~900 m so it reads at this zoom; height ∝ people at risk
      m.setPaintProperty("cells", "fill-extrusion-height", ["*", ease * 900, ["/", ["get", "people"], maxPeople]]);
      if (k < 1 && phase === "done") raf = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(raf);
  }, [loaded, cells, phase]);

  // while the agent works, the outline breathes
  React.useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    if (phase !== "scan" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      m.setPaintProperty("burn-fill", "fill-opacity", 0.16);
      return;
    }
    let raf = 0;
    const tick = (t: number) => {
      m.setPaintProperty("burn-fill", "fill-opacity", 0.1 + 0.12 * (0.5 + 0.5 * Math.sin(t / 450)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loaded, phase]);

  // maplibre's CSS forces its container to position:relative, so the full-screen box wraps it
  return (
    <div className="fixed inset-0" style={{ background: "#0b1020" }}>
      <div ref={box} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}

function fit(m: maplibregl.Map, rings: number[][][], center: { lat: number; lon: number }, cells: MapCell[] = []) {
  // the agent's ranked cells matter most; frame them (plus the outline) and leave room for the left panel
  const pts = cells.length ? cells.map((c) => [c.lon, c.lat]) : rings.flat();
  if (!pts.length) {
    m.easeTo({ center: [center.lon, center.lat], zoom: 12, duration: 1200 });
    return;
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = m.getContainer().clientWidth;
  const left = w > 640 ? Math.min(400, Math.round(w * 0.46)) : 40;
  m.fitBounds([[minX, minY], [maxX, maxY]], { padding: { top: 110, bottom: 90, left, right: 60 }, pitch: 55, bearing: -15, duration: 1600, maxZoom: 14 });
}

function ringsGeo(rings: number[][][]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    // NIFC perimeters come as many separate outer rings; draw each as its own polygon so none become holes
    features: rings.length ? [{ type: "Feature", properties: {}, geometry: { type: "MultiPolygon", coordinates: rings.map((r) => [r]) } }] : [],
  };
}

function cellsGeo(cells: MapCell[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: cells.map((c) => ({
      type: "Feature",
      properties: { id: c.id, kind: c.kind, people: c.people, color: COLORS[c.kind] },
      geometry: {
        type: "Polygon",
        coordinates: [[
          [c.lon - HALF_LON, c.lat - HALF_LAT],
          [c.lon + HALF_LON, c.lat - HALF_LAT],
          [c.lon + HALF_LON, c.lat + HALF_LAT],
          [c.lon - HALF_LON, c.lat + HALF_LAT],
          [c.lon - HALF_LON, c.lat - HALF_LAT],
        ]],
      },
    })),
  };
}
