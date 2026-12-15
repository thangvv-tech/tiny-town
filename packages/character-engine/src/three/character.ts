import { Box3, Color, Group, Mesh, SkinnedMesh, Vector3, type Material, type Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AssetRegistry, CharacterAppearance } from '@scene-kit/asset-core';
import { skeletonsCompatible, type AppearanceConfig } from '../appearance.ts';
import { AnimationController } from './animationController.ts';
import { authoredClips } from './authoredClips.ts';
import { assetUrl, loadGLTF } from './loader.ts';

export interface CharacterInstance {
  object: Group;
  controller: AnimationController;
  appearance: CharacterAppearance;
  dispose(): void;
}

const jointNames = (m: SkinnedMesh) => m.skeleton.bones.map((b) => b.name);

function findSkinned(root: Object3D, name: string): SkinnedMesh | null {
  let found: SkinnedMesh | null = null;
  root.traverse((o) => {
    if (!found && (o as SkinnedMesh).isSkinnedMesh && o.name === name) found = o as SkinnedMesh;
  });
  return found;
}

function tint(mesh: Mesh, hex: string, owned: Material[]) {
  const src = mesh.material as Material & { color?: Color };
  const m = src.clone() as Material & { color?: Color };
  m.color?.multiply(new Color(hex));
  mesh.material = m;
  owned.push(m);
}

/**
 * Builds a character: body (with skeleton + clips) from bodyId, head mesh geometry from headId,
 * tints, accessories attached to the head bone. Only verified same-rig parts are combined.
 */
export async function buildCharacter(appearance: CharacterAppearance, registry: AssetRegistry, config: AppearanceConfig): Promise<CharacterInstance> {
  const bodyEntry = registry.get(appearance.bodyId);
  const headEntry = registry.get(appearance.headId);
  const [bodyGltf, headGltf] = await Promise.all([loadGLTF(assetUrl(bodyEntry.model!)), loadGLTF(assetUrl(headEntry.model!))]);

  const object = new Group();
  object.name = `character:${appearance.seed}`;
  const model = cloneSkinned(bodyGltf.scene);
  object.add(model);
  const owned: Material[] = [];

  const body = findSkinned(model, config.mesh.body);
  const head = findSkinned(model, config.mesh.head);
  const donorHead = findSkinned(headGltf.scene, config.mesh.head);
  if (head && donorHead && headEntry.id !== bodyEntry.id) {
    if (!skeletonsCompatible(jointNames(head), jointNames(donorHead))) {
      throw new Error(`Head ${headEntry.id} skeleton incompatible with body ${bodyEntry.id}`);
    }
    head.geometry = donorHead.geometry; // shared, owned by the GLTF cache
  }
  if (body) tint(body, appearance.bodyTint, owned);
  if (head) tint(head, appearance.headTint, owned);
  model.traverse((o) => {
    if ((o as Mesh).isMesh) o.castShadow = true;
  });

  const headBone = head?.skeleton.bones.find((b) => b.name === config.mesh.headBone);
  if (head && headBone) {
    model.updateMatrixWorld(true);
    const s = headBone.getWorldScale(new Vector3());
    const joint = headBone.getWorldPosition(new Vector3());
    for (const id of appearance.accessoryIds) {
      const acc = (await loadGLTF(assetUrl(registry.get(id).model!))).scene.clone();
      // Accessory GLBs are baked in meters; undo the scale the head bone inherits from the rig root.
      const aScale = (config.mesh.accessoryScale ?? 1) * object.getWorldScale(new Vector3()).x / s.x;
      acc.scale.setScalar(aScale);
      if (config.accessoryTint) {
        acc.traverse((o) => {
          const mesh = o as Mesh;
          if (!mesh.isMesh) return;
          const src = mesh.material as Material & { color?: Color };
          const m = src.clone() as Material & { color?: Color };
          m.color?.multiply(new Color(config.accessoryTint!));
          mesh.material = m;
          owned.push(m);
        });
      }
      headBone.add(acc);
      acc.updateMatrixWorld(true);
      // Configured face socket (rig units) positions accessories relative to the head joint.
      const box = new Box3().setFromObject(acc);
      const delta = new Vector3(
        joint.x - (box.min.x + box.max.x) / 2,
        joint.y + config.mesh.faceSocket.y * s.y - (box.min.y + box.max.y) / 2,
        joint.z + config.mesh.faceSocket.z * s.z - box.max.z,
      );
      acc.position.add(delta.divide(s));
    }
  }

  const idle = bodyGltf.animations.find((a) => a.name === config.animations.idle);
  const controller = new AnimationController(model, config.animations.authoredClips ? [...bodyGltf.animations, ...authoredClips(idle)] : bodyGltf.animations);
  controller.play('idle', { fade: 0 });

  return {
    object,
    controller,
    appearance,
    dispose() {
      controller.dispose();
      for (const m of owned) m.dispose();
      object.removeFromParent();
    },
  };
}
