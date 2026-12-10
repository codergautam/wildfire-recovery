"use client";
import * as React from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { View, PerspectiveCamera } from "@react-three/drei";
import { useStickerCanvasReady } from "@pixel3d/ui/three";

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
  /** camera distance when focused (1 = surface) */
  focusDistance?: number;
  selectedId?: string | null;
  onPick?: (f: GlobeFire) => void;
  onHover?: (f: GlobeFire | null, x: number, y: number) => void;
  /** screen positions of pickable fires, written every frame (for DOM labels) */
  labelRefs?: React.RefObject<Record<string, HTMLElement | null>>;
  hidden?: boolean;
  /** shift the globe's centre on screen (px, + = right) so it sits beside side panels */
  shift?: number;
}

const INK = {
  ocean: new THREE.Color("#10233b"),
  live: new THREE.Color("#ff8a3d"),
  pick: new THREE.Color("#ff3d8b"),
};
const D2R = Math.PI / 180;

export function latLonToVec(lat: number, lon: number, r = 1, out = new THREE.Vector3()) {
  const la = lat * D2R, lo = lon * D2R;
  return out.set(Math.cos(la) * Math.cos(lo) * r, Math.sin(la) * r, -Math.cos(la) * Math.sin(lo) * r);
}

function useEarthTextures() {
  const [tex, setTex] = React.useState<{ day: THREE.Texture; night: THREE.Texture; bump: THREE.Texture } | null>(null);
  React.useEffect(() => {
    const l = new THREE.TextureLoader();
    let alive = true;
    Promise.all(["/earth-blue-marble.jpg", "/earth-night.jpg", "/earth-topology.png"].map((u) => l.loadAsync(u))).then(([day, night, bump]) => {
      day.colorSpace = THREE.SRGBColorSpace;
      night.colorSpace = THREE.SRGBColorSpace;
      [day, night, bump].forEach((t) => (t.anisotropy = 8));
      if (alive) setTex({ day, night, bump });
    });
    return () => void (alive = false);
  }, []);
  return tex;
}

export function Globe(props: GlobeProps) {
  const ready = useStickerCanvasReady();
  const box = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef({ down: false, x: 0, y: 0, moved: 0, dLon: 0, dLat: 0 });
  const pointer = React.useRef<{ x: number; y: number } | null>(null);
  const clickAt = React.useRef<{ x: number; y: number } | null>(null);

  return (
    <div
      ref={box}
      className="fixed inset-0 touch-none"
      style={{ visibility: props.hidden ? "hidden" : undefined, cursor: "grab" }}
      onPointerDown={(e) => {
        drag.current.down = true;
        drag.current.x = e.clientX;
        drag.current.y = e.clientY;
        drag.current.moved = 0;
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY };
        const d = drag.current;
        if (!d.down) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.x = e.clientX;
        d.y = e.clientY;
        d.moved += Math.abs(dx) + Math.abs(dy);
        d.dLon -= dx * 0.25;
        d.dLat += dy * 0.25;
      }}
      onPointerUp={(e) => {
        if (drag.current.moved < 6) clickAt.current = { x: e.clientX, y: e.clientY };
        drag.current.down = false;
      }}
      onPointerLeave={() => {
        pointer.current = null;
        drag.current.down = false;
      }}
    >
      {ready && (
        <View className="pointer-events-none absolute inset-0">
          <GlobeScene {...props} box={box} drag={drag} pointer={pointer} clickAt={clickAt} />
        </View>
      )}
    </div>
  );
}

type Ref<T> = React.RefObject<T>;

