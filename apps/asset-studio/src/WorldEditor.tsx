import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { MapControls, OrthographicCamera } from '@react-three/drei';
import { NeutralToneMapping, PCFShadowMap, SRGBColorSpace } from 'three';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { assetUrl, setMaterialPalette } from '@scene-kit/character-engine/three';
import { instantiatePrefabWorld, objectFootprint, WorldDesignSession, type DesignCommand } from '@scene-kit/world-engine';
import { Building, type RenderAtmos } from '@scene-kit/world-renderer';
import palette from '../../../configs/art/palette.json';
import ktt404 from '../../../configs/worlds/ktt-404.json';
import { editorTemplates } from './editorTemplates';

type TemplatesMap = Record<string, unknown>;
const STORAGE_KEY = 'room404:editor-prefabs';

function loadSavedPrefabs(): TemplatesMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as TemplatesMap) : {};
  } catch {
    return {};
  }
}

const ROOM_COLORS: Record<string, string> = {
  bedroom: '#2d4a6e',
  bathroom: '#3a5a7e',
  living: '#1e3a2f',
  kitchen: '#3a2e1e',
  lobby: '#2a2a2a',
  balcony: '#1e3a1e',
  dining: '#1e3a2f',
  study: '#2a3a4e',
  lounge: '#1e3a2f',
  storage: '#2a2a2a',
  utility: '#2a2a2a',
};

const ROOM_TYPES = ['bedroom', 'bathroom', 'living', 'kitchen', 'lobby', 'balcony'] as const;

type SelectCb = (roomKey: string, objIdx: number) => void;

