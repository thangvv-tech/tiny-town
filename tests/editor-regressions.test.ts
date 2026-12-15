import { describe, expect, it } from 'vitest';
import { WorldDesignSession } from '@scene-kit/world-engine';
import { registry, loadWorld } from './helpers.ts';
import { editorTemplates } from '../apps/asset-studio/src/editorTemplates.ts';

function session() {
  return WorldDesignSession.fromJSON({
    label: 'Test', width: 8, depth: 4,
    rooms: [
      { key: 'a', type: 'living', x: 0, z: 0, w: 4, d: 4 },
      { key: 'b', type: 'bedroom', x: 4, z: 0, w: 4, d: 4 },
    ],
    doors: [], entrance: { room: 'a', at: 2 },
  });
}

describe('editor regressions', () => {
  it.each(['placeAsset', 'duplicateAsset'] as const)('assigns unique IDs after deletion for %s', (type) => {
    const editor = session();
    for (const x of [1, 2, 3]) expect(editor.execute({ type: 'placeAsset', roomKey: 'a', assetId: 'proc:potted-plant', position: [x, 0, 1] }).ok).toBe(true);
    expect(editor.execute({ type: 'removeAsset', roomKey: 'a', index: 1 }).ok).toBe(true);
    const command = type === 'placeAsset'
      ? { type, roomKey: 'a', assetId: 'proc:potted-plant', position: [2, 0, 1] }
      : { type, roomKey: 'a', index: 0, offset: [1, 0, 0] };
    expect(editor.execute(command).ok).toBe(true);
    const ids = editor.template.rooms[0]!.objects.map((object) => object.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rejects doors outside the shared wall and windows outside their wall', () => {
    const editor = session();
    expect(editor.execute({ type: 'addOpening', kind: 'door', roomA: 'a', roomB: 'b', at: 5, width: 1 }).ok).toBe(false);
    expect(editor.execute({ type: 'addOpening', kind: 'door', roomA: 'a', roomB: 'a', at: 2, width: 1 }).ok).toBe(false);
    expect(editor.execute({ type: 'addOpening', kind: 'window', roomA: 'a', side: 'back', at: 0, width: 1 }).ok).toBe(false);
    expect(editor.execute({ type: 'addOpening', kind: 'door', roomA: 'a', roomB: 'b', at: 2, width: 1 }).ok).toBe(true);
    expect(editor.execute({ type: 'addOpening', kind: 'window', roomA: 'a', side: 'back', at: 2, width: 1 }).ok).toBe(true);
    expect(editor.execute({ type: 'updateOpening', kind: 'door', roomA: 'a', roomB: 'b', index: 0, at: 5 }).ok).toBe(false);
    expect(editor.execute({ type: 'updateOpening', kind: 'window', roomA: 'a', index: 0, at: 4 }).ok).toBe(false);
    expect(editor.execute({ type: 'updateRoom', key: 'b', x: 4, z: 3 }).ok).toBe(false);
    expect(editor.validate().valid).toBe(true);
    editor.template.rooms[0]!.windows[0]!.at = -1;
    expect(editor.validate().issues.some((issue) => issue.code === 'invalid-window')).toBe(true);
  });

  it('strict validation rejects out-of-room solid non-interactive objects', () => {
    const raw = structuredClone(editorTemplates['studio-s']);
    raw.rooms.find((room) => room.key === 'main')!.objects.find((object) => object.assetId === 'proc:wood-wardrobe')!.position[0] = 0.1;
    const editor = WorldDesignSession.fromJSON(raw);
    expect(editor.validate(registry()).valid).toBe(true);
    const result = editor.validateForRuntime(registry(), loadWorld('ktt-404').props);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('extends outside room');
    expect(editor.execute({ type: 'validatePrefab' }, registry(), loadWorld('ktt-404').props).ok).toBe(false);
    expect(editor.undo()).toBe(false);
  });

  it('does not pretend to save or create history for validation commands', () => {
    const editor = session();
    expect(editor.execute({ type: 'savePrefab' }).ok).toBe(false);
    expect(editor.execute({ type: 'validatePrefab' }).ok).toBe(false);
    expect(editor.undo()).toBe(false);
  });

  it('preserves redo history when a batch fails after a successful command', () => {
    const editor = session();
    expect(editor.execute({ type: 'setMaterial', paint: '#123456' }).ok).toBe(true);
    expect(editor.undo()).toBe(true);
    expect(editor.executeBatch([{ type: 'setMaterial', paint: '#654321' }, { type: 'removeRoom', key: 'missing' }]).ok).toBe(false);
    expect(editor.redo()).toBe(true);
    expect(editor.template.paints).toEqual(['#123456']);
  });
});
