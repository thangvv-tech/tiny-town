import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildRuntimeWorldContext,
  buildWorld,
  buildWorldContext,
  INTERIOR_PROFILES,
  placeProfileFurniture,
  WorldConfig,
  WorldDesignSession,
} from '@scene-kit/world-engine';
import { registry } from './helpers.ts';
import { editorTemplates } from '../apps/asset-studio/src/editorTemplates.ts';

describe('Room404 redesign world, placement & context', () => {
  it('rejects procedural assets without a real prop catalog', async () => {
    const { instantiatePrefabWorld, ApartmentTemplate } = await import('@scene-kit/world-engine');
    const template = ApartmentTemplate.parse({ label: 'Test', width: 4, depth: 5.2, rooms: [{ key: 'main', type: 'living', x: 0, z: 0, w: 4, d: 5.2, objects: [{ assetId: 'proc:wood-wardrobe', position: [1, 0, 1] }] }], entrance: { room: 'main', at: 2 } });
    expect(() => instantiatePrefabWorld(template, registry(), { x: 10, z: 20 })).toThrow(/unknown procedural prop/);
  });

  it('compiles every built-in template for the 3D editor', async () => {
    const { instantiatePrefabWorld, ApartmentTemplate } = await import('@scene-kit/world-engine');
    const config = JSON.parse(readFileSync('configs/worlds/ktt-404.json', 'utf8'));
    const failures: string[] = [];
    for (const [name, raw] of Object.entries(editorTemplates)) {
      try {
        const session = WorldDesignSession.fromJSON(ApartmentTemplate.parse(raw));
        expect(session.validate(registry()).errors).toEqual([]);
        const template = session.template;
        const result = instantiatePrefabWorld(template, registry(), { id: 'editor-preview', apartmentId: 'editor-apartment', x: 10, z: 20, props: config.props });
        expect(result.layout.rooms.length).toBeGreaterThan(0);
        expect(result.issues).toEqual([]);
        const entrance = result.layout.architecture!.connections.find((connection) => connection.id === 'editor-apartment:entrance');
        expect(entrance?.rooms).toContain('editor-circulation');
        expect(entrance?.position[2]).toBeCloseTo(20 + template.depth);
      } catch (error) {
        failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('loads ktt-404 with 8 templates and diverse interior profiles without layout errors', () => {
    const raw = JSON.parse(readFileSync('configs/worlds/ktt-404.json', 'utf8'));
    const cfg = WorldConfig.parse(raw);
    expect(Object.keys(cfg.templates).length).toBeGreaterThanOrEqual(8);
    expect(Object.keys(INTERIOR_PROFILES).length).toBeGreaterThanOrEqual(8);

    const layout = buildWorld(cfg, registry());
    expect(layout.rooms.length).toBeGreaterThan(20);
  });

  it('places profile-specific furniture deterministically and prevents collisions/lane blocking', () => {
    const specs = INTERIOR_PROFILES['modern-minimalist']!.furnishings;
    const a = placeProfileFurniture({ w: 4.0, d: 5.2, laneZ: 3.8 }, [], specs, 42);
    const b = placeProfileFurniture({ w: 4.0, d: 5.2, laneZ: 3.8 }, [], specs, 42);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);

    // Compact room where oversized furniture would block laneZ=1.0 should skip/omit safely
    const compact = placeProfileFurniture({ w: 1.5, d: 2.0, laneZ: 1.0 }, [], specs, 42);
    expect(compact.length).toBe(0);
  });

  it('builds a valid WorldContext and RuntimeWorldContext for Story Director', () => {
    const raw = JSON.parse(readFileSync('configs/worlds/ktt-404.json', 'utf8'));
    const cfg = WorldConfig.parse(raw);
    const layout = buildWorld(cfg, registry());
    const ctx = buildWorldContext(layout);
    const rt = buildRuntimeWorldContext(layout, { simTime: 61200, weather: 'clear', agents: [] });

    expect(ctx.worldId).toBe('ktt-404');
    expect(ctx.floors.length).toBe(6);
    expect(ctx.units.length).toBeGreaterThanOrEqual(10);
    expect(ctx.locations['apartment.404']).toBeDefined();
    expect(ctx.locations['rooftop.garden']).toBeDefined();
    expect(ctx.locations['lobby.security']).toBeDefined();
    expect(ctx.rooms.every((r) => r.capabilities.length > 0)).toBe(true);
    expect(rt.revision).toBe(2);
    expect(rt.supportedActions).toContain('goto');
    expect(rt.weather).toBe('clear');
  });

  it('supports 2D multi-row topology, open-plan zones, and prefab translation', () => {
    const raw = JSON.parse(readFileSync('configs/worlds/ktt-404.json', 'utf8'));
    const cfg = WorldConfig.parse(raw);
    const layout = buildWorld(cfg, registry());

    const aptRooms = layout.rooms.filter((r) => r.id.startsWith('apt-202-'));
    expect(aptRooms.length).toBe(6);
    const zStarts = new Set(aptRooms.map((r) => +r.min[2].toFixed(2)));
    expect(zStarts.size).toBeGreaterThanOrEqual(2);

    // Verify open-plan connections between entry, kitchen, and living exist
    const openEdges = layout.architecture?.connections.filter(
      (c) => c.kind === 'open' && c.rooms.some((r) => r?.startsWith('apt-202-')),
    );
    expect(openEdges?.length).toBeGreaterThanOrEqual(2);
  });
});

const GOLDEN_TEMPLATE = {
  label: 'Test Apartment',
  width: 8.4,
  depth: 5.2,
  paints: ['#f2eadc'],
  rooms: [
    { key: 'living', type: 'living', label: 'Living', x: 0, z: 0, w: 5, d: 4, objects: [], lights: [] },
    { key: 'bedroom', type: 'bedroom', label: 'Bedroom', x: 5, z: 0, w: 3.4, d: 4, objects: [], lights: [] },
    { key: 'wc', type: 'bathroom', label: 'WC', x: 0, z: 4, w: 2, d: 1.2, objects: [], lights: [] },
  ],
  doors: [{ between: ['living', 'bedroom'], at: 5, width: 0.85 }],
  entrance: { room: 'living', at: 2.5 },
};

describe('Prefab world instantiation', () => {
  it('compiles a production-valid apartment template through the authoritative world pipeline', async () => {
    const { instantiatePrefabWorld, ApartmentTemplate } = await import('@scene-kit/world-engine');
    const config = JSON.parse(readFileSync('configs/worlds/ktt-404.json', 'utf8'));
    const template = ApartmentTemplate.parse(config.templates['golden-one-bedroom-v1']);
    const result = instantiatePrefabWorld(template, registry(), { id: 'editor-preview', apartmentId: 'preview-a', x: 10, z: 20, props: config.props });
    expect(result.layout.rooms.map((room) => room.id)).toContain('preview-a-living');
    expect(result.layout.rooms.find((room) => room.id === 'preview-a-bedroom')?.min).toEqual([10, 0, 20]);
    expect(result.layout.config.laneZ).toBe(4.3);
    const session = WorldDesignSession.fromJSON(template);
    expect(() => instantiatePrefabWorld(session.template, registry(), { id: 'stable-id-preview', apartmentId: 'stable-id-a', x: 10, z: 20, props: config.props })).not.toThrow();
  });
});

describe('WorldDesignSession enhanced commands', () => {
  it('createFunctionalZone creates open-plan zone', () => {
    const s = WorldDesignSession.fromJSON({ ...GOLDEN_TEMPLATE, rooms: [GOLDEN_TEMPLATE.rooms[0]!], doors: [], entrance: { room: 'living', at: 2.5 } });
    // 'living' already exists — duplicate key should fail
    const dup = s.execute({ type: 'createFunctionalZone', key: 'living', label: 'Conflict', x: 0, z: 0, w: 1, d: 1, zoneType: 'dining' });
    expect(dup.ok).toBe(false);
    const res = s.execute({ type: 'createFunctionalZone', key: 'dining-zone', label: 'Dining Area', x: 0, z: 0, w: 2, d: 2, zoneType: 'dining' });
    expect(res.ok).toBe(true);
    const zone = s.template.rooms.find((r) => r.key === 'dining-zone');
    expect(zone).toBeDefined();
    expect(zone!.type).toBe('living');
    expect(zone!.edges?.front).toBe('open');
    expect(zone!.edges?.back).toBe('open');
  });

  it('workflow A: open, move furniture, change material, validate, save', () => {
    const raw = JSON.parse(readFileSync('configs/worlds/ktt-404.json', 'utf8'));
    const all = raw.templates as Record<string, unknown>;
    const s = WorldDesignSession.fromJSON(all['golden-one-bedroom-v1']!);

    // Move the bed
    const bedroom = s.template.rooms.find((r) => r.key === 'bedroom')!;
    const bedIdx = bedroom.objects.findIndex((o) => o.assetId === 'furniture.kenney-furniture.bed-single');
    expect(bedIdx).toBeGreaterThanOrEqual(0);
    const res = s.execute({ type: 'transformAsset', roomKey: 'bedroom', index: bedIdx, position: [1.0, 0, 1.5] });
    expect(res.ok).toBe(true);
    expect(s.template.rooms.find((r) => r.key === 'bedroom')!.objects[bedIdx]!.position[0]).toBe(1.0);

    // Change material
    const mat = s.execute({ type: 'setMaterial', roomKey: 'living', floorFinish: 'parquet', paint: '#e8ddd0' });
    expect(mat.ok).toBe(true);

    // Validate
    const v = s.validate(registry());
    expect(v.valid).toBe(true);

    // Undo twice: first undoes setMaterial, second undoes transformAsset
    s.undo();
    s.undo();
    expect(s.template.rooms.find((r) => r.key === 'bedroom')!.objects[bedIdx]!.position[0]).toBe(0.75);

    // Redo twice
    s.redo();
    s.redo();
    expect(s.template.rooms.find((r) => r.key === 'bedroom')!.objects[bedIdx]!.position[0]).toBe(1.0);

    // Export JSON is parseable
    const exported = JSON.parse(s.exportJSON()) as unknown;
    expect(exported).toBeTruthy();
  });

  it('rejects transformed furniture footprints that collide or cross room bounds', () => {
    const s = WorldDesignSession.fromJSON({
      label: 'Footprint Test', width: 4, depth: 4, paints: ['#f0ede8'],
      rooms: [{ key: 'main', type: 'living', x: 0, z: 0, w: 4, d: 4, objects: [], lights: [] }],
      doors: [], entrance: { room: 'main', at: 2 },
    });
    expect(s.execute({ type: 'placeAsset', roomKey: 'main', assetId: 'furniture.kenney-furniture.lounge-sofa', position: [0.4, 0, 0.4] }, registry()).ok).toBe(false);
    expect(s.execute({ type: 'placeAsset', roomKey: 'main', assetId: 'furniture.kenney-furniture.lounge-sofa', position: [2, 0, 2] }, registry()).ok).toBe(true);
    expect(s.execute({ type: 'placeAsset', roomKey: 'main', assetId: 'furniture.kenney-furniture.lounge-sofa', position: [2.1, 0, 2] }, registry()).ok).toBe(false);
  });

  it('executes batches atomically and undoes them as one action', () => {
    const s = WorldDesignSession.fromJSON({
      label: 'Batch Test', width: 4, depth: 4, paints: ['#f0ede8'],
      rooms: [{ key: 'main', type: 'living', x: 0, z: 0, w: 4, d: 4, objects: [], lights: [] }],
      doors: [], entrance: { room: 'main', at: 2 },
    });
    const failed = s.executeBatch([
      { type: 'placeAsset', roomKey: 'main', assetId: 'proc:potted-plant', position: [1, 0, 1] },
      { type: 'placeAsset', roomKey: 'main', assetId: 'proc:potted-plant', position: [99, 0, 1] },
    ]);
    expect(failed.ok).toBe(false);
    expect(s.template.rooms[0]!.objects).toHaveLength(0);
    expect(s.executeBatch([
      { type: 'placeAsset', roomKey: 'main', assetId: 'proc:potted-plant', position: [1, 0, 1] },
      { type: 'placeAsset', roomKey: 'main', assetId: 'proc:low-table', position: [3, 0, 3] },
    ]).ok).toBe(true);
    expect(s.template.rooms[0]!.objects).toHaveLength(2);
    expect(s.undo()).toBe(true);
    expect(s.template.rooms[0]!.objects).toHaveLength(0);
  });

  it('duplicates and replaces an asset through reversible shared commands', () => {
    const s = WorldDesignSession.fromJSON({ label: 'Asset Commands', width: 5, depth: 5, paints: ['#ffffff'], rooms: [{ key: 'main', type: 'living', x: 0, z: 0, w: 5, d: 5, objects: [{ assetId: 'proc:potted-plant', position: [1, 0, 1] }], lights: [] }], doors: [], entrance: { room: 'main', at: 2 } });
    expect(s.execute({ type: 'duplicateAsset', roomKey: 'main', index: 0, offset: [2, 0, 2] }).ok).toBe(true);
    expect(s.template.rooms[0]!.objects).toHaveLength(2);
    expect(s.execute({ type: 'replaceAsset', roomKey: 'main', index: 1, assetId: 'proc:low-table' }).ok).toBe(true);
    expect(s.template.rooms[0]!.objects[1]!.assetId).toBe('proc:low-table');
    s.undo();
    expect(s.template.rooms[0]!.objects[1]!.assetId).toBe('proc:potted-plant');
    expect(s.template.rooms[0]!.objects.map((object) => object.id)).toEqual(['main:object:0', 'main:object:1']);
  });

  it('workflow C: AI command sequence, detect invalid placement, correct, validate', () => {
    // Start with a valid single-room template, then reshape via commands
    const s = WorldDesignSession.fromJSON({
      label: 'AI Workflow Test',
      width: 6,
      depth: 5,
      paints: ['#f0ede8'],
      rooms: [{ key: 'main', type: 'living', label: 'Main', x: 0, z: 0, w: 6, d: 5, objects: [], lights: [] }],
      doors: [],
      entrance: { room: 'main', at: 3 },
    });

    // Create floor plan (replaces current)
    const fp = s.execute({ type: 'createFloorPlan', label: 'AI Apt', width: 6, depth: 5, paint: '#f0ede8' });
    expect(fp.ok).toBe(true);

    // Add a non-overlapping room (main covers 0,0,6,5 — study placed outside it at 3,3,3,2 would overlap main)
    // Rename main first to make space, or just use updateRoom
    const cr = s.execute({ type: 'updateRoom', key: 'main', w: 3, d: 3 });
    expect(cr.ok).toBe(true);
    const cr2 = s.execute({ type: 'createRoom', key: 'study', roomType: 'bedroom', label: 'Study', x: 3, z: 0, w: 3, d: 5 });
    expect(cr2.ok).toBe(true);

    // Try invalid placement (outside study bounds 3x5)
    const bad = s.execute({ type: 'placeAsset', roomKey: 'study', assetId: 'proc:potted-plant', position: [99, 0, 99] });
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/outside room/i);

    // Correct placement within study (3x5)
    const good = s.execute({ type: 'placeAsset', roomKey: 'study', assetId: 'proc:potted-plant', position: [1.5, 0, 2.0] });
    expect(good.ok).toBe(true);

    // Add a door (study only has one room — expect failure since roomB doesn't exist)
    const badDoor = s.execute({ type: 'addOpening', kind: 'door', roomA: 'study', roomB: 'nonexistent', at: 1.5, width: 0.85 });
    expect(badDoor.ok).toBe(false);

    // Validate
    const v = s.validate();
    expect(v.errors.length).toBe(0);

    // AI description
    const desc = s.describeForAI();
    expect(desc.rooms.some((r) => r.key === 'study')).toBe(true);
    expect(desc.validation.valid).toBe(true);
  });
});
