import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Environment } from '@react-three/drei';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Fog,
  ShaderMaterial,
  SRGBColorSpace,
  type DirectionalLight,
  type HemisphereLight,
  type LineSegments,
} from 'three';
import { createRng } from '@scene-kit/asset-core';
import { assetUrl } from '@scene-kit/character-engine/three';
import type { GameWorld } from '../world.ts';
import { sampleLighting, weatherAt, type Weather } from '../lighting.ts';
import { QUALITY, useUi } from '../store.ts';

/** Shared, per-frame atmosphere state (refs, not React state: read inside useFrame). */
export interface Atmos {
  night: number; // 0 day .. 1 night (interior lights)
  rain: number; // 0..1, eased
  weather: Weather;
  hour: number;
}

export function currentWeather(world: GameWorld): Weather {
  const ui = useUi.getState();
  return ui.weatherOverride ?? weatherAt(world.lighting, world.layout.config.id, world.sim.day, ui.hourOverride ?? world.sim.hour);
}

/**
 * Sky as scene.background (full-screen, works with the ortho camera): vertical gradient, a warm glow on the
 * side of the sky where the sun is low (dawn on the left/east, dusk on the right/west) and a moon at night.
 * Redrawn only when the quantised inputs change (cheap on weak GPUs: tiny canvas, rare uploads).
 */
function useSkyTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    let last = '';
    const update = (top: Color, horizon: Color, sun: Color, sunX: number, sunEl: number, night: number) => {
      const glow = Math.max(0, 1 - Math.abs(sunEl) / 16) * (1 - night * 0.6); // strongest with the sun near the horizon
      const key = [top.getHexString(), horizon.getHexString(), sun.getHexString(), sunX.toFixed(2), glow.toFixed(2), night.toFixed(2)].join();
      if (key === last) return;
      last = key;
      const g = c.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, `#${top.getHexString()}`);
      grad.addColorStop(0.75, `#${horizon.getHexString()}`);
      grad.addColorStop(1, `#${horizon.getHexString()}`);
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 128);
      if (glow > 0.01) {
        const x = 32 + sunX * 40;
        const y = 96 - Math.max(0, sunEl) * 2.2;
        const r = g.createRadialGradient(x, y, 0, x, y, 70);
        const rgb = `${Math.round(sun.r * 255)},${Math.round(sun.g * 255)},${Math.round(sun.b * 255)}`;
        r.addColorStop(0, `rgba(${rgb},${0.75 * glow})`);
        r.addColorStop(0.35, `rgba(${rgb},${0.3 * glow})`);
        r.addColorStop(1, `rgba(${rgb},0)`);
        g.fillStyle = r;
        g.fillRect(0, 0, 64, 128);
      }
      if (night > 0.6) {
        const a = (night - 0.6) / 0.4;
        const m = g.createRadialGradient(50, 22, 0, 50, 22, 12);
        m.addColorStop(0, `rgba(236,240,255,${0.95 * a})`);
        m.addColorStop(0.25, `rgba(220,228,255,${0.5 * a})`);
        m.addColorStop(1, 'rgba(200,210,255,0)');
        g.fillStyle = m;
        g.fillRect(30, 2, 40, 40);
      }
      t.needsUpdate = true;
    };
    return { texture: t, update };
  }, []);
}

/**
 * Key sun (only shadow caster) from the open cutaway side, hemisphere ambient, warm front fill,
 * Poly Haven HDRI for reflections. Interior point lights (Building) never cast shadows.
 */
