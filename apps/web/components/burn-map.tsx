"use client";
import * as React from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { View, PerspectiveCamera } from "@react-three/drei";
import { useStickerCanvasReady } from "@pixel3d/ui/three";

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
  /** scan = agent is working (tiles ripple); done = columns rise */
  phase: "scan" | "done";
  onHover?: (c: MapCell | null, x: number, y: number) => void;
}

const COLORS = {
  ground: new THREE.Color("#bfc4cc"),
  burn: new THREE.Color("#ff5a36"),
  rescue: new THREE.Color("#ff3d8b"),
  utility: new THREE.Color("#36b8ff"),
  access: new THREE.Color("#ffd23f"),
};
const GRID = 64;
const SIZE = 12; // world units across the longer side
const VOX = SIZE / GRID;

function pointInRings(rings: number[][][], x: number, y: number) {
  let c = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [x1, y1] = r[i], [x2, y2] = r[j];
      if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c;
    }
  }
  return c;
}

interface Tile { x: number; z: number; burn: boolean }

function useLayout(rings: number[][][], center: { lat: number; lon: number }, cells: MapCell[]) {
  return React.useMemo(() => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const r of rings) for (const [x, y] of r) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    for (const c of cells) {
      minX = Math.min(minX, c.lon); maxX = Math.max(maxX, c.lon); minY = Math.min(minY, c.lat); maxY = Math.max(maxY, c.lat);
    }
    if (!isFinite(minX)) { minX = center.lon - 0.05; maxX = center.lon + 0.05; minY = center.lat - 0.05; maxY = center.lat + 0.05; }
    const k = Math.cos((((minY + maxY) / 2) * Math.PI) / 180);
    const padX = (maxX - minX) * 0.12, padY = (maxY - minY) * 0.12;
    minX -= padX; maxX += padX; minY -= padY; maxY += padY;
    const w = (maxX - minX) * k, h = maxY - minY;
    const span = Math.max(w, h);
    const cols = Math.max(8, Math.round((GRID * w) / span));
    const rows = Math.max(8, Math.round((GRID * h) / span));
    const toWorld = (lon: number, lat: number) => ({
      x: (((lon - minX) * k) / span) * SIZE - (cols * VOX) / 2,
      z: -(((lat - minY) / span) * SIZE - (rows * VOX) / 2),
    });
    const tiles: Tile[] = [];
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const lon = minX + ((i + 0.5) / cols) * (maxX - minX);
        const lat = minY + ((j + 0.5) / rows) * (maxY - minY);
        tiles.push({ x: (i + 0.5) * VOX - (cols * VOX) / 2, z: -((j + 0.5) * VOX - (rows * VOX) / 2), burn: pointInRings(rings, lon, lat) });
      }
    const placed = cells.map((c) => {
      const p = toWorld(c.lon, c.lat);
      // snap to the voxel grid so columns sit on tiles
      return { c, x: Math.round(p.x / VOX) * VOX, z: Math.round(p.z / VOX) * VOX };
    });
    return { tiles, placed, cols, rows };
  }, [rings, center, cells]);
}

export function BurnMap(props: BurnMapProps) {
  const ready = useStickerCanvasReady();
  const box = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef({ down: false, x: 0, moved: 0, d: 0 });
  const pointer = React.useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      ref={box}
      className="fixed inset-0 touch-none"
      style={{ cursor: "grab" }}
      onPointerDown={(e) => {
        drag.current.down = true;
        drag.current.x = e.clientX;
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY };
        if (!drag.current.down) return;
        drag.current.d += (e.clientX - drag.current.x) * 0.006;
        drag.current.x = e.clientX;
      }}
      onPointerUp={() => void (drag.current.down = false)}
      onPointerLeave={() => {
        drag.current.down = false;
        pointer.current = null;
      }}
    >
      {ready && (
        <View className="pointer-events-none absolute inset-0">
          <MapScene {...props} box={box} drag={drag} pointer={pointer} />
        </View>
      )}
    </div>
  );
}

