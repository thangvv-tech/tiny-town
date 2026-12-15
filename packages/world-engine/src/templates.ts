import { z } from 'zod';
import { DoorSpec, Edge, PlacedObject, Room, RoomLight, WindowSpec, type WorldConfig } from './schema.ts';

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
      const h = hash(u.id);
      const paint = t.paints[(u.paint ?? h) % t.paints.length]!;
      const decor = t.decor.length ? t.decor[(h >>> 8) % t.decor.length]! : [];
      const id = (key: string) => `${u.id}-${key}`;
      for (const r of t.rooms) {
        if (r.x + r.w > t.width + 1e-3 || r.z + r.d > t.depth + 1e-3) issues.push(`template ${u.template}: room ${r.key} exceeds the unit`);
        const pinned = u.variants?.[r.key];
        if (pinned !== undefined && pinned >= r.variants.length) issues.push(`unit ${u.id}: room ${r.key} has no variant ${pinned}`);
        const v = r.variants.length ? r.variants[(pinned ?? hash(`${u.id}:${r.key}`)) % r.variants.length] : undefined;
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
            floorFinish: v?.floorFinish ?? r.floorFinish,
            objects: [...r.objects, ...(v?.objects ?? []), ...decor.filter((d) => d.room === r.key).flatMap((d) => d.objects)],
            lights: r.lights,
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
