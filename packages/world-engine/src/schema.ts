import { z } from 'zod';
import { CameraPresentation, LightingPresentation } from './presentation.ts';

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
export const Vec2 = z.tuple([z.number(), z.number()]);
const Hex = z.string().regex(/^#[0-9a-f]{6}$/i);

/** Canonical topology overrides. Walls remain derived from space polygons. */
export const WallOverride = z.object({
  id: z.string().optional(),
  /** Adjacent space ids. Omit one side for an exterior edge. Order does not matter. */
  rooms: z.tuple([z.string(), z.string().nullable()]),
  thickness: z.number().positive().optional(),
  kind: z.enum(['wall', 'railing', 'shopfront', 'parapet']).optional(),
  finish: z.string().optional(),
});
export type WallOverride = z.infer<typeof WallOverride>;

export const VoidSpec = z.object({
  id: z.string(),
  polygon: z.array(Vec2).min(3),
  /** Floor ids crossed by this void, including owning floor. */
  spansFloors: z.array(z.string()).min(1).optional(),
});
export type VoidSpec = z.infer<typeof VoidSpec>;

export const PlacedObject = z.object({
  id: z.string().optional(),
  assetId: z.string(),
  position: Vec3, // room-local meters, origin = room min corner (x, floor, z)
  rotation: Vec3.default([0, 0, 0]), // euler radians
  scale: Vec3.default([1, 1, 1]),
  tint: Hex.optional(),
  /** Navigation/interaction disabled for decorative instances. */
  interactive: z.boolean().default(true),
  /** Animation clip name to loop (animals, fans, etc.). Defaults to first clip. */
  animation: z.string().optional(),
  /** Display label (tooltip, debug). */
  label: z.string().optional(),
});
export type PlacedObject = z.infer<typeof PlacedObject>;

export const WallSpec = z.enum(['wall', 'window', 'doorway', 'door', 'none']);

/** Procedural edge kinds. `open` = no wall (rooms flow into each other), `railing` = gallery balustrade,
 *  `shopfront` = open shop front with a rolled-up shutter box, `parapet` = low roof wall. */
export const Edge = z.enum(['wall', 'open', 'railing', 'shopfront', 'parapet', 'none']);
export const WindowSpec = z.object({
  side: z.enum(['front', 'back', 'left', 'right']),
  at: z.number(), // room-local offset of the window centre along that edge
  width: z.number().positive().default(1),
  sill: z.number().default(0.9),
  height: z.number().positive().default(1.2),
  style: z.enum(['grille', 'plain', 'vent']).default('grille'),
});
export const DoorSpec = z.object({
  id: z.string().optional(),
  /** Two rooms sharing a wall, or one room and "exterior" (opening in an outside wall). */
  between: z.tuple([z.string(), z.string()]),
  /** Floor-local coordinate along the shared wall: x for walls running along X, z for walls along Z. */
  at: z.number(),
  width: z.number().positive().default(0.9),
  height: z.number().positive().default(2.1),
  style: z.enum(['wood', 'old-wood', 'metal', 'gate', 'opening']).default('wood'),
});
export type DoorSpec = z.infer<typeof DoorSpec>;

export const RoomLight = z.object({
  position: Vec3, // room-local
  color: Hex.default('#ffd6a0'),
  intensity: z.number().default(6),
  distance: z.number().default(7),
  castShadow: z.boolean().default(false),
});

export const Room = z.object({
  id: z.string(),
  type: z.enum([
    'apartment',
    'living',
    'reception',
    'corridor',
    'stairwell',
    'elevator',
    'rooftop',
    'service',
    'bedroom',
    'kitchen',
    'bathroom',
    'shop',
    'balcony',
    'office',
    'studio',
    'dining',
    'terrace',
    'lobby',
    'cafe',
  ]),
  /** Apartment (unit) this room belongs to; rooms without one are shared/public. */
  apartment: z.string().optional(),
  /** Room-local z of this room's walking lane (default: config.laneZ). */
  laneZ: z.number().optional(),
  /** Procedural construction: what each edge of the room rectangle is (shared edges merge into one wall). */
  edges: z.object({ front: Edge.optional(), back: Edge.optional(), left: Edge.optional(), right: Edge.optional() }).default({}),
  windows: z.array(WindowSpec).default([]),
  /** Stairwell id: rooms with the same id on consecutive floors get a generated U-stair between them. */
  stairwell: z.string().optional(),
  label: z.string().optional(),
  position: Vec3, // floor-local min corner
  size: Vec3, // width, interior height, depth (meters)
  /** Optional floor-local simple polygon. Absent uses position/size rectangle. */
  polygon: z.array(Vec2).min(3).optional(),
  /** Per-polygon-edge wall thickness in metres; adjacent declarations resolve to max. */
  edgeThickness: z.record(z.string(), z.number().positive()).default({}),
  wallTint: Hex.default('#ffffff'),
  floorMaterial: z.string().optional(), // registry texture-set id; default uses floor module asset
  /** Floor finish key in configs/art/palette.json `floors` (default: by room type). */
  floorFinish: z.string().optional(),
  walls: z
    .object({
      back: z.array(WallSpec).optional(), // one spec per module along X (default all 'wall')
      left: WallSpec.default('wall'),
      right: WallSpec.default('none'),
    })
    .default({ left: 'wall', right: 'none' }),
  /** Remove slab under these room-local x/z rectangles (stair openings): [x0, z0, x1, z1]. */
  slabOpenings: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).default([]),
  objects: z.array(PlacedObject).default([]),
  lights: z.array(RoomLight).default([]),
  signs: z
    .array(z.object({ text: z.string(), position: Vec3, width: z.number().default(0.6), color: Hex.default('#c8312f'), flicker: z.boolean().default(false) }))
    .default([]),
  /** Extra free-standing navigation spots (room-local), e.g. for wandering. */
  spots: z.array(z.object({ id: z.string(), position: Vec3 })).default([]),
});
export type Room = z.infer<typeof Room>;

