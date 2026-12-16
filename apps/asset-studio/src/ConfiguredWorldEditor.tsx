import { Component, Suspense, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';

function VisualReady() {
  const frames = useRef(0);
  useFrame(() => {
    if (++frames.current === 2) requestAnimationFrame(() => requestAnimationFrame(() => {
      (window as Window & { __visualReady?: boolean }).__visualReady = true;
    }));
  });
  return null;
}
import { NeutralToneMapping, SRGBColorSpace } from 'three';

class PreviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <div>3D preview unavailable for this draft.</div> : this.props.children; }
}
import { Canvas } from '@react-three/fiber';
import { MapControls, OrthographicCamera } from '@react-three/drei';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { CameraConfig, LightingConfig, resolveWorldPresentation, WorldConfigSession, type WorldLayout } from '@scene-kit/world-engine';
import { Building, type RenderAtmos } from '@scene-kit/world-renderer';
import palette from '../../../configs/art/palette.json';
import gameConfig from '../../../configs/game.json';
import cameraConfig from '../../../configs/cameras/default.json';
import lightingConfig from '../../../configs/lighting/day-night.json';

const worlds = import.meta.glob<{ default: unknown }>('../../../configs/worlds/*.json', { eager: true });
const storageKey = (id: string) => `world-draft:${id}`;
const snap = (n: number) => Math.round(n * 10) / 10;
type Selection = { kind: 'room' | 'wall' | 'floor' | 'building' | 'link'; id: string };

function bounds(layout: WorldLayout) {
  const { min, max } = layout.bounds;
  const span = Math.max(max[0] - min[0], max[2] - min[2], 4);
  return { center: [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2] as [number, number], span };
}

