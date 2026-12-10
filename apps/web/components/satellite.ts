import type { StyleSpecification } from "maplibre-gl";

/**
 * Same imagery as mapfinder: Esri World Imagery raster tiles (free, no key; note the {z}/{y}/{x} order),
 * with OpenFreeMap place labels on top and an ocean-coloured floor so tiles in flight never show holes.
 */
export const LABELS = "openmaptiles";

export function satelliteStyle(opts: { labels?: boolean } = {}): StyleSpecification {
  return {
    version: 8,
    projection: { type: "globe" },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sky: {
      "sky-color": "#0b1020",
      "horizon-color": "#1d3557",
      "fog-color": "#0b1020",
      "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 6, 0.6, 9, 0],
    },
    sources: {
      satellite: {
        type: "raster",
        tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Esri, Maxar, Earthstar Geographics, and the GIS User Community",
      },
      [LABELS]: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        maxzoom: 14,
        attribution: "&copy; OpenMapTiles &copy; OpenStreetMap contributors",
      },
    },
    layers: [
      { id: "ocean", type: "background", paint: { "background-color": "#023647" } },
      { id: "satellite", type: "raster", source: "satellite", paint: { "raster-fade-duration": 150 } },
      ...(opts.labels === false
        ? []
        : ([
            {
              id: "place-labels",
              type: "symbol",
              source: LABELS,
              "source-layer": "place",
              filter: ["in", ["get", "class"], ["literal", ["city", "town", "state"]]],
              layout: {
                "text-field": ["get", "name:en"],
                "text-font": ["Noto Sans Regular"],
                "text-size": ["interpolate", ["linear"], ["zoom"], 3, 12, 10, 15],
              },
              paint: { "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.75)", "text-halo-width": 1.4 },
            },
          ] as StyleSpecification["layers"])),
    ],
  };
}

/** The globe's camera distance (1 = surface) maps to a map zoom, so callers keep the old props. */
export function distanceToZoom(d: number) {
  const pts: [number, number][] = [[1.05, 11.5], [1.15, 10.2], [1.45, 6.2], [1.62, 4.6], [2.2, 2.2], [3.3, 1]];
  if (d <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [d0, z0] = pts[i - 1], [d1, z1] = pts[i];
    if (d <= d1) return z0 + ((d - d0) / (d1 - d0)) * (z1 - z0);
  }
  return pts[pts.length - 1][1];
}
