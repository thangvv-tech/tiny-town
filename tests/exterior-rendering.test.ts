import { describe, expect, it } from 'vitest';
import { exteriorRenderGroups } from '../packages/world-renderer/src/Building.tsx';
import { buildWorld } from '@scene-kit/world-engine';
import { loadWorld, registry } from './helpers.ts';

describe('exterior rendering', () => {
  it('renders each configured exterior model in exactly one appropriate group', () => {
    const config = loadWorld('room404-demo');
    config.exterior.objects.push({ id: 'animated-cat', assetId: 'animals.vuena-animals.animal-cat', position: [0, 0, 10], scale: [2, 1, 1], interactive: false, animation: 'sit' });
    const reg = registry();
    const layout = buildWorld(config, reg);
    const groups = exteriorRenderGroups(layout, reg);
    const cat = groups.animated.find(({ piece }) => piece.key === 'ext:animated-cat');
    expect(cat?.piece.scale).toEqual([2, 1, 1]);
    expect(cat?.animation).toBe('sit');
    expect([...groups.front, ...groups.back].some((piece) => piece.key === 'ext:animated-cat')).toBe(false);
    for (const piece of layout.pieces.filter((p) => p.role === 'exterior' && !p.assetId.startsWith('proc:'))) {
      const count = [...groups.front, ...groups.back].filter((p) => p.key === piece.key).length + groups.animated.filter((p) => p.piece.key === piece.key).length;
      expect(count, piece.key).toBe(1);
    }
  });
});
