import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { Routines, type ResidentDef } from '@scene-kit/simulation-engine';
import { WorldConfig, WorldConfigSession, type WorldLayout } from '@scene-kit/world-engine';
import sharedProps from '../../../configs/props.json';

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
  selectedWall,
  onWall,
  onMoveRoom,
}: {
  layout: WorldLayout;
  floorId: string;
  selectedWall: string | null;
  onWall: (id: string) => void;
  onMoveRoom: (id: string, x: number, z: number) => void;
}) {
  const drag = useRef<string | null>(null);
  const walls = layout.architecture?.walls.filter((wall) => wall.floorId === floorId) ?? [];
  const rooms = layout.rooms.filter((room) => room.floorId === floorId);
  const points = [
    ...walls.flatMap((wall) => wall.points),
    ...rooms.flatMap((room) => [[room.min[0], room.min[2]] as [number, number], [room.max[0], room.max[2]] as [number, number]]),
  ];
  if (!points.length)
    return (
      <section data-testid="configured-world-plan">
        <p data-testid="plan-empty">Add room to show 2D plan.</p>
      </section>
    );
  const xs = points.map(([x]) => x),
    zs = points.map(([, z]) => z);
  const minX = Math.min(...xs) - 1,
    minZ = Math.min(...zs) - 1,
    width = Math.max(2, Math.max(...xs) - minX + 1),
    depth = Math.max(2, Math.max(...zs) - minZ + 1);
  return (
    <section className="configured-plan" data-testid="configured-world-plan">
      <strong>2D plan · {walls.length} compiled walls</strong>
      <svg
        viewBox={`${minX} ${minZ} ${width} ${depth}`}
        onPointerUp={(event) => {
          if (drag.current) {
            const box = event.currentTarget.getBoundingClientRect();
            onMoveRoom(drag.current, ((event.clientX - box.left) / box.width) * width + minX, ((event.clientY - box.top) / box.height) * depth + minZ);
          }
          drag.current = null;
        }}
        onMouseUp={(event) => {
          if (drag.current) {
            const box = event.currentTarget.getBoundingClientRect();
            onMoveRoom(drag.current, ((event.clientX - box.left) / box.width) * width + minX, ((event.clientY - box.top) / box.height) * depth + minZ);
          }
          drag.current = null;
        }}
      >
        <g>
          {walls.map((wall) => (
            <g data-testid="plan-wall" key={wall.key}>
              <line
                data-testid={`wall-${wall.key}`}
                key={wall.key}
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
  const existing = Object.keys(worlds).map((path) =>
    path
      .split('/')
      .pop()!
      .replace(/\.json$/, ''),
  );
  const [id, setId] = useState(existing[0] ?? 'new-world');
  const [session, setSession] = useState(
    () =>
      new WorldConfigSession(
        existing[0] ? worlds[`../../../configs/worlds/${existing[0]}.json`]!.default : initialWorld('new-world', 'New world'),
        registry,
        sharedProps,
      ),
  );
  const [floorId, setFloorId] = useState(() => session.world.floors[0]?.id ?? '');
  const [roomId, setRoomId] = useState('');
  const [wallId, setWallId] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState(session.diagnostics());
  const [newWorld, setNewWorld] = useState({ id: 'new-world', name: 'New world' });
  const [polygon, setPolygon] = useState('0,0; 2,0; 2,2; 0,2');
  const [residents, setResidents] = useState<ResidentDef[]>([]);
  const [routines, setRoutines] = useState('{"activities":{},"schedules":{}}');
  const layout = useMemo(() => session.compile(), [session, diagnostics]);
  const touch = (result: { diagnostics: string[] }) => {
    setDiagnostics(result.diagnostics);
    setSession(Object.assign(Object.create(Object.getPrototypeOf(session)), session));
  };
  const run = (fn: () => { diagnostics: string[] }) => touch(fn());
  const floor = session.world.floors.find((item) => item.id === floorId);
  const room = floor?.rooms.find((item) => item.id === roomId);
  const wall = layout.architecture?.walls.find((item) => item.key === wallId);
  const open = (name: string) => {
    const next = new WorldConfigSession(worlds[`../../../configs/worlds/${name}.json`]!.default, registry, sharedProps);
    setId(name);
    setSession(next);
    setFloorId(next.world.floors[0]?.id ?? '');
    setRoomId('');
    setWallId(null);
    setDiagnostics(next.diagnostics());
  };
  const addResident = () =>
    setResidents((items) => [
      ...items,
      { id: `resident-${items.length + 1}`, name: 'Resident', role: 'resident', home: roomId || '', seed: `resident-${items.length + 1}` },
    ]);
  const objectIds = registry.assets.map((asset) => asset.id);

  return (
    <div className="configured-editor" data-testid="configured-world-editor">
      <aside className="configured-tree">
        <label>
          Floor
          <select
            aria-label="Floor"
            data-testid="floor-select"
            value={floorId}
            onChange={(event) => {
              setFloorId(value(event));
              setRoomId('');
            }}
          >
            <option value="">No floor</option>
            {session.world.floors.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name ?? item.id}
              </option>
            ))}
          </select>
        </label>
        <label>
          World
          <select data-testid="world-select" value={existing.includes(id) ? id : ''} onChange={(event) => open(value(event))}>
            <option value="">Draft</option>
            {existing.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <h3>New world</h3>
        <input data-testid="new-world-id" value={newWorld.id} onChange={(event) => setNewWorld({ ...newWorld, id: value(event) })} />
        <input data-testid="new-world-name" value={newWorld.name} onChange={(event) => setNewWorld({ ...newWorld, name: value(event) })} />
        <button
          data-testid="new-world"
          onClick={() => {
            const next = new WorldConfigSession(initialWorld(newWorld.id, newWorld.name), registry, sharedProps);
            setId(newWorld.id);
            setSession(next);
            setFloorId('site-floor');
            setDiagnostics(next.diagnostics());
          }}
        >
          New world
        </button>
        {!session.world.buildings.length && (
          <p data-testid="world-empty-state">
            No worlds.{' '}
            <button
              data-testid="empty-new-world"
              onClick={() => {
                const next = new WorldConfigSession(initialWorld(newWorld.id, newWorld.name), registry, sharedProps);
                setSession(next);
                setFloorId('site-floor');
              }}
            >
              New world
            </button>
          </p>
        )}
        <h3>Buildings</h3>
        {session.world.buildings.map((building) => (
          <div key={building.id}>
            <b>{building.id}</b>
            <input
              data-testid={`building-origin-x-${building.id}`}
              type="number"
              value={building.origin[0]}
              onChange={(event) => run(() => session.updateBuilding(building.id, { origin: [number(event), building.origin[1], building.origin[2]] }))}
            />
            <input
              data-testid={`building-origin-z-${building.id}`}
              type="number"
              value={building.origin[2]}
              onChange={(event) => run(() => session.updateBuilding(building.id, { origin: [building.origin[0], building.origin[1], number(event)] }))}
            />
            <input
              data-testid={`building-rotation-${building.id}`}
              type="number"
              value={building.rotation}
              onChange={(event) => run(() => session.updateBuilding(building.id, { rotation: number(event) }))}
            />
            <button data-testid={`remove-building-${building.id}`} onClick={() => run(() => session.removeBuilding(building.id))}>
              Remove building
            </button>
          </div>
        ))}
        <button data-testid="add-building" onClick={() => run(() => session.addBuilding({ id: `building-${session.world.buildings.length + 1}` }))}>
          Add building
        </button>
        <h3>Floors</h3>
        {session.world.floors.map((item) => (
          <button
            data-testid={`select-floor-${item.id}`}
            key={item.id}
            onClick={() => {
              setFloorId(item.id);
              setRoomId('');
            }}
          >
            {item.name ?? item.id}
          </button>
        ))}
        <button
          data-testid="add-floor"
          onClick={() =>
            run(() =>
              session.addFloor({
                id: `floor-${session.world.floors.length + 1}`,
                buildingId: session.world.buildings[0]?.id ?? 'site',
                elevation: 0,
                height: 3,
              }),
            )
          }
        >
          Add floor
        </button>
      </aside>
      <main className="configured-main">
        <Plan
          layout={layout}
          floorId={floorId}
          selectedWall={wallId}
          onWall={setWallId}
          onMoveRoom={(movedRoomId, x, z) => {
            const selectedFloor = session.world.floors.find((item) => item.id === floorId);
            const moved = selectedFloor?.rooms.find((item) => item.id === movedRoomId);
            if (moved) run(() => session.moveRoom(floorId, movedRoomId, x - moved.size[0] / 2, z - moved.size[2] / 2));
          }}
        />
        <section className="configured-preview" data-testid="configured-world-preview">
          <canvas aria-label="3D preview unavailable in config authoring" />
        </section>
        <section>
          <h3>Floor</h3>
          {floor && (
            <>
              <input data-testid="floor-id" value={floor.id} readOnly />
              <input
                data-testid="floor-label"
                value={floor.name ?? ''}
                onChange={(event) => run(() => session.updateFloor(floor.id, { name: value(event) }))}
              />
              <input
                data-testid="floor-elevation"
                type="number"
                step="0.1"
                value={floor.elevation}
                onChange={(event) => run(() => session.updateFloor(floor.id, { elevation: number(event) }))}
              />
              <input
                data-testid="floor-height"
                type="number"
                step="0.1"
                value={floor.height}
                onChange={(event) => run(() => session.updateFloor(floor.id, { height: number(event) }))}
              />
              <button data-testid="remove-floor" onClick={() => run(() => session.removeFloor(floor.id))}>
                Remove floor
              </button>
            </>
          )}
          <h3>Rooms</h3>
          <input data-testid="room-id" placeholder="id" />
          <select data-testid="room-kind" defaultValue="living">
            {['living', 'corridor', 'bedroom', 'kitchen', 'bathroom', 'office', 'lobby', 'stairwell', 'elevator'].map((kind) => (
              <option key={kind}>{kind}</option>
            ))}
          </select>
          <input data-testid="room-x" type="number" defaultValue="0" />
          <input data-testid="room-z" type="number" defaultValue="0" />
          <input data-testid="room-w" type="number" defaultValue="2" />
          <input data-testid="room-d" type="number" defaultValue="2" />
          <button
            data-testid="add-rect-room"
            onClick={() => {
              const root = document.querySelector('[data-testid="configured-world-editor"]')!;
              const input = (test: string) => (root.querySelector(`[data-testid="${test}"]`) as HTMLInputElement | HTMLSelectElement).value;
              run(() =>
                session.addRoom(floorId, {
                  id: input('room-id'),
                  type: input('room-kind') as typeof room extends never ? never : 'living',
                  position: [Number(input('room-x')), 0, Number(input('room-z'))],
                  size: [Number(input('room-w')), Math.max(0.1, (floor?.height ?? 3) - (floor?.slab ?? 0.3)), Number(input('room-d'))],
                }),
              );
            }}
          >
            Add rect room
          </button>
          <input data-testid="polygon-vertices" value={polygon} onChange={(event) => setPolygon(value(event))} />
          <button
            data-testid="add-polygon-room"
            onClick={() => {
              const root = document.querySelector('[data-testid="configured-world-editor"]')!;
              const input = (root.querySelector('[data-testid="room-id"]') as HTMLInputElement).value;
              run(() => session.addRoom(floorId, { id: input, type: 'living', polygon: parsePolygon(polygon) }));
            }}
          >
            Add polygon room
          </button>
          {floor?.rooms.map((item) => (
            <button data-testid={`select-room-${item.id}`} key={item.id} onClick={() => setRoomId(item.id)}>
              {item.label ?? item.id}
            </button>
          ))}
          <h3>Units</h3>
          <input data-testid="unit-id" placeholder="unit id" />
          <select data-testid="unit-template">
            {Object.keys(session.world.templates).map((template) => (
              <option key={template}>{template}</option>
            ))}
          </select>
          <input data-testid="unit-x" type="number" defaultValue="0" />
          <input data-testid="unit-z" type="number" defaultValue="0" />
          <input data-testid="unit-entrance" placeholder="entrance room" />
          <button
            data-testid="add-unit"
            onClick={() => {
              const root = document.querySelector('[data-testid="configured-world-editor"]')!;
              const get = (test: string) => (root.querySelector(`[data-testid="${test}"]`) as HTMLInputElement | HTMLSelectElement).value;
              run(() =>
                session.addUnit(floorId, {
                  id: get('unit-id'),
                  template: get('unit-template'),
                  x: Number(get('unit-x')),
                  z: Number(get('unit-z')),
                  entranceTo: get('unit-entrance'),
                }),
              );
            }}
          >
            Add unit
          </button>
          {floor?.units.map((unit) => (
            <button data-testid={`remove-unit-${unit.id}`} key={unit.id} onClick={() => run(() => session.removeUnit(floorId, unit.id))}>
              Remove unit {unit.id}
            </button>
          ))}
          <h3>Voids</h3>
          <input data-testid="void-id" placeholder="void id" />
          <input data-testid="void-polygon" defaultValue="0,0; 1,0; 1,1" />
          <select data-testid="void-spans-floors" multiple>
            {session.world.floors.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id}
              </option>
            ))}
          </select>
          <button
            data-testid="add-void"
            onClick={() => {
              const root = document.querySelector('[data-testid="configured-world-editor"]')!;
              const spans = Array.from((root.querySelector('[data-testid="void-spans-floors"]') as HTMLSelectElement).selectedOptions).map(
                (item) => item.value,
              );
              run(() =>
                session.addVoid(floorId, {
                  id: (root.querySelector('[data-testid="void-id"]') as HTMLInputElement).value,
                  polygon: parsePolygon((root.querySelector('[data-testid="void-polygon"]') as HTMLInputElement).value),
                  spansFloors: spans.length ? spans : [floorId],
                }),
              );
            }}
          >
            Add void
          </button>
          {floor?.voids.map((item) => (
            <button data-testid={`remove-void-${item.id}`} key={item.id} onClick={() => run(() => session.removeVoid(floorId, item.id))}>
              Remove void {item.id}
            </button>
          ))}
        </section>
        <section>
          <h3>Wall</h3>
          {wall ? (
            <>
              <small data-testid="selected-wall">{wall.key}</small>
              <input data-testid="wall-thickness" type="number" step="0.01" defaultValue={wall.thickness} />
              <select data-testid="wall-kind" defaultValue={wall.kind}>
                {['wall', 'railing', 'shopfront', 'parapet'].map((kind) => (
                  <option key={kind}>{kind}</option>
                ))}
              </select>
              <input data-testid="wall-finish" defaultValue={wall.finish ?? ''} />
              <button
                data-testid="set-wall-override"
                onClick={() => {
                  const root = document.querySelector('[data-testid="configured-world-editor"]')!;
                  run(() =>
                    session.setWallOverride({
                      rooms: [wall.rooms[0] ?? '', wall.rooms[1]],
                      thickness: Number((root.querySelector('[data-testid="wall-thickness"]') as HTMLInputElement).value),
                      kind: (root.querySelector('[data-testid="wall-kind"]') as HTMLSelectElement).value as 'wall',
                      finish: (root.querySelector('[data-testid="wall-finish"]') as HTMLInputElement).value,
                    }),
                  );
                }}
              >
                Set wall override
              </button>
              <input data-testid="opening-offset" type="number" defaultValue="1" />
              <input data-testid="opening-width" type="number" defaultValue="0.9" />
              <button
                data-testid="add-door"
                onClick={() =>
                  run(() =>
                    session.addOpeningOnWall(
                      floorId,
                      wall.key,
                      'door',
                      Number((document.querySelector('[data-testid="opening-offset"]') as HTMLInputElement).value),
                      Number((document.querySelector('[data-testid="opening-width"]') as HTMLInputElement).value),
                    ),
                  )
                }
              >
                Add door
              </button>
              <button
                data-testid="add-window"
                onClick={() =>
                  run(() =>
                    session.addOpeningOnWall(
                      floorId,
                      wall.key,
                      'window',
                      Number((document.querySelector('[data-testid="opening-offset"]') as HTMLInputElement).value),
                      Number((document.querySelector('[data-testid="opening-width"]') as HTMLInputElement).value),
                    ),
                  )
                }
              >
                Add window
              </button>
            </>
          ) : (
            <small>Select compiled wall.</small>
          )}
        </section>
      </main>
      <aside className="configured-inspector">
        <h3>Room inspector</h3>
        {room && (
          <>
            <input
              data-testid="room-label"
              value={room.label ?? ''}
              onChange={(event) => run(() => session.updateRoom(floorId, room.id, { label: value(event) }))}
            />
            <button data-testid="delete-room" onClick={() => run(() => session.removeRoom(floorId, room.id))}>
              Delete room
            </button>
            {room.polygon?.map((vertex, index) => (
              <span key={index}>
                <input
                  data-testid={`polygon-vertex-${index}`}
                  value={`${vertex[0]},${vertex[1]}`}
                  onChange={(event) => {
                    const point = parsePolygon(value(event))[0];
                    if (point) run(() => session.movePolygonVertex(floorId, room.id, index, point));
                  }}
                />
                <button
                  data-testid={`insert-vertex-${index}`}
                  onClick={() => run(() => session.addPolygonVertex(floorId, room.id, index + 1, room.polygon![index]!))}
                >
                  Insert vertex
                </button>
                <button data-testid={`delete-vertex-${index}`} onClick={() => run(() => session.deletePolygonVertex(floorId, room.id, index))}>
                  Delete vertex
                </button>
              </span>
            ))}
            <input data-testid="object-asset" list="asset-ids" />
            <datalist id="asset-ids">
              {objectIds.map((asset) => (
                <option key={asset} value={asset} />
              ))}
            </datalist>
            <input data-testid="object-x" type="number" defaultValue="0.5" />
            <input data-testid="object-z" type="number" defaultValue="0.5" />
            <input data-testid="object-rotation" type="number" defaultValue="0" />
            <button
              data-testid="add-object"
              onClick={() => {
                const asset = (document.querySelector('[data-testid="object-asset"]') as HTMLInputElement).value;
                run(() =>
                  session.addObject(floorId, room.id, {
                    assetId: asset,
                    position: [
                      Number((document.querySelector('[data-testid="object-x"]') as HTMLInputElement).value),
                      0,
                      Number((document.querySelector('[data-testid="object-z"]') as HTMLInputElement).value),
                    ],
                    rotation: [0, Number((document.querySelector('[data-testid="object-rotation"]') as HTMLInputElement).value), 0],
                  }),
                );
              }}
            >
              Add object
            </button>
            <button data-testid="add-light" onClick={() => run(() => session.addLight(floorId, room.id, { position: [1, 2.4, 1] }))}>
              Add light
            </button>
            {room.lights.map((_, index) => (
              <button data-testid={`remove-light-${index}`} key={index} onClick={() => run(() => session.removeLight(floorId, room.id, index))}>
                Remove light {index + 1}
              </button>
            ))}
          </>
        )}
        <h3>Entry and exits</h3>
        <input data-testid="entry-room" onChange={(event) => run(() => session.setEntry(value(event)))} />
        <input
          data-testid="exit-rooms"
          onChange={(event) =>
            run(() =>
              session.setExits(
                value(event)
                  .split(',')
                  .map((item) => item.trim())
                  .filter(Boolean),
              ),
            )
          }
        />
        <h3>Vertical links</h3>
        <input data-testid="vertical-link-id" placeholder="link id" />
        <select data-testid="vertical-link-type">
          <option>stairs</option>
          <option>elevator</option>
          <option>ramp</option>
        </select>
        <input data-testid="vertical-link-floors" placeholder="floor ids,comma separated" />
        <input data-testid="vertical-link-polygon" placeholder="shaft or footprint x,z; ..." />
        <input data-testid="vertical-link-edge" type="number" defaultValue="0" />
        <input data-testid="vertical-link-wait" type="number" defaultValue="0" />
        <input data-testid="vertical-link-seconds-per-floor" type="number" defaultValue="0" />
        <input data-testid="vertical-link-max-slope" type="number" defaultValue="0.08" />
        <input data-testid="vertical-link-speed" type="number" defaultValue="1" />
        <button
          data-testid="add-vertical-link"
          onClick={() => {
            const root = document.querySelector('[data-testid="configured-world-editor"]')!;
            const get = (test: string) => (root.querySelector(`[data-testid="${test}"]`) as HTMLInputElement | HTMLSelectElement).value;
            const type = get('vertical-link-type');
            const floors = get('vertical-link-floors')
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean);
            const polygon = parsePolygon(get('vertical-link-polygon'));
            const waitSeconds = Number(get('vertical-link-wait')),
              secondsPerFloor = Number(get('vertical-link-seconds-per-floor'));
            const link =
              type === 'stairs'
                ? {
                    id: get('vertical-link-id'),
                    type: 'stairs' as const,
                    floors,
                    traversal: { waitSeconds, secondsPerFloor },
                    stairs: { riser: 0.17, form: 'u' as const },
                  }
                : type === 'elevator'
                  ? {
                      id: get('vertical-link-id'),
                      type: 'elevator' as const,
                      floors,
                      shaft: polygon.length === 4 ? polygon : undefined,
                      doorEdge: Number(get('vertical-link-edge')),
                      traversal: { waitSeconds, secondsPerFloor },
                      waitSeconds,
                      secondsPerFloor,
                    }
                  : {
                      id: get('vertical-link-id'),
                      type: 'ramp' as const,
                      floors: [floors[0] ?? '', floors[1] ?? ''] as [string, string],
                      footprint: polygon,
                      bottomEdge: Number(get('vertical-link-edge')),
                      maxSlope: Number(get('vertical-link-max-slope')),
                      traversal: { waitSeconds, secondsPerFloor },
                      railing: true,
                      speed: Number(get('vertical-link-speed')),
                    };
            run(() => session.addVerticalLink(link));
          }}
        >
          Add vertical link
        </button>
        {session.world.verticalLinks.map((link) => (
          <div key={link.id}>
            <button data-testid={`remove-vertical-link-${link.id}`} onClick={() => run(() => session.removeVerticalLink(link.id))}>
              Remove {link.id}
            </button>
            <button
              data-testid={`edit-vertical-link-${link.id}`}
              onClick={() => run(() => session.editVerticalLink(link.id, { traversal: { waitSeconds: 0, secondsPerFloor: 0 } }))}
            >
              Edit {link.id}
            </button>
          </div>
        ))}
        <h3>Residents and routines</h3>
        <button data-testid="add-resident" onClick={addResident}>
          Add resident
        </button>
        {residents.map((resident, index) => (
          <div key={resident.id}>
            <input
              data-testid={`resident-id-${index}`}
              value={resident.id}
              onChange={(event) => setResidents((items) => items.map((item, i) => (i === index ? { ...item, id: value(event) } : item)))}
            />
            <input
              data-testid={`resident-name-${index}`}
              value={resident.name}
              onChange={(event) => setResidents((items) => items.map((item, i) => (i === index ? { ...item, name: value(event) } : item)))}
            />
            <select
              data-testid={`resident-role-${index}`}
              value={resident.role}
              onChange={(event) =>
                setResidents((items) => items.map((item, i) => (i === index ? { ...item, role: value(event) as ResidentDef['role'] } : item)))
              }
            >
              <option>resident</option>
              <option>guard</option>
              <option>visitor</option>
            </select>
            <input
              data-testid={`resident-home-${index}`}
              value={resident.home}
              onChange={(event) => setResidents((items) => items.map((item, i) => (i === index ? { ...item, home: value(event) } : item)))}
            />
            <input
              data-testid={`resident-seed-${index}`}
              value={resident.seed}
              onChange={(event) => setResidents((items) => items.map((item, i) => (i === index ? { ...item, seed: value(event) } : item)))}
            />
          </div>
        ))}
        <textarea data-testid="routines-json" value={routines} onChange={(event) => setRoutines(value(event))} />
        <h3>Presentation</h3>
        <textarea
          data-testid="presentation-json"
          placeholder='{"camera":{},"lighting":{}}'
          onBlur={(event) => {
            if (value(event)) run(() => session.setPresentation(JSON.parse(value(event))));
          }}
        />
        <h3>Diagnostics</h3>
        <output data-testid="world-diagnostics">{diagnostics.length ? diagnostics.join('\n') : 'No issues'}</output>
        <button data-testid="export-world" onClick={() => download(`${session.world.id}.json`, session.exportJSON())}>
          Export world
        </button>
        <button data-testid="export-residents" onClick={() => download(`residents-${session.world.id}.json`, JSON.stringify({ residents }, null, 2))}>
          Export residents
        </button>
        <button
          data-testid="export-routines"
          onClick={() => {
            const parsed = Routines.parse(JSON.parse(routines));
            download(`routines-${session.world.id}.json`, JSON.stringify(parsed, null, 2));
          }}
        >
          Export routines
        </button>
      </aside>
    </div>
  );
}
