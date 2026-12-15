import { Logger, NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

let io: NodeIO | null = null;
export async function getIO(): Promise<NodeIO> {
  if (io) return io;
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  return io;
}

export { MeshoptEncoder, MeshoptSimplifier };

/** Reads a document with WARN-level logging (transform functions log through the document's logger). */
export async function readDoc(path: string): Promise<Document> {
  const doc = await (await getIO()).read(path);
  return doc.setLogger(new Logger(Logger.Verbosity.WARN));
}

export interface DocStats {
  triangles: number;
  vertices: number;
  materials: number;
  textures: number;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  skins: { joints: string[] }[];
  animations: { name: string; duration: number }[];
  morphTargets: number;
}

export function docStats(doc: Document): DocStats {
  const root = doc.getRoot();
  let triangles = 0;
  let vertices = 0;
  let morphTargets = 0;
  // Count per mesh instance (node), which is what the GPU draws.
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const v = prim.getAttribute('POSITION')?.getCount() ?? 0;
      const idx = prim.getIndices()?.getCount() ?? v;
      vertices += v;
      if (prim.getMode() === 4) triangles += idx / 3;
      morphTargets += prim.listTargets().length;
    }
  }
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const b = scene ? getBounds(scene) : { min: [0, 0, 0], max: [0, 0, 0] };
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return {
    triangles: Math.round(triangles),
    vertices,
    materials: root.listMaterials().length,
    textures: root.listTextures().length,
    bounds: { min: b.min.map(r) as never, max: b.max.map(r) as never },
    skins: root.listSkins().map((s) => ({ joints: s.listJoints().map((j) => j.getName()) })),
    animations: root.listAnimations().map((a) => {
      let duration = 0;
      for (const s of a.listSamplers()) {
        const input = s.getInput();
        if (input) duration = Math.max(duration, input.getMax([0])[0] ?? 0);
      }
      return { name: a.getName(), duration: r(duration) };
    }),
    morphTargets,
  };
}
