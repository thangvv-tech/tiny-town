import { use, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AnimationMixer,
  BoxGeometry,
  BufferAttribute,
  ExtrudeGeometry,
  Shape,
  BufferGeometry,
  CanvasTexture,
  Group,
  Mesh,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  Vector2,
  Color,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  type Material,
  type SkinnedMesh,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assetUrl, instantiate, loadGLTF, type GLTF } from '@scene-kit/character-engine/three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetRegistry } from '@scene-kit/asset-core';
import type { Piece, SignSpec, SlabBox, WorldLayout } from '@scene-kit/world-engine';
import { Architecture, finishTexture, type ArchPalette } from './Architecture.tsx';
import type { PropColors } from './procProps.ts';

export interface RenderAtmos { night: number; rain: number; weather: string; hour: number }
type AtmosRef = { current: RenderAtmos };

/** Architectural palette (docs/art-direction.md): cut structure in slate, exterior plaster warm. */
const STRUCTURE = '#2b3742';
const PLASTER = '#d9c4a5';
const SIDEWALK = '#b8b0a2';

/**
 * Static batching: every piece of a group (one floor, or the exterior front/back) is instantiated
 * once, baked to world space and merged per material, so draw calls scale with material count
 * instead of piece count (main + shadow + AO passes each pay it). Cutaway still works per group.
 */
const batchCache = new WeakMap<WorldLayout, Map<string, Promise<Group>>>();
function batchFor(layout: WorldLayout, key: string, pieces: Piece[], registry: AssetRegistry): Promise<Group> {
  let m = batchCache.get(layout);
  if (!m) batchCache.set(layout, (m = new Map()));
  const cacheKey = JSON.stringify([key, pieces.map((piece) => piece.key)]);
  let p = m.get(cacheKey);
  if (!p) {
    p = Promise.all(pieces.map((x) => loadGLTF(assetUrl(registry.get(x.assetId).model!)))).then((gltfs) => mergeStatic(pieces, gltfs));
    m.set(cacheKey, p);
  }
  return p;
}

const KEEP = ['position', 'normal', 'uv'];
/** Float32, indexed, position/normal/uv only: quantized/interleaved glTF attributes can't be baked or merged as-is. */
function bakeable(src: BufferGeometry): BufferGeometry {
  const g = new BufferGeometry();
  for (const name of KEEP) {
    const a = src.getAttribute(name);
    if (!a) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
    g.setAttribute(name, new BufferAttribute(out, a.itemSize));
  }
  const count = g.getAttribute('position').count;
  g.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: count }, (_, i) => i));
  return g;
}

/** Visual identity of a material: packs ship one material object per file, but after palette
 *  normalisation most are identical (wood, carpet, metal...) and can share one draw call. */
function materialKey(m: Material): string {
  const s = m as MeshStandardMaterial;
  if (!s.isMeshStandardMaterial) return m.uuid;
  return [
    s.color.getHexString(),
    s.emissive.getHexString(),
    s.roughness.toFixed(2),
    s.metalness.toFixed(2),
    s.map?.uuid,
    s.normalMap?.uuid,
    s.transparent,
    s.opacity.toFixed(2),
    s.side,
    s.alphaTest,
  ].join('|');
}

function mergeStatic(pieces: Piece[], gltfs: GLTF[]): Group {
  const groups = new Map<string, { material: Material; geoms: BufferGeometry[] }>();
  const root = new Group();
  pieces.forEach((p, i) => {
    const obj = instantiate(gltfs[i]!, p.tint);
    obj.position.set(...p.position);
    obj.rotation.set(...p.rotation);
    obj.scale.set(...p.scale);
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      if (Array.isArray(mesh.material) || (mesh as SkinnedMesh).isSkinnedMesh) {
        // Rare: keep as its own object rather than guess at group splits.
        const c = mesh.clone();
        mesh.matrixWorld.decompose(c.position, c.quaternion, c.scale);
        root.add(c);
        return;
      }
      const g = bakeable(mesh.geometry).applyMatrix4(mesh.matrixWorld);
      const key = `${materialKey(mesh.material)}|${KEEP.filter((n) => g.getAttribute(n)).join(',')}`;
      const slot = groups.get(key) ?? { material: mesh.material, geoms: [] };
      slot.geoms.push(g);
      groups.set(key, slot);
    });
  });
  for (const { material, geoms } of groups.values()) {
    const merged = mergeGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new Mesh(merged, material);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
  return root;
}

