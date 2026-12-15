import { useEffect, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import type { AssetRegistry, CharacterAppearance } from '@scene-kit/asset-core';
import { CANONICAL_ANIMATIONS, generateAppearance, restoreAppearance, serializeAppearance, type CanonicalAnimation } from '@scene-kit/character-engine';
import { buildCharacter, type CharacterInstance } from '@scene-kit/character-engine/three';
import { Stage, type ViewOptions } from './Viewer.tsx';
import appearanceConfig from '../../../configs/characters/appearance.json';

function Preview({
  appearance,
  registry,
  anim,
  onReady,
}: {
  appearance: CharacterAppearance;
  registry: AssetRegistry;
  anim: CanonicalAnimation;
  onReady: (c: CharacterInstance) => void;
}) {
  const [inst, setInst] = useState<CharacterInstance | null>(null);
  useEffect(() => {
    let alive = true;
    let built: CharacterInstance | null = null;
    buildCharacter(appearance, registry, appearanceConfig).then((c) => {
      if (!alive) return c.dispose();
      built = c;
      setInst(c);
      onReady(c);
    });
    return () => {
      alive = false;
      built?.dispose();
    };
  }, [appearance, registry, onReady]);
  useEffect(() => void inst?.controller.play(anim), [inst, anim]);
  useFrame((_, dt) => inst?.controller.update(dt));
  return inst ? <primitive object={inst.object} /> : null;
}

export function CharacterTab({ registry }: { registry: AssetRegistry }) {
  const [seed, setSeed] = useState('preview-character');
  const [role, setRole] = useState<CharacterAppearance['role']>('resident');
  const [anim, setAnim] = useState<CanonicalAnimation>('idle');
  const [inst, setInst] = useState<CharacterInstance | null>(null);
  const opts: ViewOptions = { grid: true, bounds: false, wireframe: false, skeleton: false, lighting: 'studio' };
  const appearance = useMemo(() => generateAppearance(seed, registry, role, appearanceConfig), [seed, role, registry]);
  const json = serializeAppearance(appearance);
  const roundTrip = useMemo(() => {
    try {
      return serializeAppearance(restoreAppearance(json, registry, appearanceConfig)) === json ? 'ok' : 'mismatch';
    } catch (e) {
      return (e as Error).message;
    }
  }, [json, registry]);

  return (
    <div className="chars">
      <div className="viewer big">
        <Stage registry={registry} opts={opts} height={2.2}>
          <Preview appearance={appearance} registry={registry} anim={anim} onReady={setInst} />
        </Stage>
      </div>
      <aside>
        <label>
          Seed <input value={seed} onChange={(e) => setSeed(e.target.value)} data-testid="seed" />
        </label>
        <div className="row">
          <select value={role} onChange={(e) => setRole(e.target.value as CharacterAppearance['role'])} aria-label="Role">
            <option value="resident">resident</option>
            <option value="guard">guard</option>
            <option value="visitor">visitor</option>
          </select>
          <button onClick={() => setSeed(`seed-${Math.floor(Math.random() * 1e6)}`)}>Random seed</button>
        </div>
        <h3>Animation states</h3>
        <div className="row wrap">
          {CANONICAL_ANIMATIONS.map((c) => {
            const q = inst?.controller.bindings[c].quality ?? 'missing';
            return (
              <button
                key={c}
                className={`q-${q} ${anim === c ? 'on' : ''}`}
                onClick={() => setAnim(c)}
                title={`${q}${inst?.controller.bindings[c].clip ? ` (${inst.controller.bindings[c].clip})` : ''}`}
              >
                {c}
              </button>
            );
          })}
        </div>
        <p className="legend">
          <span className="q-exact">exact clip</span> <span className="q-approximate">approximate</span> <span className="q-missing">missing → fallback</span>
        </p>
        <h3>Appearance (serialized)</h3>
        <pre data-testid="appearance">{JSON.stringify(appearance, null, 2)}</pre>
        <p>
          Reconstruction from saved JSON: <b data-testid="roundtrip">{roundTrip}</b>
        </p>
      </aside>
    </div>
  );
}
