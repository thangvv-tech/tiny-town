import { z } from 'zod';
import { placeProfileFurniture } from './placement.ts';
import { getInteriorProfile } from './profiles.ts';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { buildWorld, type WorldLayout } from './layout.ts';
import { DoorSpec, Edge, PlacedObject, Room, RoomLight, WindowSpec, WorldConfig, type WorldConfig as WorldConfigType } from './schema.ts';

const Hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

/** Apartment template: rooms in unit-local meters (x along the facade, z from the back wall). */
export const ApartmentTemplate = z.object({
  label: z.string(),
  width: z.number().positive(),
  depth: z.number().positive(),
  /** Wall paint variants; one is picked per unit from a hash of its id (deterministic). */
  paints: z.array(Hex).min(1).default(['#efe3c8']),
  rooms: z
    .array(
      z.object({
        key: z.string(),
        type: Room.shape.type,
        label: z.string().optional(),
        x: z.number(),
        z: z.number().default(0),
        w: z.number().positive(),
        d: z.number().positive(),
        laneZ: z.number().optional(),
        edges: z.object({ front: Edge.optional(), back: Edge.optional(), left: Edge.optional(), right: Edge.optional() }).default({}),
        windows: z.array(WindowSpec).default([]),
        floorMaterial: z.string().optional(),
        floorFinish: z.string().optional(),
        objects: z.array(PlacedObject).default([]),
        /** Alternative furnishings: one is picked per unit (hash of unit id + room key) and added to `objects`. */
        variants: z
          .array(
            z.object({ objects: z.array(PlacedObject).default([]), paint: Hex.optional(), floorFinish: z.string().optional(), label: z.string().optional() }),
          )
          .default([]),
        lights: z.array(RoomLight).default([]),
        spots: z.array(z.object({ id: z.string(), position: Vec3 })).default([]),
      }),
    )
    .min(1),
  doors: z
    .array(z.object({ between: z.tuple([z.string(), z.string()]), at: z.number(), width: z.number().optional(), style: DoorSpec.shape.style.optional() }))
    .default([]),
  /** Entrance from shared circulation: room key + unit-local coordinate along the room's front wall. */
  entrance: z.object({ room: z.string(), at: z.number(), style: DoorSpec.shape.style.default('wood') }),
  /** Decoration variants: per unit one set is chosen by hash; each entry adds objects to a room. */
  decor: z.array(z.array(z.object({ room: z.string(), objects: z.array(PlacedObject) }))).default([]),
});
export type ApartmentTemplate = z.infer<typeof ApartmentTemplate>;

/** FNV-1a: stable across runs/platforms, used for deterministic per-unit variation. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

export interface PrefabInstanceOptions {
  id?: string;
  apartmentId?: string;
  x?: number;
  z?: number;
  elevation?: number;
  height?: number;
  laneZ?: number;
  props?: WorldConfigType['props'];
  draft?: boolean;
}

/** Turns an apartment-local template into a self-contained authoritative WorldConfig then compiles it through buildWorld. */
export function instantiatePrefabWorld(template: ApartmentTemplate, registry: AssetRegistry, options: PrefabInstanceOptions = {}): { config: WorldConfigType; layout: WorldLayout; issues: string[] } {
  const id = options.id ?? 'prefab-preview';
  const apartmentId = options.apartmentId ?? 'prefab-1';
  const x = options.x ?? 0;
  const z = options.z ?? 0;
  const config = WorldConfig.parse({
    id,
    name: template.label,
    module: {
      width: 2,
      wall: 'architecture.kenney-furniture.wall',
      window: 'architecture.kenney-furniture.wall-window',
      doorway: 'architecture.kenney-furniture.wall-doorway',
      door: 'architecture.kenney-furniture.doorway-front',
      floorTile: 'architecture.kenney-furniture.floor-full',
      slabMaterial: 'materials.polyhaven.concrete-floor-02',
    },
    laneZ: options.laneZ ?? Math.min(4.3, template.depth - 0.1),
    construction: 'procedural',
    structure: {},
    props: options.props ?? {},
    templates: { [id]: template },
    apartments: [],
    floors: [{
      id: 'ground', elevation: options.elevation ?? 0, height: options.height ?? 3, slab: 0.25, kind: 'interior', doors: [],
      rooms: [{ id: 'editor-circulation', type: 'corridor', laneZ: 0.75, position: [x, 0, z + template.depth], size: [template.width, (options.height ?? 3) - 0.25, 1.5] }],
      units: [{ id: apartmentId, template: id, x, z, entranceTo: 'editor-circulation' }],
    }],
    connections: [],
    exterior: { objects: [], lights: [], neighbors: [], spots: [], ground: { size: [template.width + 12, template.depth + 12], color: '#68705f' }, street: {} },
  });
  const issues: string[] = [];
  return { config, layout: buildWorld(config, registry, options.draft ? { draftIssues: issues } : undefined), issues };
}