function StaticBatch({ layout, batchKey, pieces, registry }: { layout: WorldLayout; batchKey: string; pieces: Piece[]; registry: AssetRegistry }) {
  const obj = use(batchFor(layout, batchKey, pieces, registry));
  return <primitive object={obj} />;
}

const texCache = new Map<string, Texture>();
function texture(url: string, srgb: boolean): Texture {
  let t = texCache.get(url);
  if (!t) {
    t = new TextureLoader().load(url);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = 4;
    if (srgb) t.colorSpace = SRGBColorSpace;
    texCache.set(url, t);
  }
  return t;
}

/** Slab = box; top face uses the room's Poly Haven PBR floor set, cut faces use the structure material. */
type Finish = { pattern: string; tile: number; colors: string[] };
function Slab({ slab, registry, sideMat, finish }: { slab: SlabBox; registry: AssetRegistry; sideMat: MeshStandardMaterial; finish?: Finish }) {
  const [sx, sy, sz] = [slab.max[0] - slab.min[0], slab.max[1] - slab.min[1], slab.max[2] - slab.min[2]];
  const top = useMemo(() => {
    if ((!slab.material || !registry.has(slab.material)) && finish) {
      const t = finishTexture(finish.pattern, finish.colors).clone();
      t.repeat.set(sx / finish.tile, sz / finish.tile);
      t.needsUpdate = true;
      return new MeshStandardMaterial({ map: t, roughness: 0.75 });
    }
    if (!slab.material || !registry.has(slab.material)) return sideMat;
    const files = registry.get(slab.material).files;
    const pick = (k: string) => files.find((f) => f.includes(`_${k}_`));
    const tex = (k: string, srgb: boolean) => {
      const f = pick(k);
      if (!f) return null;
      const t = texture(assetUrl(f), srgb).clone();
      t.repeat.set(sx / 2, sz / 2); // 2 m per texture tile
      t.needsUpdate = true;
      return t;
    };
    return new MeshStandardMaterial({ map: tex('diff', true), normalMap: tex('nor_gl', false), roughnessMap: tex('rough', false), roughness: 1 });
  }, [slab.material, registry, sx, sz, sideMat, finish]);
  const geo = useMemo(() => {
    if (slab.polygon) {
      const cx = (slab.min[0] + slab.max[0]) / 2, cz = (slab.min[2] + slab.max[2]) / 2;
      const shape = new Shape(slab.polygon.map(([x, z]) => new Vector2(x - cx, z - cz)) as never);
      for (const hole of slab.holes ?? []) shape.holes.push(new Shape(hole.map(([x, z]) => new Vector2(x - cx, z - cz)) as never));
      const g = new ExtrudeGeometry(shape, { depth: sy, bevelEnabled: false });
      g.rotateX(Math.PI / 2);
      g.translate(0, sy / 2, 0);
      g.clearGroups();
      g.addGroup(0, g.index?.count ?? g.attributes.position!.count, 0); // ExtrudeGeometry is non-indexed
      return g;
    }
    // BoxGeometry has 6 face groups (6 draw calls); reorder to [5 side faces][top] = 2 groups.
    const g = new BoxGeometry(sx, sy, sz);
    const idx = Array.from(g.index!.array);
    const top = g.groups[2]!; // +Y
    const rest = idx.filter((_, i) => i < top.start || i >= top.start + top.count);
    g.setIndex([...rest, ...idx.slice(top.start, top.start + top.count)]);
    g.clearGroups();
    g.addGroup(0, rest.length, 0);
    g.addGroup(rest.length, top.count, 1);
    return g;
  }, [sx, sy, sz]);
  return (
    <mesh
      geometry={geo}
      material={[sideMat, top]}
      position={[(slab.min[0] + slab.max[0]) / 2, (slab.min[1] + slab.max[1]) / 2, (slab.min[2] + slab.max[2]) / 2]}
      receiveShadow
      castShadow
    />
  );
}