function GlobeScene({
  fires,
  focus,
  focusDistance = 1.9,
  selectedId,
  onPick,
  onHover,
  labelRefs,
  box,
  drag,
  pointer,
  clickAt,
  shift = 0,
}: GlobeProps & {
  box: Ref<HTMLDivElement | null>;
  drag: Ref<{ down: boolean; dLon: number; dLat: number }>;
  pointer: Ref<{ x: number; y: number } | null>;
  clickAt: Ref<{ x: number; y: number } | null>;
}) {
  const tex = useEarthTextures();
  const globe = React.useRef<THREE.Group>(null);
  const cam = React.useRef<THREE.PerspectiveCamera>(null);
  const fireMesh = React.useRef<THREE.InstancedMesh>(null);
  const view = React.useRef({ lat: 37.3, lon: -119.6, dist: 1.6 });
  const hovered = React.useRef<string | null>(null);


  // fires: voxel spikes, height by size; pickable case fires are taller pink ones
  const fireData = React.useMemo(
    () =>
      fires.map((f) => ({
        f,
        pos: latLonToVec(f.lat, f.lon, 1),
        h: f.pickable ? 0.07 : 0.012 + 0.01 * Math.log10(Math.max(10, f.acres || 10)),
      })),
    [fires]
  );

  const tmp = React.useMemo(() => ({ o: new THREE.Object3D(), v: new THREE.Vector3(), w: new THREE.Vector3() }), []);

  useFrame((state, dt) => {
    const g = globe.current, c = cam.current, el = box.current;
    if (!g || !c || !el) return;
    const t = state.clock.elapsedTime;
    const v = view.current;
    const d = drag.current;

    // where the camera wants to be
    if (d.dLon || d.dLat) {
      v.lon += d.dLon * (focus ? 0.2 : 1);
      v.lat = THREE.MathUtils.clamp(v.lat + d.dLat * (focus ? 0.2 : 1), -70, 75);
      d.dLon = d.dLat = 0;
    }
    if (focus) {
      v.lat = THREE.MathUtils.damp(v.lat, focus.lat - 2, 2.2, dt);
      v.lon = THREE.MathUtils.damp(v.lon, focus.lon, 2.2, dt);
      v.dist = THREE.MathUtils.damp(v.dist, focusDistance, 2, dt);
    } else {
      v.dist = THREE.MathUtils.damp(v.dist, 1.6, 2, dt);
    }
    g.rotation.set(v.lat * D2R, (-90 - v.lon) * D2R, 0, "XYZ");
    c.position.set(0, 0, v.dist);
    c.lookAt(0, 0, 0);

    // fire spikes (pulse the selected one)
    const fm = fireMesh.current;
    if (fm) {
      fireData.forEach(({ f, pos, h }, i) => {
        const sel = f.id === selectedId || f.id === hovered.current;
        const s = sel ? 1.25 + 0.15 * Math.sin(t * 5) : 1;
        tmp.o.position.copy(pos);
        tmp.o.lookAt(0, 0, 0);
        // constant on-screen size: shrink markers as the camera closes in
        const k = THREE.MathUtils.clamp((v.dist - 1) / 1.2, 0.08, 1);
        const wsz = (f.pickable ? 0.9 : 0.6) * s * k;
        tmp.o.scale.set(wsz, wsz, h * s * k);
        tmp.o.translateZ((-h * s * k) / 2);
        tmp.o.updateMatrix();
        fm.setMatrixAt(i, tmp.o.matrix);
        fm.setColorAt(i, f.pickable ? INK.pick : INK.live);
      });
      fm.count = fireData.length;
      fm.instanceMatrix.needsUpdate = true;
      if (fm.instanceColor) fm.instanceColor.needsUpdate = true;
    }

    // screen positions: labels for pickable fires, hover + click picking for all
    const rect = el.getBoundingClientRect();
    const sx = Math.min(shift, rect.width * 0.3);
    if (!c.view || c.view.offsetX !== -sx || c.view.fullWidth !== rect.width || c.view.fullHeight !== rect.height) {
      c.setViewOffset(rect.width, rect.height, -sx, 0, rect.width, rect.height);
    }
    const camDir = tmp.w.copy(c.position).normalize();
    let best: { f: GlobeFire; d: number; x: number; y: number } | null = null;
    const p = pointer.current;
    const click = clickAt.current;
    clickAt.current = null;
    fireData.forEach(({ f, pos, h }) => {
      tmp.v.copy(pos).multiplyScalar(1 + h * THREE.MathUtils.clamp((v.dist - 1) / 1.2, 0.08, 1)).applyEuler(g.rotation);
      const facing = tmp.v.clone().normalize().dot(camDir) > 0.15;
      tmp.v.project(c);
      const x = rect.left + ((tmp.v.x + 1) / 2) * rect.width;
      const y = rect.top + ((1 - tmp.v.y) / 2) * rect.height;
      const label = labelRefs?.current?.[f.id];
      if (label) {
        label.style.transform = `translate(${x}px, ${y}px)`;
        label.style.opacity = facing ? "1" : "0";
        label.style.pointerEvents = facing ? "auto" : "none";
      }
      const q = click || p;
      if (facing && q) {
        const dd = Math.hypot(q.x - x, q.y - y);
        if (dd < (f.pickable ? 28 : 16) && (!best || dd < best.d)) best = { f, d: dd, x, y };
      }
    });
    const b = best as { f: GlobeFire; d: number; x: number; y: number } | null;
    if (click) {
      if (b) onPick?.(b.f);
    } else {
      const id = b ? b.f.id : null;
      if (id !== hovered.current) {
        hovered.current = id;
        onHover?.(b ? b.f : null, b ? b.x : 0, b ? b.y : 0);
        el.style.cursor = b ? "pointer" : "grab";
      }
    }
  });

  return (
    <>
      <PerspectiveCamera ref={cam} makeDefault position={[0, 0, 3.3]} fov={35} near={0.01} far={50} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[-2.5, 2, 4]} intensity={2.4} />
      <group ref={globe}>
        {/* thin atmosphere glow */}
        <mesh scale={1.025}>
          <sphereGeometry args={[1, 64, 48]} />
          <meshBasicMaterial color="#5fb4ff" transparent opacity={0.18} side={THREE.BackSide} />
        </mesh>
        <mesh>
          <sphereGeometry args={[1, 128, 96]} />
          {tex ? (
            <meshPhongMaterial map={tex.day} bumpMap={tex.bump} bumpScale={6} emissiveMap={tex.night} emissive="#ffcf80" emissiveIntensity={0.55} shininess={6} specular="#223344" />
          ) : (
            <meshLambertMaterial color={INK.ocean} />
          )}
        </mesh>
        <instancedMesh ref={fireMesh} args={[undefined, undefined, 512]} frustumCulled={false}>
          <boxGeometry args={[0.016, 0.016, 1]} />
          <meshBasicMaterial toneMapped={false} />
        </instancedMesh>
      </group>
    </>
  );
}
