import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Box3, CanvasTexture, MeshBasicMaterial, type Group, type Mesh } from 'three';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { generateAppearance, type AppearanceConfig, type CanonicalAnimation } from '@scene-kit/character-engine';
import { buildCharacter, type CharacterInstance } from '@scene-kit/character-engine/three';
import type { Simulation } from '@scene-kit/simulation-engine';
import { useUi } from '../store.ts';
import { cutHeight } from './Building.tsx';
import { cameraState } from './CameraRig.tsx';

export const agentObjects = new Map<string, Group>(); // used by the follow camera

function dampAngle(a: number, b: number, k: number) {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * k;
}

/** Soft contact shadow + selection ring (shared textures): anchors residents where no sun shadow reaches. */
const blob = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(10,14,20,0.55)');
  grad.addColorStop(0.6, 'rgba(10,14,20,0.25)');
  grad.addColorStop(1, 'rgba(10,14,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, depthWrite: false });
})();
const ringMat = new MeshBasicMaterial({ color: '#f4c477', transparent: true, opacity: 0.9, depthWrite: false });
/** Name tags appear when the camera is close enough for them to be readable (visible height in m). */
const TAG_MAX_VIEW_HEIGHT = 14;

function Resident({ id, sim, registry, appearanceConfig }: { id: string; sim: Simulation; registry: AssetRegistry; appearanceConfig: AppearanceConfig }) {
  const group = useRef<Group>(null);
  const pose = useRef<Group>(null);
  const [inst, setInst] = useState<CharacterInstance | null>(null);
  const [label, setLabel] = useState<{ name: string; bubble: string | null }>({ name: '', bubble: null });
  const lieOffset = useRef(0.35);
  const tagRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<Mesh>(null);
  const ringRef = useRef<Mesh>(null);
  const presentation = useUi((s) => s.presentation);
  const selected = useUi((s) => s.followAgent === id);

  useEffect(() => {
    const a = sim.agents.find((x) => x.id === id);
    if (!a) return;
    let alive = true;
    let built: CharacterInstance | null = null;
    const appearance = { ...generateAppearance(a.seed, registry, a.role, appearanceConfig), ...a.appearance };
    buildCharacter(appearance, registry, appearanceConfig).then((c) => {
      if (!alive) return c.dispose();
      built = c;
      lieOffset.current = -new Box3().setFromObject(c.object).min.z;
      setInst(c);
    });
    if (group.current) group.current.position.set(...a.position);
    return () => {
      alive = false;
      built?.dispose();
    };
  }, [id, sim, registry, appearanceConfig]);

  useEffect(() => {
    const g = group.current;
    if (g) agentObjects.set(id, g);
    return () => void agentObjects.delete(id);
  }, [id]);

  useFrame((_, dt) => {
    const a = sim.agents.find((x) => x.id === id);
    const g = group.current;
    if (!a || !g || !inst) return;
    g.visible = a.state !== 'AWAY' && a.position[1] < cutHeight(sim.layout, useUi.getState());
    if (tagRef.current) tagRef.current.style.display = g.visible ? '' : 'none'; // Html ignores parent visibility
    const ui = useUi.getState();
    const focused = (ui.cameraMode === 'follow' && ui.followAgent === id) || (ui.eventShot?.agent === id && ui.eventShot.until > performance.now());
    if (nameRef.current)
      nameRef.current.style.display = !presentation || focused || a.role === 'visitor' || cameraState.height < TAG_MAX_VIEW_HEIGHT ? '' : 'none';
    if (ringRef.current) ringRef.current.visible = focused;
    const k = 1 - Math.exp(-dt * 12);
    g.position.x += (a.position[0] - g.position.x) * k;
    g.position.y += (a.position[1] - g.position.y) * k;
    g.position.z += (a.position[2] - g.position.z) * k;
    g.rotation.y = dampAngle(g.rotation.y, a.yaw, 1 - Math.exp(-dt * 10));

    const wanted = sim.animationFor(a) as CanonicalAnimation;
    const lying = wanted === 'sleep' && inst.controller.bindings.sleep.quality === 'missing';
    // No lying clip in the primary rig: procedural lie-down pose (documented in docs/characters.md).
    if (pose.current) {
      pose.current.rotation.x = lying ? -Math.PI / 2 : 0;
      pose.current.position.y = lying ? lieOffset.current : 0;
    }
    if (shadowRef.current) shadowRef.current.scale.setScalar(lying ? 1.9 : 1);
    inst.controller.play(lying ? 'idle' : wanted, { speed: lying ? 0.25 : 1 });
    inst.controller.update(sim.paused ? 0 : dt * sim.speed);

    const bubble = a.bubble?.text ?? null;
    if (bubble !== label.bubble || a.name !== label.name) setLabel({ name: a.name, bubble });
  });

  return (
    <group ref={group} name={`agent:${id}`}>
      <group ref={pose}>{inst && <primitive object={inst.object} />}</group>
      <mesh ref={shadowRef} rotation-x={-Math.PI / 2} position-y={0.012} material={blob} renderOrder={1}>
        <planeGeometry args={[0.7, 0.7]} />
      </mesh>
      <mesh ref={ringRef} rotation-x={-Math.PI / 2} position-y={0.015} material={ringMat} visible={false}>
        <ringGeometry args={[0.36, 0.42, 32]} />
      </mesh>
      <Html position={[0, 1.85, 0]} center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <div className="tag" ref={tagRef}>
          {label.bubble && <div className="bubble">{label.bubble}</div>}
          <div ref={nameRef} className={selected ? 'name sel' : id.startsWith('visitor:') ? 'name visitor' : 'name'}>
            {label.name}
          </div>
        </div>
      </Html>
    </group>
  );
}

export function Residents({
  sim,
  registry,
  appearanceConfig,
  isolatedApartment,
}: {
  sim: Simulation;
  registry: AssetRegistry;
  appearanceConfig: AppearanceConfig;
  isolatedApartment?: string | null;
}) {
  const [ids, setIds] = useState(() =>
    sim.agents.filter((a) => !isolatedApartment || a.home === isolatedApartment).map((a) => a.id),
  );
  useEffect(() => {
    const refresh = () => setIds(sim.agents.filter((a) => !isolatedApartment || a.home === isolatedApartment).map((a) => a.id));
    refresh();
    return sim.on((e) => {
      if (e.type === 'spawn' || e.type === 'despawn') refresh();
    });
  }, [sim, isolatedApartment]);
  return (
    <>
      {ids.map((id) => (
        <Resident key={id} id={id} sim={sim} registry={registry} appearanceConfig={appearanceConfig} />
      ))}
    </>
  );
}