/** Canvas sign: text auto-fitted, Be Vietnam Pro once loaded; emissive rises at night (bloom picks it up). */
function Sign({ sign, atmos }: { sign: SignSpec; atmos: AtmosRef }) {
  const mat = useRef<MeshStandardMaterial>(null);
  const h = sign.width * 0.42;
  const map = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = Math.round(512 * 0.42);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 4;
    const draw = () => {
      const g = c.getContext('2d')!;
      g.fillStyle = '#121d29';
      g.fillRect(0, 0, c.width, c.height);
      g.strokeStyle = sign.color;
      g.globalAlpha = 0.7;
      g.lineWidth = 6;
      g.strokeRect(10, 10, c.width - 20, c.height - 20);
      g.globalAlpha = 1;
      let size = c.height * 0.62;
      const font = (px: number) => `800 ${px}px "Be Vietnam Pro", "Manrope", system-ui, sans-serif`;
      g.font = font(size);
      size *= Math.min(1, (c.width * 0.8) / g.measureText(sign.text).width);
      g.font = font(size);
      g.fillStyle = sign.color;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(sign.text, c.width / 2, c.height / 2 + size * 0.06);
      t.needsUpdate = true;
    };
    draw();
    document.fonts?.load('800 64px "Be Vietnam Pro"').then(draw, () => {});
    return t;
  }, [sign]);
  useFrame(({ clock }) => {
    if (!mat.current) return;
    const t = clock.elapsedTime;
    const flick = sign.flicker && Math.sin(t * 23) * Math.sin(t * 7.3) > 0.82 ? 0.15 : 1;
    mat.current.emissiveIntensity = (0.55 + atmos.current.night * 1.6) * flick;
  });
  return (
    <group position={sign.position}>
      <mesh position={[0, 0, -0.03]} castShadow>
        <boxGeometry args={[sign.width + 0.06, h + 0.06, 0.05]} />
        <meshStandardMaterial color="#1a222b" roughness={0.6} />
      </mesh>
      <mesh>
        <planeGeometry args={[sign.width, h]} />
        <meshStandardMaterial ref={mat} map={map} emissive={new Color('#ffffff')} emissiveMap={map} roughness={0.4} />
      </mesh>
    </group>
  );
}

export function exteriorRenderGroups(layout: WorldLayout, registry: AssetRegistry) {
  const front: Piece[] = [], back: Piece[] = [];
  const animated: { piece: Piece; animation?: string }[] = [];
  for (const [index, obj] of layout.config.exterior.objects.entries()) {
    const piece = layout.pieces.find((p) => p.key === `ext:${obj.id ?? index}`);
    if (!piece || piece.assetId.startsWith('proc:') || !registry.has(piece.assetId)) continue;
    const entry = registry.get(piece.assetId);
    if (entry.animations.length || entry.skeleton) animated.push({ piece, animation: obj.animation });
    else (piece.position[2] >= 0 ? front : back).push(piece);
  }
  return { front, back, animated };
}

function ExteriorObject({ piece, animation, registry }: { piece: Piece; animation?: string; registry: AssetRegistry }) {
  const entry = registry.get(piece.assetId);
  const gltf = use(useMemo(() => loadGLTF(assetUrl(entry.model!)), [entry.model]));
  const { model, mixer } = useMemo(() => {
    const model = cloneSkinned(gltf.scene);
    const mixer = new AnimationMixer(model);
    const clip = gltf.animations.find((clip) => clip.name === animation) ?? gltf.animations.find((clip) => entry.animations.find((item) => item.name === clip.name)?.canonical === 'idle') ?? gltf.animations[0];
    if (clip) mixer.clipAction(clip).play();
    return { model, mixer };
  }, [gltf, animation]);
  useEffect(() => () => { mixer.stopAllAction(); mixer.uncacheRoot(model); }, [mixer, model]);
  useFrame((_, dt) => mixer.update(dt));
  return <group position={piece.position} rotation={piece.rotation} scale={piece.scale}><primitive object={model} /></group>;
}

function StreetLight({ l, atmos }: { l: { position: [number, number, number]; color: string; intensity: number; distance: number }; atmos: AtmosRef }) {
  const lastOn = useRef(-1);
  const bulb = useRef<MeshStandardMaterial>(null);
  useFrame(() => {
    const on = Math.max(0, (atmos.current.night - 0.4) / 0.6);
    if (on === lastOn.current) return;
    lastOn.current = on;
    if (bulb.current) bulb.current.emissiveIntensity = 0.2 + on * 3;
  });
  return (
    <group position={l.position}>
      <mesh>
        <sphereGeometry args={[0.13, 12, 8]} />
        <meshStandardMaterial ref={bulb} color="#fff2d8" emissive={l.color} />
      </mesh>
    </group>
  );
}

