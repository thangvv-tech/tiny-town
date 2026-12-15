import type { PlacedObject } from './schema.ts';

export type PlacementRule =
  | 'against-back-wall'
  | 'against-left-wall'
  | 'against-right-wall'
  | 'corner-back-left'
  | 'corner-back-right'
  | 'near-window';

export interface FurnishingSpec {
  assetId: string;
  rule: PlacementRule;
  /** Approximate footprint [width, depth] in meters for collision & lane clearance. */
  footprint: [number, number];
  required?: boolean;
  interactive?: boolean;
}

export interface RoomBounds {
  w: number;
  d: number;
  laneZ: number;
}

function overlaps2D(
  ax: number,
  az: number,
  aw: number,
  ad: number,
  bx: number,
  bz: number,
  bw: number,
  bd: number,
  margin = 0.12,
): boolean {
  return (
    Math.abs(ax - bx) < (aw + bw) / 2 + margin &&
    Math.abs(az - bz) < (ad + bd) / 2 + margin
  );
}

function candidateForRule(rule: PlacementRule, room: RoomBounds, [fw, fd]: [number, number]): { x: number; z: number; yaw: number } {
  const pad = 0.45;
  switch (rule) {
    case 'against-back-wall':
      return { x: room.w / 2, z: pad + fd / 2, yaw: 0 };
    case 'against-left-wall':
      return { x: pad + fw / 2, z: Math.min(room.d - pad - fd / 2, Math.max(pad + fd / 2, room.laneZ - 0.8)), yaw: Math.PI / 2 };
    case 'against-right-wall':
      return { x: room.w - pad - fw / 2, z: Math.min(room.d - pad - fd / 2, Math.max(pad + fd / 2, room.laneZ - 0.8)), yaw: -Math.PI / 2 };
    case 'corner-back-left':
      return { x: pad + fw / 2, z: pad + fd / 2, yaw: 0 };
    case 'corner-back-right':
      return { x: room.w - pad - fw / 2, z: pad + fd / 2, yaw: 0 };
    case 'near-window':
      return { x: Math.max(pad + fw / 2, room.w * 0.72), z: pad + fd / 2, yaw: 0 };
  }
}

export function placeProfileFurniture(
  room: RoomBounds,
  existing: PlacedObject[],
  specs: FurnishingSpec[],
  seedHash: number,
): PlacedObject[] {
  const placed: PlacedObject[] = [];
  const occupied: { x: number; z: number; w: number; d: number }[] = existing.map((o) => ({
    x: o.position[0],
    z: o.position[2],
    w: 0.7,
    d: 0.7,
  }));

  // Deterministic order rotation based on seedHash
  const ordered = specs.map((s, i) => ({ s, key: (seedHash + i * 31) >>> 0 })).sort((a, b) => (a.s.required ? -1 : b.s.required ? 1 : a.key - b.key));

  for (const { s } of ordered) {
    const [fw, fd] = s.footprint;
    const cand = candidateForRule(s.rule, room, s.footprint);

    // Bounds check
    if (cand.x - fw / 2 < 0.35 || cand.x + fw / 2 > room.w - 0.35) continue;
    if (cand.z - fd / 2 < 0.35 || cand.z + fd / 2 > room.d - 0.35) continue;

    // Walking lane clearance check
    if (Math.abs(cand.z - room.laneZ) < fd / 2 + 0.65) continue;

    // Collision check against existing & newly placed objects
    if (occupied.some((o) => overlaps2D(cand.x, cand.z, fw, fd, o.x, o.z, o.w, o.d))) continue;

    occupied.push({ x: cand.x, z: cand.z, w: fw, d: fd });
    placed.push({
      assetId: s.assetId,
      position: [cand.x, 0, cand.z],
      rotation: [0, cand.yaw, 0],
      scale: [1, 1, 1],
      interactive: s.interactive ?? false,
    });
  }

  return placed;
}
