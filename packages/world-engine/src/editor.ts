import { z } from 'zod';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { ApartmentTemplate, instantiatePrefabWorld } from './templates.ts';
import { WorldValidationError } from './layout.ts';
import { Edge, Room, type WorldConfig } from './schema.ts';

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
const Hex = z.string().regex(/^#[0-9a-f]{6}$/i);

export const DesignCommand = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('createFloorPlan'),
    label: z.string(),
    width: z.number().positive(),
    depth: z.number().positive(),
    paint: Hex.optional(),
  }),
  z.object({
    type: z.literal('createRoom'),
    key: z.string().min(1),
    roomType: Room.shape.type,
    label: z.string().optional(),
    x: z.number().min(0),
    z: z.number().min(0),
    w: z.number().positive(),
    d: z.number().positive(),
    laneZ: z.number().positive().optional(),
    floorFinish: z.string().optional(),
    edges: z.object({ front: Edge.optional(), back: Edge.optional(), left: Edge.optional(), right: Edge.optional() }).optional(),
  }),
  z.object({
    type: z.literal('updateRoom'),
    key: z.string(),
    x: z.number().min(0).optional(),
    z: z.number().min(0).optional(),
    w: z.number().positive().optional(),
    d: z.number().positive().optional(),
    laneZ: z.number().positive().optional(),
    label: z.string().optional(),
    floorFinish: z.string().optional(),
  }),
  z.object({
    type: z.literal('addOpening'),
    kind: z.enum(['door', 'window']),
    roomA: z.string(),
    roomB: z.string().optional(),
    side: z.enum(['front', 'back', 'left', 'right']).optional(),
    at: z.number(),
    width: z.number().positive().default(0.85),
  }),
  z.object({
    type: z.literal('placeAsset'),
    roomKey: z.string(),
    assetId: z.string(),
    position: Vec3,
    rotation: Vec3.optional(),
    scale: Vec3.optional(),
    interactive: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('transformAsset'),
    roomKey: z.string(),
    index: z.number().int().nonnegative(),
    position: Vec3.optional(),
    rotation: Vec3.optional(),
    scale: Vec3.optional(),
  }),
  z.object({
    type: z.literal('removeAsset'),
    roomKey: z.string(),
    index: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('duplicateAsset'),
    roomKey: z.string(),
    index: z.number().int().nonnegative(),
    offset: z.tuple([z.number(), z.number(), z.number()]).default([0.25, 0, 0.25]),
  }),
  z.object({
    type: z.literal('replaceAsset'),
    roomKey: z.string(),
    index: z.number().int().nonnegative(),
    assetId: z.string(),
  }),
  z.object({ type: z.literal('removeRoom'), key: z.string() }),
  z.object({ type: z.literal('updateOpening'), kind: z.enum(['door', 'window']), roomA: z.string(), roomB: z.string().optional(), index: z.number().int().nonnegative(), at: z.number().optional(), width: z.number().positive().optional() }),
  z.object({ type: z.literal('removeOpening'), kind: z.enum(['door', 'window']), roomA: z.string(), roomB: z.string().optional(), index: z.number().int().nonnegative() }),
  z.object({ type: z.literal('addInteractionAnchor'), roomKey: z.string(), id: z.string().min(1), position: Vec3 }),
  z.object({ type: z.literal('validatePrefab') }),
  z.object({ type: z.literal('savePrefab') }),
  z.object({
    type: z.literal('setMaterial'),
    roomKey: z.string().optional(),
    floorFinish: z.string().optional(),
    paint: Hex.optional(),
  }),
  z.object({
    type: z.literal('setLighting'),
    roomKey: z.string(),
    color: Hex.optional(),
    intensity: z.number().positive().optional(),
    distance: z.number().positive().optional(),
  }),
  z.object({
    type: z.literal('createFunctionalZone'),
    key: z.string().min(1),
    label: z.string().optional(),
    x: z.number().min(0),
    z: z.number().min(0),
    w: z.number().positive(),
    d: z.number().positive(),
    zoneType: z.enum(['dining', 'study', 'lounge', 'storage', 'utility']),
  }),
]);
export type DesignCommand = z.infer<typeof DesignCommand>;

export type ValidationSeverity = 'error' | 'warning';
export interface ValidationIssue {
  severity: ValidationSeverity;
  code: string;
  message: string;
  roomKey?: string;
  objectIndex?: number;
}
export interface ValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  issues: ValidationIssue[];
}