/**
 * Cross-section structure derived from the layout (no hardcoded positions): front columns at every
 * room boundary, thick exterior side walls (plaster outside, slate cut face), sidewalk + curb.
 */
function Structure({ layout, structureMat, wetMats }: { layout: WorldLayout; structureMat: MeshStandardMaterial; wetMats: MeshStandardMaterial[] }) {
  const plaster = useMemo(() => new MeshStandardMaterial({ color: PLASTER, roughness: 0.92 }), []);
  const parts = useMemo(() => {
    const boxes: { key: string; pos: [number, number, number]; size: [number, number, number]; floorId: string | null; side?: boolean }[] = [];
    const zFront = layout.bounds.max[2];
    // Procedural construction has real walls/railings; the legacy cross-section shell is only for module worlds.
    for (const f of layout.architecture ? [] : layout.floors) {
      const rooms = layout.rooms.filter((r) => r.floorId === f.id);
      if (!rooms.length) continue;
      const x0 = Math.min(...rooms.map((r) => r.min[0]));
      const x1 = Math.max(...rooms.map((r) => r.max[0]));
      const zBack = Math.min(...rooms.map((r) => r.min[2]));
      const y0 = f.elevation;
      const hh = f.kind === 'rooftop' ? 0.55 : f.height - 0.3; // rooftop: parapet stubs only
      for (const x of new Set(rooms.flatMap((r) => [r.min[0], r.max[0]]))) {
        const outer = Math.abs(x - x0) < 1e-3 || Math.abs(x - x1) < 1e-3;
        if (outer) continue;
        if (f.kind !== 'rooftop') boxes.push({ key: `${f.id}:col@${x}`, pos: [x, y0 + hh / 2, zFront - 0.12], size: [0.2, hh, 0.3], floorId: f.id });
      }
      for (const [x, s] of [
        [x0 - 0.17, -1],
        [x1 + 0.17, 1],
      ] as const)
        boxes.push({
          key: `${f.id}:side${s}`,
          pos: [x, y0 - 0.15 + (hh + 0.3) / 2, (zBack + zFront) / 2 + 0.02],
          size: [0.34, hh + 0.3, zFront - zBack + 0.04],
          floorId: f.id,
          side: true,
        });
    }
    return boxes;
  }, [layout]);
  const b = layout.bounds;
  // One merged mesh per (floor, material): side walls get a plaster shell + a slate cut strip in front.
  const merged = useMemo(() => {
    const byFloor = new Map<string, { slate: BufferGeometry[]; plaster: BufferGeometry[] }>();
    for (const p of parts) {
      const f = byFloor.get(p.floorId!) ?? { slate: [], plaster: [] };
      byFloor.set(p.floorId!, f);
      const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => new BoxGeometry(sx, sy, sz).translate(x, y, z);
      if (!p.side) f.slate.push(box(...p.size, ...p.pos));
      else {
        f.plaster.push(box(p.size[0], p.size[1], p.size[2] - 0.06, p.pos[0], p.pos[1], p.pos[2] - 0.03));
        f.slate.push(box(p.size[0], p.size[1], 0.06, p.pos[0], p.pos[1], p.pos[2] + p.size[2] / 2 - 0.03));
      }
    }
    return [...byFloor].flatMap(([floorId, f]) =>
      (
        [
          [f.slate, structureMat],
          [f.plaster, plaster],
        ] as const
      )
        .filter(([gs]) => gs.length)
        .map(([gs, mat]) => ({ key: `${floorId}:${mat.uuid}`, floorId, geometry: mergeGeometries(gs)!, mat })),
    );
  }, [parts, plaster, structureMat]);
  const road = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#3a3f45';
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#d8d2c2';
    g.fillRect(0, 30, 140, 4); // dashed centre line
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    t.wrapS = RepeatWrapping;
    t.repeat.set(40, 1);
    return new MeshStandardMaterial({ map: t, roughness: 0.9 });
  }, []);
  // Rooftop railings (posts + two rails), one instanced draw call.
  const rail = useMemo(() => {
    const roofs = layout.architecture ? [] : layout.floors.filter((f) => f.kind === 'rooftop');
    const boxes: [number, number, number, number, number, number][] = []; // x, y, z, sx, sy, sz
    for (const f of roofs) {
      const rs = layout.rooms.filter((r) => r.floorId === f.id && r.type === 'rooftop');
      for (const r of rs) {
        const z = r.max[2] - 0.08;
        for (let x = r.min[0] + 0.1; x <= r.max[0] - 0.05; x += 0.9) boxes.push([x, f.elevation + 0.48, z, 0.05, 0.96, 0.05]);
        for (const y of [0.95, 0.5]) boxes.push([(r.min[0] + r.max[0]) / 2, f.elevation + y, z, r.max[0] - r.min[0], 0.05, 0.05]);
      }
    }
    const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: '#22303b', roughness: 0.5, metalness: 0.3 }), boxes.length);
    const m = new Matrix4();
    boxes.forEach(([x, y, z, sx, sy, sz], i) => mesh.setMatrixAt(i, m.compose(new Vector3(x, y, z), new Quaternion(), new Vector3(sx, sy, sz))));
    mesh.castShadow = true;
    return mesh;
  }, [layout]);
  const st = layout.config.exterior.street;
  const courtyard = useMemo(() => {
    if (!st.courtyard) return null;
    const t = finishTexture('tile', ['#b9b2a3', '#aaa395']).clone();
    t.repeat.set((b.max[0] - b.min[0] + 16) / 0.6, st.courtyard / 0.6);
    t.needsUpdate = true;
    return new MeshStandardMaterial({ map: t, roughness: 0.95 });
  }, [st.courtyard, b]);
  const cx = (b.min[0] + b.max[0]) / 2;
  const z0 = b.max[2] + st.courtyard;
  return (
    <>
      {merged.map((m) => (
        <mesh key={m.key} name={`structure:${m.floorId}`} geometry={m.geometry} material={m.mat} castShadow receiveShadow />
      ))}
      <primitive object={rail} />
      {courtyard && (
        // Paved courtyard between the building and the street (motorbike parking, stalls).
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, -0.005, b.max[2] + st.courtyard / 2]} material={courtyard} receiveShadow>
          <planeGeometry args={[b.max[0] - b.min[0] + 16, st.courtyard]} />
        </mesh>
      )}
      {/* Sidewalk + curb, then the street. */}
      <mesh position={[cx, -0.15, z0 + st.sidewalk / 2]} material={wetMats[1]} receiveShadow>
        <boxGeometry args={[b.max[0] - b.min[0] + 60, 0.3, st.sidewalk]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, -0.29, z0 + st.sidewalk + st.road / 2]} material={road} receiveShadow>
        <planeGeometry args={[b.max[0] - b.min[0] + 60, st.road]} />
      </mesh>
      <mesh position={[cx, -0.15, z0 + st.sidewalk + st.road + 1.6]} material={wetMats[1]} receiveShadow>
        <boxGeometry args={[b.max[0] - b.min[0] + 60, 0.3, 3.2]} />
      </mesh>
    </>
  );
}

