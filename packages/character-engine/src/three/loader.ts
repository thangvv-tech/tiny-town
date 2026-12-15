import { Color, type Material, type Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const ASSET_BASE = '/scene-assets/';
export const assetUrl = (rel: string) => ASSET_BASE + rel;

let loader: GLTFLoader | null = null;
const cache = new Map<string, Promise<GLTF>>();

export function gltfLoader(): GLTFLoader {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

/**
 * One material family for every pack: matte painted/plastic look (packs export glossy or metallic
 * defaults that read as "prototype plastic" under IBL). Glass and emissive parts are left alone.
 */
let palette = new Map<string, Color>();
/** Material-family palette (material name -> colour); call before the first load. */
export function setMaterialPalette(map: Record<string, string>) {
  palette = new Map(Object.entries(map).map(([k, v]) => [k, new Color(v)]));
}

export function normalizeMaterial(m: Material) {
  const s = m as MeshStandardMaterial;
  if (!s.isMeshStandardMaterial || /glass/i.test(m.name) || s.transparent) return;
  const p = palette.get(m.name);
  if (p) s.color.copy(p);
  s.roughness = Math.max(s.roughness, 0.6);
  if (!/metal|steel|chrome/i.test(m.name)) s.metalness = Math.min(s.metalness, 0.1);
}

/** Cached GLB load (stable promise identity, usable with React `use`). Clone before adding to a scene. */
export function loadGLTF(url: string): Promise<GLTF> {
  let p = cache.get(url);
  if (!p) {
    p = gltfLoader()
      .loadAsync(url)
      .then((g) => {
        g.scene.traverse((o) => (o as Mesh).isMesh && [(o as Mesh).material].flat().forEach(normalizeMaterial));
        return g;
      });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

export type { GLTF };

const tintCache = new Map<string, Material>();

/**
 * Clones a static asset scene for placement. Geometry is shared; tinted materials are cached per
 * (material, tint). Tint replaces upholstery (`carpet*`) and multiplies light paint; never trims, sheets or glass.
 */
export function instantiate(gltf: GLTF, tint?: string): Object3D {
  const obj = gltf.scene.clone(true);
  obj.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (!tint || tint.toLowerCase() === '#ffffff') return;
    const tinted = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
      const key = `${m.uuid}|${tint}`;
      let t = tintCache.get(key);
      if (!t) {
        t = m.clone();
        const c = (t as MeshStandardMaterial).color;
        const fabric = /^carpet(?!White)/.test(m.name); // upholstery takes the object tint
        const paint = c && c.r > 0.75 && c.g > 0.75 && c.b > 0.75 && !/glass|carpetWhite/i.test(m.name);
        if (fabric) c.set(tint);
        else if (paint) c.multiply(new Color(tint));
        tintCache.set(key, t);
      }
      return t;
    });
    mesh.material = Array.isArray(mesh.material) ? tinted : tinted[0]!;
  });
  return obj;
}