function Plan({ layout, floorId, selected, onSelect, onMoveRoom }: { layout: WorldLayout; floorId: string; selected: Selection | null; onSelect: (selection: Selection) => void; onMoveRoom: (id: string, x: number, z: number) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [nav, setNav] = useState(false);
  const [drag, setDrag] = useState<{ id: string; x: number; z: number } | null>(null);
  const floor = layout.config.floors.find((item) => item.id === floorId);
  const walls = layout.architecture?.walls.filter((wall) => wall.floorId === floorId) ?? [];
  const slabs = layout.slabs.filter((slab) => slab.floorId === floorId);
  const rooms = layout.rooms.filter((room) => room.floorId === floorId);
  const points = [...rooms.flatMap((room) => [[room.min[0], room.min[2]], [room.max[0], room.max[2]]]), ...walls.flatMap((wall) => wall.points)] as [number, number][];
  const minX = Math.min(...points.map((p) => p[0])) - 1, maxX = Math.max(...points.map((p) => p[0])) + 1;
  const minZ = Math.min(...points.map((p) => p[1])) - 1, maxZ = Math.max(...points.map((p) => p[1])) + 1;
  const view = `${minX} ${minZ} ${maxX - minX} ${maxZ - minZ}`;
  const eventPoint = (event: PointerEvent<SVGSVGElement>) => { const box = svg.current!.getBoundingClientRect(); return [snap((event.clientX - box.left) / box.width * (maxX - minX) + minX), snap((event.clientY - box.top) / box.height * (maxZ - minZ) + minZ)] as [number, number]; };
  return <section className="configured-plan" data-testid="configured-world-plan">
    <div className="row"><strong>2D plan</strong><label><input type="checkbox" checked={nav} onChange={(event) => setNav(event.target.checked)} /> Nav</label><small>{walls.length} compiled walls</small></div>
    <svg ref={svg} viewBox={view} preserveAspectRatio="xMidYMid meet" onPointerMove={(event) => { if (drag) { const [x, z] = eventPoint(event); onMoveRoom(drag.id, x - drag.x, z - drag.z); } }} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)} aria-label="Compiled floor plan">
      <rect x={minX} y={minZ} width={maxX - minX} height={maxZ - minZ} fill="#121d29" />
      {slabs.map((slab) => <path key={slab.key} d={`M ${(slab.polygon ?? [[slab.min[0], slab.min[2]], [slab.max[0], slab.min[2]], [slab.max[0], slab.max[2]], [slab.min[0], slab.max[2]]]).map((p) => p.join(' ')).join(' L ')} Z`} fill="#314b5b" fillRule="evenodd" />)}
      {floor?.voids.map((hole) => <polygon key={hole.id} points={hole.polygon.map((p) => p.join(',')).join(' ')} fill="#121d29" stroke="#6fb3d9" strokeWidth=".06" strokeDasharray=".16 .1" />)}
      {rooms.map((room) => <g key={room.id}><rect x={room.min[0]} y={room.min[2]} width={room.max[0] - room.min[0]} height={room.max[2] - room.min[2]} fill={selected?.kind === 'room' && selected.id === room.id ? '#f0a640' : '#f2e4cd'} opacity={selected?.kind === 'room' && selected.id === room.id ? '.42' : '.25'} data-testid={`plan-room-${room.id}`} onPointerDown={(event) => { event.stopPropagation(); const [x, z] = eventPoint(event as unknown as PointerEvent<SVGSVGElement>); onSelect({ kind: 'room', id: room.id }); setDrag({ id: room.id, x: x - room.min[0], z: z - room.min[2] }); }} /><text x={(room.min[0] + room.max[0]) / 2} y={(room.min[2] + room.max[2]) / 2} textAnchor="middle" dominantBaseline="middle" className="plan-label">{layout.config.floors.flatMap((item) => item.rooms).find((item) => item.id === room.id)?.label ?? room.id}</text></g>)}
      {walls.map((wall) => { const [a, b] = wall.points, dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz) || 1, color = wall.kind === 'railing' ? '#6fb3d9' : wall.exterior ? '#e8e2d0' : '#f0a640'; return <g key={wall.key} data-testid="plan-wall" onClick={() => onSelect({ kind: 'wall', id: wall.key })}><line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={color} strokeWidth={wall.thickness} strokeDasharray={wall.kind === 'railing' ? '.14 .1' : undefined} /><title>{wall.key}</title>{wall.openings.map((opening) => { const t = opening.at / length, x = a[0] + dx * t, z = a[1] + dz * t, ux = dx / length, uz = dz / length, half = opening.width / 2; return <g key={opening.id}><line x1={x - ux * half} y1={z - uz * half} x2={x + ux * half} y2={z + uz * half} stroke="#121d29" strokeWidth={wall.thickness + .04} />{opening.kind === 'door' ? <path d={`M ${x - ux * half} ${z - uz * half} A ${opening.width} ${opening.width} 0 0 1 ${x - uz * opening.width} ${z + ux * opening.width}`} fill="none" stroke="#f0a640" strokeWidth=".05" /> : <line x1={x - ux * half} y1={z - uz * half} x2={x + ux * half} y2={z + uz * half} stroke="#6fb3d9" strokeWidth=".07" />}</g>; })}</g>; })}
      {nav && layout.nav.allNodes().filter((node) => rooms.some((room) => room.id === node.roomId)).map((node) => <circle key={node.id} cx={node.position[0]} cy={node.position[2]} r=".06" fill="#d16c68" />)}
      {floor?.rooms.filter((room) => room.polygon && selected?.id === room.id).flatMap((room) => room.polygon!.map(([x, z], index) => <circle key={`${room.id}:${index}`} cx={x} cy={z} r=".1" fill="#f4c477" />))}
    </svg>
  </section>;
}

