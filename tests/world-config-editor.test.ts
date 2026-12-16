import { describe, expect, it } from 'vitest';
import { readJson, registry } from './helpers.ts';
import { WorldConfigSession } from '../packages/world-engine/src/worldConfigEditor.ts';

describe('world config editor', () => {
  it('edits, undoes and round-trips a complete world without mutating its source', () => {
    const original = readJson('configs/worlds/room404-demo.json');
    const session = new WorldConfigSession(original, registry());
    const floor = session.world.floors[0]!;
    const room = floor.rooms[0]!;
    const before = room.position[0];
    session.updateRoom(floor.id, room.id, { position: [before + 1, room.position[1], room.position[2]] });
    expect(session.world.floors[0]!.rooms[0]!.position[0]).toBe(before + 1);
    expect(original.floors[0].rooms[0].position[0]).toBe(before);
    expect(session.undo()).toBe(true);
    expect(session.world.floors[0]!.rooms[0]!.position[0]).toBe(before);
    expect(session.redo()).toBe(true);
    const restored = new WorldConfigSession(JSON.parse(session.exportJSON()), registry());
    expect(restored.world).toEqual(session.world);
  });
  it('places an animal, survives save/load, and supports undo/redo', () => {
    const session = new WorldConfigSession(readJson('configs/worlds/room404-demo.json'), registry());
    const floor = session.world.floors[0]!;
    const room = floor.rooms[0]!;
    const animal = {
      assetId: 'animals.quaternius-ultimate.husky',
      position: [1, 0, 1],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      interactive: false,
      animation: 'Idle',
    };
    session.addObject(floor.id, room.id, animal);
    expect(session.world.floors[0]!.rooms[0]!.objects.at(-1)).toMatchObject(animal);
    expect(session.undo()).toBe(true);
    expect(session.world.floors[0]!.rooms[0]!.objects).not.toContainEqual(expect.objectContaining({ assetId: animal.assetId }));
    expect(session.redo()).toBe(true);
    const restored = new WorldConfigSession(JSON.parse(session.exportJSON()), registry());
    expect(restored.world.floors[0]!.rooms[0]!.objects.at(-1)).toMatchObject(animal);
  });

  it('edits a single unit without changing other instances of its template', () => {
    const session = new WorldConfigSession(readJson('configs/worlds/ktt-404.json'), registry());
    const floor = session.world.floors.find((f) => f.units.length >= 2)!;
    const [first, second] = floor.units;
    const oldTemplate = first!.template;
    session.updateUnitTemplate(floor.id, first!.id, (template) => {
      template.label = 'Edited apartment';
    });
    const updated = session.world.floors.find((f) => f.id === floor.id)!;
    expect(updated.units[0]!.template).not.toBe(oldTemplate);
    expect(updated.units[1]!.template).toBe(second!.template);
    expect((session.world.templates[updated.units[0]!.template] as { label: string }).label).toBe('Edited apartment');
    session.undo();
    expect(session.world.floors.find((f) => f.id === floor.id)!.units[0]!.template).toBe(oldTemplate);
  });
  it('isolates draft runtime identity from the production world', async () => {
    const { prepareWorldDraft } = await import('../packages/world-engine/src/worldConfigEditor.ts');
    const source = readJson('configs/worlds/room404-demo.json');
    const draft = prepareWorldDraft(source, registry());
    expect(draft.id).toBe(`draft-${source.id}`);
    expect(source.id).not.toBe(draft.id);
  });
  it('rejects automatic placement if no valid position exists', () => {
    const session = new WorldConfigSession(readJson('configs/worlds/room404-demo.json'), registry());
    const floor = session.world.floors[0]!;
    const room = floor.rooms[0]!;
    const before = session.exportJSON();
    const result = session.addObjectAutomatically(floor.id, room.id, 'unknown.asset');
    expect(result.changed).toBe(false);
    expect(result.diagnostics.join('\n')).toContain('unknown asset');
    expect(session.exportJSON()).toBe(before);
  });
  it('adds, transforms and removes room objects', () => {
    const session = new WorldConfigSession(readJson('configs/worlds/room404-demo.json'), registry());
    const floor = session.world.floors[0]!;
    const room = floor.rooms[0]!;
    const count = room.objects.length;
    session.addObject(floor.id, room.id, { assetId: 'furniture.kenney-furniture.chair', position: [1, 0, 1] });
    session.updateObject(floor.id, room.id, count, { position: [2, 0, 1] });
    expect(session.world.floors[0]!.rooms[0]!.objects[count]!.position).toEqual([2, 0, 1]);
    session.removeObject(floor.id, room.id, count);
    expect(session.world.floors[0]!.rooms[0]!.objects).toHaveLength(count);
  });

  it('moves a room into shared-wall alignment and undo restores compiled walls', () => {
    const source = readJson('configs/worlds/room404-demo.json');
    source.construction = 'procedural';
    source.connections = [];
    source.verticalLinks = [];
    source.exterior = { spots: [] };
    source.simulation = { entry: '' };
    source.laneZ = 1;
    source.floors = [
      {
        id: 'ground',
        buildingId: 'building-0',
        elevation: 0,
        height: 3,
        slab: 0.3,
        rooms: [
          { id: 'a', type: 'living', laneZ: 1, position: [0, 0, 0], size: [2, 2.7, 2], edges: { right: 'wall' } },
          { id: 'b', type: 'living', laneZ: 1, position: [3, 0, 0], size: [2, 2.7, 2], edges: { left: 'wall' } },
        ],
      },
    ];
    const session = new WorldConfigSession(source, registry());
    const before = session
      .compile()
      .architecture!.walls.map((wall) => wall.rooms.filter(Boolean).sort().join('|'))
      .filter(Boolean);
    const result = session.moveRoom('ground', 'b', 2, 0);
    const after = session
      .compile()
      .architecture!.walls.map((wall) => wall.rooms.filter(Boolean).sort().join('|'))
      .filter(Boolean);
    expect(result.diagnostics).not.toContainEqual(expect.stringContaining('overlap'));
    expect(after).toContain('a|b');
    expect(before).not.toContain('a|b');
    session.undo();
    expect(
      session
        .compile()
        .architecture!.walls.map((wall) => wall.rooms.filter(Boolean).sort().join('|'))
        .filter(Boolean),
    ).toEqual(before);
  });

  it('keeps invalid overlap and reports diagnostics instead of throwing', () => {
    const session = new WorldConfigSession(readJson('configs/worlds/room404-demo.json'), registry());
    const floor = session.world.floors[0]!;
    const [first, second] = floor.rooms;
    const result = session.moveRoom(floor.id, second!.id, first!.position[0], first!.position[2]);
    expect(result.changed).toBe(true);
    expect(result.diagnostics.join('\n')).toContain('overlap');
  });

  it('edits polygon vertices with snapped config coordinates', () => {
    const source = readJson('configs/worlds/room404-demo.json');
    source.construction = 'procedural';
    const session = new WorldConfigSession(source, registry());
    const floor = session.world.floors[0]!;
    const room = floor.rooms[0]!;
    expect(session.addPolygonVertex(floor.id, room.id, 1, [9.04, 0.96]).changed).toBe(true);
    expect(session.world.floors[0]!.rooms[0]!.polygon![1]).toEqual([9, 1]);
    expect(session.movePolygonVertex(floor.id, room.id, 1, [9.16, 1.24]).changed).toBe(true);
    expect(session.world.floors[0]!.rooms[0]!.polygon![1]).toEqual([9.2, 1.2]);
  });

  it('updates building and floor data, exits, lights, and vertical links with undo', () => {
    const session = new WorldConfigSession(readJson('configs/worlds/room404-demo.json'), registry());
    const floor = session.world.floors[0]!;
    const room = floor.rooms[0]!;
    expect(session.updateBuilding('building-0', { origin: [1, 0, 2], rotation: 30 }).changed).toBe(true);
    expect(session.updateFloor(floor.id, { name: 'Half floor', elevation: 0.6, height: 2.4 }).changed).toBe(true);
    expect(session.setExits([room.id]).changed).toBe(true);
    expect(session.addLight(floor.id, room.id, { position: [1, 2, 1] }).changed).toBe(true);
    expect(
      session.addVerticalLink({
        id: 'lift',
        type: 'elevator',
        floors: [floor.id, session.world.floors[1]!.id],
        traversal: { waitSeconds: 3, secondsPerFloor: 4 },
        waitSeconds: 3,
        secondsPerFloor: 4,
      }).changed,
    ).toBe(true);
    expect(session.world.buildings[0]!.rotation).toBe(30);
    expect(session.world.floors[0]!.elevation).toBe(0.6);
    expect(session.world.exits).toEqual([room.id]);
    expect(session.world.floors[0]!.rooms[0]!.lights).toHaveLength(room.lights.length + 1);
    expect(session.undo()).toBe(true);
    expect(session.world.verticalLinks.some((link) => link.id === 'lift')).toBe(false);
  });
});