export interface CommandResult {
  ok: boolean;
  error?: string;
  validation?: ValidationReport;
}

interface Footprint { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
const PROCEDURAL_FOOTPRINTS: Record<string, readonly [number, number]> = {
  'proc:potted-plant': [0.45, 0.45],
  'proc:low-table': [0.9, 0.55],
  'proc:rice-cooker': [0.35, 0.35],
  'proc:wood-wardrobe': [1.0, 0.5],
};

export function objectFootprint(obj: { assetId: string; position: readonly number[]; rotation?: readonly number[]; scale?: readonly number[] }, registry?: AssetRegistry): Footprint {
  const asset = registry && !obj.assetId.startsWith('proc:') && registry.has(obj.assetId) ? registry.get(obj.assetId) : undefined;
  const fallback = PROCEDURAL_FOOTPRINTS[obj.assetId] ?? [0.35, 0.35] as const;
  const width = (asset?.dimensions?.width ?? fallback[0]) * Math.abs(obj.scale?.[0] ?? 1);
  const depth = (asset?.dimensions?.depth ?? fallback[1]) * Math.abs(obj.scale?.[2] ?? 1);
  const yaw = obj.rotation?.[1] ?? 0;
  const projectedWidth = Math.abs(Math.cos(yaw)) * width + Math.abs(Math.sin(yaw)) * depth;
  const projectedDepth = Math.abs(Math.sin(yaw)) * width + Math.abs(Math.cos(yaw)) * depth;
  const height = (asset?.dimensions?.height ?? 0.35) * Math.abs(obj.scale?.[1] ?? 1);
  return { minX: obj.position[0]! - projectedWidth / 2, maxX: obj.position[0]! + projectedWidth / 2, minY: obj.position[1]! - height / 2, maxY: obj.position[1]! + height / 2, minZ: obj.position[2]! - projectedDepth / 2, maxZ: obj.position[2]! + projectedDepth / 2 };
}

function overlaps(a: Footprint, b: Footprint): boolean {
  return a.minX < b.maxX - 1e-3 && a.maxX > b.minX + 1e-3 && a.minY < b.maxY - 1e-3 && a.maxY > b.minY + 1e-3 && a.minZ < b.maxZ - 1e-3 && a.maxZ > b.minZ + 1e-3;
}

export function validateTemplate(t: ApartmentTemplate, registry?: AssetRegistry): ValidationReport {
  const issues: ValidationIssue[] = [];
  const issue = (severity: ValidationSeverity, code: string, message: string, roomKey?: string, objectIndex?: number) => issues.push({ severity, code, message, roomKey, objectIndex });
  const keys = new Set<string>();

  for (const r of t.rooms) {
    if (keys.has(r.key)) issue('error', 'duplicate-room', `Duplicate room key "${r.key}"`, r.key);
    keys.add(r.key);
    if (r.x < 0 || r.z < 0 || r.x + r.w > t.width + 1e-3 || r.z + r.d > t.depth + 1e-3) issue('error', 'room-outside-prefab', `Room "${r.key}" exceeds apartment bounds (${t.width}x${t.depth})`, r.key);
    for (const [idx, obj] of r.objects.entries()) {
      if (registry && !obj.assetId.startsWith('proc:') && !registry.has(obj.assetId)) {
        issue('error', 'missing-asset', `Missing asset "${obj.assetId}" in "${r.key}"`, r.key, idx);
        continue;
      }
      const bounds = objectFootprint(obj, registry);
      const collidable = obj.interactive !== false;
      if (collidable && (bounds.minX < -1e-3 || bounds.maxX > r.w + 1e-3 || bounds.minZ < -1e-3 || bounds.maxZ > r.d + 1e-3)) issue('error', 'object-outside-room', `Object #${idx} (${obj.assetId}) in "${r.key}" is outside room bounds`, r.key, idx);
      for (let otherIndex = 0; otherIndex < idx; otherIndex++) {
        const other = r.objects[otherIndex]!;
        if (collidable && other.interactive !== false && overlaps(bounds, objectFootprint(other, registry))) issue('error', 'furniture-collision', `Object #${idx} (${obj.assetId}) overlaps object #${otherIndex} (${other.assetId}) in "${r.key}"`, r.key, idx);
      }
    }
    for (const [index, window] of r.windows.entries()) {
      const length = window.side === 'front' || window.side === 'back' ? r.w : r.d;
      if (window.at - window.width / 2 < -1e-3 || window.at + window.width / 2 > length + 1e-3) issue('error', 'invalid-window', `Window #${index} in "${r.key}" does not fit ${window.side} wall at ${window.at} (width ${window.width})`, r.key);
    }
    if (r.objects.length === 0 && r.type !== 'lobby') issue('warning', 'empty-room', `Room "${r.key}" has no furniture`, r.key);
  }
  for (let i = 0; i < t.rooms.length; i++) for (let j = i + 1; j < t.rooms.length; j++) {
    const a = t.rooms[i]!; const b = t.rooms[j]!;
    const openZone = [a, b].some((room) => room.edges.front === 'open' && room.edges.back === 'open' && room.edges.left === 'open' && room.edges.right === 'open');
    if (!openZone && a.x < b.x + b.w - 1e-3 && a.x + a.w > b.x + 1e-3 && a.z < b.z + b.d - 1e-3 && a.z + a.d > b.z + 1e-3) issue('error', 'room-overlap', `Rooms "${a.key}" and "${b.key}" overlap`, a.key);
  }
  for (const [index, door] of t.doors.entries()) {
    const [a, b] = door.between.map((key) => t.rooms.find((room) => room.key === key));
    const width = door.width ?? 0.9;
    const sideBySide = a && b && (Math.abs(a.x + a.w - b.x) < 1e-3 || Math.abs(b.x + b.w - a.x) < 1e-3);
    const frontBack = a && b && (Math.abs(a.z + a.d - b.z) < 1e-3 || Math.abs(b.z + b.d - a.z) < 1e-3);
    const fits = a && b && a !== b && ((sideBySide && door.at - width / 2 >= Math.max(a.z, b.z) - 1e-3 && door.at + width / 2 <= Math.min(a.z + a.d, b.z + b.d) + 1e-3) || (frontBack && door.at - width / 2 >= Math.max(a.x, b.x) - 1e-3 && door.at + width / 2 <= Math.min(a.x + a.w, b.x + b.w) + 1e-3));
    if (!fits) issue('error', 'invalid-door', `Door #${index} between "${door.between.join('" and "')}" does not fit shared wall at ${door.at} (width ${width})`);
  }
  if (!keys.has(t.entrance.room)) issue('error', 'missing-entrance-room', `Entrance references unknown room "${t.entrance.room}"`);
  const errors = issues.filter((x) => x.severity === 'error').map((x) => x.message);
  const warnings = issues.filter((x) => x.severity === 'warning').map((x) => x.message);
  return { valid: errors.length === 0, errors, warnings, issues };
}

function nextObjectId(room: ApartmentTemplate['rooms'][number]): string {
  const ids = new Set(room.objects.map((object) => object.id));
  let index = room.objects.length;
  while (ids.has(`${room.key}:object:${index}`)) index++;
  return `${room.key}:object:${index}`;
}

export class WorldDesignSession {
  template: ApartmentTemplate;
  private undoStack: ApartmentTemplate[] = [];
  private redoStack: ApartmentTemplate[] = [];

