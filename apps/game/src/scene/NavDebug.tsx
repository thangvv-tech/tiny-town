import { useMemo } from 'react';
import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { WorldLayout } from '@scene-kit/world-engine';

/** Circulation overlay: walk edges (cyan), stair edges (magenta), doors/openings (green), interaction anchors (orange), exterior spots (yellow). */
export function NavDebug({ layout }: { layout: WorldLayout }) {
  const { walk, stairs } = useMemo(() => {
    const w: number[] = [];
    const s: number[] = [];
    for (const [a, b] of layout.nav.edges()) {
      const pa = layout.nav.node(a).position;
      const pb = layout.nav.node(b).position;
      (Math.abs(pa[1] - pb[1]) > 0.1 ? s : w).push(pa[0], pa[1] + 0.06, pa[2], pb[0], pb[1] + 0.06, pb[2]);
    }
    const geo = (pts: number[]) => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pts, 3));
    return { walk: geo(w), stairs: geo(s) };
  }, [layout]);
  const doors = layout.architecture?.connections ?? [];
  const spots = layout.nav.allNodes().filter((n) => n.id.startsWith('ext:'));
  return (
    <group>
      <lineSegments geometry={walk} renderOrder={10}>
        <lineBasicMaterial color="#00e5ff" depthTest={false} transparent />
      </lineSegments>
      <lineSegments geometry={stairs} renderOrder={10}>
        <lineBasicMaterial color="#ff4fd8" depthTest={false} transparent />
      </lineSegments>
      {doors.map((d) => (
        <mesh key={d.id} position={[d.position[0], d.position[1] + 1, d.position[2]]} renderOrder={11}>
          <boxGeometry args={d.axis === 'x' ? [0.5, 2, 0.08] : [0.08, 2, 0.5]} />
          <meshBasicMaterial color={d.kind === 'door' ? '#3ddc84' : '#b6f5c9'} depthTest={false} transparent opacity={0.55} />
        </mesh>
      ))}
      {layout.slots.map((s) => (
        <mesh key={s.id} position={s.position} renderOrder={11}>
          <sphereGeometry args={[0.09, 8, 6]} />
          <meshBasicMaterial color="#ff8a00" depthTest={false} transparent />
        </mesh>
      ))}
      {spots.map((n) => (
        <mesh key={n.id} position={n.position} renderOrder={11}>
          <sphereGeometry args={[0.16, 10, 8]} />
          <meshBasicMaterial color="#ffe14d" depthTest={false} transparent />
        </mesh>
      ))}
    </group>
  );
}
