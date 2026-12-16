import type { AssetRegistry } from '@scene-kit/asset-core';
import { buildWorld, WorldValidationError, type WorldLayout } from './layout.ts';
import {
  Floor,
  PlacedObject,
  Room,
  RoomLight,
  WorldConfig,
  DoorSpec,
  VerticalLink,
  type WallOverride,
  WindowSpec,
  type WorldConfig as World,
} from './schema.ts';
import { ApartmentTemplate, type ApartmentTemplate as Template } from './templates.ts';

export interface WorldConfigCommandResult {
  diagnostics: string[];
  changed: boolean;
}

const message = (error: unknown) => (error instanceof WorldValidationError ? error.issues : [error instanceof Error ? error.message : String(error)]);
const snap = (value: number) => Math.round(value * 10) / 10;
const point = (value: unknown): [number, number] | null =>
  Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) ? [snap(Number(value[0])), snap(Number(value[1]))] : null;

export function prepareWorldDraft(input: unknown, registry: AssetRegistry): World {
  const parsed = WorldConfig.parse(input);
  buildWorld(parsed, registry);
  return { ...parsed, id: `draft-${parsed.id}` };
}

/** Pure-config command session. Geometry always comes from buildWorld. */
export class WorldConfigSession {
  world: World;
  private past: World[] = [];
  private future: World[] = [];
  private registry: AssetRegistry;
  private readonly props: World['props'];

  constructor(input: unknown, registry: AssetRegistry, props: World['props'] = {}) {
    this.registry = registry;
    this.props = props;
    this.world = WorldConfig.parse(input);
  }

  private change(edit: (world: World) => string | void): WorldConfigCommandResult {
    try {
      const next = structuredClone(this.world);
      const rejected = edit(next);
      if (rejected) return { changed: false, diagnostics: [rejected, ...this.diagnostics()] };
      const parsed = WorldConfig.parse(next);
      this.past.push(this.world);
      this.world = parsed;
      this.future = [];
      return { changed: true, diagnostics: this.diagnostics() };
    } catch (error) {
      return { changed: false, diagnostics: [...message(error), ...this.diagnostics()] };
    }
  }

  private floor(world: World, id: string) {
    return world.floors.find((floor) => floor.id === id);
  }
  private room(world: World, floorId: string, roomId: string) {
    return this.floor(world, floorId)?.rooms.find((room) => room.id === roomId);
  }
  private unique(world: World, id: string) {
    return !world.buildings.some((b) => b.id === id) && !world.floors.some((f) => f.id === id) && !world.floors.some((f) => f.rooms.some((r) => r.id === id));
  }

  diagnostics(): string[] {
    try {
      buildWorld(this.world, this.registry, { props: this.props });
      return [];
    } catch (error) {
      return message(error);
    }
  }

  compile(): WorldLayout {
    const issues: string[] = [];
    return buildWorld(this.world, this.registry, { draftIssues: issues, props: this.props });
  }
  exportJSON() {
    return JSON.stringify(this.world, null, 2);
  }

  replace(input: unknown): WorldConfigCommandResult {
    try {
      return this.change((world) => {
        Object.assign(world, WorldConfig.parse(input));
      });
    } catch (error) {
      return { changed: false, diagnostics: message(error) };
    }
  }