  constructor(initial: ApartmentTemplate) {
    this.template = structuredClone(initial);
    for (const room of this.template.rooms) {
      const seen = new Set<string>();
      for (const [index, object] of room.objects.entries()) {
        const id = object.id ?? `${room.key}:object:${index}`;
        object.id = id;
        while (seen.has(object.id)) object.id = `${object.id}:${index}`;
        seen.add(object.id);
      }
    }
  }

  static fromJSON(raw: unknown): WorldDesignSession {
    return new WorldDesignSession(ApartmentTemplate.parse(raw));
  }

  validate(registry?: AssetRegistry): ValidationReport {
    return validateTemplate(this.template, registry);
  }

  validateForRuntime(registry: AssetRegistry, props: WorldConfig['props']): ValidationReport {
    const report = this.validate(registry);
    try {
      instantiatePrefabWorld(this.template, registry, { id: 'prefab-validation', apartmentId: 'prefab-validation', x: 10, z: 20, props });
    } catch (error) {
      if (!(error instanceof WorldValidationError)) throw error;
      for (const message of error.issues) {
        report.errors.push(message);
        report.issues.push({ severity: 'error', code: 'runtime-validation', message });
      }
    }
    report.valid = report.errors.length === 0;
    return report;
  }

  executeBatch(commands: unknown[], registry?: AssetRegistry, props?: WorldConfig['props']): CommandResult {
    const before = structuredClone(this.template);
    const undoLength = this.undoStack.length;
    const redo = this.redoStack;
    for (const command of commands) {
      const result = this.execute(command, registry, props);
      if (!result.ok) {
        this.template = before;
        this.undoStack.length = undoLength;
        this.redoStack = redo;
        return result;
      }
    }
    if (commands.length) {
      this.undoStack.splice(undoLength);
      this.undoStack.push(before);
      this.redoStack = [];
    }
    return { ok: true, validation: this.validate(registry) };
  }

