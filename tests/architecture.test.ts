import { describe, expect, it } from 'vitest';
import { buildWorld, expandUnits, WorldConfig } from '@scene-kit/world-engine';
import { Simulation, type ResidentDef } from '@scene-kit/simulation-engine';
import { loadWorld, configuredWorld, registry, residents } from './helpers.ts';

const reg = registry();
const issuesOf = (cfg: unknown) => {
  try {
    buildWorld(cfg, reg);
    return [];
  } catch (e) {
    return (e as { issues: string[] }).issues;
  }
};
const floor = (cfg: { floors: { id: string }[] }, id: string) => cfg.floors.find((f) => f.id === id) as Record<string, unknown[]> & { id: string };

describe('procedural architecture (Khu Tập Thể 404)', () => {
  const layout = buildWorld(configuredWorld(), reg);
  const arch = layout.architecture!;

  it('builds walls, openings and a continuous U-stair from topology', () => {
    expect(arch.walls.length).toBeGreaterThan(50);
    // 5 storeys between 6 levels -> 5 stair segments x 2 flights.
    expect(arch.flights).toHaveLength(10);
    expect(arch.landings).toHaveLength(5);
    for (const f of arch.flights) expect(Math.abs(f.to[1] - f.from[1])).toBeGreaterThan(1.4);
    // Apartment entrance wall (living room ↔ corridor) has an opening.
    const front = arch.walls.find((w) => w.rooms.includes('f2-aptA-living') && w.rooms.includes('f2-hall-left'))!;
    expect(front).toBeDefined();
    expect(front.openings.some((o) => o.id === 'apt-201:entrance')).toBe(true);
  });

  it('reaches every apartment and every floor from the street', () => {
    for (const a of layout.config.apartments) {
      const room = layout.rooms.find((r) => layout.config.floors.some((f) => f.rooms.some((x) => x.id === r.id && x.apartment === a.id)))!;
      expect(layout.nav.findPath('ext:sidewalk-left', room.centerNode), a.id).not.toBeNull();
    }
    const toRoof = layout.nav.findPath('ext:street-door', 'terrace')!;
    expect(toRoof.filter((n) => n.startsWith('stair:')).length).toBeGreaterThanOrEqual(5 * 6);
  });

  it('expands templates deterministically with per-unit variation', () => {
    const cfg = WorldConfig.parse(configuredWorld());
    const a = expandUnits(cfg, []);
    const b = expandUnits(cfg, []);
    expect(a).toEqual(b);
    // ktt-404 uses explicit rooms (no templates); apt-301 rooms are defined directly.
    const rooms = a.floors.flatMap((f) => f.rooms);
    const apt301 = rooms.filter((r) => r.apartment === 'apt-301').map((r) => r.id);
    expect(apt301).toEqual(['f3-aptA-bed', 'f3-aptA-living', 'f3-aptA-kitchen', 'f3-aptA-wc']);
    expect(a.apartments.find((x) => x.id === 'apt-404')).toMatchObject({ number: '404', label: 'Căn 404' });
  });

  it('rejects broken topology with specific issues', () => {
    let cfg = configuredWorld();
    // Move f3-aptA to overlap f3-aptB
    (floor(cfg, 'floor-3').rooms as { id: string; position: number[] }[]).find((r) => r.id === 'f3-aptA-living')!.position = [3.0, 0, 0];
    expect(issuesOf(cfg).join('\n')).toMatch(/overlap/);

    cfg = configuredWorld();
    floor(cfg, 'floor-4').elevation = 9.6 as never;
    expect(issuesOf(cfg).join('\n')).toMatch(/elevation 9.6/);

    cfg = configuredWorld();
    const hall = (floor(cfg, 'floor-2').rooms as { id: string; objects: unknown[] }[]).find((r) => r.id === 'f2-hall-left')!;
    hall.objects = [{ assetId: 'furniture.kenney-furniture.stool-bar', position: [1.5, 0, 0.3], interactive: false }]; // blocks apt-201:entrance at x=1.5
    expect(issuesOf(cfg).join('\n')).toMatch(/door apt-201:entrance: blocked/);

    cfg = configuredWorld();
    const hallBad = (floor(cfg, 'floor-2').rooms as { id: string; objects: unknown[] }[]).find((r) => r.id === 'f2-hall-left')!;
    (hallBad.objects as unknown[]) = [{ assetId: 'proc:spaceship', position: [1, 0, 0.5] }];
    expect(issuesOf(cfg).join('\n')).toMatch(/unknown procedural prop "proc:spaceship"/);

    cfg = configuredWorld();
    (floor(cfg, 'floor-2').rooms as { id: string; position: number[] }[]).find((r) => r.id === 'f2-stairs')!.position = [8.2, 0, 0];
    expect(issuesOf(cfg).join('\n')).toMatch(/must share the same footprint|overlap/);

    cfg = configuredWorld();
    (floor(cfg, 'floor-1').doors as { id?: string; at: number }[]).find((d) => d.id === 'guard-door')!.at = 20;
    expect(issuesOf(cfg).join('\n')).toMatch(/door guard-door: no wall/);
  });

  it('keeps the legacy module world building unchanged', () => {
    const legacy = buildWorld(loadWorld('room404-demo'), reg);
    expect(legacy.architecture).toBeNull();
    expect(legacy.rooms).toHaveLength(18);
  });
});