export function Lighting({ world, atmos }: { world: GameWorld; atmos: { current: Atmos } }) {
  const sun = useRef<DirectionalLight>(null);
  const hemi = useRef<HemisphereLight>(null);
  const { scene, gl } = useThree();
  const quality = QUALITY[useUi((s) => s.quality)];
  const cfg = world.lighting;
  const hdri = (id: string) => assetUrl(world.registry.get(id).files[0]!);
  const sky = useSkyTexture();
  const b = world.layout.bounds;
  const center: [number, number, number] = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const half = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2 + 3;
  const rainFog = useMemo(() => new Color(cfg.weather?.rain.fog ?? '#000000'), [cfg]);

  useFrame((_, dt) => {
    const hour = useUi.getState().hourOverride ?? world.sim.hour;
    const s = sampleLighting(cfg, hour);
    const weather = currentWeather(world);
    const a = atmos.current;
    if (a.hour < 0) a.rain = weather === 'rain' ? 1 : 0; // first frame: no fade-in
    a.hour = hour;
    a.weather = weather;
    a.rain += ((weather === 'rain' ? 1 : 0) - a.rain) * Math.min(1, dt * 0.6); // ~2 s ease
    const r = a.rain;
    const wr = cfg.weather?.rain;
    a.night = Math.min(1, s.interior + r * 0.35);
    if (sun.current) {
      sun.current.color.copy(s.sunColor);
      sun.current.intensity = s.sunIntensity * (1 - r * (1 - (wr?.sunScale ?? 1)));
      sun.current.position.set(center[0] + s.sunDir[0] * 40, center[1] + s.sunDir[1] * 40, center[2] + s.sunDir[2] * 40);
      sun.current.target.position.set(...center);
      sun.current.target.updateMatrixWorld();
    }
    if (hemi.current) {
      hemi.current.color.copy(s.hemiSky);
      hemi.current.groundColor.copy(s.hemiGround);
      hemi.current.intensity = s.hemiIntensity;
    }
    scene.environmentIntensity = s.env * (1 - r * 0.4);
    if (hemi.current && !quality.env) hemi.current.intensity = s.hemiIntensity + s.env * 0.6; // no HDRI: hemisphere carries its share
    const fogColor = s.fog.clone().lerp(rainFog, r);
    if (useUi.getState().isolate) {
      scene.background = new Color(s.night > 0.5 ? '#18202c' : '#e8ecf0');
      scene.fog = null;
    } else {
      sky.update(
        s.sky.clone().lerp(fogColor, r * 0.6),
        s.horizon.clone().lerp(fogColor, r * 0.8),
        s.sunColor,
        Math.max(-1, Math.min(1, s.sunDir[0] * 1.4)),
        s.sunElevation,
        s.night,
      );
      scene.background = sky.texture;
      if (!scene.fog) scene.fog = new Fog(s.fog, 90, 220); // only the distant ground fades; building sits ~60 m from camera
      const fog = scene.fog as Fog;
      fog.color.copy(fogColor);
      fog.near = 90 - r * (90 - (wr?.fogNear ?? 90));
      fog.far = 220 - r * (220 - (wr?.fogFar ?? 220));
    }
    gl.toneMappingExposure = s.exposure * (1 - r * (1 - (wr?.exposure ?? 1)));
  });

  const mapSize = Math.min(cfg.shadows.mapSize, quality.shadowMap);
  return (
    <>
      <hemisphereLight ref={hemi} />
      {/* Dollhouse front fill: keeps faces readable in the open cutaway; no shadows. */}
      <directionalLight position={[center[0] - 10, center[1] + 8, center[2] + 40]} intensity={0.35} color="#ffe6c9" />
      <directionalLight
        key={mapSize} // shadow map size is fixed at first render
        ref={sun}
        castShadow={cfg.shadows.enabled}
        shadow-mapSize={[mapSize, mapSize]}
        shadow-camera-left={-half}
        shadow-camera-right={half}
        shadow-camera-top={half}
        shadow-camera-bottom={-half}
        shadow-camera-near={1}
        shadow-camera-far={100}
        shadow-bias={-0.0003}
        shadow-normalBias={0.025}
      />
      {/* One HDRI for reflections, intensity follows the clock (no day/night swap = no pop). Skipped on low quality. */}
      {quality.env && <Environment files={hdri(cfg.hdri.day)} />}
      <Rain world={world} atmos={atmos} />
    </>
  );
}

const DROPS = 2400;

/** GPU-animated rain streaks in front of the building; opacity follows the eased rain factor. */
function Rain({ world, atmos }: { world: GameWorld; atmos: { current: Atmos } }) {
  const { geometry, material } = useMemo(() => {
    const b = world.layout.bounds;
    const box = { x0: b.min[0] - 8, x1: b.max[0] + 8, y0: -0.5, y1: b.max[1] + 8, z0: b.max[2] + 0.3, z1: b.max[2] + 9 };
    const rng = createRng('rain');
    const pos = new Float32Array(DROPS * 2 * 3);
    const tail = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) {
      const x = box.x0 + rng.next() * (box.x1 - box.x0);
      const y = rng.next();
      const z = box.z0 + rng.next() * (box.z1 - box.z0);
      pos.set([x, y, z, x, y, z], i * 6);
      tail.set([0, 1], i * 2);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(pos, 3));
    geometry.setAttribute('tail', new BufferAttribute(tail, 1));
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { time: { value: 0 }, opacity: { value: 0 }, y0: { value: box.y0 }, h: { value: box.y1 - box.y0 }, color: { value: new Color('#9fb4cc') } },
      vertexShader: /* glsl */ `
        attribute float tail; uniform float time; uniform float y0; uniform float h; varying float vTail;
        void main() {
          vec3 p = position;
          p.y = y0 + mod(p.y * h - time * 11.0, h) + tail * 0.38;
          p.x += tail * 0.05;
          vTail = tail;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float opacity; uniform vec3 color; varying float vTail;
        void main() { gl_FragColor = vec4(color, opacity * (0.25 + 0.75 * vTail)); }`,
    });
    return { geometry, material };
  }, [world]);
  const ref = useRef<LineSegments>(null);
  useFrame(({ clock }) => {
    material.uniforms.time!.value = clock.elapsedTime;
    material.uniforms.opacity!.value = atmos.current.rain * 0.3;
    if (ref.current) ref.current.visible = atmos.current.rain > 0.01; // no draw call in clear weather
  });
  return <lineSegments ref={ref} geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />;
}
