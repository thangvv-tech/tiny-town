import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import { AUTO_QUALITY, QUALITY, useUi, type Quality } from '../store.ts';

const ORDER: Quality[] = ['low', 'medium', 'high'];

/**
 * Keeps weak machines smooth:
 * - auto quality: steps presets down/up from measured FPS (then lowers pixel ratio below `low`);
 * - FPS cap (low preset renders on demand at a fixed rate: less heat, steadier frame pacing);
 * - shadow map refreshed every N frames instead of every frame (0 = shadows off).
 */
export function Performance() {
  const { gl, invalidate, setDpr } = useThree();
  const q = QUALITY[useUi((s) => s.quality)];
  const frame = useRef(0);

  useEffect(() => {
    gl.shadowMap.enabled = q.shadowEvery > 0;
    gl.shadowMap.autoUpdate = q.shadowEvery === 1;
    gl.shadowMap.needsUpdate = true;
    setDpr(Math.min(window.devicePixelRatio || 1, q.dpr));
  }, [gl, q, setDpr]);

  useEffect(() => {
    if (!q.fpsCap) return;
    const t = setInterval(() => invalidate(), 1000 / q.fpsCap);
    return () => clearInterval(t);
  }, [q, invalidate]);

  useFrame(() => {
    if (q.shadowEvery > 1 && frame.current++ % q.shadowEvery === 0) gl.shadowMap.needsUpdate = true;
  });

  const step = (dir: -1 | 1) => {
    const ui = useUi.getState();
    if (!ui.autoQuality) return;
    const next = ORDER[ORDER.indexOf(ui.quality) + dir];
    if (next) ui.set({ quality: next });
    else if (dir < 0) setDpr(AUTO_QUALITY.minDpr); // already on low: render fewer pixels
  };
  return (
    <PerformanceMonitor
      bounds={() => [AUTO_QUALITY.lowerBelowFps, AUTO_QUALITY.raiseAboveFps]}
      flipflops={4}
      onDecline={() => step(-1)}
      onIncline={() => step(1)}
    />
  );
}