/** World height above which geometry/agents are hidden by the cutaway (Infinity = no cut). */
export function cutHeight(
  layout: WorldLayout,
  ui: { cameraMode: string; focusFloor: string | null; focusRoom: string | null; focusApartment?: string | null },
): number {
  const floorId =
    ui.cameraMode === 'floor'
      ? ui.focusFloor
      : ui.cameraMode === 'room'
        ? (layout.rooms.find((r) => r.id === ui.focusRoom)?.floorId ?? null)
        : ui.cameraMode === 'apartment'
          ? (layout.config.apartments.find((a) => a.id === ui.focusApartment)?.floorId ?? null)
          : null;
  const f = layout.floors.find((x) => x.id === floorId);
  return f ? f.elevation + f.height - 0.05 : Infinity;
}

export interface RenderVisibility {
  cameraMode: string;
  focusFloor: string | null;
  focusRoom: string | null;
  focusApartment: string | null;
  isolate: boolean;
  lowWalls: boolean;
  exterior: boolean;
}
export interface RenderArt { architecture: unknown; floors: unknown; props: unknown }
export interface WorldRendererOptions {
  animatedPiece?: (piece: Piece) => boolean;
}

export function Building({
  layout,
  registry,
  atmos,
  art,
  visibility,
  levels,
  doorOpenness,
  options = {},
}: {
  layout: WorldLayout;
  registry: AssetRegistry;
  atmos: AtmosRef;
  art: RenderArt;
  visibility: RenderVisibility;
  levels?: Texture;
  doorOpenness?: (id: string) => number;
  options?: WorldRendererOptions;
}) {
  const { cameraMode, focusFloor, focusRoom, focusApartment, isolate, lowWalls } = visibility;
  const arch = art.architecture as unknown as ArchPalette;
  const finishes = art.floors as unknown as Record<string, Finish>;
  const roomFinish = useMemo(() => new Map(layout.config.floors.flatMap((f) => f.rooms.map((r) => [r.id, r.floorFinish ?? r.type] as const))), [layout]);
  // Cut slab edges: light concrete for procedural buildings (no heavy dark outlines); slate for the legacy shell.
  const structureMat = useMemo(() => new MeshStandardMaterial({ color: layout.architecture ? arch.slabEdge : STRUCTURE, roughness: 0.85 }), [layout, arch]);
  const ground = layout.config.exterior.ground;
  const exterior = useMemo(() => exteriorRenderGroups(layout, registry), [layout, registry]);
  const wetMats = useMemo(
    () => [new MeshStandardMaterial({ color: ground?.color ?? '#6f7a62', roughness: 1 }), new MeshStandardMaterial({ color: SIDEWALK, roughness: 0.95 })],
    [ground],
  );
  const dry = useMemo(() => wetMats.map((m) => m.color.clone()), [wetMats]);
  const floorIdx = (id: string | null) => layout.floors.findIndex((f) => f.id === id);
  const roomFloor = focusRoom ? (layout.rooms.find((r) => r.id === focusRoom)?.floorId ?? null) : null;
  // Auto director never hides floors (shots change too often for cutaway pops).
  const aptFloor = focusApartment ? (layout.config.apartments.find((a) => a.id === focusApartment)?.floorId ?? null) : null;
  const isolatedRooms = useMemo(
    () => (isolate && focusApartment ? new Set(layout.config.floors.flatMap((floor) => floor.rooms.filter((room) => room.apartment === focusApartment).map((room) => room.id))) : null),
    [isolate, focusApartment, layout.config.floors],
  );
  const renderLayout = useMemo(() => {
    if (!isolatedRooms || !layout.architecture) return layout;
    const hasRoom = (id: string | null) => !!id && isolatedRooms.has(id);
    return {
      ...layout,
      config: {
        ...layout.config,
        exterior: { ...layout.config.exterior, neighbors: [] },
      },
      rooms: layout.rooms.filter((r) => isolatedRooms.has(r.id)),
      pieces: layout.pieces.filter((p) => p.roomId && isolatedRooms.has(p.roomId)),
      slabs: layout.slabs.filter((s) => isolatedRooms.has(s.roomId)),
      signs: [],
      architecture: {
        ...layout.architecture,
        walls: layout.architecture.walls
          .filter((w) => hasRoom(w.rooms[0]) || hasRoom(w.rooms[1]))
          .map((w) => (lowWalls && !w.exterior ? { ...w, cut: true } : w)),
        flights: [],
        landings: [],
      },
    };
  }, [layout, isolatedRooms, lowWalls]);
  const cutAt =
    cameraMode === 'floor' ? floorIdx(focusFloor) : cameraMode === 'room' ? floorIdx(roomFloor) : cameraMode === 'apartment' ? floorIdx(aptFloor) : -1;
  const root = useRef<Group>(null);

  // Rain: darker, glossier ground (restrained reflections from the HDRI).
  const lastRain = useRef(-1);
  useFrame(() => {
    const r = atmos.current.rain;
    if (r === lastRain.current) return;
    lastRain.current = r;
    wetMats.forEach((m, i) => {
      m.roughness = (i ? 0.95 : 1) - r * 0.6;
      m.color.copy(dry[i]!).multiplyScalar(1 - r * 0.35);
    });
  });

  // Structure meshes share the floor cutaway.
  useEffect(() => {
    root.current?.traverse((o) => {
      const id = o.name.startsWith('structure:') ? o.name.slice(10) : null;
      if (id) (o as Mesh).visible = cutAt < 0 || floorIdx(id) <= cutAt;
    });
  });

  return (
    <group ref={root}>
      {layout.floors.map((f, i) => (
        // Cutaway: floors above the focused floor are hidden; in isolate mode, only the apartment's floor is shown.
        <group key={f.id} visible={isolate ? f.id === aptFloor : cutAt < 0 || i <= cutAt} name={`floor:${f.id}`}>
          <StaticBatch
            layout={layout}
            batchKey={f.id}
            pieces={layout.pieces.filter((p) => p.floorId === f.id && !p.assetId.startsWith('proc:') && !options.animatedPiece?.(p) && (!isolatedRooms || (p.roomId && isolatedRooms.has(p.roomId))))}
            registry={registry}
          />
          {layout.slabs
            .filter((s) => s.floorId === f.id && (!isolatedRooms || isolatedRooms.has(s.roomId)))
            .map((s) => (
              <Slab
                key={s.key}
                slab={s}
                registry={registry}
                sideMat={structureMat}
                finish={layout.architecture && !s.key.endsWith(':cap') ? (finishes[roomFinish.get(s.roomId) ?? ''] ?? finishes.default) : undefined}
              />
            ))}
          {layout.signs
            .filter((s) => s.floorId === f.id)
            .map((s) => (
              <Sign key={s.key} sign={s} atmos={atmos} />
            ))}
        </group>
      ))}
      {!isolate && <Structure layout={layout} structureMat={structureMat} wetMats={wetMats} />}
      {layout.architecture && (
        <ArchFloors
          layout={renderLayout}
          atmos={atmos}
          arch={arch}
          props={art.props as unknown as PropColors}
          cutAt={cutAt}
          onlyFloor={isolate ? aptFloor : null}
          levels={levels}
          doorOpenness={doorOpenness}
          exterior={visibility.exterior}
        />
      )}
      {/* Exterior; backdrop behind the building (z < 0) is hidden while cut away so it doesn't read as upper floors. */}
      {!isolate && (
        <StaticBatch
          layout={layout}
          batchKey="exterior:front"
          pieces={exterior.front}
          registry={registry}
        />
      )}
      <group visible={!isolate && cutAt < 0}>
        <StaticBatch
          layout={layout}
          batchKey="exterior:back"
          pieces={exterior.back}
          registry={registry}
        />
      </group>
      {layout.config.exterior.lights.map((l, i) => (
        <StreetLight key={i} l={l} atmos={atmos} />
      ))}
      {!isolate && exterior.animated.map(({ piece, animation }) => (
        <group key={piece.key} visible={piece.position[2] >= 0 || cutAt < 0}>
          <ExteriorObject piece={piece} animation={animation} registry={registry} />
        </group>
      ))}
      {!isolate && ground && (
        // Ground starts just behind the skyline: with an elevated ortho camera, ground far behind the building would fill the sky.
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[(layout.bounds.min[0] + layout.bounds.max[0]) / 2, -0.31, layout.bounds.min[2] - 20 + ground.size[1] / 2]}
          material={wetMats[0]}
          receiveShadow
        >
          <planeGeometry args={ground.size} />
        </mesh>
      )}
    </group>
  );
}

