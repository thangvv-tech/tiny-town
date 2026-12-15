import { Suspense, use, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Grid, OrbitControls } from '@react-three/drei';
import { AnimationMixer, Box3, Box3Helper, Color, SkeletonHelper, type AnimationClip, type Material, type Mesh, type Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { assetUrl, loadGLTF } from '@scene-kit/character-engine/three';

export type Lighting = 'studio' | 'day' | 'night';
export interface ViewOptions {
  grid: boolean;
  bounds: boolean;
  wireframe: boolean;
  skeleton: boolean;
  lighting: Lighting;
}

const HDRI: Record<Lighting, string> = {
  studio: 'environment.polyhaven.studio-small-09',
  day: 'environment.polyhaven.kloofendal-48d-partly-cloudy-puresky',
  night: 'environment.polyhaven.moonless-golf',
};

export function Stage({ registry, opts, children, height = 2 }: { registry: AssetRegistry; opts: ViewOptions; children: ReactNode; height?: number }) {
  const env = registry.has(HDRI[opts.lighting]) ? assetUrl(registry.get(HDRI[opts.lighting]).files[0]!) : null;
  return (
    <Canvas shadows camera={{ position: [height * 1.4, height * 1.1, height * 2], fov: 35 }} gl={{ preserveDrawingBuffer: true }}>
      <color attach="background" args={[opts.lighting === 'night' ? '#12151f' : opts.lighting === 'day' ? '#cfe4f2' : '#2a2d35']} />
      <hemisphereLight args={['#ffffff', '#555566', opts.lighting === 'night' ? 0.3 : 1]} />
      <directionalLight
        position={[3, 5, 4]}
        intensity={opts.lighting === 'night' ? 0.4 : 1.8}
        color={opts.lighting === 'night' ? '#8fa6ff' : '#ffffff'}
        castShadow
      />
      {env && <Environment files={env} environmentIntensity={opts.lighting === 'night' ? 0.4 : 0.8} />}
      {opts.grid && <Grid infiniteGrid cellSize={0.25} sectionSize={1} fadeDistance={30} cellColor="#556" sectionColor="#88a" />}
      <Suspense fallback={null}>{children}</Suspense>
      <OrbitControls makeDefault target={[0, height / 2, 0]} />
    </Canvas>
  );
}

export interface ModelInfo {
  materials: { name: string; type: string; color: string | null; maps: string[] }[];
  joints: string[];
  clips: AnimationClip[];
}

/** Loads a processed GLB, applies view options, plays the selected clip. */
export function Model({
  url,
  opts,
  clip,
  playing,
  speed,
  onInfo,
}: {
  url: string;
  opts: ViewOptions;
  clip: string | null;
  playing: boolean;
  speed: number;
  onInfo: (i: ModelInfo) => void;
}) {
  const gltf = use(loadGLTF(url));
  const obj = useMemo(() => cloneSkinned(gltf.scene), [gltf]);
  const mixer = useMemo(() => new AnimationMixer(obj), [obj]);
  const [helpers, setHelpers] = useState<Object3D[]>([]);

  useEffect(() => {
    const mats = new Map<string, Material>();
    const joints: string[] = [];
    obj.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mats.set(mat.uuid, mat);
      }
      if ((o as { isBone?: boolean }).isBone) joints.push(o.name);
    });
    onInfo({
      materials: [...mats.values()].map((m) => {
        const r = m as Material & Record<string, unknown>;
        return {
          name: m.name || '(unnamed)',
          type: m.type,
          color: r.color instanceof Color ? `#${r.color.getHexString()}` : null,
          maps: ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'].filter((k) => r[k]),
        };
      }),
      joints,
      clips: gltf.animations,
    });
  }, [obj, gltf, onInfo]);

  useEffect(() => {
    obj.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh)
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) (mat as Material & { wireframe: boolean }).wireframe = opts.wireframe;
    });
  }, [obj, opts.wireframe]);

  useEffect(() => {
    const h: Object3D[] = [];
    if (opts.bounds) h.push(new Box3Helper(new Box3().setFromObject(obj), new Color('#ffcc00')));
    if (opts.skeleton) h.push(new SkeletonHelper(obj));
    setHelpers(h);
    return () => h.forEach((x) => (x as unknown as { dispose?: () => void }).dispose?.());
  }, [obj, opts.bounds, opts.skeleton]);

  useEffect(() => {
    mixer.stopAllAction();
    const c = gltf.animations.find((a) => a.name === clip);
    if (c) mixer.clipAction(c).reset().play();
    return () => void mixer.stopAllAction();
  }, [mixer, gltf, clip]);

  useEffect(() => () => mixer.uncacheRoot(obj), [mixer, obj]);
  useFrame((_, dt) => {
    if (playing) mixer.update(dt * speed);
  });

  return (
    <>
      <primitive object={obj} />
      {helpers.map((h) => (
        <primitive key={h.uuid} object={h} />
      ))}
    </>
  );
}
