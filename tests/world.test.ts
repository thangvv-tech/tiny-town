import { describe, expect, it } from 'vitest';
import { buildWorld, subtractRects, WorldValidationError } from '@scene-kit/world-engine';
import { loadWorld, registry } from './helpers.ts';

const reg = registry();

describe('world generation', () => {
  const layout = buildWorld(loadWorld('room404-demo'), reg);

  it('builds the demo building from configuration', () => {
    expect(layout.floors.map((f) => f.id)).toEqual(['floor-1', 'floor-2', 'floor-3', 'floor-4', 'roof']);
    const furnished = layout.rooms.filter((r) => ['apartment', 'living', 'reception'].includes(r.type));
    expect(furnished.length).toBeGreaterThanOrEqual(6);
    expect(layout.rooms.some((r) => r.type === 'corridor')).toBe(true);
    expect(layout.rooms.some((r) => r.type === 'rooftop')).toBe(true);
    expect(layout.signs.some((s) => s.text === '404')).toBe(true);
    expect(layout.pieces.every((p) => reg.has(p.assetId))).toBe(true);
  });

  it('is deterministic', () => {
    const again = buildWorld(loadWorld('room404-demo'), reg);
    expect(again.pieces).toEqual(layout.pieces);
    expect(again.nav.edges()).toEqual(layout.nav.edges());
  });

  it('connects every room, across floors via stairs', () => {
    for (const r of layout.rooms) expect(layout.nav.findPath('lobby', r.centerNode), r.id).not.toBeNull();
    const path = layout.nav.findPath('lobby', 'terrace')!;
    expect(path.some((n) => n.startsWith('stairs-1:'))).toBe(true);
    expect(path.some((n) => n.startsWith('stairs-3:'))).toBe(true);
    expect(layout.nav.findPath('apt-301', 'ext:sidewalk-left')).not.toBeNull();
  });

  it('never routes through partition walls: same-floor hops only cross at doorways', () => {
    for (const [a, b] of layout.nav.edges()) {
      const na = layout.nav.node(a);
      const nb = layout.nav.node(b);
      if (na.roomId && nb.roomId && na.roomId !== nb.roomId && Math.abs(na.position[1] - nb.position[1]) < 0.1) {
        throw new Error(`edge ${a} -> ${b} jumps rooms without a doorway node`);
      }
    }
  });

  it('rejects unknown asset references', () => {
    const cfg = loadWorld('room404-demo');
    cfg.floors[0].rooms[0].objects.push({ assetId: 'furniture.nope.ghost', position: [1, 0, 1] });
    expect(() => buildWorld(cfg, reg)).toThrow(/unknown asset "furniture.nope.ghost"/);
  });

  it('rejects overlapping rooms, out-of-room furniture and blocked lanes', () => {
    const cfg = loadWorld('room404-demo');
    cfg.floors[0].rooms[1].position = [3, 0, 0];
    cfg.floors[0].rooms[0].objects.push({ assetId: 'furniture.kenney-furniture.lounge-sofa', position: [3.9, 0, 1] });
    cfg.floors[0].rooms[0].objects.push({ assetId: 'furniture.kenney-furniture.kitchen-fridge', position: [2, 0, 3] });
    try {
      buildWorld(cfg, reg);
      throw new Error('should fail');
    } catch (e) {
      expect(e).toBeInstanceOf(WorldValidationError);
      const msg = (e as WorldValidationError).issues.join('\n');
      expect(msg).toMatch(/overlap/);
      expect(msg).toMatch(/outside room lobby/);
      expect(msg).toMatch(/blocks the walking lane/);
    }
  });

  it('rejects interaction approaches that pass through furniture', () => {
    const cfg = loadWorld('room404-demo');
    const commons = cfg.floors.flatMap((f: { rooms: { id: string }[] }) => f.rooms).find((r: { id: string }) => r.id === 'commons');
    commons.objects.push({ assetId: 'furniture.kenney-furniture.table-coffee', position: [1.5, 0, 1.75] });
    expect(() => buildWorld(cfg, reg)).toThrow(/approach from lane crosses/);
  });

  it('ignores wall/ceiling-mounted pieces for walking, but not the same piece on the floor', () => {
    const cfg = loadWorld('room404-demo');
    const lobby = cfg.floors[0].rooms.find((r: { id: string }) => r.id === 'lobby');
    lobby.objects.push({ assetId: 'furniture.kenney-furniture.ceiling-fan', position: [1, 2.4, 3] });
    expect(() => buildWorld(cfg, reg)).not.toThrow();
    lobby.objects.at(-1).position = [1, 0, 3];
    expect(() => buildWorld(cfg, reg)).toThrow(/blocks the walking lane/);
  });

  it('subtracts slab openings', () => {
    const parts = subtractRects([0, 0, 4, 4], [[3, 0, 4, 2]]);
    const area = parts.reduce((n, [x0, z0, x1, z1]) => n + (x1 - x0) * (z1 - z0), 0);
    expect(area).toBe(14);
  });
});
