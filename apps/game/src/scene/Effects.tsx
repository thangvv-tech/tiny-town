import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { HalfFloatType, Vector2, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { QUALITY, useUi } from '../store.ts';

/**
 * HDR composer from three's bundled passes (no extra dependency): MSAA render -> optional GTAO
 * (high preset) -> restrained bloom on emissive > 1 (signs, lamps) -> OutputPass (tone map + sRGB).
 */
export function Effects() {
  const { gl, scene, camera, size } = useThree();
  const q = QUALITY[useUi((s) => s.quality)];
  // Without MSAA/AO/bloom (low preset) the composer is pure overhead: R3F renders directly (renderer tone maps).
  const direct = !q.msaa && !q.ao && !q.bloom;
  const composer = useMemo(() => {
    if (direct) return null;
    const rt = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: q.msaa });
    const c = new EffectComposer(gl, rt);
    c.addPass(new RenderPass(scene, camera));
    if (q.ao) {
      const ao = new GTAOPass(scene, camera, 1, 1);
      ao.blendIntensity = 0.85;
      ao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.5, thickness: 1, scale: 1 });
      c.addPass(ao);
    }
    if (q.bloom) c.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.32, 0.55, 1.0));
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera, q, direct]);

  useEffect(() => {
    composer?.setPixelRatio(gl.getPixelRatio());
    composer?.setSize(size.width, size.height);
  }, [composer, gl, size]);
  useEffect(() => () => composer?.dispose(), [composer]);
  useEffect(() => void ((window as unknown as { sceneDebug: unknown }).sceneDebug = { scene, gl }), [scene, gl]); // perf inspection (scripts, devtools)

  useFrame(() => composer?.render(), composer ? 1 : 0); // priority > 0 replaces R3F's default render
  return null;
}