function Preview({ layout, floorId, registry, night, lowWalls }: { layout: WorldLayout; floorId: string; registry: AssetRegistry; night: boolean; lowWalls: boolean }) {
  const atmos = useRef<RenderAtmos>({ night: 0, rain: 0, weather: 'clear', hour: 12 });
  atmos.current.night = night ? 1 : 0;
  const presentation = resolveWorldPresentation(layout.config, { camera: CameraConfig.parse(cameraConfig), lighting: LightingConfig.parse(lightingConfig) });
  const rooms = layout.rooms.filter((room) => room.floorId === floorId);
  const minX = Math.min(...rooms.map((room) => room.min[0])), maxX = Math.max(...rooms.map((room) => room.max[0]));
  const minZ = Math.min(...rooms.map((room) => room.min[2])), maxZ = Math.max(...rooms.map((room) => room.max[2]));
  const span = Math.max(maxX - minX, maxZ - minZ, 4), center: [number, number, number] = [(minX + maxX) / 2, layout.floors.find((floor) => floor.id === floorId)?.elevation ?? 0, (minZ + maxZ) / 2];
  const elevation = presentation.camera.elevationDeg * Math.PI / 180;
  const yaw = presentation.camera.yawDeg * Math.PI / 180;
  const distance = Math.max(span * 1.5, presentation.camera.distance / 4);
  const camera: [number, number, number] = [center[0] + Math.sin(yaw) * Math.cos(elevation) * distance, center[1] + Math.sin(elevation) * distance, center[2] + Math.cos(yaw) * Math.cos(elevation) * distance];
  const light = presentation.lighting.keyframes.find((key) => key.hour >= (night ? 22 : 14)) ?? presentation.lighting.keyframes[0]!;
  return <div className="configured-preview" data-testid="configured-world-preview"><strong className="preview-title">3D preview</strong><PreviewBoundary><Canvas gl={{ antialias: true, outputColorSpace: SRGBColorSpace, toneMapping: NeutralToneMapping, preserveDrawingBuffer: true }} style={{ background: night ? '#12151f' : light.sky }}><OrthographicCamera makeDefault position={camera} zoom={Math.max(18, 160 / span)} onUpdate={(value) => value.lookAt(...center)} /><MapControls target={center} /><ambientLight intensity={light.hemi.intensity} color={light.hemi.sky} /><directionalLight position={[span, span * 2, span]} intensity={light.sun.intensity} color={light.sun.color} /><Suspense fallback={null}><Building layout={layout} registry={registry} atmos={atmos} art={palette} visibility={{ cameraMode: 'floor', focusFloor: floorId, focusRoom: null, focusApartment: null, isolate: false, lowWalls, exterior: false }} /><VisualReady /></Suspense></Canvas></PreviewBoundary></div>;
}