  execute(rawCmd: unknown, registry?: AssetRegistry, props?: WorldConfig['props']): CommandResult {
    const parsed = DesignCommand.safeParse(rawCmd);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues.map((i) => i.message).join('; ') };
    }
    const cmd = parsed.data;
    if (cmd.type === 'validatePrefab') {
      if (!registry || !props) return { ok: false, error: 'Strict validation requires registry and procedural props' };
      const validation = this.validateForRuntime(registry, props);
      return { ok: validation.valid, validation, error: validation.valid ? undefined : 'Prefab validation failed' };
    }
    if (cmd.type === 'savePrefab') return { ok: false, error: 'Saving requires a persistence provider' };
    const next = structuredClone(this.template);

    switch (cmd.type) {
      case 'createFloorPlan': {
        next.label = cmd.label;
        next.width = cmd.width;
        next.depth = cmd.depth;
        if (cmd.paint) next.paints = [cmd.paint];
        next.rooms = [
          {
            key: 'main',
            type: 'living',
            label: 'Main Room',
            x: 0,
            z: 0,
            w: cmd.width,
            d: cmd.depth,
            edges: {},
            windows: [],
            objects: [],
            variants: [],
            lights: [{ position: [cmd.width / 2, 2.4, cmd.depth / 2], color: '#ffd8a8', intensity: 3.2, distance: 6, castShadow: false }],
            spots: [],
          },
        ];
        next.doors = [];
        next.entrance = { room: 'main', at: cmd.width / 2, style: 'wood' };
        break;
      }
      case 'createRoom': {
        if (next.rooms.some((r) => r.key === cmd.key)) return { ok: false, error: `Room "${cmd.key}" already exists` };
        if (cmd.x + cmd.w > next.width + 1e-3 || cmd.z + cmd.d > next.depth + 1e-3) {
          return { ok: false, error: `Room "${cmd.key}" exceeds apartment bounds` };
        }
        next.rooms.push({
          key: cmd.key,
          type: cmd.roomType,
          label: cmd.label ?? cmd.key,
          x: cmd.x,
          z: cmd.z,
          w: cmd.w,
          d: cmd.d,
          laneZ: cmd.laneZ,
          edges: cmd.edges ?? {},
          windows: [],
          floorFinish: cmd.floorFinish,
          objects: [],
          variants: [],
          lights: [],
          spots: [],
        });
        break;
      }
      case 'updateRoom': {
        const r = next.rooms.find((x) => x.key === cmd.key);
        if (!r) return { ok: false, error: `Unknown room "${cmd.key}"` };
        if (cmd.x !== undefined) r.x = cmd.x;
        if (cmd.z !== undefined) r.z = cmd.z;
        if (cmd.w !== undefined) r.w = cmd.w;
        if (cmd.d !== undefined) r.d = cmd.d;
        if (cmd.laneZ !== undefined) r.laneZ = cmd.laneZ;
        if (cmd.label !== undefined) r.label = cmd.label;
        if (cmd.floorFinish !== undefined) r.floorFinish = cmd.floorFinish;
        break;
      }
      case 'addOpening': {
        const ra = next.rooms.find((x) => x.key === cmd.roomA);
        if (!ra) return { ok: false, error: `Unknown room "${cmd.roomA}"` };
        if (cmd.kind === 'door') {
          if (!cmd.roomB || !next.rooms.some((x) => x.key === cmd.roomB)) {
            return { ok: false, error: `Door requires valid roomB` };
          }
          next.doors.push({ between: [cmd.roomA, cmd.roomB], at: cmd.at, width: cmd.width, style: 'wood' });
        } else {
          ra.windows.push({ side: cmd.side ?? 'back', at: cmd.at, width: cmd.width, sill: 0.9, height: 1.2, style: 'grille' });
        }
        break;
      }
      case 'placeAsset': {
        const r = next.rooms.find((x) => x.key === cmd.roomKey);
        if (!r) return { ok: false, error: `Unknown room "${cmd.roomKey}"` };
        if (registry && !cmd.assetId.startsWith('proc:') && !registry.has(cmd.assetId)) {
          return { ok: false, error: `Unknown asset "${cmd.assetId}"` };
        }
        const [ox, , oz] = cmd.position;
        if (ox < 0 || ox > r.w || oz < 0 || oz > r.d) {
          return { ok: false, error: `Position [${ox}, ${oz}] outside room "${r.key}" (${r.w}x${r.d})` };
        }
        r.objects.push({
          id: nextObjectId(r),
          assetId: cmd.assetId,
          position: cmd.position,
          rotation: cmd.rotation ?? [0, 0, 0],
          scale: cmd.scale ?? [1, 1, 1],
          interactive: cmd.interactive ?? true,
        });
        break;
      }
      case 'transformAsset': {
        const r = next.rooms.find((x) => x.key === cmd.roomKey);
        if (!r || !r.objects[cmd.index]) return { ok: false, error: `Object not found in "${cmd.roomKey}"[${cmd.index}]` };
        const o = r.objects[cmd.index]!;
        if (cmd.position) {
          const [ox, , oz] = cmd.position;
          if (ox < 0 || ox > r.w || oz < 0 || oz > r.d) {
            return { ok: false, error: `Position [${ox}, ${oz}] outside room "${r.key}"` };
          }
          o.position = cmd.position;
        }
        if (cmd.rotation) o.rotation = cmd.rotation;
        if (cmd.scale) o.scale = cmd.scale;
        break;
      }
      case 'removeAsset': {
        const r = next.rooms.find((x) => x.key === cmd.roomKey);
        if (!r || !r.objects[cmd.index]) return { ok: false, error: `Object not found in "${cmd.roomKey}"[${cmd.index}]` };
        r.objects.splice(cmd.index, 1);
        break;
      }
      case 'duplicateAsset': {
        const r = next.rooms.find((x) => x.key === cmd.roomKey);
        const source = r?.objects[cmd.index];
        if (!r || !source) return { ok: false, error: `Object not found in "${cmd.roomKey}"[${cmd.index}]` };
        r.objects.push({ ...structuredClone(source), id: nextObjectId(r), position: [source.position[0] + cmd.offset[0], source.position[1] + cmd.offset[1], source.position[2] + cmd.offset[2]] });
        break;
      }
      case 'replaceAsset': {
        const r = next.rooms.find((x) => x.key === cmd.roomKey);
        const source = r?.objects[cmd.index];
        if (!r || !source) return { ok: false, error: `Object not found in "${cmd.roomKey}"[${cmd.index}]` };
        if (registry && !cmd.assetId.startsWith('proc:') && !registry.has(cmd.assetId)) return { ok: false, error: `Unknown asset "${cmd.assetId}"` };
        source.assetId = cmd.assetId;
        break;
      }
      case 'removeRoom': {
        if (cmd.key === next.entrance.room) return { ok: false, error: 'Cannot remove entrance room' };
        const index = next.rooms.findIndex((room) => room.key === cmd.key);
        if (index < 0) return { ok: false, error: `Unknown room "${cmd.key}"` };
        if (next.doors.some((door) => door.between.includes(cmd.key))) return { ok: false, error: `Remove openings attached to "${cmd.key}" first` };
        next.rooms.splice(index, 1);
        break;
      }
      case 'updateOpening': {
        if (cmd.kind === 'door') {
          const index = next.doors.findIndex((door) => door.between[0] === cmd.roomA && door.between[1] === cmd.roomB);
          if (index < 0 || cmd.index !== 0) return { ok: false, error: 'Door not found' };
          if (cmd.at !== undefined) next.doors[index]!.at = cmd.at;
          if (cmd.width !== undefined) next.doors[index]!.width = cmd.width;
        } else {
          const room = next.rooms.find((item) => item.key === cmd.roomA);
          const opening = room?.windows[cmd.index];
          if (!room || !opening) return { ok: false, error: 'Window not found' };
          if (cmd.at !== undefined) opening.at = cmd.at;
          if (cmd.width !== undefined) opening.width = cmd.width;
        }
        break;
      }
      case 'removeOpening': {
        if (cmd.kind === 'door') {
          const index = next.doors.findIndex((door) => door.between[0] === cmd.roomA && door.between[1] === cmd.roomB);
          if (index < 0 || cmd.index !== 0) return { ok: false, error: 'Door not found' };
          next.doors.splice(index, 1);
        } else {
          const room = next.rooms.find((item) => item.key === cmd.roomA);
          if (!room || !room.windows[cmd.index]) return { ok: false, error: 'Window not found' };
          room.windows.splice(cmd.index, 1);
        }
        break;
      }
      case 'addInteractionAnchor': {
        const room = next.rooms.find((item) => item.key === cmd.roomKey);
        if (!room) return { ok: false, error: `Unknown room "${cmd.roomKey}"` };
        if (room.spots.some((spot) => spot.id === cmd.id)) return { ok: false, error: `Duplicate interaction anchor "${cmd.id}"` };
        room.spots.push({ id: cmd.id, position: cmd.position });
        break;
      }
      case 'setMaterial': {
        if (cmd.paint) next.paints = [cmd.paint];
        if (cmd.roomKey && cmd.floorFinish) {
          const r = next.rooms.find((x) => x.key === cmd.roomKey);
          if (!r) return { ok: false, error: `Unknown room "${cmd.roomKey}"` };
          r.floorFinish = cmd.floorFinish;
        }
        break;
      }
      case 'setLighting': {
        const r = next.rooms.find((x) => x.key === cmd.roomKey);
        if (!r) return { ok: false, error: `Unknown room "${cmd.roomKey}"` };
        if (r.lights.length === 0) {
          r.lights.push({ position: [r.w / 2, 2.4, r.d / 2], color: cmd.color ?? '#ffd8a8', intensity: cmd.intensity ?? 3.0, distance: cmd.distance ?? 6, castShadow: false });
        } else {
          if (cmd.color) r.lights[0]!.color = cmd.color;
          if (cmd.intensity) r.lights[0]!.intensity = cmd.intensity;
          if (cmd.distance) r.lights[0]!.distance = cmd.distance;
        }
        break;
      }
      case 'createFunctionalZone': {
        if (next.rooms.some((r) => r.key === cmd.key)) return { ok: false, error: `Room "${cmd.key}" already exists` };
        if (cmd.x + cmd.w > next.width + 1e-3 || cmd.z + cmd.d > next.depth + 1e-3) {
          return { ok: false, error: `Zone "${cmd.key}" exceeds apartment bounds` };
        }
        next.rooms.push({
          key: cmd.key,
          type: 'living',
          label: cmd.label ?? cmd.zoneType,
          x: cmd.x,
          z: cmd.z,
          w: cmd.w,
          d: cmd.d,
          edges: { front: 'open', back: 'open', left: 'open', right: 'open' },
          windows: [],
          objects: [],
          variants: [],
          lights: [],
          spots: [],
        });
        break;
      }
    }

