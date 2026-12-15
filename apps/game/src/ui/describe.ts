import type { WorldLayout } from '@scene-kit/world-engine';
import type { AgentSnapshot } from '@scene-kit/simulation-engine';

export const fmtHour = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;

/** Vietnamese activity line from real simulation state (state + playing animation). */
export function activity(a: Pick<AgentSnapshot, 'state' | 'anim'>): string {
  if (a.anim === 'sleep') return 'đang ngủ';
  if (a.anim === 'eat') return 'đang ăn';
  if (a.anim === 'wave') return 'đang vẫy tay';
  switch (a.state) {
    case 'WALKING':
      return 'đang đi lại';
    case 'SITTING':
      return 'đang ngồi nghỉ';
    case 'INTERACTING':
      return 'đang bận tay';
    case 'RESTING':
      return 'đang nghỉ';
    default:
      return 'đang thư giãn';
  }
}

export function roomAt(layout: WorldLayout, p: readonly number[]) {
  return layout.rooms.find((r) => p[0]! >= r.min[0] - 1e-3 && p[0]! <= r.max[0] + 1e-3 && p[1]! >= r.min[1] - 0.5 && p[1]! < r.max[1]) ?? null;
}