export function ConfiguredWorldEditor({ registry }: { registry: AssetRegistry }) {
  const names = Object.keys(worlds).map((path) => path.split('/').pop()!.replace(/\.json$/, ''));
  const params = new URLSearchParams(location.search);
  const [id, setId] = useState(names.includes(params.get('world') ?? '') ? params.get('world')! : names.includes(gameConfig.world) ? gameConfig.world : names[0]!);
  const load = (name: string) => new WorldConfigSession(worlds[`../../../configs/worlds/${name}.json`]!.default, registry);
  const [session, setSession] = useState(() => load(id));
  const [revision, setRevision] = useState(0);
  const [floorId, setFloorId] = useState(session.world.floors[0]!.id);
  const [selected, setSelected] = useState<Selection | null>({ kind: 'floor', id: session.world.floors[0]!.id });
  const [night, setNight] = useState(false); const [lowWalls, setLowWalls] = useState(true); const [json, setJson] = useState('');
  const diagnostics = session.diagnostics();
  const layout = useMemo(() => { try { return session.compile(); } catch { return null; } }, [session, revision]);
  const touch = (result: unknown) => { setRevision((value) => value + 1); return result; };
  const selectedRoom = selected?.kind === 'room' ? session.world.floors.flatMap((floor) => floor.rooms).find((room) => room.id === selected.id) : null;
  const open = (name: string) => { const next = load(name); setId(name); setSession(next); setFloorId(next.world.floors[0]!.id); setSelected({ kind: 'floor', id: next.world.floors[0]!.id }); setRevision((value) => value + 1); };
  const importDraft = (file: File) => { const reader = new FileReader(); reader.onload = () => { touch(session.replace(JSON.parse(String(reader.result)))); }; reader.readAsText(file); };
  return <div className="configured-editor">
    <aside className="configured-tree"><label>World <select aria-label="World" value={id} onChange={(event) => open(event.target.value)}>{names.map((name) => <option key={name}>{name}</option>)}</select></label><h3>Site</h3>{session.world.buildings.map((building) => <div key={building.id}><button className={selected?.id === building.id ? 'on' : ''} onClick={() => setSelected({ kind: 'building', id: building.id })}>{building.id}</button>{session.world.floors.filter((floor) => floor.buildingId === building.id).map((floor) => <div className="tree-floor" key={floor.id}><button className={floorId === floor.id ? 'on' : ''} onClick={() => { setFloorId(floor.id); setSelected({ kind: 'floor', id: floor.id }); }}>{floor.name ?? floor.id}</button>{floorId === floor.id && <>{floor.units.map((unit) => <small key={unit.id}>⌞ {unit.label ?? unit.id}</small>)}{floor.rooms.map((room) => <button className={`tree-room ${selected?.id === room.id ? 'on' : ''}`} key={room.id} onClick={() => setSelected({ kind: 'room', id: room.id })}>⌞ {room.label ?? room.id}</button>)}</>}</div>)}</div>)}<h3>Vertical links</h3>{session.world.verticalLinks.map((link) => <button key={link.id} onClick={() => setSelected({ kind: 'link', id: link.id })}>{link.id}</button>)}</aside>
    <main className="configured-main"><div className="row wrap"><label>Floor <select aria-label="Floor" value={floorId} onChange={(event) => { setFloorId(event.target.value); setSelected({ kind: 'floor', id: event.target.value }); }}>{session.world.floors.map((floor) => <option key={floor.id} value={floor.id}>{floor.name ?? floor.id}</option>)}</select></label><button onClick={() => touch(session.undo())}>Undo</button><button onClick={() => touch(session.redo())}>Redo</button><button onClick={() => { localStorage.setItem(storageKey(id), session.exportJSON()); }}>Save draft</button><button onClick={() => { const saved = localStorage.getItem(storageKey(id)); if (saved) touch(session.replace(JSON.parse(saved))); }}>Reload draft</button><button onClick={() => { const url = URL.createObjectURL(new Blob([session.exportJSON()], { type: 'application/json' })); const link = document.createElement('a'); link.href = url; link.download = `${id}-draft.json`; link.click(); URL.revokeObjectURL(url); }}>Export JSON</button><label>Import JSON <input type="file" accept="application/json" onChange={(event) => event.target.files?.[0] && importDraft(event.target.files[0])} /></label><label><input type="checkbox" checked={night} onChange={(event) => setNight(event.target.checked)} /> Night</label><label><input type="checkbox" checked={lowWalls} onChange={(event) => setLowWalls(event.target.checked)} /> Low walls</label></div>{layout ? <Plan layout={layout} floorId={floorId} selected={selected} onSelect={setSelected} onMoveRoom={(room, x, z) => touch(session.moveRoom(floorId, room, x, z))} /> : <div className="configured-plan">Fix diagnostics before compiled plan returns.</div>}{layout && <Preview key={revision} layout={layout} floorId={floorId} registry={registry} night={night} lowWalls={lowWalls} />}</main>
    <aside className="configured-inspector">
      <h3>Inspector</h3>
      {selectedRoom ? <>
        <strong>{selectedRoom.label ?? selectedRoom.id}</strong>
        <label>X <input aria-label="Room X" type="number" step=".1" value={selectedRoom.position[0]} onChange={(event) => touch(session.moveRoom(floorId, selectedRoom.id, Number(event.target.value), selectedRoom.position[2]))} /></label>
        <label>Z <input aria-label="Room Z" type="number" step=".1" value={selectedRoom.position[2]} onChange={(event) => touch(session.moveRoom(floorId, selectedRoom.id, selectedRoom.position[0], Number(event.target.value)))} /></label>
        {!selectedRoom.polygon && <>
          <label>Width <input type="number" step=".1" value={selectedRoom.size[0]} onChange={(event) => touch(session.resizeRoom(floorId, selectedRoom.id, Number(event.target.value), selectedRoom.size[2]))} /></label>
          <label>Depth <input type="number" step=".1" value={selectedRoom.size[2]} onChange={(event) => touch(session.resizeRoom(floorId, selectedRoom.id, selectedRoom.size[0], Number(event.target.value)))} /></label>
        </>}
        <button onClick={() => touch(session.addDoor(floorId, { id: `door-${selectedRoom.id}`, between: [selectedRoom.id, 'exterior'], at: selectedRoom.position[0] + selectedRoom.size[0] / 2, width: .9, height: 2.1, style: 'wood' }))}>Add exterior door</button>
      </> : <small>Select room or wall.</small>}
      <h3>Diagnostics</h3>
      <div data-testid="world-diagnostics">{diagnostics.length ? diagnostics.map((issue) => <button className="diagnostic" key={issue} onClick={() => { const id = session.world.floors.flatMap((floor) => floor.rooms).find((room) => issue.includes(room.id))?.id; if (id) setSelected({ kind: 'room', id }); }}>{issue}</button>) : <small>No issues</small>}</div>
      <textarea aria-label="Draft JSON" value={json} onChange={(event) => setJson(event.target.value)} placeholder="Paste JSON then import" />
      <button onClick={() => { if (json) touch(session.replace(JSON.parse(json))); }}>Import pasted JSON</button>
    </aside>
  </div>;
}