describe('apartment-aware simulation', () => {
  const layout = buildWorld(configuredWorld(), reg);
  const aptOf = new Map(layout.config.floors.flatMap((f) => f.rooms.map((r) => [r.id, r.apartment] as const)));

  it('spawns residents at home and never lets anyone into someone else’s apartment', () => {
    const sim = new Simulation(layout, residents(), { seed: 'private', startHour: 20 });
    for (const a of sim.agents) {
      const room = layout.nav.node(a.node).roomId!;
      // guards spawn in their room; apartment residents spawn in their apartment; shop/room residents spawn in that room
      const actual = a.role === 'guard' ? room : (aptOf.get(room) ?? room);
      expect(actual, a.id).toBe(a.home);
    }
    for (let i = 0; i < 8; i++)
      sim.handleLiveEvent({ id: `j${i}`, source: 'test', type: 'join', userId: `v${i}`, username: `Khách ${i}`, timestamp: 0, payload: {} });
    const slept = new Set<string>();
    for (let t = 0; t < 4 * 3600 * 10; t++) {
      sim.stepOnce();
      if (t % 10) continue;
      for (const a of sim.agents) {
        const room = layout.nav.node(a.node).roomId;
        const apt = room ? aptOf.get(room) : undefined;
        if (apt) expect(apt, `${a.id} in ${room}`).toBe(a.home);
        if (a.state === 'RESTING') slept.add(a.id);
      }
    }
    expect(slept.size).toBeGreaterThanOrEqual(4);
  });

  it('migrates a legacy snapshot without dropping residents', () => {
    const legacyResidents: ResidentDef[] = [
      { id: 'bac-tam', name: 'Bác Tâm', seed: 'guard-tam', role: 'guard', home: 'lobby' },
      { id: 'lan', name: 'Lan', seed: 'resident-lan', role: 'resident', home: 'apt-201' },
      { id: 'ngoc', name: 'Ngọc', seed: 'resident-ngoc', role: 'resident', home: 'commons' },
    ];
    const old = new Simulation(buildWorld(loadWorld('room404-demo'), reg), legacyResidents, { seed: 'old' });
    old.handleLiveEvent({ id: 'j', source: 'test', type: 'join', userId: 'u1', username: 'Khách', timestamp: 0, payload: {} });
    for (let i = 0; i < 600; i++) old.stepOnce();
    const snap = old.snapshot();

    const sim = new Simulation(layout, residents(), { seed: 'new' });
    const events: string[] = [];
    sim.on((e) => e.type === 'recovered' && events.push(`${e.agent}: ${e.reason}`));
    sim.restore(snap);
    const ids = sim.agents.map((a) => a.id).sort();
    expect(ids).toEqual([...new Set([...residents().map((r: ResidentDef) => r.id), 'visitor:u1'])].sort());
    expect(events.some((e) => e.startsWith('ngoc: migrated from room404-demo') && e.includes('apt-301'))).toBe(true);
    for (const a of sim.agents) expect(layout.nav.has(a.node), a.id).toBe(true);
    for (let i = 0; i < 3000; i++) sim.stepOnce();
  });
});