function MapScene({
  rings,
  center,
  cells,
  phase,
  onHover,
  box,
  drag,
  pointer,
}: BurnMapProps & {
  box: React.RefObject<HTMLDivElement | null>;
  drag: React.RefObject<{ down: boolean; d: number }>;
  pointer: React.RefObject<{ x: number; y: number } | null>;
}) {
  const { tiles, placed } = useLayout(rings, center, cells);
  const tileMesh = React.useRef<THREE.InstancedMesh>(null);
  const colMesh = React.useRef<THREE.InstancedMesh>(null);
  const cam = React.useRef<THREE.PerspectiveCamera>(null);
  const angle = React.useRef(0.6);
  const grow = React.useRef(0);
  const hovered = React.useRef<string | null>(null);
  const o = React.useMemo(() => new THREE.Object3D(), []);
  const v = React.useMemo(() => new THREE.Vector3(), []);

  // columns: one voxel stack per priority cell; height = people at risk
  const stacks = React.useMemo(() => {
    const seen = new Map<string, number>();
    return placed.map(({ c, x, z }) => {
      const key = `${x.toFixed(2)},${z.toFixed(2)}`;
      const n = seen.get(key) || 0;
      seen.set(key, n + 1);
      const h = Math.max(2, Math.min(16, Math.round(c.people / 5)));
      return { c, x: x + n * VOX, z, h };
    });
  }, [placed]);
  const totalVox = stacks.reduce((s, k) => s + k.h, 0);

  React.useLayoutEffect(() => {
    const m = tileMesh.current;
    if (!m) return;
    tiles.forEach((t, i) => m.setColorAt(i, t.burn ? COLORS.burn : COLORS.ground));
    m.count = tiles.length;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [tiles]);

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const c = cam.current, el = box.current;
    if (!c || !el) return;
    if (!drag.current.down) angle.current += dt * 0.08;
    angle.current += drag.current.d;
    drag.current.d = 0;
    const R = SIZE * 1.05;
    c.position.set(Math.sin(angle.current) * R, SIZE * 0.78, Math.cos(angle.current) * R);
    c.lookAt(0, -0.6, 0);

    // tiles: a scan wave sweeps across while the agent works
    const m = tileMesh.current;
    if (m) {
      const scanX = phase === "scan" ? ((t * 2.2) % (SIZE * 1.4)) - SIZE * 0.7 : 99;
      tiles.forEach((tile, i) => {
        const near = Math.max(0, 1 - Math.abs(tile.x - scanX) / (VOX * 3));
        const hgt = (tile.burn ? 0.18 : 0.08) + near * 0.35;
        o.position.set(tile.x, hgt / 2, tile.z);
        o.scale.set(VOX * 0.9, hgt, VOX * 0.9);
        o.rotation.set(0, 0, 0);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
    }

    // columns rise once the plan is ready
    grow.current = THREE.MathUtils.damp(grow.current, phase === "done" ? 1 : 0, 2.5, dt);
    const cm = colMesh.current;
    if (cm) {
      let k = 0;
      for (const s of stacks) {
        const shown = Math.round(s.h * grow.current);
        for (let y = 0; y < s.h; y++) {
          const vis = y < shown;
          o.position.set(s.x, 0.18 + VOX * 0.5 + y * VOX, s.z);
          o.scale.setScalar(vis ? VOX * 0.92 : 0.0001);
          o.updateMatrix();
          cm.setMatrixAt(k, o.matrix);
          cm.setColorAt(k, COLORS[s.c.kind]);
          k++;
        }
      }
      cm.count = k;
      cm.instanceMatrix.needsUpdate = true;
      if (cm.instanceColor) cm.instanceColor.needsUpdate = true;
    }

    // hover a column: report its screen position
    const p = pointer.current;
    let best: { s: (typeof stacks)[number]; d: number; x: number; y: number } | null = null;
    if (p && phase === "done") {
      const rect = el.getBoundingClientRect();
      for (const s of stacks) {
        v.set(s.x, 0.18 + VOX * s.h * 0.6, s.z).project(c);
        const x = rect.left + ((v.x + 1) / 2) * rect.width;
        const y = rect.top + ((1 - v.y) / 2) * rect.height;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < 26 && (!best || d < best.d)) best = { s, d, x, y };
      }
    }
    const b = best as { s: (typeof stacks)[number]; d: number; x: number; y: number } | null;
    const id = b ? b.s.c.id + b.s.c.kind : null;
    if (id !== hovered.current) {
      hovered.current = id;
      onHover?.(b ? b.s.c : null, b ? b.x : 0, b ? b.y : 0);
      el.style.cursor = b ? "pointer" : "grab";
    }
  });

  return (
    <>
      <PerspectiveCamera ref={cam} makeDefault position={[0, 9, 12]} fov={35} near={0.1} far={200} />
      <hemisphereLight args={["#ffffff", "#8890a0", 1.4]} />
      <directionalLight position={[-6, 12, 6]} intensity={2.1} />
      <instancedMesh key={tiles.length} ref={tileMesh} args={[undefined, undefined, tiles.length]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshLambertMaterial />
      </instancedMesh>
      <instancedMesh key={"c" + totalVox} ref={colMesh} args={[undefined, undefined, Math.max(1, totalVox)]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshLambertMaterial />
      </instancedMesh>
    </>
  );
}