  undo(): boolean {
    const previous = this.past.pop();
    if (!previous) return false;
    this.future.push(this.world);
    this.world = previous;
    return true;
  }
  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(this.world);
    this.world = next;
    return true;
  }

  addBuilding(input: { id: string; origin?: [number, number, number]; rotation?: number }): WorldConfigCommandResult {
    return this.change((world) => {
      if (!input.id || !this.unique(world, input.id)) return `building ${input.id}: id already exists or is empty`;
      world.buildings.push({ id: input.id, origin: input.origin ?? [0, 0, 0], rotation: input.rotation ?? 0 });
    });
  }
  removeBuilding(id: string): WorldConfigCommandResult {
    return this.change((world) => {
      if (world.buildings.length < 2) return 'cannot remove last building';
      if (!world.buildings.some((building) => building.id === id)) return `unknown building ${id}`;
      world.buildings = world.buildings.filter((building) => building.id !== id);
      world.floors = world.floors.filter((floor) => floor.buildingId !== id);
    });
  }
  updateBuilding(id: string, patch: { origin?: [number, number, number]; rotation?: number }): WorldConfigCommandResult {
    return this.change((world) => {
      const building = world.buildings.find((item) => item.id === id);
      if (!building) return `unknown building ${id}`;
      if (patch.origin && !patch.origin.every(Number.isFinite)) return `invalid building origin ${id}`;
      if (patch.rotation !== undefined && !Number.isFinite(patch.rotation)) return `invalid building rotation ${id}`;
      Object.assign(building, patch);
    });
  }
  renameBuilding(id: string, nextId: string): WorldConfigCommandResult {
    return this.change((world) => {
      const building = world.buildings.find((item) => item.id === id);
      if (!building) return `unknown building ${id}`;
      if (!nextId || (nextId !== id && !this.unique(world, nextId))) return `building ${nextId}: id already exists or is empty`;
      building.id = nextId;
      world.floors.forEach((floor) => {
        if (floor.buildingId === id) floor.buildingId = nextId;
      });
    });
  }

  addFloor(input: { id: string; buildingId: string; elevation: number; height?: number; slab?: number; name?: string }): WorldConfigCommandResult {
    return this.change((world) => {
      if (!input.id || !this.unique(world, input.id)) return `floor ${input.id}: id already exists or is empty`;
      if (!world.buildings.some((building) => building.id === input.buildingId) && input.buildingId !== 'site') return `unknown building ${input.buildingId}`;
      world.floors.push(
        Floor.parse({
          id: input.id,
          buildingId: input.buildingId,
          elevation: input.elevation,
          height: input.height ?? 3,
          slab: input.slab ?? 0.3,
          name: input.name,
          rooms: [],
        }),
      );
    });
  }
  removeFloor(id: string): WorldConfigCommandResult {
    return this.change((world) => {
      if (world.floors.length < 2) return 'cannot remove last floor';
      if (!this.floor(world, id)) return `unknown floor ${id}`;
      world.floors = world.floors.filter((floor) => floor.id !== id);
      world.verticalLinks = world.verticalLinks.filter((link) => !('floors' in link) || !link.floors?.includes(id));
    });
  }
  updateFloor(id: string, patch: { name?: string; elevation?: number; height?: number }): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, id);
      if (!floor) return `unknown floor ${id}`;
      if (patch.elevation !== undefined && !Number.isFinite(patch.elevation)) return `invalid floor elevation ${id}`;
      if (patch.height !== undefined && (!Number.isFinite(patch.height) || patch.height <= 0)) return `invalid floor height ${id}`;
      Object.assign(floor, patch);
    });
  }

  addUnit(floorId: string, input: { id: string; template: string; x: number; z?: number; entranceTo: string; label?: string }): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      if (!input.id || floor.units.some((unit) => unit.id === input.id)) return `unit ${input.id}: id already exists or is empty`;
      if (!world.templates[input.template]) return `unknown template ${input.template}`;
      floor.units.push({ ...input, z: input.z ?? 0 });
    });
  }
  removeUnit(floorId: string, id: string): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      if (!floor.units.some((unit) => unit.id === id)) return `unknown unit ${id}`;
      floor.units = floor.units.filter((unit) => unit.id !== id);
    });
  }

  addRoom(
    floorId: string,
    input: {
      id: string;
      type?: Room['type'];
      position?: [number, number, number];
      size?: [number, number, number];
      polygon?: [number, number][];
      label?: string;
    },
  ): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      if (!input.id || !this.unique(world, input.id)) return `room ${input.id}: id already exists or is empty`;
      const polygon = input.polygon?.map(point);
      if (polygon?.some((p) => !p)) return `room ${input.id}: polygon needs x/z pairs`;
      const poly = polygon as [number, number][] | undefined;
      const xs = poly?.map((p) => p[0]) ?? [],
        zs = poly?.map((p) => p[1]) ?? [];
      const position = input.position ?? (poly ? [Math.min(...xs), 0, Math.min(...zs)] : [0, 0, 0]);
      const size =
        input.size ??
        (poly ? [Math.max(...xs) - Math.min(...xs), floor.height - floor.slab, Math.max(...zs) - Math.min(...zs)] : [3, floor.height - floor.slab, 3]);
      floor.rooms.push(Room.parse({ id: input.id, type: input.type ?? 'living', label: input.label, position, size, polygon: poly }));
    });
  }
  removeRoom(floorId: string, id: string): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      if (!floor.rooms.some((room) => room.id === id)) return `unknown room ${id}`;
      floor.rooms = floor.rooms.filter((room) => room.id !== id);
      floor.doors = floor.doors.filter((door) => !door.between.includes(id));
      world.wallOverrides = world.wallOverrides.filter((override) => !override.rooms.includes(id));
    });
  }
  moveRoom(floorId: string, id: string, x: number, z: number): WorldConfigCommandResult {
    return this.change((world) => {
      const room = this.room(world, floorId, id);
      if (!room || !Number.isFinite(x) || !Number.isFinite(z)) return `invalid room move ${floorId}/${id}`;
      const dx = snap(x) - room.position[0],
        dz = snap(z) - room.position[2];
      room.position = [snap(x), room.position[1], snap(z)];
      if (room.polygon) room.polygon = room.polygon.map(([px, pz]) => [snap(px + dx), snap(pz + dz)]);
    });
  }
  resizeRoom(floorId: string, id: string, width: number, depth: number): WorldConfigCommandResult {
    return this.change((world) => {
      const room = this.room(world, floorId, id);
      if (!room || !Number.isFinite(width) || !Number.isFinite(depth) || width <= 0 || depth <= 0) return `invalid room size ${floorId}/${id}`;
      if (room.polygon) return `room ${id}: resize rectangle only; edit polygon vertices instead`;
      room.size = [snap(width), room.size[1], snap(depth)];
    });
  }
  addPolygonVertex(floorId: string, id: string, index: number, value: [number, number]): WorldConfigCommandResult {
    return this.editPolygon(floorId, id, (polygon) => polygon.splice(Math.max(0, Math.min(index, polygon.length)), 0, value));
  }
  movePolygonVertex(floorId: string, id: string, index: number, value: [number, number]): WorldConfigCommandResult {
    return this.editPolygon(floorId, id, (polygon) => {
      if (!polygon[index]) throw new Error(`unknown polygon vertex ${index}`);
      polygon[index] = value;
    });
  }
  deletePolygonVertex(floorId: string, id: string, index: number): WorldConfigCommandResult {
    return this.editPolygon(floorId, id, (polygon) => {
      if (polygon.length <= 3) throw new Error('polygon needs at least three vertices');
      if (!polygon[index]) throw new Error(`unknown polygon vertex ${index}`);
      polygon.splice(index, 1);
    });
  }
  private editPolygon(floorId: string, id: string, edit: (polygon: [number, number][]) => void): WorldConfigCommandResult {
    return this.change((world) => {
      const room = this.room(world, floorId, id);
      if (!room) return `unknown room ${floorId}/${id}`;
      const polygon: [number, number][] = room.polygon
        ? room.polygon.map(([x, z]) => [x, z] as [number, number])
        : [
            [room.position[0], room.position[2]],
            [room.position[0] + room.size[0], room.position[2]],
            [room.position[0] + room.size[0], room.position[2] + room.size[2]],
            [room.position[0], room.position[2] + room.size[2]],
          ];
      edit(polygon);
      room.polygon = polygon.map(([x, z]) => [snap(x), snap(z)]);
      const xs = room.polygon.map((p) => p[0]),
        zs = room.polygon.map((p) => p[1]);
      room.position = [Math.min(...xs), room.position[1], Math.min(...zs)];
      room.size = [Math.max(...xs) - Math.min(...xs), room.size[1], Math.max(...zs) - Math.min(...zs)];
    });
  }

  addDoor(floorId: string, input: DoorSpec): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      floor.doors.push(input);
    });
  }
  addOpeningOnWall(floorId: string, wallKey: string, kind: 'door' | 'window', offset: number, width: number): WorldConfigCommandResult {
    return this.change((world) => {
      if (!Number.isFinite(offset) || !Number.isFinite(width) || width <= 0) return 'invalid opening offset or width';
      const layout = this.compile();
      const wall = layout.architecture?.walls.find((item) => item.key === wallKey && item.floorId === floorId);
      if (!wall) return `unknown wall ${wallKey}`;
      const rooms = wall.rooms.filter((room): room is string => room !== null);
      if (!rooms.length) return `wall ${wallKey} has no room`;
      if (kind === 'door') {
        const floor = this.floor(world, floorId);
        if (!floor) return `unknown floor ${floorId}`;
        floor.doors.push(DoorSpec.parse({ id: `door-${floor.doors.length + 1}`, between: [rooms[0]!, rooms[1] ?? 'exterior'], at: offset, width }));
      } else {
        const room = this.room(world, floorId, rooms[0]!);
        if (!room) return `unknown room ${floorId}/${rooms[0]}`;
        const [a, b] = wall.points;
        const side =
          Math.abs(a[1] - b[1]) < 0.001
            ? Math.abs(a[1] - room.position[2]) < 0.001
              ? 'front'
              : 'back'
            : Math.abs(a[0] - room.position[0]) < 0.001
              ? 'left'
              : 'right';
        room.windows.push(WindowSpec.parse({ side, at: offset, width }));
      }
    });
  }
  removeDoor(floorId: string, id: string): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      const i = floor.doors.findIndex((door) => door.id === id);
      if (i < 0) return `unknown door ${id}`;
      floor.doors.splice(i, 1);
    });
  }
  addWindow(floorId: string, roomId: string, input: typeof WindowSpec._output): WorldConfigCommandResult {
    return this.change((world) => {
      const room = this.room(world, floorId, roomId);
      if (!room) return `unknown room ${floorId}/${roomId}`;
      room.windows.push(input);
    });
  }
  removeWindow(floorId: string, roomId: string, index: number): WorldConfigCommandResult {
    return this.change((world) => {
      const room = this.room(world, floorId, roomId);
      if (!room || !room.windows[index]) return `unknown window ${floorId}/${roomId}/${index}`;
      room.windows.splice(index, 1);
    });
  }
  setWallOverride(input: WallOverride): WorldConfigCommandResult {
    return this.change((world) => {
      const key = input.id ?? input.rooms.slice().sort().join('|');
      const i = world.wallOverrides.findIndex((item) => (item.id ?? item.rooms.slice().sort().join('|')) === key);
      if (i < 0) world.wallOverrides.push(input);
      else world.wallOverrides[i] = input;
    });
  }
  addVoid(floorId: string, input: { id: string; polygon: [number, number][]; spansFloors?: string[] }): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      floor.voids.push({ ...input, polygon: input.polygon.map(([x, z]) => [snap(x), snap(z)]) });
    });
  }
  removeVoid(floorId: string, id: string): WorldConfigCommandResult {
    return this.change((world) => {
      const floor = this.floor(world, floorId);
      if (!floor) return `unknown floor ${floorId}`;
      const i = floor.voids.findIndex((item) => item.id === id);
      if (i < 0) return `unknown void ${id}`;
      floor.voids.splice(i, 1);
    });
  }
  addVerticalLink(input: VerticalLink): WorldConfigCommandResult {
    return this.change((world) => {
      if (world.verticalLinks.some((link) => link.id === input.id)) return `vertical link ${input.id}: id already exists`;
      world.verticalLinks.push(input);
    });
  }
  editVerticalLink(id: string, patch: Partial<VerticalLink>): WorldConfigCommandResult {
    return this.change((world) => {
      const index = world.verticalLinks.findIndex((item) => item.id === id);
      if (index < 0) return `unknown vertical link ${id}`;
      world.verticalLinks[index] = VerticalLink.parse({ ...world.verticalLinks[index], ...patch });
    });
  }
  removeVerticalLink(id: string): WorldConfigCommandResult {
    return this.change((world) => {
      const index = world.verticalLinks.findIndex((item) => item.id === id);
      if (index < 0) return `unknown vertical link ${id}`;
      world.verticalLinks.splice(index, 1);
    });
  }
  setEntry(entry: string): WorldConfigCommandResult {
    return this.change((world) => {
      if (!entry) return 'entry is empty';
      world.entry = entry;
    });
  }
  setExits(exits: string[]): WorldConfigCommandResult {
    return this.change((world) => {
      if (exits.some((exit) => !exit)) return 'exit is empty';
      world.exits = [...new Set(exits)];
    });
  }
  addLight(floorId: string, roomId: string, light: unknown): WorldConfigCommandResult {
    return this.change((world) => {
      const room = this.room(world, floorId, roomId);
      if (!room) return `unknown room ${floorId}/${roomId}`;
      room.lights.push(RoomLight.parse(light));
    });
  }
  updateLight(floorId: string, roomId: string, index: number, patch: Record<string, unknown>): WorldConfigCommandResult {
    return this.change((world) => {
      const light = this.room(world, floorId, roomId)?.lights[index];
      if (!light) return `unknown light ${floorId}/${roomId}/${index}`;
      Object.assign(light, RoomLight.parse({ ...light, ...patch }));
    });
  }
  removeLight(floorId: string, roomId: string, index: number): WorldConfigCommandResult {
    return this.change((world) => {
      const lights = this.room(world, floorId, roomId)?.lights;
      if (!lights?.[index]) return `unknown light ${floorId}/${roomId}/${index}`;
      lights.splice(index, 1);
    });
  }
  setPresentation(patch: { camera?: unknown; lighting?: unknown }): WorldConfigCommandResult {
    return this.change((world) => {
      Object.assign(world, patch);
    });
  }

  updateRoom(floorId: string, roomId: string, patch: Partial<Room>) {
    return this.change((world) => {
      const room = this.room(world, floorId, roomId);
      if (!room) return `unknown room ${floorId}/${roomId}`;
      Object.assign(room, patch);
    });
  }
  addObject(floorId: string, roomId: string, object: unknown) {
    return this.change((world) => {
      const room = this.room(world, floorId, roomId);
      if (!room) return `unknown room ${floorId}/${roomId}`;
      room.objects.push(PlacedObject.parse(object));
    });
  }
  updateObject(floorId: string, roomId: string, index: number, patch: Partial<Room['objects'][number]>) {
    return this.change((world) => {
      const object = this.room(world, floorId, roomId)?.objects[index];
      if (!object) return `unknown object ${index}`;
      Object.assign(object, patch);
    });
  }
  removeObject(floorId: string, roomId: string, index: number) {
    return this.change((world) => {
      const objects = this.room(world, floorId, roomId)?.objects;
      if (!objects?.[index]) return `unknown object ${index}`;
      objects.splice(index, 1);
    });
  }
  updateUnitTemplate(floorId: string, unitId: string, edit: (template: Template) => void) {
    return this.change((world) => {
      const unit = this.floor(world, floorId)?.units.find((item) => item.id === unitId);
      if (!unit) return `unknown unit ${floorId}/${unitId}`;
      const name = `editor-${floorId}-${unitId}`;
      const template = ApartmentTemplate.parse(world.templates[unit.template]);
      edit(template);
      world.templates[name] = ApartmentTemplate.parse(template);
      unit.template = name;
    });
  }
  addObjectAutomatically(floorId: string, roomId: string, assetId: string, unitId?: string): WorldConfigCommandResult {
    if (!this.registry.has(assetId)) return { changed: false, diagnostics: [`unknown asset ${assetId}`, ...this.diagnostics()] };
    const room = unitId
      ? (() => {
          const unit = this.floor(this.world, floorId)?.units.find((item) => item.id === unitId);
          return unit ? ApartmentTemplate.parse(this.world.templates[unit.template]).rooms.find((item) => item.key === roomId) : undefined;
        })()
      : this.room(this.world, floorId, roomId);
    if (!room) return { changed: false, diagnostics: [`unknown room ${floorId}/${roomId}`, ...this.diagnostics()] };
    const width = 'w' in room ? room.w : room.size[0],
      depth = 'd' in room ? room.d : room.size[2];
    for (let x = 0.5; x < width; x += 0.5)
      for (let z = 0.5; z < depth; z += 0.5) {
        const object = PlacedObject.parse({ assetId, position: [x, 0, z] });
        const candidate = new WorldConfigSession(this.world, this.registry);
        const result = unitId
          ? candidate.updateUnitTemplate(floorId, unitId, (template) => template.rooms.find((item) => item.key === roomId)!.objects.push(object))
          : candidate.addObject(floorId, roomId, object);
        if (result.changed && !result.diagnostics.length)
          return unitId
            ? this.updateUnitTemplate(floorId, unitId, (template) => template.rooms.find((item) => item.key === roomId)!.objects.push(object))
            : this.addObject(floorId, roomId, object);
      }
    return { changed: false, diagnostics: ['No valid placement', ...this.diagnostics()] };
  }
}