/** Invisible hit-planes at every object position for 3D raycast selection. */
function SelectionOverlay({
  layout,
  template,
  registry,
  selectedRoom,
  selectedObjIdx,
  onSelect,
}: {
  layout: NonNullable<ReturnType<typeof instantiatePrefabWorld>>['layout'];
  template: WorldDesignSession['template'];
  registry: AssetRegistry;
  selectedRoom: string | null;
  selectedObjIdx: number | null;
  onSelect: SelectCb;
}) {
  const hits = useMemo(
    () =>
      template.rooms.flatMap((room) =>
        room.objects.flatMap((object, objIdx) => {
          const piece = layout.pieces.find((candidate) => candidate.key === `editor-apartment-${room.key}:${object.id ?? objIdx}`);
          if (!piece) return [];
          const dim = registry.has(piece.assetId) ? registry.get(piece.assetId).dimensions : null;
          const sx = (dim?.width ?? 0.6) * piece.scale[0];
          const sy = (dim?.height ?? 1.0) * piece.scale[1];
          const sz = (dim?.depth ?? 0.6) * piece.scale[2];
          return [{ roomKey: room.key, objIdx, pos: piece.position, sx, sy, sz }];
        }),
      ),
    [layout, template, registry],
  );

  const selPiece = selectedObjIdx !== null && selectedRoom ? hits.find((h) => h.roomKey === selectedRoom && h.objIdx === selectedObjIdx) : null;

  return (
    <>
      {hits.map((h, i) => (
        <mesh
          key={i}
          position={[h.pos[0], h.pos[1] + h.sy / 2, h.pos[2]]}
          onPointerDown={(e) => {
            e.stopPropagation();
            onSelect(h.roomKey, h.objIdx);
          }}
        >
          <boxGeometry args={[h.sx, h.sy, h.sz]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}
      {selPiece && (
        <mesh position={[selPiece.pos[0], selPiece.pos[1] + selPiece.sy / 2, selPiece.pos[2]]}>
          <boxGeometry args={[selPiece.sx + 0.05, selPiece.sy + 0.05, selPiece.sz + 0.05]} />
          <meshBasicMaterial color="#58a6ff" transparent opacity={0.18} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}

function SceneReady({ onReady }: { onReady: () => void }) {
  const frames = useRef(0);
  useFrame(() => {
    if (++frames.current === 2) onReady();
  });
  return null;
}

function EditorWorldCanvas({
  compiled,
  template,
  registry,
  night,
  lowWalls,
  fitToken,
  selectedRoom,
  selectedObjIdx,
  onSelect,
  onReady,
}: {
  compiled: NonNullable<ReturnType<typeof instantiatePrefabWorld>>;
  template: WorldDesignSession['template'];
  registry: AssetRegistry;
  night: boolean;
  lowWalls: boolean;
  fitToken: number;
  selectedRoom: string | null;
  selectedObjIdx: number | null;
  onSelect: SelectCb;
  onReady: () => void;
}) {
  const atmos = useRef<RenderAtmos>({ night: night ? 1 : 0, rain: 0, weather: 'clear', hour: night ? 22 : 14 });
  useEffect(() => {
    setMaterialPalette(palette.materials);
    atmos.current = { night: night ? 1 : 0, rain: 0, weather: 'clear', hour: night ? 22 : 14 };
  }, [night]);
  const rooms = compiled.layout.rooms.filter((room) => room.id.startsWith('editor-apartment-'));
  const minX = Math.min(...rooms.map((room) => room.min[0]));
  const maxX = Math.max(...rooms.map((room) => room.max[0]));
  const minZ = Math.min(...rooms.map((room) => room.min[2]));
  const maxZ = Math.max(...rooms.map((room) => room.max[2]));
  const center: [number, number, number] = [(minX + maxX) / 2, 1.5, (minZ + maxZ) / 2];
  const span = Math.max(maxX - minX, maxZ - minZ);
  return (
    <Canvas
      shadows={{ type: PCFShadowMap }}
      gl={{ antialias: true, outputColorSpace: SRGBColorSpace, toneMapping: NeutralToneMapping, preserveDrawingBuffer: true }}
    >
      <color attach="background" args={[night ? '#12151f' : '#cfe4f2']} />
      <hemisphereLight args={['#ffffff', '#555566', night ? 0.3 : 1]} />
      <directionalLight position={[span, span * 1.5, span]} intensity={night ? 0.4 : 1.8} color={night ? '#8fa6ff' : '#ffffff'} castShadow />
      <OrthographicCamera
        makeDefault
        position={[center[0] + span, span * 1.4, center[2] + span]}
        zoom={Math.max(55, 240 / Math.max(1, span))}
        key={`camera-${fitToken}`}
      />
      <MapControls target={center} enableDamping />
      <Suspense fallback={null}>
        <Building
          layout={compiled.layout}
          registry={registry}
          atmos={atmos}
          art={palette}
          visibility={{
            cameraMode: 'apartment',
            focusFloor: 'ground',
            focusRoom: null,
            focusApartment: 'editor-apartment',
            isolate: true,
            lowWalls,
            exterior: false,
          }}
          doorOpenness={() => 0}
        />
        <SceneReady onReady={onReady} />
      </Suspense>
      <SelectionOverlay
        layout={compiled.layout}
        template={template}
        registry={registry}
        selectedRoom={selectedRoom}
        selectedObjIdx={selectedObjIdx}
        onSelect={onSelect}
      />
    </Canvas>
  );
}

export function WorldEditor({ registry }: { registry: AssetRegistry }) {
  const initialTemplates = useMemo(() => ({ ...(editorTemplates as TemplatesMap), ...loadSavedPrefabs() }), []);
  const [templateNames, setTemplateNames] = useState<string[]>(() => Object.keys(initialTemplates));
  const [selectedPrefab, setSelectedPrefab] = useState<string>('golden-one-bedroom-v1');
  const [session, setSession] = useState<WorldDesignSession>(() =>
    WorldDesignSession.fromJSON(initialTemplates['golden-one-bedroom-v1'] ?? Object.values(initialTemplates)[0]),
  );
  const sessions = useRef<Record<string, WorldDesignSession>>({});
  const revisions = useRef<Record<string, number>>({});
  const serverIds = useRef(new Set<string>());
  const selectionRequest = useRef(0);
  useEffect(() => {
    let active = true;
    void fetch('/api/prefabs')
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const entries = (await response.json()).prefabs as { id: string; revision: number }[];
        if (!active) return;
        serverIds.current = new Set(entries.map((entry) => entry.id));
        for (const entry of entries) revisions.current[entry.id] = entry.revision;
        setTemplateNames((names) => [...new Set([...names, ...entries.map((entry) => entry.id)])]);
      })
      .catch(() => {
        if (active) setStatusMsg('Could not load server prefabs');
      });
    return () => {
      active = false;
    };
  }, []);
  const [tick, setTick] = useState(0);
  const [fitToken, setFitToken] = useState(0);
  const [readyScene, setReadyScene] = useState('');
  const [selectedRoom, setSelectedRoom] = useState<string>(() => session.template.rooms[0]?.key ?? 'main');
  const [selectedObjIdx, setSelectedObjIdx] = useState<number | null>(null);
  const [selectedSide, setSelectedSide] = useState<string | null>(null);
  const [assetSearch, setAssetSearch] = useState('');
  const [assetCategory, setAssetCategory] = useState<'all' | 'furniture' | 'props'>('all');
  const [assetTag, setAssetTag] = useState('');
  const [viewMode, setViewMode] = useState<'2d' | '3d-day' | '3d-night'>('2d');
  const [lowWalls, setLowWalls] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string>('Ready');
  const [aiCmdText, setAiCmdText] = useState<string>(
    JSON.stringify({ type: 'placeAsset', roomKey: 'living', assetId: 'proc:potted-plant', position: [2.5, 0, 1.5] }, null, 2),
  );
  const [showAddRoom, setShowAddRoom] = useState(false);
  const [newRoom, setNewRoom] = useState({ key: '', type: 'living', label: '', x: 0, z: 0, w: 3, d: 3 });
  const [newDoor, setNewDoor] = useState({ roomA: '', roomB: '', at: 1, width: 0.85 });
  const [newWindow, setNewWindow] = useState({ room: '', side: 'back', at: 1, width: 1.0 });
  const [gridSize, setGridSize] = useState(0.25);
  const [showCollisions, setShowCollisions] = useState(true);
  const [showNavigation, setShowNavigation] = useState(false);
  const [showInteractions, setShowInteractions] = useState(false);
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const [drag, setDrag] = useState<{
    kind: 'object' | 'room' | 'resize' | 'pan';
    roomKey: string;
    index?: number;
    startX: number;
    startZ: number;
    originalX: number;
    originalZ: number;
    originalW?: number;
    originalD?: number;
  } | null>(null);
  const [drawRoom, setDrawRoom] = useState(false);
  const [draftRoom, setDraftRoom] = useState<{ x: number; z: number; w: number; d: number } | null>(null);
  const [roomToolType, setRoomToolType] = useState<(typeof ROOM_TYPES)[number]>('living');
  const planRef = useRef<SVGSVGElement>(null);

  const refresh = () => setTick((t) => t + 1);
  const validation = session.validate(registry);
  const compiled = useMemo(() => {
    try {
      return {
        world: instantiatePrefabWorld(session.template, registry, {
          id: 'editor-preview',
          apartmentId: 'editor-apartment',
          x: 10,
          z: 20,
          props: ktt404.props,
          draft: true,
        }),
        error: null as string | null,
      };
    } catch (error) {
      return { world: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [session, registry, tick]);
  const activeRoom = session.template.rooms.find((r) => r.key === selectedRoom) ?? session.template.rooms[0];
  const activeObj = activeRoom && selectedObjIdx !== null ? (activeRoom.objects[selectedObjIdx] ?? null) : null;

  const runCmd = (cmd: DesignCommand) => {
    const res = session.execute(cmd, registry, ktt404.props);
    if (res.ok && cmd.type === 'addOpening') setSelectedSide(null);
    if (!res.ok) {
      setStatusMsg(`Rejected: ${res.error}`);
    } else {
      setStatusMsg(`Executed ${cmd.type}`);
      refresh();
    }
    return res;
  };

  const openPrefab = async (name: string) => {
    const request = ++selectionRequest.current;
    const all = { ...(editorTemplates as TemplatesMap), ...loadSavedPrefabs() };
    sessions.current[selectedPrefab] = session;
    let next = sessions.current[name];
    try {
      if (!next && serverIds.current.has(name) && !Object.hasOwn(loadSavedPrefabs(), name)) {
        const response = await fetch(`/api/prefabs/${encodeURIComponent(name)}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as { prefab: unknown; revision: number };
        next = WorldDesignSession.fromJSON(data.prefab);
        revisions.current[name] = data.revision;
      }
      next ??= all[name] ? WorldDesignSession.fromJSON(all[name]) : undefined;
      if (!next || request !== selectionRequest.current) return;
      setSelectedPrefab(name);
      setSession(next);
      setSelectedRoom(next.template.rooms[0]?.key ?? 'main');
      setSelectedObjIdx(null);
      setSelectedSide(null);
      setStatusMsg(`Loaded "${name}"`);
    } catch (error) {
      if (request === selectionRequest.current) setStatusMsg(`Load failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const savePrefab = async () => {
    const validation = session.validateForRuntime(registry, ktt404.props);
    if (!validation.valid) {
      setStatusMsg(`Save rejected: ${validation.errors.join('; ')}`);
      return;
    }
    const name = selectedPrefab;
    const prefab = structuredClone(session.template);
    try {
      const response = await fetch(`/api/prefabs/${encodeURIComponent(name)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prefab, expectedRevision: revisions.current[name] ?? null }),
      });
      if (response.status === 409) throw new Error('Prefab changed on server; draft preserved. Reload or save as a new prefab.');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = (await response.json()) as { revision: number };
      revisions.current[name] = result.revision;
      serverIds.current.add(name);
      const saved = loadSavedPrefabs();
      saved[name] = prefab;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      setTemplateNames((names) => (names.includes(name) ? names : [...names, name]));
      setStatusMsg(`Saved "${name}"`);
    } catch (error) {
      setStatusMsg(`Save failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const createNewPrefab = () => {
    selectionRequest.current++;
    const name = `custom-apt-${crypto.randomUUID()}`;
    const next = WorldDesignSession.fromJSON({
      label: `Custom Apartment (${name})`,
      width: 6.4,
      depth: 4.8,
      paints: ['#f2eadc'],
      rooms: [{ key: 'main', type: 'living', label: 'Main Room', x: 0, z: 0, w: 6.4, d: 4.8, objects: [], lights: [] }],
      doors: [],
      entrance: { room: 'main', at: 3.2 },
    });
    sessions.current[selectedPrefab] = session;
    setSelectedPrefab(name);
    setSession(next);
    setSelectedRoom('main');
    setSelectedObjIdx(null);
    setSelectedSide(null);
    setTemplateNames((prev) => (prev.includes(name) ? prev : [...prev, name]));
    setStatusMsg(`Created "${name}"`);
  };

  const assets = useMemo(
    () =>
      registry
        .query({ text: assetSearch, tags: assetTag ? [assetTag] : undefined })
        .filter((a) => (assetCategory === 'all' || a.category === assetCategory) && (a.category === 'furniture' || a.category === 'props'))
        .slice(0, 30),
    [registry, assetSearch, assetCategory, assetTag],
  );

  const scale = 72;
  const t = session.template;
  const roomKeys = t.rooms.map((r) => r.key);
  const snap = (value: number) => +(Math.round(value / gridSize) * gridSize).toFixed(3);
  const issueFor = (roomKey: string, index?: number) =>
    validation.issues?.some((issue) => issue.severity === 'error' && issue.roomKey === roomKey && (index === undefined || issue.objectIndex === index));
  const toLocal = (event: React.PointerEvent<SVGElement> | React.DragEvent<SVGElement>) => {
    const svg = planRef.current!;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: snap(point.x / scale - viewport.x), z: snap(point.y / scale - viewport.y) };
  };
  const finishDrag = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    const point = toLocal(event);
    if (drag.kind === 'object' && drag.index !== undefined) {
      const object = t.rooms.find((room) => room.key === drag.roomKey)?.objects[drag.index];
      if (object)
        runCmd({
          type: 'transformAsset',
          roomKey: drag.roomKey,
          index: drag.index,
          position: [snap(drag.originalX + point.x - drag.startX), object.position[1], snap(drag.originalZ + point.z - drag.startZ)],
        });
    }
    if (drag.kind === 'room')
      runCmd({ type: 'updateRoom', key: drag.roomKey, x: point.x - (drag.startX - drag.originalX), z: point.z - (drag.startZ - drag.originalZ) });
    if (drag.kind === 'resize')
      runCmd({ type: 'updateRoom', key: drag.roomKey, w: Math.max(gridSize, point.x - drag.originalX), d: Math.max(gridSize, point.z - drag.originalZ) });
    setDrag(null);
  };
  const completeRoomDraw = () => {
    if (!draftRoom) return;
    const room = {
      x: draftRoom.w < 0 ? draftRoom.x + draftRoom.w : draftRoom.x,
      z: draftRoom.d < 0 ? draftRoom.z + draftRoom.d : draftRoom.z,
      w: Math.abs(draftRoom.w),
      d: Math.abs(draftRoom.d),
    };
    if (room.w < 0.5 || room.d < 0.5) {
      setStatusMsg('Room must be at least 0.5m × 0.5m');
      setDraftRoom(null);
      return;
    }
    const key = `${roomToolType}-${t.rooms.length + 1}`;
    const result = runCmd({ type: 'createRoom', key, roomType: roomToolType, label: key, ...room });
    if (result.ok) {
      setSelectedRoom(key);
      setSelectedObjIdx(null);
    }
    setDraftRoom(null);
  };
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrag(null);
        setDraftRoom(null);
        setDrawRoom(false);
        setStatusMsg('Gesture cancelled');
      }
    };
    addEventListener('keydown', cancel);
    return () => removeEventListener('keydown', cancel);
  }, []);
  const fitPlan = () => {
    setViewport({ x: 0, y: 0, zoom: 1 });
    setFitToken((token) => token + 1);
  };
  const categoryAssets = useMemo(() => assets, [assets]);
  const roomCenter = (key: string): [number, number] => {
    const room = t.rooms.find((r) => r.key === key);
    return room ? [room.x + room.w / 2, room.z + room.d / 2] : [0, 0];
  };

  return (
    <>
      <style>{`.toolbar-sep { border-left: 1px solid var(--line); margin: 0 4px; height: 24px; align-self: center; }`}</style>
      <div style={{ display: 'grid', gridTemplateRows: '44px auto 1fr', height: 'calc(100vh - 52px)', overflow: 'hidden' }}>
        {/* Top Toolbar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', borderBottom: '1px solid #26303d', background: '#141a22' }}>
          <select value={selectedPrefab} onChange={(e) => openPrefab(e.target.value)} aria-label="Select Prefab">
            {templateNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <span style={{ display: 'flex', gap: 4 }}>
            <button title="Create a new prefab" onClick={createNewPrefab}>
              New Prefab
            </button>
            <button title="Save prefab" onClick={savePrefab}>
              Save Prefab
            </button>
            <button
              title="Copy prefab JSON"
              onClick={() => {
                navigator.clipboard?.writeText(session.exportJSON());
                setStatusMsg('Copied JSON');
              }}
            >
              Export JSON
            </button>
          </span>
          <span className="toolbar-sep" />
          <span style={{ display: 'flex', gap: 4 }}>
            <button
              title="Undo last edit"
              onClick={() => {
                if (session.undo()) {
                  setStatusMsg('Undo');
                  refresh();
                }
              }}
            >
              Undo
            </button>
            <button
              title="Redo last edit"
              onClick={() => {
                if (session.redo()) {
                  setStatusMsg('Redo');
                  refresh();
                }
              }}
            >
              Redo
            </button>
            <button title="Add room using form" onClick={() => setShowAddRoom((v) => !v)}>
              Add Room
            </button>
            <button
              title="Draw room on 2D plan"
              className={drawRoom ? 'on' : ''}
              onClick={() => {
                setDrawRoom((active) => !active);
                setDraftRoom(null);
              }}
            >
              Draw Room
            </button>
          </span>
          <span className="toolbar-sep" />
          <span style={{ display: 'flex', gap: 4 }}>
            <a
              title="Open prefab in game"
              href={`http://${location.hostname}:5173/?prefab=${encodeURIComponent(selectedPrefab)}&live=off`}
              target="_blank"
              rel="noreferrer"
            >
              Test in game
            </a>
            <button
              title="Copy scene JSON"
              onClick={() => {
                navigator.clipboard?.writeText(JSON.stringify(session.describeForAI(registry), null, 2));
                setStatusMsg('Copied scene JSON');
              }}
            >
              Copy Scene JSON
            </button>
          </span>
          <span className="toolbar-sep" />
          <span style={{ display: 'flex', gap: 4 }}>
            <button title="Fit to screen" onClick={fitPlan}>
              Fit
            </button>
            <button title="Show 2D floor plan" className={viewMode === '2d' ? 'on' : ''} onClick={() => setViewMode('2d')}>
              2D Plan
            </button>
            <button title="Show 3D daytime view" className={viewMode === '3d-day' ? 'on' : ''} onClick={() => setViewMode('3d-day')}>
              3D Day
            </button>
            <button title="Show 3D nighttime view" className={viewMode === '3d-night' ? 'on' : ''} onClick={() => setViewMode('3d-night')}>
              3D Night
            </button>
            <button title="Toggle wall height" className={lowWalls ? 'on' : ''} onClick={() => setLowWalls((value) => !value)}>
              {lowWalls ? 'Low Walls' : 'Full Walls'}
            </button>
          </span>
          <span className="toolbar-sep" />
          <span style={{ display: 'flex', gap: 4 }}>
            <select
              value={roomToolType}
              onChange={(event) => setRoomToolType(event.target.value as (typeof ROOM_TYPES)[number])}
              aria-label="Room drawing type"
              title="Room kind"
            >
              {ROOM_TYPES.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
            <label style={{ fontSize: 11 }}>
              Snap{' '}
              <select value={gridSize} onChange={(e) => setGridSize(+e.target.value)} aria-label="Snap grid size" title="Snap grid size">
                <option value={0.1}>0.1m</option>
                <option value={0.25}>0.25m</option>
                <option value={0.5}>0.5m</option>
                <option value={1}>1m</option>
              </select>
            </label>
            <button title="Show collision warnings" className={showCollisions ? 'on' : ''} onClick={() => setShowCollisions((x) => !x)}>
              Collisions
            </button>
            <button title="Show navigation paths" className={showNavigation ? 'on' : ''} onClick={() => setShowNavigation((x) => !x)}>
              Navigation
            </button>
            <button title="Show interaction points" className={showInteractions ? 'on' : ''} onClick={() => setShowInteractions((x) => !x)}>
              Interactions
            </button>
          </span>
          <span style={{ marginLeft: 'auto', fontSize: 12, color: validation.valid ? '#7fd18a' : '#ff7b72' }}>
            {validation.valid && !compiled.world?.issues.length ? 'Valid' : `${validation.errors.length + (compiled.world?.issues.length ?? 0)} Error(s)`} ·{' '}
            {statusMsg}
          </span>
        </div>

        {/* Add Room Form */}
        {showAddRoom && (
          <div
            style={{
              display: 'flex',
              gap: 8,
              padding: '8px 12px',
              background: '#1a2230',
              borderBottom: '1px solid #26303d',
              flexWrap: 'wrap',
              fontSize: 12,
              alignItems: 'center',
            }}
          >
            <b>New Room:</b>
            <input placeholder="key" value={newRoom.key} onChange={(e) => setNewRoom({ ...newRoom, key: e.target.value })} style={{ width: 80 }} />
            <select value={newRoom.type} onChange={(e) => setNewRoom({ ...newRoom, type: e.target.value })}>
              {ROOM_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
            <input placeholder="label" value={newRoom.label} onChange={(e) => setNewRoom({ ...newRoom, label: e.target.value })} style={{ width: 100 }} />
            <label>
              x <input type="number" step={0.1} value={newRoom.x} onChange={(e) => setNewRoom({ ...newRoom, x: +e.target.value })} style={{ width: 55 }} />
            </label>
            <label>
              z <input type="number" step={0.1} value={newRoom.z} onChange={(e) => setNewRoom({ ...newRoom, z: +e.target.value })} style={{ width: 55 }} />
            </label>
            <label>
              w <input type="number" step={0.1} value={newRoom.w} onChange={(e) => setNewRoom({ ...newRoom, w: +e.target.value })} style={{ width: 55 }} />
            </label>
            <label>
              d <input type="number" step={0.1} value={newRoom.d} onChange={(e) => setNewRoom({ ...newRoom, d: +e.target.value })} style={{ width: 55 }} />
            </label>
            <button
              onClick={() => {
                const res = runCmd({
                  type: 'createRoom',
                  key: newRoom.key,
                  roomType: newRoom.type as 'living',
                  label: newRoom.label || undefined,
                  x: newRoom.x,
                  z: newRoom.z,
                  w: newRoom.w,
                  d: newRoom.d,
                });
                if (res.ok) {
                  setShowAddRoom(false);
                  setSelectedRoom(newRoom.key);
                  setNewRoom({ key: '', type: 'living', label: '', x: 0, z: 0, w: 3, d: 3 });
                }
              }}
            >
              Create
            </button>
            <button onClick={() => setShowAddRoom(false)}>Cancel</button>
          </div>
        )}

        {/* Main 3-Column Workspace */}
        <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr 320px', overflow: 'hidden' }}>
          {/* Left: Hierarchy & Validation */}
          <aside style={{ borderRight: '1px solid #26303d', padding: 10, overflowY: 'auto', fontSize: 12 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>
              {t.label} ({t.width}m × {t.depth}m = {(t.width * t.depth).toFixed(1)} m²)
            </div>
            {t.rooms.map((r) => (
              <div key={r.key} style={{ marginBottom: 8 }}>
                <button
                  className={selectedRoom === r.key && selectedObjIdx === null ? 'on' : ''}
                  style={{ width: '100%', textAlign: 'left', fontWeight: 600 }}
                  onClick={() => {
                    setSelectedRoom(r.key);
                    setSelectedObjIdx(null);
                  }}
                >
                  {r.label ?? r.key} ({r.w}×{r.d}m)
                </button>
                <div style={{ paddingLeft: 10, marginTop: 2 }}>
                  {r.objects.map((o, idx) => (
                    <div
                      key={idx}
                      onClick={() => {
                        setSelectedRoom(r.key);
                        setSelectedObjIdx(idx);
                      }}
                      style={{
                        cursor: 'pointer',
                        padding: '2px 4px',
                        borderRadius: 3,
                        background: selectedRoom === r.key && selectedObjIdx === idx ? '#2a3a4d' : 'transparent',
                        color: '#b8c4d0',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      • {o.assetId.split('.').pop()}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <hr style={{ borderColor: '#26303d', margin: '10px 0' }} />
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Validation</div>
            {(validation.issues ?? []).map((issue, i) => (
              <button
                key={i}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  border: 0,
                  background: 'transparent',
                  padding: 0,
                  color: issue.severity === 'error' ? '#ff7b72' : '#e3b341',
                  marginBottom: 3,
                  cursor: issue.roomKey ? 'pointer' : 'default',
                }}
                onClick={() => {
                  if (issue.roomKey) {
                    setSelectedRoom(issue.roomKey);
                    setSelectedObjIdx(issue.objectIndex ?? null);
                  }
                }}
              >
                {issue.severity === 'error' ? '✗' : '!'} {issue.message}
              </button>
            ))}
            {!!compiled.world?.issues.length && <div style={{ color: '#ffb86b', marginBottom: 4 }}>Draft preview only — runtime validation failed</div>}
            {compiled.world?.issues.map((message, index) => (
              <div key={`compile-${index}`} style={{ color: '#ff7b72', marginBottom: 3 }}>
                ✗ {message}
              </div>
            ))}
            {validation.valid && validation.warnings.length === 0 && !compiled.world?.issues.length && <div style={{ color: '#7fd18a' }}>✓ No issues</div>}
          </aside>

          {/* Center: 2D Floor Plan SVG or 3D Preview */}
          <main style={{ background: '#0e1319', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'auto', padding: 16 }}>
            {viewMode === '2d' ? (
              <svg
                ref={planRef}
                width={t.width * scale * viewport.zoom + 40}
                height={t.depth * scale * viewport.zoom + 40}
                viewBox={`-20 -20 ${t.width * scale + 40} ${t.depth * scale + 40}`}
                style={{ background: '#171f29', borderRadius: 8, border: '1px solid #2b3746', touchAction: 'none' }}
                onWheel={(event) => {
                  event.preventDefault();
                  setViewport((v) => ({ ...v, zoom: Math.min(2.5, Math.max(0.5, v.zoom + (event.deltaY < 0 ? 0.1 : -0.1))) }));
                }}
                onPointerDown={(event) => {
                  const p = toLocal(event);
                  if (drawRoom) {
                    setDraftRoom({ x: p.x, z: p.z, w: 0, d: 0 });
                    return;
                  }
                  if (event.target === event.currentTarget)
                    setDrag({ kind: 'pan', roomKey: '', startX: p.x, startZ: p.z, originalX: viewport.x, originalZ: viewport.y });
                }}
                onPointerMove={(event) => {
                  const p = toLocal(event);
                  if (draftRoom)
                    setDraftRoom((draft) =>
                      draft ? { x: Math.min(draft.x, p.x), z: Math.min(draft.z, p.z), w: Math.abs(p.x - draft.x), d: Math.abs(p.z - draft.z) } : draft,
                    );
                  if (drag?.kind === 'pan') setViewport((v) => ({ ...v, x: drag.originalX + p.x - drag.startX, y: drag.originalZ + p.z - drag.startZ }));
                }}
                onPointerUp={(event) => {
                  if (draftRoom) completeRoomDraw();
                  else finishDrag(event);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const assetId = event.dataTransfer.getData('text/plain');
                  const point = toLocal(event);
                  if (assetId && activeRoom)
                    runCmd({ type: 'placeAsset', roomKey: activeRoom.key, assetId, position: [point.x - activeRoom.x, 0, point.z - activeRoom.z] });
                }}
              >
                <g transform={`translate(${viewport.x * scale} ${viewport.y * scale})`}>
                  {/* 1m Grid */}
                  {Array.from({ length: Math.ceil(t.width) + 1 }).map((_, i) => (
                    <line key={`gx${i}`} x1={i * scale} y1={0} x2={i * scale} y2={t.depth * scale} stroke="#232e3b" strokeWidth={1} />
                  ))}
                  {Array.from({ length: Math.ceil(t.depth) + 1 }).map((_, i) => (
                    <line key={`gz${i}`} x1={0} y1={i * scale} x2={t.width * scale} y2={i * scale} stroke="#232e3b" strokeWidth={1} />
                  ))}
                  {/* Rooms */}
                  {t.rooms.map((r) => {
                    const isSel = r.key === selectedRoom;
                    const baseColor = ROOM_COLORS[r.type] ?? '#1e2a38';
                    return (
                      <g
                        key={r.key}
                        onClick={() => {
                          setSelectedRoom(r.key);
                          setSelectedObjIdx(null);
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        <rect
                          x={r.x * scale}
                          y={r.z * scale}
                          width={r.w * scale}
                          height={r.d * scale}
                          fill={isSel ? 'rgba(88, 166, 255, 0.22)' : baseColor + 'cc'}
                          stroke={isSel ? '#58a6ff' : '#7b8b9c'}
                          strokeWidth={isSel ? 2.5 : 1.5}
                          onPointerDown={(event) => {
                            if (drawRoom) return;
                            event.stopPropagation();
                            const p = toLocal(event);
                            setSelectedRoom(r.key);
                            setSelectedObjIdx(null);
                            setDrag({ kind: 'room', roomKey: r.key, startX: p.x, startZ: p.z, originalX: r.x, originalZ: r.z });
                          }}
                        />
                        {(['front', 'back', 'left', 'right'] as const).map((side) => {
                          const x1 = side === 'left' ? r.x : side === 'right' ? r.x + r.w : r.x;
                          const x2 = side === 'left' || side === 'right' ? x1 : r.x + r.w;
                          const z1 = side === 'back' ? r.z : side === 'front' ? r.z + r.d : r.z;
                          const z2 = side === 'back' || side === 'front' ? z1 : r.z + r.d;
                          return (
                            <line
                              key={side}
                              x1={x1 * scale}
                              y1={z1 * scale}
                              x2={x2 * scale}
                              y2={z2 * scale}
                              stroke="transparent"
                              strokeWidth={8}
                              style={{ cursor: 'pointer' }}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation();
                                /* Wall click selects side for opening tools. */ setSelectedSide(`${r.key}:${side}`);
                                setSelectedRoom(r.key);
                                setSelectedObjIdx(null);
                                setNewWindow((window) => ({ ...window, room: r.key, side }));
                              }}
                            />
                          );
                        })}
                        {isSel && (
                          <rect
                            x={(r.x + r.w) * scale - 6}
                            y={(r.z + r.d) * scale - 6}
                            width={12}
                            height={12}
                            fill="#ffa657"
                            stroke="#0e1319"
                            onPointerDown={(event) => {
                              event.stopPropagation();
                              const p = toLocal(event);
                              setDrag({
                                kind: 'resize',
                                roomKey: r.key,
                                startX: p.x,
                                startZ: p.z,
                                originalX: r.x,
                                originalZ: r.z,
                                originalW: r.w,
                                originalD: r.d,
                              });
                            }}
                            style={{ cursor: 'nwse-resize' }}
                          />
                        )}
                        <text x={(r.x + 0.12) * scale} y={(r.z + 0.28) * scale} fill="#d7e1ea" fontSize={10} fontWeight={600}>
                          {r.label ?? r.key}
                        </text>
                        <text x={(r.x + 0.12) * scale} y={(r.z + 0.52) * scale} fill="#8899aa" fontSize={9}>
                          {r.w}×{r.d}m
                        </text>
                        {/* Windows */}
                        {(r.windows ?? []).map((w, wi) => {
                          let x1 = 0,
                            y1 = 0,
                            x2 = 0,
                            y2 = 0;
                          const ww = (w.width ?? 1) * scale;
                          const at = (w.at ?? 1) * scale;
                          if (w.side === 'back' || w.side === 'front') {
                            const zy = w.side === 'back' ? r.z * scale : (r.z + r.d) * scale;
                            x1 = r.x * scale + at - ww / 2;
                            y1 = zy;
                            x2 = x1 + ww;
                            y2 = zy;
                          } else {
                            const zx = w.side === 'left' ? r.x * scale : (r.x + r.w) * scale;
                            x1 = zx;
                            y1 = r.z * scale + at - ww / 2;
                            x2 = zx;
                            y2 = y1 + ww;
                          }
                          return <line key={wi} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#7ec8e3" strokeWidth={4} strokeLinecap="round" />;
                        })}
                        {/* Actual transformed furniture footprints */}
                        {r.objects.map((o, idx) => {
                          const footprint = objectFootprint(o, registry);
                          const objSel = isSel && selectedObjIdx === idx;
                          const invalid = showCollisions && issueFor(r.key, idx);
                          const asset = !o.assetId.startsWith('proc:') && registry.has(o.assetId) ? registry.get(o.assetId) : null;
                          return (
                            <g
                              key={idx}
                              onClick={(event) => event.stopPropagation()}
                              onPointerDown={(ev) => {
                                ev.stopPropagation();
                                const p = toLocal(ev);
                                setSelectedRoom(r.key);
                                setSelectedObjIdx(idx);
                                setDrag({
                                  kind: 'object',
                                  roomKey: r.key,
                                  index: idx,
                                  startX: p.x,
                                  startZ: p.z,
                                  originalX: o.position[0],
                                  originalZ: o.position[2],
                                });
                              }}
                              style={{ cursor: 'grab' }}
                            >
                              <rect
                                x={(r.x + footprint.minX) * scale}
                                y={(r.z + footprint.minZ) * scale}
                                width={(footprint.maxX - footprint.minX) * scale}
                                height={(footprint.maxZ - footprint.minZ) * scale}
                                rx={3}
                                fill={invalid ? 'rgba(255,90,90,.4)' : objSel ? 'rgba(255,166,87,.5)' : 'rgba(126,231,135,.36)'}
                                stroke={invalid ? '#ff7b72' : objSel ? '#ffa657' : '#7ee787'}
                                strokeWidth={objSel ? 2.5 : 1.25}
                              />
                              {(objSel || viewport.zoom > 1.2) && (
                                <text
                                  x={(r.x + o.position[0]) * scale}
                                  y={(r.z + o.position[2]) * scale + 3}
                                  textAnchor="middle"
                                  fill="#0e1319"
                                  fontSize={7}
                                  fontWeight={700}
                                >
                                  {o.assetId.split('.').pop()?.slice(0, 12)}
                                </text>
                              )}
                              <line
                                x1={(r.x + o.position[0]) * scale}
                                y1={(r.z + o.position[2]) * scale}
                                x2={(r.x + o.position[0] + Math.sin(o.rotation?.[1] ?? 0) * 0.35) * scale}
                                y2={(r.z + o.position[2] - Math.cos(o.rotation?.[1] ?? 0) * 0.35) * scale}
                                stroke="#0e1319"
                                strokeWidth={2}
                              />
                              {showInteractions &&
                                asset?.interactionPoints.map((point) => {
                                  const x = r.x + o.position[0] + point.position[0];
                                  const z = r.z + o.position[2] + point.position[2];
                                  const invalidPoint = x < r.x || x > r.x + r.w || z < r.z || z > r.z + r.d;
                                  return (
                                    <g key={point.id}>
                                      <circle cx={x * scale} cy={z * scale} r={5} fill={invalidPoint ? '#ff7b72' : '#d2a8ff'} />
                                      <line
                                        x1={x * scale}
                                        y1={z * scale}
                                        x2={(x + Math.sin(point.rotation[1]) * 0.4) * scale}
                                        y2={(z - Math.cos(point.rotation[1]) * 0.4) * scale}
                                        stroke="#d2a8ff"
                                        strokeWidth={2}
                                      />
                                    </g>
                                  );
                                })}
                              <title>{`${o.assetId}\n${(footprint.maxX - footprint.minX).toFixed(2)}m × ${(footprint.maxZ - footprint.minZ).toFixed(2)}m`}</title>
                            </g>
                          );
                        })}
                      </g>
                    );
                  })}
                  {draftRoom && (
                    <g pointerEvents="none">
                      <rect
                        x={draftRoom.x * scale}
                        y={draftRoom.z * scale}
                        width={draftRoom.w * scale}
                        height={draftRoom.d * scale}
                        fill="rgba(88,166,255,.16)"
                        stroke="#58a6ff"
                        strokeDasharray="6 4"
                        strokeWidth={2}
                      />
                      <text
                        x={(draftRoom.x + draftRoom.w / 2) * scale}
                        y={(draftRoom.z + draftRoom.d / 2) * scale}
                        textAnchor="middle"
                        fill="#d7e1ea"
                        fontSize={11}
                      >
                        {Math.abs(draftRoom.w).toFixed(2)}m × {Math.abs(draftRoom.d).toFixed(2)}m
                      </text>
                    </g>
                  )}
                  {showNavigation &&
                    t.doors.map((door, index) => {
                      const [fromX, fromZ] = roomCenter(door.between[0]);
                      const [toX, toZ] = roomCenter(door.between[1]);
                      return (
                        <line
                          key={`nav-${index}`}
                          x1={fromX * scale}
                          y1={fromZ * scale}
                          x2={toX * scale}
                          y2={toZ * scale}
                          stroke="#d2a8ff"
                          strokeWidth={2}
                          strokeDasharray="5 4"
                        />
                      );
                    })}
                  {/* Doors */}
                  {t.doors.map((door, di) => {
                    const rA = t.rooms.find((r) => r.key === door.between[0]);
                    const rB = t.rooms.find((r) => r.key === door.between[1]);
                    if (!rA || !rB) return null;
                    const dw = (door.width ?? 0.85) * scale;
                    const at = door.at * scale;
                    // Determine if door is on horizontal or vertical wall
                    const shareX = Math.abs(rA.x + rA.w - rB.x) < 0.5 || Math.abs(rB.x + rB.w - rA.x) < 0.5;
                    if (shareX) {
                      // Vertical shared wall — door is a horizontal gap
                      const wallX = rA.x + rA.w <= rB.x + 0.5 ? (rA.x + rA.w) * scale : rB.x * scale;
                      return <line key={di} x1={wallX} y1={at - dw / 2} x2={wallX} y2={at + dw / 2} stroke="#58a6ff" strokeWidth={5} strokeLinecap="round" />;
                    } else {
                      // Horizontal shared wall
                      const wallZ = rA.z + rA.d <= rB.z + 0.5 ? (rA.z + rA.d) * scale : rB.z * scale;
                      return <line key={di} x1={at - dw / 2} y1={wallZ} x2={at + dw / 2} y2={wallZ} stroke="#58a6ff" strokeWidth={5} strokeLinecap="round" />;
                    }
                  })}
                  {/* Entrance marker */}
                  {(() => {
                    const er = t.rooms.find((r) => r.key === t.entrance.room);
                    if (!er) return null;
                    return (
                      <polygon
                        points={`${t.entrance.at * scale},${(er.z + er.d) * scale + 4} ${t.entrance.at * scale - 7},${(er.z + er.d) * scale + 14} ${t.entrance.at * scale + 7},${(er.z + er.d) * scale + 14}`}
                        fill="#ffa657"
                      />
                    );
                  })()}
                </g>
              </svg>
            ) : compiled.world ? (
              <div
                data-testid="shared-world-renderer"
                data-render-ready={readyScene === `${selectedPrefab}:${tick}:${viewMode}:${lowWalls}` ? 'true' : 'false'}
                style={{ width: '100%', height: '100%', minHeight: 520, borderRadius: 8, overflow: 'hidden' }}
              >
                <EditorWorldCanvas
                  key={`${selectedPrefab}:${tick}:${viewMode}:${lowWalls}`}
                  compiled={compiled.world}
                  template={session.template}
                  registry={registry}
                  night={viewMode === '3d-night'}
                  lowWalls={lowWalls}
                  fitToken={fitToken}
                  selectedRoom={selectedRoom}
                  selectedObjIdx={selectedObjIdx}
                  onSelect={(rk, idx) => {
                    setSelectedRoom(rk);
                    setSelectedObjIdx(idx);
                  }}
                  onReady={() => setReadyScene(`${selectedPrefab}:${tick}:${viewMode}:${lowWalls}`)}
                />
              </div>
            ) : (
              <pre style={{ color: '#ff7b72', whiteSpace: 'pre-wrap', maxWidth: '80%' }}>{compiled.error}</pre>
            )}
          </main>

          {/* Right: Property Inspector, Asset Library & AI Command Console */}
          <aside style={{ borderLeft: '1px solid #26303d', padding: 10, overflowY: 'auto', fontSize: 12 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Property Inspector</div>
            {activeObj && activeRoom ? (
              <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
                <div>
                  <b>Asset:</b> {activeObj.assetId}
                </div>
                <label>
                  X (m):{' '}
                  <input
                    type="number"
                    step={0.1}
                    value={activeObj.position[0]}
                    onChange={(e) =>
                      runCmd({
                        type: 'transformAsset',
                        roomKey: activeRoom.key,
                        index: selectedObjIdx!,
                        position: [+e.target.value, activeObj.position[1], activeObj.position[2]],
                      })
                    }
                  />
                </label>
                <label>
                  Y (m):{' '}
                  <input
                    type="number"
                    step={0.05}
                    value={activeObj.position[1]}
                    onChange={(e) =>
                      runCmd({
                        type: 'transformAsset',
                        roomKey: activeRoom.key,
                        index: selectedObjIdx!,
                        position: [activeObj.position[0], +e.target.value, activeObj.position[2]],
                      })
                    }
                  />
                </label>
                <label>
                  Z (m):{' '}
                  <input
                    type="number"
                    step={0.1}
                    value={activeObj.position[2]}
                    onChange={(e) =>
                      runCmd({
                        type: 'transformAsset',
                        roomKey: activeRoom.key,
                        index: selectedObjIdx!,
                        position: [activeObj.position[0], activeObj.position[1], +e.target.value],
                      })
                    }
                  />
                </label>
                <label>
                  Rot Y (°):{' '}
                  <input
                    type="number"
                    step={15}
                    value={+(((activeObj.rotation?.[1] ?? 0) * 180) / Math.PI).toFixed(1)}
                    onChange={(e) =>
                      runCmd({
                        type: 'transformAsset',
                        roomKey: activeRoom.key,
                        index: selectedObjIdx!,
                        rotation: [activeObj.rotation?.[0] ?? 0, (+e.target.value * Math.PI) / 180, activeObj.rotation?.[2] ?? 0],
                      })
                    }
                  />
                </label>
                <div style={{ color: '#8899aa' }}>Scale: {(activeObj.scale ?? [1, 1, 1]).join(', ')}</div>
                <button onClick={() => runCmd({ type: 'transformAsset', roomKey: activeRoom.key, index: selectedObjIdx!, scale: [1, 1, 1] })}>
                  Reset Scale
                </button>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    onClick={() =>
                      runCmd({
                        type: 'transformAsset',
                        roomKey: activeRoom.key,
                        index: selectedObjIdx!,
                        rotation: [0, (activeObj.rotation?.[1] ?? 0) - Math.PI / 12, 0],
                      })
                    }
                  >
                    ↶ 15°
                  </button>
                  <button
                    onClick={() =>
                      runCmd({
                        type: 'transformAsset',
                        roomKey: activeRoom.key,
                        index: selectedObjIdx!,
                        rotation: [0, (activeObj.rotation?.[1] ?? 0) + Math.PI / 12, 0],
                      })
                    }
                  >
                    15° ↷
                  </button>
                </div>
                <button onClick={() => runCmd({ type: 'duplicateAsset', roomKey: activeRoom.key, index: selectedObjIdx!, offset: [gridSize, 0, gridSize] })}>
                  Duplicate
                </button>
                <button
                  onClick={() => {
                    runCmd({ type: 'removeAsset', roomKey: activeRoom.key, index: selectedObjIdx! });
                    setSelectedObjIdx(null);
                  }}
                >
                  Remove Object
                </button>
              </div>
            ) : activeRoom ? (
              <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
                <div>
                  <b>Room:</b> {activeRoom.key} ({activeRoom.type})
                </div>
                <label>
                  x (m):{' '}
                  <input
                    type="number"
                    step={0.1}
                    value={activeRoom.x}
                    onChange={(e) => runCmd({ type: 'updateRoom', key: activeRoom.key, x: +e.target.value })}
                  />
                </label>
                <label>
                  z (m):{' '}
                  <input
                    type="number"
                    step={0.1}
                    value={activeRoom.z}
                    onChange={(e) => runCmd({ type: 'updateRoom', key: activeRoom.key, z: +e.target.value })}
                  />
                </label>
                <label>
                  w (m):{' '}
                  <input
                    type="number"
                    step={0.1}
                    value={activeRoom.w}
                    onChange={(e) => runCmd({ type: 'updateRoom', key: activeRoom.key, w: +e.target.value })}
                  />
                </label>
                <label>
                  d (m):{' '}
                  <input
                    type="number"
                    step={0.1}
                    value={activeRoom.d}
                    onChange={(e) => runCmd({ type: 'updateRoom', key: activeRoom.key, d: +e.target.value })}
                  />
                </label>
                <div style={{ color: '#8899aa' }}>Floor: {activeRoom.floorFinish ?? 'default'}</div>
              </div>
            ) : null}

            <hr style={{ borderColor: '#26303d', margin: '10px 0' }} />
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Asset Library</div>
            <input
              type="search"
              placeholder="Search furniture/props..."
              value={assetSearch}
              onChange={(e) => setAssetSearch(e.target.value)}
              style={{ width: '100%', marginBottom: 6 }}
            />
            <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
              <select value={assetCategory} onChange={(event) => setAssetCategory(event.target.value as typeof assetCategory)}>
                <option value="all">all</option>
                <option value="furniture">furniture</option>
                <option value="props">props</option>
              </select>
              <input value={assetTag} placeholder="semantic tag" onChange={(event) => setAssetTag(event.target.value)} style={{ minWidth: 0, flex: 1 }} />
            </div>
            <div style={{ maxHeight: 140, overflowY: 'auto', display: 'grid', gap: 4, marginBottom: 10 }}>
              {assets.map((a) => (
                <div
                  key={a.id}
                  draggable
                  onDragStart={(event) => event.dataTransfer.setData('text/plain', a.id)}
                  style={{ display: 'grid', gridTemplateColumns: '36px 1fr auto auto', alignItems: 'center', gap: 4, cursor: 'grab' }}
                >
                  {a.thumbnail ? (
                    <img src={assetUrl(a.thumbnail)} alt="" style={{ width: 34, height: 28, objectFit: 'contain', background: '#17202b' }} />
                  ) : (
                    <span />
                  )}
                  <span
                    title={`${a.tags.join(', ')} · ${a.sourceId} · ${a.dimensions ? `${a.dimensions.width.toFixed(2)}×${a.dimensions.depth.toFixed(2)}m` : 'unmeasured'}`}
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {a.id.split('.').pop()} <small>{a.dimensions ? `${a.dimensions.width.toFixed(1)}×${a.dimensions.depth.toFixed(1)}m` : ''}</small>
                  </span>
                  <button
                    onClick={() =>
                      activeRoom &&
                      runCmd({
                        type: 'placeAsset',
                        roomKey: activeRoom.key,
                        assetId: a.id,
                        position: [+(activeRoom.w / 2).toFixed(2), 0, +(activeRoom.d / 2).toFixed(2)],
                      })
                    }
                  >
                    + Place
                  </button>
                  {activeObj && activeRoom && (
                    <button
                      title="Replace selected asset"
                      onClick={() => runCmd({ type: 'replaceAsset', roomKey: activeRoom.key, index: selectedObjIdx!, assetId: a.id })}
                    >
                      Replace
                    </button>
                  )}
                </div>
              ))}
            </div>

            {selectedSide !== null && (
              <>
                <hr style={{ borderColor: '#26303d', margin: '10px 0' }} />
                <div style={{ fontWeight: 700, marginBottom: 4 }}>Add Door</div>
                <div style={{ display: 'grid', gap: 4, marginBottom: 8 }}>
                  <label>
                    Room A:{' '}
                    <select value={newDoor.roomA} onChange={(e) => setNewDoor({ ...newDoor, roomA: e.target.value })}>
                      <option value="">—</option>
                      {roomKeys.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Room B:{' '}
                    <select value={newDoor.roomB} onChange={(e) => setNewDoor({ ...newDoor, roomB: e.target.value })}>
                      <option value="">—</option>
                      {roomKeys.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    At (m):{' '}
                    <input
                      type="number"
                      step={0.1}
                      value={newDoor.at}
                      onChange={(e) => setNewDoor({ ...newDoor, at: +e.target.value })}
                      style={{ width: 60 }}
                    />
                  </label>
                  <label>
                    Width:{' '}
                    <input
                      type="number"
                      step={0.05}
                      value={newDoor.width}
                      onChange={(e) => setNewDoor({ ...newDoor, width: +e.target.value })}
                      style={{ width: 60 }}
                    />
                  </label>
                  <button
                    onClick={() => {
                      if (newDoor.roomA && newDoor.roomB)
                        runCmd({ type: 'addOpening', kind: 'door', roomA: newDoor.roomA, roomB: newDoor.roomB, at: newDoor.at, width: newDoor.width });
                    }}
                  >
                    Add Door
                  </button>
                </div>

                <div style={{ fontWeight: 700, marginBottom: 4 }}>Add Window</div>
                <div style={{ display: 'grid', gap: 4, marginBottom: 10 }}>
                  <label>
                    Room:{' '}
                    <select value={newWindow.room} onChange={(e) => setNewWindow({ ...newWindow, room: e.target.value })}>
                      <option value="">—</option>
                      {roomKeys.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Side:{' '}
                    <select value={newWindow.side} onChange={(e) => setNewWindow({ ...newWindow, side: e.target.value })}>
                      {['front', 'back', 'left', 'right'].map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    At (m):{' '}
                    <input
                      type="number"
                      step={0.1}
                      value={newWindow.at}
                      onChange={(e) => setNewWindow({ ...newWindow, at: +e.target.value })}
                      style={{ width: 60 }}
                    />
                  </label>
                  <label>
                    Width:{' '}
                    <input
                      type="number"
                      step={0.1}
                      value={newWindow.width}
                      onChange={(e) => setNewWindow({ ...newWindow, width: +e.target.value })}
                      style={{ width: 60 }}
                    />
                  </label>
                  <button
                    onClick={() => {
                      if (newWindow.room)
                        runCmd({
                          type: 'addOpening',
                          kind: 'window',
                          roomA: newWindow.room,
                          side: newWindow.side as 'front',
                          at: newWindow.at,
                          width: newWindow.width,
                        });
                    }}
                  >
                    Add Window
                  </button>
                </div>
              </>
            )}

            <hr style={{ borderColor: '#26303d', margin: '10px 0' }} />
            <div style={{ fontWeight: 700, marginBottom: 4 }}>AI Design Command</div>
            <textarea
              rows={4}
              value={aiCmdText}
              onChange={(e) => setAiCmdText(e.target.value)}
              style={{ width: '100%', fontFamily: 'monospace', fontSize: 11, marginBottom: 4 }}
            />
            <button
              onClick={() => {
                try {
                  runCmd(JSON.parse(aiCmdText) as DesignCommand);
                } catch {
                  setStatusMsg('Invalid JSON command');
                }
              }}
            >
              Execute Command
            </button>
          </aside>
        </div>
      </div>
    </>
  );
}