export const Floor = z.object({
  id: z.string(),
  name: z.string().optional(),
  elevation: z.number(), // walking surface (top of slab)
  height: z.number().positive(), // slab-to-slab
  slab: z.number().positive().default(0.3),
  kind: z.enum(['interior', 'rooftop']).default('interior'),
  buildingId: z.string().default('building-0'),
  voids: z.array(VoidSpec).default([]),
  rooms: z.array(Room).default([]),
  doors: z.array(DoorSpec).default([]),
  /** Apartment units expanded from templates (see templates.ts) into rooms + doors. */
  units: z
    .array(
      z.object({
        id: z.string(),
        template: z.string(),
        x: z.number(),
        z: z.number().default(0),
        label: z.string().optional(),
        entranceTo: z.string(),
        /** Pin variants instead of the per-unit hash: room key -> variant index; `paint` = index into template paints. */
        variants: z.record(z.string(), z.number().int().nonnegative()).optional(),
        paint: z.number().int().nonnegative().optional(),
        profile: z.string().optional(),
        seed: z.string().optional(),
        door: DoorSpec.shape.style.optional(),
      }),
    )
    .default([]),
});
export type Floor = z.infer<typeof Floor>;

export const Connection = z.object({
  id: z.string(),
  type: z.literal('path'),
  from: z.object({ room: z.string(), position: Vec3 }), // room-local
  to: z.object({ room: z.string(), position: Vec3 }),
});

export const VerticalLink = z.discriminatedUnion('type', [
  z.object({
    id: z.string(),
    type: z.literal('stairs'),
    from: z.object({ room: z.string(), position: Vec3 }).optional(),
    to: z.object({ room: z.string(), position: Vec3 }).optional(),
    floors: z.array(z.string()).min(2).optional(),
    stairwell: z.string().optional(),
    traversal: z.object({ waitSeconds: z.number().nonnegative().default(0), secondsPerFloor: z.number().nonnegative().default(0) }).prefault({}),
    stairs: z.object({ riser: z.number().positive().default(0.17), width: z.number().positive().optional(), form: z.literal('u').default('u') }).prefault({}),
  }),
  z.object({
    id: z.string(),
    type: z.literal('elevator'),
    shaft: z.array(Vec2).length(4).optional(),
    floors: z.array(z.string()).min(2).optional(),
    doorEdge: z.number().int().min(0).max(3).optional(),
    from: z.object({ room: z.string(), position: Vec3 }).optional(),
    to: z.object({ room: z.string(), position: Vec3 }).optional(),
    traversal: z.object({ waitSeconds: z.number().nonnegative().default(3), secondsPerFloor: z.number().nonnegative().default(4) }).prefault({}),
    waitSeconds: z.number().nonnegative().default(3),
    secondsPerFloor: z.number().nonnegative().default(4),
  }),
  z.object({
    id: z.string(),
    type: z.literal('ramp'),
    floors: z.tuple([z.string(), z.string()]),
    footprint: z.array(Vec2).length(4),
    bottomEdge: z.number().int().min(0).max(3),
    maxSlope: z
      .number()
      .positive()
      .default(1 / 12),
    traversal: z.object({ waitSeconds: z.number().nonnegative().default(0), secondsPerFloor: z.number().nonnegative().default(0) }).prefault({}),
    railing: z.boolean().default(true),
    speed: z.number().positive().optional(),
  }),
]);
export type VerticalLink = z.infer<typeof VerticalLink>;

