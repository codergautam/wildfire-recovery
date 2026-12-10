"use client";
import * as React from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { satelliteStyle, distanceToZoom } from "./satellite";

export interface GlobeFire {
  id: string;
  name: string;
  lat: number;
  lon: number;
  acres?: number | null;
  /** case fires are the ones you can run the agent on */
  pickable?: boolean;
}

export interface GlobeProps {
  fires: GlobeFire[];
  /** fire to fly to; null = free spin over the US */
  focus: { lat: number; lon: number } | null;
  /** camera distance when focused (1 = surface); mapped to a map zoom */
  focusDistance?: number;
  selectedId?: string | null;
  onPick?: (f: GlobeFire) => void;
  onHover?: (f: GlobeFire | null, x: number, y: number) => void;
  /** screen positions of fires, written on every render frame (for DOM labels) */
  labelRefs?: React.RefObject<Record<string, HTMLElement | null>>;
  hidden?: boolean;
  /** shift the globe's centre on screen (px, + = right) so it sits beside side panels */
  shift?: number;
}

const FIRES = "fires";

/** Satellite globe (MapLibre + Esri World Imagery, as in mapfinder). Fires are clickable dots. */
export function Globe({ fires, focus, focusDistance = 1.9, selectedId, onPick, onHover, labelRefs, hidden, shift = 0 }: GlobeProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<maplibregl.Map | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  // keep the latest callbacks/data without rebinding map events
  const live = React.useRef({ fires, onPick, onHover, labelRefs });
  live.current = { fires, onPick, onHover, labelRefs };

  React.useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({
      container: box.current,
      style: satelliteStyle(),
      center: [focus?.lon ?? -119.6, focus?.lat ?? 37.3],
      zoom: distanceToZoom(focusDistance),
      attributionControl: { compact: true },
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      renderWorldCopies: false,
    });
    m.touchZoomRotate.disableRotation();
    map.current = m;
    m.on("load", () => {
      m.addSource(FIRES, { type: "geojson", data: toGeo(live.current.fires, selectedId) });
      m.addLayer({
        id: "fire-glow",
        type: "circle",
        source: FIRES,
        paint: {
          "circle-radius": ["case", ["get", "selected"], 18, 9],
          "circle-color": ["case", ["get", "pickable"], "#ff3d8b", "#ff8a3d"],
          "circle-opacity": ["case", ["get", "selected"], 0.45, 0.22],
          "circle-blur": 0.6,
          "circle-pitch-alignment": "map",
        },
      });
      m.addLayer({
        id: "fire-dot",
        type: "circle",
        source: FIRES,
        paint: {
          "circle-radius": ["case", ["get", "selected"], 8, 4.5],
          "circle-color": ["case", ["get", "pickable"], "#ff3d8b", "#ff8a3d"],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": ["case", ["get", "pickable"], 2, 1],
          "circle-pitch-alignment": "map",
        },
      });
      setLoaded(true);
    });

    const hit = (e: maplibregl.MapMouseEvent) => {
      const pad = 10;
      const f = m.queryRenderedFeatures([[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]], { layers: ["fire-dot", "fire-glow"] })[0];
      return f ? live.current.fires.find((x) => x.id === f.properties?.id) || null : null;
    };
    m.on("mousemove", (e) => {
      const f = hit(e);
      m.getCanvas().style.cursor = f ? "pointer" : "";
      const r = box.current!.getBoundingClientRect();
      live.current.onHover?.(f, r.left + e.point.x, r.top + e.point.y);
    });
    m.on("mouseout", () => live.current.onHover?.(null, 0, 0));
    m.on("click", (e) => {
      const f = hit(e);
      if (f) live.current.onPick?.(f);
    });
    // DOM labels follow their fire; hidden when the fire is on the far side of the globe
    m.on("render", () => {
      const refs = live.current.labelRefs?.current;
      if (!refs) return;
      const c = m.getCenter();
      const r = box.current!.getBoundingClientRect();
      for (const f of live.current.fires) {
        const el = refs[f.id];
        if (!el) continue;
        const p = m.project([f.lon, f.lat]);
        const visible = angularDeg(c.lat, c.lng, f.lat, f.lon) < 80;
        el.style.transform = `translate(${r.left + p.x}px, ${r.top + p.y}px)`;
        el.style.opacity = visible ? "1" : "0";
        el.style.pointerEvents = visible ? "auto" : "none";
      }
    });
    return () => {
      m.remove();
      map.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // fire data
  React.useEffect(() => {
    const src = loaded ? (map.current?.getSource(FIRES) as maplibregl.GeoJSONSource | undefined) : undefined;
    src?.setData(toGeo(fires, selectedId));
  }, [loaded, fires, selectedId]);

  // camera: fly to the focus, keeping the target centred in the free space beside side panels
  React.useEffect(() => {
    const m = map.current;
    if (!m || !focus) return;
    const s = Math.round(shift);
    m.flyTo({
      center: [focus.lon, focus.lat],
      zoom: distanceToZoom(focusDistance),
      padding: { left: Math.max(0, 2 * s), right: Math.max(0, -2 * s), top: 0, bottom: 0 },
      duration: 2200,
      essential: true,
    });
  }, [focus?.lat, focus?.lon, focusDistance, shift]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!hidden) map.current?.resize();
  }, [hidden]);

  // maplibre's CSS forces its container to position:relative, so the full-screen box wraps it
  return (
    <div className="fixed inset-0" style={{ visibility: hidden ? "hidden" : undefined, background: "#0b1020" }}>
      <div ref={box} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}

function toGeo(fires: GlobeFire[], selectedId?: string | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: fires.map((f) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [f.lon, f.lat] },
      properties: { id: f.id, name: f.name, pickable: !!f.pickable, selected: f.id === selectedId },
    })),
  };
}

function angularDeg(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180;
  const c = Math.sin(lat1 * r) * Math.sin(lat2 * r) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return Math.acos(Math.min(1, Math.max(-1, c))) / r;
}