/** Architecture meshes follow the same floor cutaway as the rest of the floor. */
function ArchFloors({
  layout,
  atmos,
  arch,
  props,
  cutAt,
  onlyFloor,
  levels,
  doorOpenness,
  exterior,
}: {
  layout: WorldLayout;
  atmos: AtmosRef;
  arch: ArchPalette;
  props: PropColors;
  cutAt: number;
  onlyFloor?: string | null;
  levels?: Texture;
  doorOpenness?: (id: string) => number;
  exterior: boolean;
}) {
  const above = cutAt >= 0 ? layout.floors[cutAt + 1] : undefined;
  const ref = useRef<Group>(null);
  useEffect(() => {
    ref.current?.traverse((o) => {
      if (!o.name.startsWith('arch-floor:')) return;
      const fid = o.name.slice(11);
      o.visible = onlyFloor ? fid === onlyFloor : cutAt < 0 || layout.floors.findIndex((f) => f.id === fid) <= cutAt;
    });
  });
  return (
    <group ref={ref}>
      <Architecture
        layout={layout}
        atmos={atmos}
        palette={arch}
        propColors={props}
        levels={levels}
        doorOpenness={doorOpenness}
        cutElevation={above ? above.elevation : Infinity}
        presentation={{ exterior }}
      />
    </group>
  );
}