export const WorldConfig = z.object({
  id: z.string(),
  name: z.string(),
  module: z.object({
    width: z.number().positive(), // wall module width in meters
    wall: z.string(),
    window: z.string(),
    doorway: z.string(),
    door: z.string(),
    floorTile: z.string(),
    slabMaterial: z.string(),
  }),
  laneZ: z.number(), // room-local z of the walking lane through doorways
  cutaway: z.enum(['front', 'none']).default('front'),
  /** `modules`: legacy Kenney wall modules. `procedural`: walls/openings/stairs generated from room topology. */
  construction: z.enum(['modules', 'procedural']).default('modules'),
  structure: z
    .object({
      exteriorWall: z.number().default(0.22),
      interiorWall: z.number().default(0.12),
      parapet: z.number().default(1.0),
      railing: z.number().default(1.0),
      stairLanding: z.number().default(1.2), // front (floor-level) landing depth of U-stairs
      stairMidLanding: z.number().default(1.0),
      stairRiser: z.number().positive().default(0.17),
      stairWidth: z.number().positive().optional(),
    })
    .prefault({}),
  /** Procedural prop catalog (`proc:<kind>` asset ids), meters. Geometry is built by the renderer from these. */
  props: z
    .record(
      z.string(),
      z.object({ width: z.number().positive(), depth: z.number().positive(), height: z.number().positive(), solid: z.boolean().default(false) }),
    )
    .default({}),
  apartments: z.array(z.object({ id: z.string(), label: z.string(), number: z.string(), floorId: z.string(), template: z.string().optional() })).default([]),
  templates: z.record(z.string(), z.unknown()).default({}),
  /** Simulation anchors (nav node / room ids) — world-specific, so they live in config, not engine code. */
  simulation: z
    .object({
      visitorHome: z.string().default('lobby'),
      visitorGreeting: z.string().default('Xin chào!'),
      guardPatrol: z.array(z.string()).default(['lobby', 'commons', 'ext:street-door']),
    })
    .prefault({}),
  floors: z.array(Floor).min(1),
  /** Explicit building/site hierarchy; floors without a declared id use building-0. */
  buildings: z
    .array(z.object({ id: z.string(), origin: Vec3.default([0, 0, 0]), rotation: z.number().default(0) }))
    .default([{ id: 'building-0', origin: [0, 0, 0], rotation: 0 }]),
  wallOverrides: z.array(WallOverride).default([]),
  /** Explicit root for world connectivity validation. */
  entry: z.string().optional(),
  exits: z.array(z.string()).default([]),
  connections: z.array(Connection).default([]),
  verticalLinks: z.array(VerticalLink).default([]),
  /** Per-world presentation overrides. Objects merge recursively; arrays replace defaults. */
  camera: CameraPresentation.optional(),
  lighting: LightingPresentation.optional(),
  exterior: z
    .object({
      objects: z.array(PlacedObject).default([]), // world coordinates
      lights: z.array(RoomLight).default([]), // world coordinates (street lamps)
      /** Simplified neighbouring collective blocks (procedural massing, muted). */
      neighbors: z
        .array(z.object({ position: Vec3, size: Vec3, floors: z.number().int().positive(), color: Hex.default('#c9b994'), rotation: z.number().default(0) }))
        .default([]),
      spots: z.array(z.object({ id: z.string(), position: Vec3, links: z.array(z.string()) })).default([]),
      ground: z.object({ size: Vec2, color: Hex }).optional(),
      /** Street section in front of the building (meters, from the building front): courtyard, sidewalk, road. */
      street: z.object({ courtyard: z.number().default(0), sidewalk: z.number().default(2.4), road: z.number().default(7.2) }).prefault({}),
    })
    .prefault({}),
});
export type WorldConfig = z.infer<typeof WorldConfig>;
