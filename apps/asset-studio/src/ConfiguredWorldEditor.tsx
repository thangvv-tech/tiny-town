import { Suspense, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { Routines, type ResidentDef } from '@scene-kit/simulation-engine';
import { WorldConfig, WorldConfigSession, type WorldLayout } from '@scene-kit/world-engine';
import { Building } from '@scene-kit/world-renderer';
import palette from '../../../configs/art/palette.json';
import sharedProps from '../../../configs/props.json';

const previewAtmos = { current: { night: 0, rain: 0, weather: 'clear', hour: 14 } };
const worlds = import.meta.glob<{ default: unknown }>('../../../configs/worlds/*.json', { eager: true });
const module = {
  width: 2,
  wall: 'architecture.kenney-furniture.wall',
  window: 'architecture.kenney-furniture.wall-window',
  doorway: 'architecture.kenney-furniture.wall-doorway',
  door: 'architecture.kenney-furniture.doorway-front',
  floorTile: 'architecture.kenney-furniture.floor-full',
  slabMaterial: 'materials.polyhaven.concrete-floor-02',
};

type SelectionKind = 'world' | 'building' | 'floor' | 'room' | 'wall';
const value = (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => event.target.value;
const number = (event: ChangeEvent<HTMLInputElement>) => Number(event.target.value);
const download = (name: string, content: string) => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
};
const parsePolygon = (input: string) =>
  input
    .split(';')
    .map((pair) => pair.trim().split(',').map(Number) as [number, number])
    .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
const initialWorld = (id: string, name: string) =>
  WorldConfig.parse({
    id,
    name,
    module,
    laneZ: 1,
    construction: 'procedural',
    buildings: [{ id: 'site', origin: [0, 0, 0], rotation: 0 }],
    floors: [{ id: 'site-floor', buildingId: 'site', name: 'Site', elevation: 0, height: 3, rooms: [] }],
  });

function Plan({
  layout,
  floorId,
  selectedRoomId,
  selectedWall,
  onRoom,
  onWall,
  onMoveRoom,
}: {
  layout: WorldLayout;
  floorId: string;
  selectedRoomId: string | null;
  selectedWall: string | null;
  onRoom: (id: string) => void;
  onWall: (id: string) => void;
  onMoveRoom: (id: string, x: number, z: number) => void;
}) {
  const drag = useRef<string | null>(null);
  const walls = layout.architecture?.walls.filter((wall) => wall.floorId === floorId) ?? [];
  const rooms = layout.rooms.filter((room) => room.floorId === floorId);
  const points = [
    ...walls.flatMap((wall) => wall.points),
    ...rooms.flatMap((room) => [
      [room.min[0], room.min[2]] as [number, number],
      [room.max[0], room.max[2]] as [number, number],
    ]),
  ];
  if (!points.length)
    return (
      <section data-testid="configured-world-plan">
        <p data-testid="plan-empty">Add room to show 2D plan.</p>
      </section>
    );
  const xs = points.map(([x]) => x);
  const zs = points.map(([, z]) => z);
  const minX = Math.min(...xs) - 1;
  const minZ = Math.min(...zs) - 1;
  const width = Math.max(2, Math.max(...xs) - minX + 1);
  const depth = Math.max(2, Math.max(...zs) - minZ + 1);
  const move = (event: React.MouseEvent<SVGSVGElement> | React.PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    onMoveRoom(drag.current, ((event.clientX - box.left) / box.width) * width + minX, ((event.clientY - box.top) / box.height) * depth + minZ);
    drag.current = null;
  };
  return (
    <section className="configured-plan" data-testid="configured-world-plan">
      <strong>2D plan · {walls.length} compiled walls</strong>
      <svg viewBox={`${minX} ${minZ} ${width} ${depth}`} onPointerUp={move} onMouseUp={move}>
        <g>
          {rooms.map((room) => (
            <rect
              className={selectedRoomId === room.id ? 'plan-room selected' : 'plan-room'}
              key={room.id}
              x={room.min[0]}
              y={room.min[2]}
              width={room.max[0] - room.min[0]}
              height={room.max[2] - room.min[2]}
              onClick={() => onRoom(room.id)}
            />
          ))}
        </g>
        <g>
          {walls.map((wall) => (
            <g data-testid="plan-wall" key={wall.key}>
              <line
                data-testid={`wall-${wall.key}`}
                x1={wall.points[0][0]}
                y1={wall.points[0][1]}
                x2={wall.points[1][0]}
                y2={wall.points[1][1]}
                stroke={selectedWall === wall.key ? '#f4c477' : '#d6c7ad'}
                strokeWidth={Math.max(0.06, wall.thickness)}
                onClick={() => onWall(wall.key)}
              />
            </g>
          ))}
        </g>
        {rooms.map((room) => (
          <text
            data-testid={`plan-room-${room.id}`}
            className="plan-label"
            style={{ pointerEvents: 'all' }}
            key={room.id}
            x={room.min[0] + 0.2}
            y={room.min[2] + 0.4}
            onClick={() => onRoom(room.id)}
            onPointerDown={() => {
              drag.current = room.id;
            }}
            onMouseDown={() => {
              drag.current = room.id;
            }}
          >
            {room.label}
          </text>
        ))}
      </svg>
    </section>
  );
}

export function ConfiguredWorldEditor({ registry }: { registry: AssetRegistry }) {
  const existing = Object.keys(worlds).map((path) => path.split('/').pop()!.replace(/\.json$/, ''));
  const [id, setId] = useState(existing[0] ?? 'new-world');
  const [session, setSession] = useState(
    () => new WorldConfigSession(existing[0] ? worlds[`../../../configs/worlds/${existing[0]}.json`]!.default : initialWorld('new-world', 'New world'), registry, sharedProps),
  );
  const [selection, setSelection] = useState<{ kind: SelectionKind; id: string } | null>(null);
  const [floorId, setFloorId] = useState(() => session.world.floors[0]?.id ?? '');
  const [addFloorBuildingId, setAddFloorBuildingId] = useState(() => session.world.buildings[0]?.id ?? '');
  const [view, setView] = useState<'plan' | 'preview'>('plan');
  const [inspectorTab, setInspectorTab] = useState<'inspector' | 'residents' | 'export'>('inspector');
  const [showNewWorld, setShowNewWorld] = useState(false);
  const [showFloorForm, setShowFloorForm] = useState(false);
  const [showRoomForm, setShowRoomForm] = useState(false);
  const [diagnostics, setDiagnostics] = useState(session.diagnostics());
  const [newWorld, setNewWorld] = useState({ id: 'new-world', name: 'New world' });
  const [newFloorName, setNewFloorName] = useState('');
  const [newFloorElevation, setNewFloorElevation] = useState(0);
  const [newFloorHeight, setNewFloorHeight] = useState(3.4);
  const [polygon, setPolygon] = useState('0,0; 2,0; 2,2; 0,2');
  const [residents, setResidents] = useState<ResidentDef[]>([]);
  const [routines, setRoutines] = useState('{"activities":{},"schedules":{}}');
  const layout = useMemo(() => session.compile(), [session, diagnostics]);
  const touch = (result: { diagnostics: string[] }) => {
    setDiagnostics(result.diagnostics);
    setSession(Object.assign(Object.create(Object.getPrototypeOf(session)), session));
  };
  const run = (fn: () => { diagnostics: string[] }) => touch(fn());
  const selectedFloor = selection?.kind === 'floor' ? session.world.floors.find((item) => item.id === selection.id) : undefined;
  const selectedRoomFloor = selection?.kind === 'room' ? session.world.floors.find((item) => item.rooms.some((room) => room.id === selection.id)) : undefined;
  const room = selectedRoomFloor?.rooms.find((item) => item.id === selection?.id);
  const building = selection?.kind === 'building' ? session.world.buildings.find((item) => item.id === selection.id) : undefined;
  const wall = selection?.kind === 'wall' ? layout.architecture?.walls.find((item) => item.key === selection.id) : undefined;
  const isLinks = selection?.kind === 'world' && selection.id === '__links__';
  const objectIds = registry.assets.map((asset) => asset.id);
  const selectFloor = (nextFloorId: string) => {
    setFloorId(nextFloorId);
    setSelection({ kind: 'floor', id: nextFloorId });
    setInspectorTab('inspector');
  };
  const open = (name: string) => {
    const next = new WorldConfigSession(worlds[`../../../configs/worlds/${name}.json`]!.default, registry, sharedProps);
    setId(name);
    setSession(next);
    setFloorId(next.world.floors[0]?.id ?? '');
    setAddFloorBuildingId(next.world.buildings[0]?.id ?? '');
    setSelection(null);
    setDiagnostics(next.diagnostics());
    setInspectorTab('inspector');
  };
  const makeWorld = () => {
    const next = new WorldConfigSession(initialWorld(newWorld.id, newWorld.name), registry, sharedProps);
    setId(newWorld.id);
    setSession(next);
    setFloorId('site-floor');
    setAddFloorBuildingId('site');
    setSelection({ kind: 'world', id: next.world.id });
    setDiagnostics(next.diagnostics());
    setShowNewWorld(false);
  };
  const addResident = () =>
    setResidents((items) => [
      ...items,
      { id: `resident-${items.length + 1}`, name: 'Resident', role: 'resident', home: room?.id ?? '', seed: `resident-${items.length + 1}` },
    ]);
  const addRoom = () => {
    if (!floorId) return;
    setShowRoomForm(true);
    setSelection({ kind: 'floor', id: floorId });
    setInspectorTab('inspector');
  };
  const addFloor = (elevation: number, height: number) => {
    if (!addFloorBuildingId) return;
    const nextId = `floor-${session.world.floors.length + 1}`;
    const result = session.addFloor({ id: nextId, buildingId: addFloorBuildingId, name: newFloorName || undefined, elevation, height });
    touch(result);
    if (!result.changed) return;
    selectFloor(nextId);
    setShowFloorForm(false);
    setNewFloorName('');
    setNewFloorElevation(0);
    setNewFloorHeight(3.4);
  };
  const addBuilding = () => {
    const nextId = `building-${session.world.buildings.length + 1}`;
    run(() => session.addBuilding({ id: nextId }));
    setAddFloorBuildingId(nextId);
    setSelection({ kind: 'building', id: nextId });
    setInspectorTab('inspector');
  };
  const updateWorld = (edit: (world: typeof session.world) => void) => {
    const next = structuredClone(session.world);
    edit(next);
    run(() => session.replace(next));
  };
  const jsonPresentation = () => {
    const input = document.querySelector('[data-testid="presentation-json"]') as HTMLTextAreaElement | null;
    if (!input?.value) return;
    try {
      run(() => session.setPresentation(JSON.parse(input.value)));
    } catch (error) {
      setDiagnostics([error instanceof Error ? error.message : String(error)]);
    }
  };
  const selectedRoomId = selection?.kind === 'room' ? selection.id : null;
  const selectedWallId = selection?.kind === 'wall' ? selection.id : null;

  return (
    <div className="configured-editor" data-testid="configured-world-editor">
      <header className="configured-toolbar">
        <label>
          <span>World</span>
          <select data-testid="world-select" value={existing.includes(id) ? id : ''} onChange={(event) => open(value(event))}>
            <option value="">Draft</option>
            {existing.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
        <button onClick={() => setShowNewWorld((visible) => !visible)}>+ New World</button>
        <button data-testid="tab-export" aria-selected={inspectorTab === 'export'} onClick={() => setInspectorTab('export')}>Export</button>
        <output className={diagnostics.length ? 'diagnostic' : ''}>Diagnostics: {diagnostics.length ? `${diagnostics.length} issue${diagnostics.length === 1 ? '' : 's'}` : '✓ OK'}</output>
      </header>

      <aside className="configured-tree" aria-label="World tree">
        <h3>TREE</h3>
        <button
          className={selection?.kind === 'world' && selection.id === session.world.id ? 'selected' : ''}
          onClick={() => {
            setSelection({ kind: 'world', id: session.world.id });
            setInspectorTab('inspector');
          }}
        >
          {session.world.name}
        </button>
        {showNewWorld && (
          <section className="new-world-form">
            <label>World ID<input data-testid="new-world-id" placeholder="world id" value={newWorld.id} onChange={(event) => setNewWorld({ ...newWorld, id: value(event) })} /></label>
            <label>World name<input data-testid="new-world-name" placeholder="world name" value={newWorld.name} onChange={(event) => setNewWorld({ ...newWorld, name: value(event) })} /></label>
            <button data-testid="new-world" onClick={makeWorld}>New world</button>
          </section>
        )}
        {!session.world.buildings.length && (
          <p data-testid="world-empty-state">No worlds. <button data-testid="empty-new-world" onClick={makeWorld}>New world</button></p>
        )}
        {session.world.buildings.map((item) => {
          const floors = session.world.floors.filter((floor) => floor.buildingId === item.id);
          return (
            <details key={item.id} open={floors.some((floor) => floor.id === floorId)}>
              <summary>
                <button
                  className={selection?.kind === 'building' && selection.id === item.id ? 'selected' : ''}
                  onClick={(event) => {
                    event.preventDefault();
                    setSelection({ kind: 'building', id: item.id });
                    setInspectorTab('inspector');
                  }}
                >
                  🏗 {item.id}
                </button>
              </summary>
              {floors.map((floor) => (
                <details className="tree-floor" key={floor.id} open={floor.id === floorId}>
                  <summary>
                    <button
                      data-testid={`select-floor-${floor.id}`}
                      className={selection?.kind === 'floor' && selection.id === floor.id ? 'selected' : ''}
                      onClick={(event) => {
                        event.preventDefault();
                        selectFloor(floor.id);
                      }}
                    >
                      {floor.name ?? (floor.id === 'site-floor' ? 'Site floor' : floor.id)}
                    </button>
                  </summary>
                  {floor.rooms.map((item) => (
                    <button
                      data-testid={`select-room-${item.id}`}
                      className={selection?.kind === 'room' && selection.id === item.id ? 'tree-room selected' : 'tree-room'}
                      key={item.id}
                      onClick={() => {
                        setFloorId(floor.id);
                        setSelection({ kind: 'room', id: item.id });
                        setInspectorTab('inspector');
                      }}
                    >
                      {item.label ?? item.id}
                    </button>
                  ))}
                </details>
              ))}
            </details>
          );
        })}
        <hr />
        <button
          className={isLinks ? 'selected' : ''}
          onClick={() => {
            setSelection({ kind: 'world', id: '__links__' });
            setInspectorTab('inspector');
          }}
        >
          🔗 Vertical Links
        </button>
        {session.world.verticalLinks.map((link) => <small className="tree-link" key={link.id}>{link.id}</small>)}
        <div className="tree-actions">
          <button data-testid="add-building" onClick={addBuilding}>+ Building</button>
          <label>Building for new floor
            <select data-testid="add-floor-building" value={addFloorBuildingId} onChange={(event) => setAddFloorBuildingId(value(event))}>
              {session.world.buildings.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
            </select>
          </label>
          <button onClick={() => setShowFloorForm(true)}>+ Floor</button>
          {showFloorForm && <div>
            <label>Floor name<input value={newFloorName} placeholder="e.g. Tầng 1, Ground floor" onChange={(event) => setNewFloorName(value(event))} /></label>
            <label>Elevation<input data-testid="new-floor-elevation" type="number" step="0.1" value={newFloorElevation} onChange={(event) => setNewFloorElevation(number(event))} /></label>
            <label>Height<input data-testid="new-floor-height" type="number" step="0.1" value={newFloorHeight} onChange={(event) => setNewFloorHeight(number(event))} /></label>
            <button data-testid="add-floor" onClick={() => addFloor(newFloorElevation, newFloorHeight)}>Add floor</button>
            <button onClick={() => setShowFloorForm(false)}>Cancel</button>
          </div>}
          <button onClick={addRoom}>+ Room</button>
          <button onClick={() => { setSelection({ kind: 'world', id: '__links__' }); setInspectorTab('inspector'); }}>+ Link</button>
        </div>
      </aside>

      <main className="configured-main">
        <div className="configured-view-controls">
          <button className={view === 'plan' ? 'selected' : ''} onClick={() => setView('plan')}>2D Plan</button>
          <button className={view === 'preview' ? 'selected' : ''} onClick={() => setView('preview')}>3D Preview</button>
          <label>Floor
            <select
              aria-label="Floor"
              data-testid="floor-select"
              value={floorId}
              onChange={(event) => selectFloor(value(event))}
            >
              <option value="">No floor</option>
              {session.world.floors.map((item) => <option key={item.id} value={item.id}>{item.name ?? (item.id === 'site-floor' ? 'Site floor' : item.id)}</option>)}
            </select>
          </label>
        </div>
        {view === 'plan' ? (
          <Plan
            layout={layout}
            floorId={floorId}
            selectedRoomId={selectedRoomId}
            selectedWall={selectedWallId}
            onRoom={(roomId) => {
              setSelection({ kind: 'room', id: roomId });
              setInspectorTab('inspector');
            }}
            onWall={(wallId) => {
              setSelection({ kind: 'wall', id: wallId });
              setInspectorTab('inspector');
            }}
            onMoveRoom={(movedRoomId, x, z) => {
              const activeFloor = session.world.floors.find((item) => item.id === floorId);
              const moved = activeFloor?.rooms.find((item) => item.id === movedRoomId);
              if (moved) run(() => session.moveRoom(floorId, movedRoomId, x - moved.size[0] / 2, z - moved.size[2] / 2));
            }}
          />
        ) : (
          <section className="configured-preview" data-testid="configured-world-preview">
            <Canvas camera={{ position: [12, 10, 14], fov: 40 }}>
              <ambientLight intensity={0.6} />
              <directionalLight position={[8, 12, 6]} intensity={1.2} />
              <OrbitControls target={[0, 1.5, 0]} />
              <Suspense fallback={null}>
                <Building
                  layout={layout}
                  registry={registry}
                  atmos={previewAtmos}
                  art={palette}
                  visibility={{ cameraMode: 'building', focusFloor: null, focusRoom: null, focusApartment: null, isolate: false, lowWalls: false, exterior: false }}
                />
              </Suspense>
            </Canvas>
          </section>
        )}
      </main>

      <aside className="configured-inspector">
        <nav aria-label="Inspector tabs">
          <button data-testid="tab-room" aria-selected={inspectorTab === 'inspector'} onClick={() => setInspectorTab('inspector')}>Inspector</button>
          <button
            data-testid="tab-world"
            aria-selected={inspectorTab === 'inspector' && selection?.kind === 'world' && !isLinks}
            onClick={() => { setSelection({ kind: 'world', id: session.world.id }); setInspectorTab('inspector'); }}
          >
            World
          </button>
          {selection?.kind === 'world' && !isLinks && <button aria-selected={inspectorTab === 'residents'} onClick={() => setInspectorTab('residents')}>Residents</button>}
        </nav>

        {inspectorTab === 'export' ? (
          <section>
            <h3>Export</h3>
            <output data-testid="world-diagnostics">{diagnostics.length ? diagnostics.join('\n') : 'No issues'}</output>
            <button data-testid="export-world" onClick={() => download(`${session.world.id}.json`, session.exportJSON())}>Export world</button>
            <button data-testid="export-residents" onClick={() => download(`residents-${session.world.id}.json`, JSON.stringify({ residents }, null, 2))}>Export residents</button>
            <button data-testid="export-routines" onClick={() => download(`routines-${session.world.id}.json`, JSON.stringify(Routines.parse(JSON.parse(routines)), null, 2))}>Export routines</button>
          </section>
        ) : inspectorTab === 'residents' && selection?.kind === 'world' && !isLinks ? (
          <section>
            <h3>Residents and routines</h3>
            <button data-testid="add-resident" onClick={addResident}>Add resident</button>
            {residents.map((resident, index) => (
              <fieldset key={resident.id}>
                <label>ID<input data-testid={`resident-id-${index}`} value={resident.id} onChange={(event) => setResidents((items) => items.map((item, i) => i === index ? { ...item, id: value(event) } : item))} /></label>
                <label>Name<input data-testid={`resident-name-${index}`} value={resident.name} onChange={(event) => setResidents((items) => items.map((item, i) => i === index ? { ...item, name: value(event) } : item))} /></label>
                <label>Role<select data-testid={`resident-role-${index}`} value={resident.role} onChange={(event) => setResidents((items) => items.map((item, i) => i === index ? { ...item, role: value(event) as ResidentDef['role'] } : item))}><option>resident</option><option>guard</option><option>visitor</option></select></label>
                <label>Home<input data-testid={`resident-home-${index}`} value={resident.home} onChange={(event) => setResidents((items) => items.map((item, i) => i === index ? { ...item, home: value(event) } : item))} /></label>
                <label>Seed<input data-testid={`resident-seed-${index}`} value={resident.seed} onChange={(event) => setResidents((items) => items.map((item, i) => i === index ? { ...item, seed: value(event) } : item))} /></label>
              </fieldset>
            ))}
            <label>Routines JSON<textarea data-testid="routines-json" value={routines} onChange={(event) => setRoutines(value(event))} /></label>
          </section>
        ) : isLinks ? (
          <section>
            <h3>Vertical Links</h3>
            <label>ID<input data-testid="vertical-link-id" placeholder="link id" /></label>
            <label>Type<select data-testid="vertical-link-type"><option>stairs</option><option>elevator</option><option>ramp</option></select></label>
            <label>Floors<input data-testid="vertical-link-floors" placeholder="floor ids, comma separated" /></label>
            <label>Polygon<input data-testid="vertical-link-polygon" placeholder="shaft or footprint x,z; ..." /></label>
            <label>Door or bottom edge<input data-testid="vertical-link-edge" type="number" defaultValue="0" /></label>
            <label>Wait seconds<input data-testid="vertical-link-wait" type="number" defaultValue="0" /></label>
            <label>Seconds per floor<input data-testid="vertical-link-seconds-per-floor" type="number" defaultValue="0" /></label>
            <label>Max slope<input data-testid="vertical-link-max-slope" type="number" defaultValue="0.08" /></label>
            <label>Speed<input data-testid="vertical-link-speed" type="number" defaultValue="1" /></label>
            <button
              data-testid="add-vertical-link"
              onClick={() => {
                const root = document.querySelector('[data-testid="configured-world-editor"]')!;
                const get = (test: string) => (root.querySelector(`[data-testid="${test}"]`) as HTMLInputElement | HTMLSelectElement).value;
                const type = get('vertical-link-type');
                const floors = get('vertical-link-floors').split(',').map((item) => item.trim()).filter(Boolean);
                const footprint = parsePolygon(get('vertical-link-polygon'));
                const traversal = { waitSeconds: Number(get('vertical-link-wait')), secondsPerFloor: Number(get('vertical-link-seconds-per-floor')) };
                const link = type === 'stairs'
                  ? { id: get('vertical-link-id'), type: 'stairs' as const, floors, traversal, stairs: { riser: 0.17, form: 'u' as const } }
                  : type === 'elevator'
                    ? { id: get('vertical-link-id'), type: 'elevator' as const, floors, shaft: footprint.length === 4 ? footprint : undefined, doorEdge: Number(get('vertical-link-edge')), traversal }
                    : { id: get('vertical-link-id'), type: 'ramp' as const, floors: [floors[0] ?? '', floors[1] ?? ''] as [string, string], footprint, bottomEdge: Number(get('vertical-link-edge')), maxSlope: Number(get('vertical-link-max-slope')), traversal, railing: true, speed: Number(get('vertical-link-speed')) };
                run(() => session.addVerticalLink(link));
              }}
            >
              Add vertical link
            </button>
            {session.world.verticalLinks.map((link) => (
              <div className="inspector-list-item" key={link.id}>
                <span>{link.id} · {link.type}</span>
                <button data-testid={`remove-vertical-link-${link.id}`} onClick={() => run(() => session.removeVerticalLink(link.id))}>Remove</button>
                <button data-testid={`edit-vertical-link-${link.id}`} onClick={() => run(() => session.editVerticalLink(link.id, { traversal: { waitSeconds: 0, secondsPerFloor: 0 } }))}>Edit {link.id}</button>
              </div>
            ))}
          </section>
        ) : building ? (
          <section>
            <h3>Building</h3>
            <label>Building ID<input value={building.id} readOnly /></label>
            <label>Origin X<input data-testid={`building-origin-x-${building.id}`} type="number" value={building.origin[0]} onChange={(event) => run(() => session.updateBuilding(building.id, { origin: [number(event), building.origin[1], building.origin[2]] }))} /></label>
            <label>Origin Z<input data-testid={`building-origin-z-${building.id}`} type="number" value={building.origin[2]} onChange={(event) => run(() => session.updateBuilding(building.id, { origin: [building.origin[0], building.origin[1], number(event)] }))} /></label>
            <label>Rotation °<input data-testid={`building-rotation-${building.id}`} type="number" value={building.rotation} onChange={(event) => run(() => session.updateBuilding(building.id, { rotation: number(event) }))} /></label>
            <button data-testid={`remove-building-${building.id}`} onClick={() => run(() => session.removeBuilding(building.id))}>Remove building</button>
          </section>
        ) : selectedFloor ? (
          <section>
            <h3>Floor</h3>
            <label>Floor ID<input data-testid="floor-id" value={selectedFloor.id} readOnly /></label>
            <label>Name<input data-testid="floor-label" value={selectedFloor.name ?? ''} onChange={(event) => run(() => session.updateFloor(selectedFloor.id, { name: value(event) }))} /></label>
            <label>Elevation (m)<input data-testid="floor-elevation" type="number" step="0.1" value={selectedFloor.elevation} onChange={(event) => run(() => session.updateFloor(selectedFloor.id, { elevation: number(event) }))} /></label>
            <label>Height (m)<input data-testid="floor-height" type="number" step="0.1" value={selectedFloor.height} onChange={(event) => run(() => session.updateFloor(selectedFloor.id, { height: number(event) }))} /></label>
            <label>Slab thickness<input type="number" step="0.01" value={selectedFloor.slab} onChange={(event) => updateWorld((world) => { const floor = world.floors.find((item) => item.id === selectedFloor.id); if (floor) floor.slab = number(event); })} /></label>
            <button data-testid="remove-floor" onClick={() => run(() => session.removeFloor(selectedFloor.id))}>Remove floor</button>
            <h4>Rooms on this floor</h4>
            {selectedFloor.rooms.map((item) => <button data-testid={`select-room-${item.id}`} key={item.id} onClick={() => { setSelection({ kind: 'room', id: item.id }); setInspectorTab('inspector'); }}>{item.label ?? item.id}</button>)}
            <button onClick={addRoom}>+ Room</button>
            {showRoomForm && <div>
              <label>Room ID<input data-testid="room-id" placeholder="id" /></label>
              <label>Room type<select data-testid="room-kind" defaultValue="living">{['living', 'corridor', 'bedroom', 'kitchen', 'bathroom', 'office', 'lobby', 'stairwell', 'elevator'].map((kind) => <option key={kind}>{kind}</option>)}</select></label>
              <label>Position X<input data-testid="room-x" type="number" defaultValue="0" /></label>
              <label>Position Z<input data-testid="room-z" type="number" defaultValue="0" /></label>
              <label>Size W<input data-testid="room-w" type="number" defaultValue="2" /></label>
              <label>Size D<input data-testid="room-d" type="number" defaultValue="2" /></label>
              <button data-testid="add-rect-room" onClick={() => { const root = document.querySelector('[data-testid="configured-world-editor"]')!; const get = (test: string) => (root.querySelector(`[data-testid="${test}"]`) as HTMLInputElement | HTMLSelectElement).value; const result = session.addRoom(selectedFloor.id, { id: get('room-id'), type: get('room-kind') as 'living', position: [Number(get('room-x')), 0, Number(get('room-z'))], size: [Number(get('room-w')), Math.max(0.1, selectedFloor.height - selectedFloor.slab), Number(get('room-d'))] }); touch(result); if (result.changed) setShowRoomForm(false); }}>Add rect room</button>
              <label>Polygon vertices<input data-testid="polygon-vertices" value={polygon} onChange={(event) => setPolygon(value(event))} /></label>
              <button data-testid="add-polygon-room" onClick={() => { const input = (document.querySelector('[data-testid="room-id"]') as HTMLInputElement).value; const result = session.addRoom(selectedFloor.id, { id: input, type: 'living', polygon: parsePolygon(polygon) }); touch(result); if (result.changed) setShowRoomForm(false); }}>Add polygon room</button>
              <button onClick={() => setShowRoomForm(false)}>Cancel</button>
            </div>}
            <details>
              <summary>Advanced floor content</summary>
              <label>Unit ID<input data-testid="unit-id" placeholder="unit id" /></label>
              <label>Template<select data-testid="unit-template">{Object.keys(session.world.templates).map((template) => <option key={template}>{template}</option>)}</select></label>
              <label>Unit X<input data-testid="unit-x" type="number" defaultValue="0" /></label>
              <label>Unit Z<input data-testid="unit-z" type="number" defaultValue="0" /></label>
              <label>Entrance room<input data-testid="unit-entrance" /></label>
              <button data-testid="add-unit" onClick={() => { const root = document.querySelector('[data-testid="configured-world-editor"]')!; const get = (test: string) => (root.querySelector(`[data-testid="${test}"]`) as HTMLInputElement | HTMLSelectElement).value; run(() => session.addUnit(selectedFloor.id, { id: get('unit-id'), template: get('unit-template'), x: Number(get('unit-x')), z: Number(get('unit-z')), entranceTo: get('unit-entrance') })); }}>Add unit</button>
              {selectedFloor.units.map((unit) => <button data-testid={`remove-unit-${unit.id}`} key={unit.id} onClick={() => run(() => session.removeUnit(selectedFloor.id, unit.id))}>Remove unit {unit.id}</button>)}
              <label>Void ID<input data-testid="void-id" /></label>
              <label>Void polygon<input data-testid="void-polygon" defaultValue="0,0; 1,0; 1,1" /></label>
              <label>Spans floors<select data-testid="void-spans-floors" multiple>{session.world.floors.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label>
              <button data-testid="add-void" onClick={() => { const root = document.querySelector('[data-testid="configured-world-editor"]')!; const spans = Array.from((root.querySelector('[data-testid="void-spans-floors"]') as HTMLSelectElement).selectedOptions).map((item) => item.value); run(() => session.addVoid(selectedFloor.id, { id: (root.querySelector('[data-testid="void-id"]') as HTMLInputElement).value, polygon: parsePolygon((root.querySelector('[data-testid="void-polygon"]') as HTMLInputElement).value), spansFloors: spans.length ? spans : [selectedFloor.id] })); }}>Add void</button>
              {selectedFloor.voids.map((item) => <button data-testid={`remove-void-${item.id}`} key={item.id} onClick={() => run(() => session.removeVoid(selectedFloor.id, item.id))}>Remove void {item.id}</button>)}
            </details>
          </section>
        ) : room && selectedRoomFloor ? (
          <section>
            <h3>Room</h3>
            <label>Label<input data-testid="room-label" value={room.label ?? ''} onChange={(event) => run(() => session.updateRoom(selectedRoomFloor.id, room.id, { label: value(event) }))} /></label>
            <label>Type<select value={room.type} onChange={(event) => run(() => session.updateRoom(selectedRoomFloor.id, room.id, { type: value(event) as typeof room.type }))}>{['living', 'corridor', 'bedroom', 'kitchen', 'bathroom', 'office', 'lobby', 'stairwell', 'elevator'].map((kind) => <option key={kind}>{kind}</option>)}</select></label>
            {!room.polygon && <><label>Position X<input type="number" value={room.position[0]} onChange={(event) => run(() => session.updateRoom(selectedRoomFloor.id, room.id, { position: [number(event), room.position[1], room.position[2]] }))} /></label><label>Position Z<input type="number" value={room.position[2]} onChange={(event) => run(() => session.updateRoom(selectedRoomFloor.id, room.id, { position: [room.position[0], room.position[1], number(event)] }))} /></label><label>Size W<input type="number" value={room.size[0]} onChange={(event) => run(() => session.resizeRoom(selectedRoomFloor.id, room.id, number(event), room.size[2]))} /></label><label>Size D<input type="number" value={room.size[2]} onChange={(event) => run(() => session.resizeRoom(selectedRoomFloor.id, room.id, room.size[0], number(event)))} /></label></>}
            {room.polygon && <><h4>Polygon vertices</h4>{room.polygon.map((vertex, index) => <div className="vertex-row" key={index}><label>Vertex {index + 1}<input data-testid={`polygon-vertex-${index}`} value={`${vertex[0]},${vertex[1]}`} onChange={(event) => { const point = parsePolygon(value(event))[0]; if (point) run(() => session.movePolygonVertex(selectedRoomFloor.id, room.id, index, point)); }} /></label><button data-testid={`insert-vertex-${index}`} onClick={() => run(() => session.addPolygonVertex(selectedRoomFloor.id, room.id, index + 1, room.polygon![index]!))}>Insert</button><button data-testid={`delete-vertex-${index}`} onClick={() => run(() => session.deletePolygonVertex(selectedRoomFloor.id, room.id, index))}>Delete</button></div>)}</>}
            <h4>Objects</h4>
            {room.objects.map((object, index) => <div className="inspector-list-item" key={`${object.assetId}-${index}`}><span>{object.assetId}</span><button onClick={() => run(() => session.removeObject(selectedRoomFloor.id, room.id, index))}>Remove</button></div>)}
            <label>Asset<input data-testid="object-asset" list="asset-ids" /></label><datalist id="asset-ids">{objectIds.map((asset) => <option key={asset} value={asset} />)}</datalist>
            <label>X<input data-testid="object-x" type="number" defaultValue="0.5" /></label><label>Z<input data-testid="object-z" type="number" defaultValue="0.5" /></label><label>Rotation<input data-testid="object-rotation" type="number" defaultValue="0" /></label>
            <button data-testid="add-object" onClick={() => { const root = document.querySelector('[data-testid="configured-world-editor"]')!; run(() => session.addObject(selectedRoomFloor.id, room.id, { assetId: (root.querySelector('[data-testid="object-asset"]') as HTMLInputElement).value, position: [Number((root.querySelector('[data-testid="object-x"]') as HTMLInputElement).value), 0, Number((root.querySelector('[data-testid="object-z"]') as HTMLInputElement).value)], rotation: [0, Number((root.querySelector('[data-testid="object-rotation"]') as HTMLInputElement).value), 0] })); }}>+ Add object</button>
            <h4>Lights</h4>
            <button data-testid="add-light" onClick={() => run(() => session.addLight(selectedRoomFloor.id, room.id, { position: [1, 2.4, 1] }))}>+ Add light</button>
            {room.lights.map((_, index) => <button data-testid={`remove-light-${index}`} key={index} onClick={() => run(() => session.removeLight(selectedRoomFloor.id, room.id, index))}>Remove light {index + 1}</button>)}
            <button data-testid="delete-room" onClick={() => run(() => session.removeRoom(selectedRoomFloor.id, room.id))}>Delete room</button>
          </section>
        ) : wall ? (
          <section>
            <h3>Wall</h3>
            <small data-testid="selected-wall">{wall.key}</small>
            <label>Kind<select data-testid="wall-kind" defaultValue={wall.kind}>{['wall', 'railing', 'shopfront', 'parapet'].map((kind) => <option key={kind}>{kind}</option>)}</select></label>
            <label>Thickness<input data-testid="wall-thickness" type="number" step="0.01" defaultValue={wall.thickness} /></label>
            <label>Finish<input data-testid="wall-finish" defaultValue={wall.finish ?? ''} /></label>
            <button data-testid="set-wall-override" onClick={() => { const root = document.querySelector('[data-testid="configured-world-editor"]')!; run(() => session.setWallOverride({ rooms: [wall.rooms[0] ?? '', wall.rooms[1]], thickness: Number((root.querySelector('[data-testid="wall-thickness"]') as HTMLInputElement).value), kind: (root.querySelector('[data-testid="wall-kind"]') as HTMLSelectElement).value as 'wall', finish: (root.querySelector('[data-testid="wall-finish"]') as HTMLInputElement).value })); }}>Set override</button>
            <h4>Openings</h4>
            <label>Offset<input data-testid="opening-offset" type="number" defaultValue="1" /></label>
            <label>Width<input data-testid="opening-width" type="number" defaultValue="0.9" /></label>
            <button data-testid="add-door" onClick={() => run(() => session.addOpeningOnWall(wall.floorId, wall.key, 'door', Number((document.querySelector('[data-testid="opening-offset"]') as HTMLInputElement).value), Number((document.querySelector('[data-testid="opening-width"]') as HTMLInputElement).value)))}>+ Add door</button>
            <button data-testid="add-window" onClick={() => run(() => session.addOpeningOnWall(wall.floorId, wall.key, 'window', Number((document.querySelector('[data-testid="opening-offset"]') as HTMLInputElement).value), Number((document.querySelector('[data-testid="opening-width"]') as HTMLInputElement).value)))}>+ Add window</button>
          </section>
        ) : (
          <section>
            <h3>World</h3>
            <label>World ID<input value={session.world.id} readOnly /></label>
            <label>Name<input value={session.world.name} onChange={(event) => updateWorld((world) => { world.name = value(event); })} /></label>
            <label>Entry room<input data-testid="entry-room" defaultValue={session.world.entry ?? ''} onBlur={(event) => { if (value(event)) run(() => session.setEntry(value(event))); }} /></label>
            <label>Exit rooms<input data-testid="exit-rooms" defaultValue={session.world.exits.join(', ')} onBlur={(event) => run(() => session.setExits(value(event).split(',').map((item) => item.trim()).filter(Boolean)))} /></label>
            <label>Presentation JSON<textarea data-testid="presentation-json" defaultValue={JSON.stringify({ camera: session.world.camera, lighting: session.world.lighting }, null, 2)} onBlur={jsonPresentation} /></label>
            <h4>Diagnostics</h4>
            <output data-testid="world-diagnostics">{diagnostics.length ? diagnostics.join('\n') : 'No issues'}</output>
          </section>
        )}
      </aside>
    </div>
  );
}