    const beforeValidation = validateTemplate(this.template, registry);
    const validation = validateTemplate(next, registry);
    const knownErrors = new Set(beforeValidation.issues.filter((issue) => issue.severity === 'error').map((issue) => `${issue.code}:${issue.message}`));
    const introduced = validation.issues.find((issue) => issue.severity === 'error' && !knownErrors.has(`${issue.code}:${issue.message}`));
    if (introduced) return { ok: false, error: introduced.message, validation };
    this.undoStack.push(this.template);
    this.redoStack = [];
    this.template = next;
    return { ok: true, validation };
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.template);
    this.template = prev;
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.template);
    this.template = next;
    return true;
  }

  describeForAI(registry?: AssetRegistry) {
    return {
      label: this.template.label,
      dimensions: { width: this.template.width, depth: this.template.depth, area: +(this.template.width * this.template.depth).toFixed(2) },
      entrance: this.template.entrance,
      rooms: this.template.rooms.map((r) => ({
        key: r.key,
        type: r.type,
        bounds: { x: r.x, z: r.z, w: r.w, d: r.d },
        floorFinish: r.floorFinish,
        edges: r.edges,
        objects: r.objects.map((o, idx) => ({ index: idx, assetId: o.assetId, position: o.position, rotation: o.rotation })),
      })),
      doors: this.template.doors,
      validation: this.validate(registry),
      availableAssets: registry
        ? registry.assets.filter((a) => a.category === 'furniture' || a.category === 'props').map((a) => ({ id: a.id, category: a.category }))
        : [],
    };
  }

  exportJSON(): string {
    return JSON.stringify(this.template, null, 2);
  }
}