/** Expands floor `units` into rooms + doors and registers apartments. Pure; returns a new config. */
export function expandUnits(config: WorldConfig, issues: string[]): WorldConfig {
  const apartments = [...config.apartments];
  const floors = config.floors.map((floor) => {
    if (!floor.units.length) return floor;
    const rooms = [...floor.rooms];
    const doors = [...floor.doors];
    for (const u of floor.units) {
      const raw = config.templates[u.template];
      const parsed = ApartmentTemplate.safeParse(raw);
      if (!parsed.success) {
        issues.push(`unit ${u.id}: template "${u.template}" ${raw === undefined ? 'not found' : `invalid: ${parsed.error.issues[0]?.message}`}`);
        continue;
      }
      const t = parsed.data;
      const h = hash(u.seed ? `${u.id}:${u.seed}` : u.id);
      const profile = getInteriorProfile(u.profile);
      const palette = profile ? profile.paints : t.paints;
      const paint = palette[(u.paint ?? h) % palette.length]!;
      const decor = t.decor.length ? t.decor[(h >>> 8) % t.decor.length]! : [];
      const id = (key: string) => `${u.id}-${key}`;
      for (const r of t.rooms) {
        if (r.x + r.w > t.width + 1e-3 || r.z + r.d > t.depth + 1e-3) issues.push(`template ${u.template}: room ${r.key} exceeds the unit`);
        const pinned = u.variants?.[r.key];
        if (pinned !== undefined && pinned >= r.variants.length) issues.push(`unit ${u.id}: room ${r.key} has no variant ${pinned}`);
        const v = r.variants.length ? r.variants[(pinned ?? hash(`${u.id}:${r.key}`)) % r.variants.length] : undefined;
        const lights = profile
          ? r.lights.map((l) => ({ ...l, color: profile.lightColor, intensity: profile.lightIntensity }))
          : r.lights;
        const baseObjects = [...r.objects, ...(v?.objects ?? []), ...decor.filter((d) => d.room === r.key).flatMap((d) => d.objects)];
        const isHabitable = r.type === 'apartment' || r.type === 'living' || r.type === 'office' || r.type === 'studio' || r.type === 'bedroom';
        const profileObjects =
          profile && isHabitable && profile.furnishings.length
            ? placeProfileFurniture(
                { w: r.w, d: r.d, laneZ: r.laneZ ?? config.laneZ },
                baseObjects,
                profile.furnishings,
                hash(`${u.id}:${r.key}:${u.seed ?? 'v1'}`),
              )
            : [];
        rooms.push(
          Room.parse({
            id: id(r.key),
            type: r.type,
            apartment: u.id,
            laneZ: r.laneZ,
            edges: r.edges,
            windows: r.windows,
            position: [u.x + r.x, 0, u.z + r.z],
            size: [r.w, floor.height - floor.slab, r.d],
            label: v?.label ?? r.label,
            wallTint: v?.paint ?? paint,
            floorMaterial: r.floorMaterial,
            floorFinish: v?.floorFinish ?? r.floorFinish ?? profile?.floorFinish,
            objects: [...baseObjects, ...profileObjects],
            lights,
            spots: r.spots,
          }),
        );
      }
      for (const d of decor) if (!t.rooms.some((r) => r.key === d.room)) issues.push(`template ${u.template}: decor room ${d.room} unknown`);
      for (const [i, d] of t.doors.entries()) {
        // `at` runs along the shared wall: z for side-by-side rooms (wall along Z), x otherwise.
        const [ra, rb] = d.between.map((k) => t.rooms.find((r) => r.key === k));
        if (!ra || !rb) {
          issues.push(`template ${u.template}: door ${i} references unknown room`);
          continue;
        }
        const sideBySide = Math.abs(ra.x + ra.w - rb.x) < 1e-3 || Math.abs(rb.x + rb.w - ra.x) < 1e-3;
        doors.push(
          DoorSpec.parse({
            id: `${u.id}:door${i}`,
            between: [id(d.between[0]), id(d.between[1])],
            at: (sideBySide ? u.z : u.x) + d.at,
            width: d.width,
            style: d.style,
          }),
        );
      }
      const ent = t.entrance;
      doors.push(DoorSpec.parse({ id: `${u.id}:entrance`, between: [id(ent.room), u.entranceTo], at: u.x + ent.at, style: u.door ?? ent.style }));
      if (!apartments.some((a) => a.id === u.id))
        apartments.push({ id: u.id, label: u.label ?? t.label, number: u.id.replace(/^\D+/, ''), floorId: floor.id, template: u.template });
    }
    return { ...floor, rooms, doors };
  });
  return { ...config, floors, apartments };
}
