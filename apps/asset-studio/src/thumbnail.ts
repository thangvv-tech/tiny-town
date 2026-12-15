/** Headless renderer used by `pnpm assets:thumbnails` (Playwright). Exposes window.renderThumb. */
import {
  AnimationMixer,
  Box3,
  Color,
  DirectionalLight,
  EquirectangularReflectionMapping,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
  ACESFilmicToneMapping,
  SRGBColorSpace,
} from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { loadGLTF } from '@scene-kit/character-engine/three';

const SIZE = 256;
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setSize(SIZE, SIZE);
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

function baseScene() {
  const scene = new Scene();
  scene.add(new HemisphereLight(0xfff4e6, 0x5a5560, 1.6));
  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  return scene;
}

async function renderModel(url: string): Promise<string> {
  const gltf = await loadGLTF(url);
  const scene = baseScene();
  const obj = gltf.scene.clone(true);
  scene.add(obj);
  if (gltf.animations.length) {
    // Pose skinned characters with their idle clip rather than a bind pose.
    const clip = gltf.animations.find((a) => a.name === 'idle') ?? gltf.animations[0]!;
    const mixer = new AnimationMixer(obj);
    mixer.clipAction(clip).play();
    mixer.update(0.4);
  }
  obj.updateMatrixWorld(true);
  const box = new Box3().setFromObject(obj);
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  const radius = Math.max(size.length() / 2, 0.05);
  const cam = new PerspectiveCamera(30, 1, radius / 100, radius * 100);
  const dir = new Vector3(1, 0.8, 1.4).normalize();
  cam.position.copy(center).addScaledVector(dir, radius / Math.sin((30 * Math.PI) / 360));
  cam.lookAt(center);
  renderer.setClearColor(0x000000, 0);
  renderer.render(scene, cam);
  return renderer.domElement.toDataURL('image/png');
}

async function renderHdri(url: string): Promise<string> {
  const tex = await new HDRLoader().loadAsync(url);
  tex.mapping = EquirectangularReflectionMapping;
  const scene = new Scene();
  scene.background = tex;
  scene.environment = tex;
  scene.add(new Mesh(new SphereGeometry(0.6, 48, 32), new MeshStandardMaterial({ color: new Color(0xffffff), metalness: 1, roughness: 0.05 })));
  const cam = new PerspectiveCamera(60, 1, 0.1, 100);
  cam.position.set(0, 0.2, 2);
  cam.lookAt(0, 0, 0);
  renderer.render(scene, cam);
  tex.dispose();
  return renderer.domElement.toDataURL('image/png');
}

declare global {
  interface Window {
    renderThumb: (url: string, kind: string) => Promise<string>;
    thumbReady: boolean;
  }
}
window.renderThumb = (url, kind) => (kind === 'hdri' ? renderHdri(url) : renderModel(url));
window.thumbReady = true;
