import type { WorldLayout } from './layout.ts';

export interface WorldContextRoom {
  id: string;
  label: string;
  type: string;
  floorId: string;
  capabilities: string[];
  center: [number, number, number];
}

export interface WorldContext {
  worldId: string;
  worldName: string;
  floors: { id: string; name: string; elevation: number; height: number; kind: string }[];
  units: { id: string; label: string; floorId: string; roomIds: string[] }[];
  rooms: WorldContextRoom[];
  locations: Record<string, { roomId: string; label: string; capabilities: string[] }>;
}

const ROOM_CAPABILITIES: Record<string, string[]> = {
  apartment: ['live', 'rest', 'converse'],
  living: ['sit', 'converse', 'watch_tv', 'relax'],
  bedroom: ['sleep', 'rest', 'dress'],
  kitchen: ['cook', 'eat', 'prepare_food'],
  dining: ['eat', 'converse', 'gather'],
  bathroom: ['wash', 'freshen_up'],
  office: ['work', 'study', 'read'],
  studio: ['create', 'work', 'converse'],
  shop: ['shop', 'browse', 'converse'],
  cafe: ['drink_coffee', 'eat', 'converse', 'work'],
  reception: ['check_in', 'guard', 'deliver_mail', 'converse'],
  lobby: ['enter', 'wait', 'converse'],
  corridor: ['walk', 'meet_neighbors'],
  stairwell: ['climb_stairs'],
  rooftop: ['garden', 'laundry', 'gather', 'look_around'],
  terrace: ['relax', 'garden', 'converse'],
  balcony: ['relax', 'garden', 'look_outside'],
  service: ['storage', 'utility'],
};

export function buildWorldContext(layout: WorldLayout): WorldContext {
  const floors = layout.config.floors.map((f) => ({
    id: f.id,
    name: f.name ?? f.id,
    elevation: f.elevation,
    height: f.height,
    kind: f.kind,
  }));

  const units = layout.config.apartments.map((a) => {
    const roomIds = layout.config.floors.flatMap((floor) => floor.rooms)
      .filter((room) => room.apartment === a.id)
      .map((room) => room.id);
    const unitRooms = layout.rooms.filter((r) => roomIds.includes(r.id));
    return {
      id: a.id,
      label: a.label,
      floorId: unitRooms[0]?.floorId ?? '',
      roomIds: unitRooms.map((r) => r.id),
    };
  });

  const rooms: WorldContextRoom[] = layout.rooms.map((r) => ({
    id: r.id,
    label: r.label ?? r.id,
    type: r.type,
    floorId: r.floorId,
    capabilities: ROOM_CAPABILITIES[r.type] ?? ['visit'],
    center: [
      (r.min[0] + r.max[0]) / 2,
      r.min[1],
      (r.min[2] + r.max[2]) / 2,
    ],
  }));

  const locations: Record<string, { roomId: string; label: string; capabilities: string[] }> = {};
  for (const u of units) {
    const key = u.id === 'apt-404' ? 'apartment.404' : `apartment.${u.id}`;
    const firstRoom = rooms.find((r) => r.id === u.roomIds[0]);
    if (firstRoom) {
      locations[key] = { roomId: firstRoom.id, label: u.label, capabilities: firstRoom.capabilities };
    }
  }
  for (const r of rooms) {
    if (r.type === 'cafe') {
      locations['shop.cafe'] = { roomId: r.id, label: r.label, capabilities: r.capabilities };
    } else if (r.type === 'shop') {
      const key = r.id.includes('pho') ? 'shop.restaurant' : 'shop.grocery';
      locations[key] = { roomId: r.id, label: r.label, capabilities: r.capabilities };
    } else if (r.type === 'reception' || r.type === 'lobby' || r.id.includes('guard')) {
      locations['lobby.security'] = { roomId: r.id, label: r.label, capabilities: r.capabilities };
    } else if (r.type === 'rooftop') {
      locations['rooftop.garden'] = { roomId: r.id, label: r.label, capabilities: r.capabilities };
    }
  }

  return {
    worldId: layout.config.id,
    worldName: layout.config.name,
    floors,
    units,
    rooms,
    locations,
  };
}

export interface RuntimeWorldContext extends WorldContext {
  revision: number;
  simTimeSeconds?: number;
  weather?: string;
  supportedActions: string[];
  agents: { id: string; role: string; state: string; room?: string }[];
}

export function buildRuntimeWorldContext(
  layout: WorldLayout,
  runtime?: {
    simTime?: number;
    weather?: string;
    agents?: { id: string; role: string; state: string; room?: string }[];
  },
): RuntimeWorldContext {
  const base = buildWorldContext(layout);
  return {
    ...base,
    revision: 2,
    simTimeSeconds: runtime?.simTime,
    weather: runtime?.weather,
    supportedActions: ['goto', 'activity', 'wait', 'say', 'gesture', 'control'],
    agents: runtime?.agents ?? [],
  };
}
