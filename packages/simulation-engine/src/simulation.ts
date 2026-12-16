import { createRng, LiveEvent, type Rng, type Vec3 } from '@scene-kit/asset-core';
import type { InteractionSlot, WorldLayout } from '@scene-kit/world-engine';
import { hashString } from '@scene-kit/asset-core';
import { z } from 'zod';
import { AgentCommand, type QueuedCommand } from './control.ts';
import { blockAt, checkRoutines, matchesWhen, Routines, type RoutineTarget } from './routines.ts';

export type AgentState = 'IDLE' | 'WALKING' | 'SITTING' | 'INTERACTING' | 'RESTING' | 'AWAY';
export type Role = 'resident' | 'guard' | 'visitor';

export interface AppearanceOverride {
  bodyId?: string;
  headId?: string;
  bodyTint?: string;
  headTint?: string;
  accessoryIds?: string[];
}

export interface ResidentDef {
  id: string;
  name: string;
  seed: string; // appearance seed
  role: Role;
  home: string; // apartment id or room id
  /** `ai` = waits for commands instead of following the routine (default `routine`). */
  control?: 'ai' | 'routine';
  /** Override generated appearance fields. Unset fields fall back to seed-generated values. */
  appearance?: AppearanceOverride;
}

export const AgentSnapshot = z.object({
  id: z.string(),
  name: z.string(),
  seed: z.string(),
  role: z.enum(['resident', 'guard', 'visitor']),
  home: z.string(),
  state: z.enum(['IDLE', 'WALKING', 'SITTING', 'INTERACTING', 'RESTING', 'AWAY']),
  /** Current routine activity (sets the stay duration on arrival; `away` = leaving the building). */
  intent: z.string().nullable().default(null),
  node: z.string(),
  position: z.tuple([z.number(), z.number(), z.number()]),
  yaw: z.number(),
  path: z.array(z.string()),
  pathIndex: z.number().int(),
  segT: z.number(),
  slot: z.string().nullable(),
  timer: z.number(),
  walkTime: z.number(),
  anim: z.string(),
  gesture: z.object({ anim: z.string(), until: z.number() }).nullable(),
  bubble: z.object({ text: z.string(), until: z.number() }).nullable(),
  leaveAt: z.number().nullable(),
  control: z.enum(['ai', 'routine']).default('routine'),
  /** Command in progress (finishes with a `command` event) and commands waiting behind it. */
  cmd: z.object({ id: z.string().nullable(), type: z.string() }).nullable().default(null),
  queue: z.array(AgentCommand).default([]),
  /** Optional appearance overrides; unset fields fall back to seed-generated values. */
  appearance: z.object({
    bodyId: z.string().optional(),
    headId: z.string().optional(),
    bodyTint: z.string().optional(),
    headTint: z.string().optional(),
    accessoryIds: z.array(z.string()).optional(),
  }).optional(),
});
export type AgentSnapshot = z.infer<typeof AgentSnapshot>;

export const SimSnapshot = z.object({
  version: z.literal(1),
  worldId: z.string(),
  tick: z.number().int(),
  time: z.number(),
  rngState: z.number(),
  agents: z.array(AgentSnapshot),
  reservations: z.record(z.string(), z.string()),
  /** Transient door animation/traversal state required for deterministic continuation. */
  doors: z.record(z.string(), z.object({ open: z.number(), hold: z.number() })).default({}),
  layoutRevision: z.string().optional(),
});
export type SimSnapshot = z.infer<typeof SimSnapshot>;

export type SimEvent =
  | { type: 'state'; agent: string; from: AgentState; to: AgentState; tick: number }
  | { type: 'recovered'; agent: string; reason: string; tick: number }
  | { type: 'spawn' | 'despawn'; agent: string; tick: number }
  | { type: 'live'; event: LiveEvent; handled: boolean; tick: number }
  | { type: 'command'; agent: string; id: string | null; command: string; status: 'done' | 'failed'; reason?: string; tick: number };

export interface SimOptions {
  seed: string;
  step?: number; // fixed timestep seconds
  startHour?: number;
  minutesPerSecond?: number; // game clock speed
  maxVisitors?: number;
  /** Daily routines (configs/characters/routines.json). Without them agents use the built-in random behaviour. */
  routines?: unknown;
  /** Config-driven active world event flags checked by routine steps. */
  worldEvents?: Iterable<string>;
}

const WALK_SPEED = 1.3;
const STAIR_SPEED = 0.8;
const WATCHDOG = 90; // seconds walking before forced recovery
const MAX_STEPS_PER_ADVANCE = 50;

const STATE_FOR: Record<InteractionSlot['action'], AgentState> = {
  sit: 'SITTING',
  sleep: 'RESTING',
  use: 'INTERACTING',
  eat: 'INTERACTING',
  look: 'INTERACTING',
  talk: 'INTERACTING',
  stand: 'INTERACTING',
};

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function layoutRevisionHash(layout: WorldLayout): string {
  const ids = [
    ...layout.rooms.map((r) => `r:${r.id}`),
    ...layout.nav.allNodes().map((n) => `n:${n.id}`),
    ...layout.slots.map((s) => `s:${s.id}`),
  ].sort();
  let h = 5381;
  for (const s of ids) for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

/**
 * Deterministic, render-independent simulation. Same layout + residents + seed + inputs => same states.
 * Advance with real time; internally runs fixed steps.
 */
export class Simulation {
  readonly layout: WorldLayout;
  readonly step: number;
  speed = 1;
  paused = false;
  tick = 0;
  time = 0; // simulated seconds
  agents: AgentSnapshot[] = [];
  reservations = new Map<string, string>();
  private rng: Rng;
  private accumulator = 0;
  private listeners = new Set<(e: SimEvent) => void>();
  private slots: Map<string, InteractionSlot>;
  private wanderNodes: string[];
  private opts: Required<Omit<SimOptions, 'routines' | 'worldEvents'>>;
  private routines: Routines | null;
  /** Doors with a leaf (nav node id -> openness 0..1); transient, not persisted. */
  private doors = new Map<string, { open: number; hold: number }>();
  private residents: ResidentDef[];
  private roomApartment: Map<string, string | undefined>;
  private roomBuilding: Map<string, string>;
  private worldEvents: Set<string>;

  constructor(layout: WorldLayout, residents: ResidentDef[], opts: SimOptions) {
    this.layout = layout;
    const { routines, worldEvents, ...rest } = opts;
    this.opts = { step: 0.1, startHour: 8, minutesPerSecond: 1, maxVisitors: 6, ...rest };
    this.worldEvents = new Set(worldEvents);
    this.routines = routines === undefined ? null : Routines.parse(routines);
    const bad = this.routines ? checkRoutines(this.routines) : [];
    if (bad.length) throw new Error(`invalid routines:\n - ${bad.join('\n - ')}`);
    const arch = layout.architecture;
    for (const c of arch?.connections ?? []) {
      if (c.kind !== 'door') continue;
      const style = arch!.walls.flatMap((w) => w.openings).find((o) => o.id === c.id)?.style;
      if (style !== 'opening') this.doors.set(c.id, { open: 0, hold: 0 });
    }
    this.step = this.opts.step;
    this.rng = createRng(opts.seed);
    this.slots = new Map(layout.slots.map((s) => [s.id, s]));
    this.residents = residents;
    this.roomApartment = new Map(layout.config.floors.flatMap((f) => f.rooms.map((r) => [r.id, r.apartment] as const)));
    this.roomBuilding = new Map(layout.config.floors.flatMap((f) => f.rooms.map((r) => [r.id, f.buildingId] as const)));
    this.wanderNodes = this.wanderTargets();
    for (const r of residents) this.spawn(r);
  }

  private layoutBoundaries(): string[] {
    return [...this.layout.entries, ...this.layout.exits].filter((node) => this.layout.nav.has(node));
  }

  private boundaryNodes(kind: 'entry' | 'exit'): string[] {
    const configured = kind === 'entry' ? this.layout.entries : this.layout.exits;
    return configured.filter((node) => this.layout.nav.has(node));
  }

  private wanderTargets(): string[] {
    const excluded = new Set(this.routines?.wanderExcludeRoomKinds ?? ['stairwell', 'elevator']);
    const spots = this.layout.config.floors.flatMap((floor) => floor.rooms.flatMap((room) => room.spots.map((spot) => `${room.id}:${spot.id}`)));
    const exterior = this.layoutBoundaries();
    return [...this.layout.rooms.filter((room) => !excluded.has(room.type)).map((room) => room.centerNode), ...spots, ...exterior];
  }

  /** Rooms an agent calls home: every room of its apartment, or the single home room. */
  homeRooms(home: string): string[] {
    const apt = this.layout.rooms.filter((r) => this.roomApartment.get(r.id) === home).map((r) => r.id);
    return apt.length ? apt : this.layout.rooms.some((r) => r.id === home) ? [home] : [];
  }
  /** Private apartments are off-limits except to their own residents; shared rooms are open to all. */
  private mayEnter(a: AgentSnapshot, roomId: string | null): boolean {
    const apt = roomId ? this.roomApartment.get(roomId) : undefined;
    return !apt || apt === a.home || apt === this.roomApartment.get(a.home);
  }

  private pathFor(a: AgentSnapshot, start: string, goal: string) {
    return this.layout.nav.findPath(start, goal, (node) => {
      const opening = this.layout.architecture?.connections.find((c) => c.id === node.id);
      return this.mayEnter(a, node.roomId) && (!opening || opening.rooms.every((room) => this.mayEnter(a, room)));
    });
  }

  on(fn: (e: SimEvent) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit(e: SimEvent) {
    for (const l of this.listeners) l(e);
  }

  /** Door openness 0 (closed) .. 1 (open), for rendering. Unknown ids read as closed. */
  doorOpenness(id: string): number {
    return this.doors.get(id)?.open ?? 0;
  }
  get doorIds(): string[] {
    return [...this.doors.keys()];
  }

  /** Game day index (0 = start day). */
  get day(): number {
    return Math.floor((this.opts.startHour + (this.time * this.opts.minutesPerSecond) / 60) / 24);
  }

  /** Game clock hour [0, 24). */
  get hour(): number {
    return (this.opts.startHour + (this.time * this.opts.minutesPerSecond) / 60) % 24;
  }

  spawn(def: ResidentDef, at?: string): AgentSnapshot {
    if (this.agents.some((a) => a.id === def.id)) throw new Error(`agent ${def.id} exists`);
    const start = at ?? this.freeNodeIn(def.home);
    const a: AgentSnapshot = {
      ...def,
      state: 'IDLE',
      node: start,
      position: [...this.layout.nav.node(start).position],
      yaw: 0,
      path: [],
      pathIndex: 0,
      segT: 0,
      slot: null,
      timer: 1 + this.rng.next() * 3,
      intent: null,
      walkTime: 0,
      anim: 'idle',
      gesture: null,
      bubble: null,
      leaveAt: def.role === 'visitor' ? this.time + 60 + this.rng.next() * 60 : null,
      control: def.control ?? 'routine',
      cmd: null,
      queue: [],
      appearance: def.appearance,
    };
    this.agents.push(a);
    this.emit({ type: 'spawn', agent: a.id, tick: this.tick });
    return a;
  }

  /** Collision-aware placement: prefer a node of the room nobody stands on or walks to. */
  private freeNodeIn(home: string): string {
    const taken = new Set(this.agents.flatMap((a) => [a.node, a.path.at(-1) ?? a.node]));
    const rooms = this.homeRooms(home);
    if (!rooms.length) throw new Error(`unknown home ${home}`);
    const candidates = this.layout.nav.allNodes().filter((n) => n.roomId !== null && rooms.includes(n.roomId) && !this.slots.has(n.id));
    return candidates.find((n) => !taken.has(n.id))?.id ?? this.layout.rooms.find((r) => r.id === rooms[0])!.centerNode;
  }

  pause() {
    this.paused = true;
  }
  resume() {
    this.paused = false;
  }
  setSpeed(s: number) {
    this.speed = Math.max(0, Math.min(16, s));
  }

  /** Feed real elapsed seconds; runs a bounded number of fixed steps. Returns interpolation alpha. */
  advance(realDt: number): number {
    if (this.paused) return 0;
    this.accumulator = Math.min(this.accumulator + realDt * this.speed, this.step * MAX_STEPS_PER_ADVANCE);
    while (this.accumulator >= this.step - 1e-9) {
      this.stepOnce();
      this.accumulator -= this.step;
    }
    this.accumulator = Math.max(0, this.accumulator);
    return this.accumulator / this.step;
  }

  stepOnce() {
    const dt = this.step;
    this.tick++;
    this.time = this.tick * dt;
    this.updateDoors(dt);
    for (const a of [...this.agents]) this.updateAgent(a, dt);
  }

  /** Doors open when someone is about to pass (path ahead within reach) and close after a short hold. */
  private updateDoors(dt: number) {
    if (!this.doors.size) return;
    const d = this.routines?.doors ?? { openSeconds: 0.45, holdSeconds: 1.4, reach: 1.3 };
    for (const a of this.agents) {
      if (a.state !== 'WALKING') continue;
      for (let i = a.pathIndex; i <= Math.min(a.path.length - 1, a.pathIndex + 2); i++) {
        const door = this.doors.get(a.path[i]!);
        if (door && dist(a.position, this.layout.nav.node(a.path[i]!).position) < d.reach) door.hold = d.holdSeconds;
      }
    }
    for (const door of this.doors.values()) {
      door.hold = Math.max(0, door.hold - dt);
      door.open = Math.max(0, Math.min(1, door.open + ((door.hold > 0 ? 1 : -1) * dt) / d.openSeconds));
    }
  }

  private setState(a: AgentSnapshot, to: AgentState) {
    if (a.state === to) return;
    const from = a.state;
    a.state = to;
    this.emit({ type: 'state', agent: a.id, from, to, tick: this.tick });
  }

  private updateAgent(a: AgentSnapshot, dt: number) {
    if (a.gesture && a.gesture.until <= this.time) a.gesture = null;
    if (a.bubble && a.bubble.until <= this.time) a.bubble = null;
    if (a.state === 'WALKING') return this.walk(a, dt);
    a.timer -= dt;
    if (a.timer > 0) return;
    if (a.cmd) this.finish(a, 'done'); // a `wait` ran out
    if (a.state === 'AWAY') {
      // Back from outside: reappear at the street entry, then the routine sends them on.
      const entry = this.boundaryNodes('entry')[0] ?? a.node;
      a.node = entry;
      a.position = [...this.layout.nav.node(entry).position];
      a.anim = 'idle';
      this.setState(a, 'IDLE');
    }
    const next = a.queue.shift();
    if (next) return this.start(a, next as QueuedCommand);
    if (a.control === 'ai') return void (a.timer = 1); // hold pose until commanded
    this.release(a);
    this.decide(a);
  }

  private release(a: AgentSnapshot) {
    if (a.slot) {
      this.reservations.delete(a.slot);
      const slot = this.slots.get(a.slot)!;
      a.slot = null;
      a.node = slot.nodeId;
      a.position = [...this.layout.nav.node(slot.nodeId).position];
    }
  }

  private decide(a: AgentSnapshot) {
    if (a.role === 'visitor' && a.leaveAt !== null && this.time >= a.leaveAt) {
      if (this.boundaryNodes('exit').includes(a.node)) return this.despawn(a);
      return this.goTo(a, this.boundaryNodes('entry')[0] ?? this.layout.rooms[0]!.centerNode, null);
    }
    const h = this.hour;
    const night = h >= 22 || h < 6;
    const free = this.freeSlotsFor(a);
    if (this.routines && this.decideByRoutine(a, h, free)) return;

    if (a.role === 'guard') {
      const post = free((s) => s.action === 'stand');
      if (this.rng.next() < 0.65 && post.length) return this.goTo(a, post[0]!.nodeId, post[0]!);
      const patrol = this.sim.guardPatrol.filter((n) => this.layout.nav.has(n));
      if (patrol.length) return this.goTo(a, this.rng.pick(patrol), null);
    }
    if (night && a.role === 'resident') {
      const home = this.homeRooms(a.home);
      const beds = free((s) => s.action === 'sleep' && home.includes(s.roomId));
      if (beds.length) return this.goTo(a, beds[0]!.nodeId, beds[0]!);
    }
    const roll = this.rng.next();
    if (roll < 0.3) {
      const seats = free((s) => s.action === 'sit');
      if (seats.length) {
        const s = this.rng.pick(seats);
        return this.goTo(a, s.nodeId, s);
      }
    } else if (roll < 0.5) {
      const uses = free((s) => ['use', 'eat', 'look'].includes(s.action));
      if (uses.length) {
        const s = this.rng.pick(uses);
        return this.goTo(a, s.nodeId, s);
      }
    } else if (roll < 0.8) {
      const taken = new Set(this.agents.map((o) => o.path.at(-1) ?? o.node));
      const options = this.wanderNodes.filter((n) => !taken.has(n) && this.mayEnter(a, this.layout.nav.node(n).roomId));
      if (options.length) return this.goTo(a, this.rng.pick(options), null);
    }
    // Idle in place, sometimes with a gesture.
    this.setState(a, 'IDLE');
    a.anim = this.rng.next() < 0.3 ? this.rng.pick(['wave', 'talk']) : 'idle';
    a.timer = 3 + this.rng.next() * 5;
  }

  /** Weighted pick from the schedule block; falls through to the next activity when one has no free target. */
  private decideByRoutine(a: AgentSnapshot, hour: number, free: (pred: (s: InteractionSlot) => boolean) => InteractionSlot[]): boolean {
    const r = this.routines!;
    const block = blockAt(r, a.role, hour);
    if (!block || (block.when && !matchesWhen(block.when, hour, this.day, this.worldEvents, this.rng.next()))) return false;
    const pool = Object.entries(block.weights).filter(([, w]) => w > 0);
    while (pool.length) {
      const total = pool.reduce((n, [, w]) => n + w, 0);
      let roll = this.rng.next() * total;
      const idx = Math.max(
        0,
        pool.findIndex(([, w]) => (roll -= w) < 0),
      );
      const [key] = pool.splice(idx, 1)[0]!;
      if (this.tryActivity(a, key, free)) return true;
    }
    return false;
  }

  /** Starts activity `key` (walk to a matching target). False when it has no free target for this agent. */
  private resolveRoutineTarget(a: AgentSnapshot, target: RoutineTarget, key: string): string | null {
    let candidates: string[];
    if (target.node) candidates = this.layout.nav.has(target.node) ? [target.node] : [];
    else {
      const roomIds = target.room ? [target.room] : this.layout.rooms
        .filter((room) => (!target.unit || this.roomApartment.get(room.id) === target.unit) && (!target.building || this.roomBuilding.get(room.id) === target.building) && (!target.spaceKind || room.type === target.spaceKind))
        .map((room) => room.id);
      candidates = this.layout.nav.allNodes().filter((node) => node.roomId !== null && roomIds.includes(node.roomId) && this.mayEnter(a, node.roomId)).map((node) => node.id);
    }
    candidates = candidates.filter((node) => this.mayEnter(a, this.layout.nav.node(node).roomId) && this.pathFor(a, a.node, node));
    if (!candidates.length) return null;
    return candidates[hashString(`${a.id}:${key}`) % candidates.length]!;
  }

  private tryActivity(a: AgentSnapshot, key: string, free = this.freeSlotsFor(a)): boolean {
    const act = this.routines?.activities[key];
    if (!act || (act.when && !matchesWhen(act.when, this.hour, this.day, this.worldEvents, this.rng.next()))) return false;
    const home = this.homeRooms(a.home);
    const roomMeta = (id: string | null) => (id ? this.layout.rooms.find((x) => x.id === id) : undefined);
    const inScope = (scope: string, roomId: string | null) => {
      const apt = roomId ? this.roomApartment.get(roomId) : undefined;
      if (scope === 'home') return roomId !== null && home.includes(roomId);
      if (scope === 'public') return !apt;
      return this.mayEnter(a, roomId);
    };
    let target: string;
    let slot: InteractionSlot | null = null;
    if (act.target) {
      const resolved = this.resolveRoutineTarget(a, act.target, key);
      if (!resolved) return false;
      target = resolved;
    } else if (act.away) {
      const exits = this.boundaryNodes('exit');
      if (a.role !== 'resident' || !exits.length) return false;
      target = this.rng.pick(exits);
    } else if (act.patrol) {
      const patrol = this.sim.guardPatrol.filter((n) => this.layout.nav.has(n) && n !== a.node);
      if (!patrol.length) return false;
      target = this.rng.pick(patrol);
    } else if (act.wander) {
      const taken = new Set(this.agents.map((o) => o.path.at(-1) ?? o.node));
      const options = this.wanderNodes.filter((n) => {
        const room = this.layout.nav.node(n).roomId;
        return !taken.has(n) && n !== a.node && inScope(act.scope, room) && (!act.roomTypes || act.roomTypes.includes(roomMeta(room)?.type ?? ''));
      });
      if (!options.length) return false;
      target = this.rng.pick(options);
    } else {
      const slots = free(
        (s) =>
          inScope(act.scope, s.roomId) &&
          (!act.actions || act.actions.includes(s.action)) &&
          (!act.roomTypes || act.roomTypes.includes(roomMeta(s.roomId)?.type ?? '')) &&
          (!act.assets || act.assets.some((x) => s.assetId.includes(x))),
      );
      if (!slots.length) return false;
      // Sleep in one's own bed first (stable), anything else at random.
      slot = act.actions?.includes('sleep') ? slots[0]! : this.rng.pick(slots);
      target = slot.nodeId;
    }
    a.intent = key;
    this.goTo(a, target, slot);
    return true;
  }

  private freeSlotsFor(a: AgentSnapshot) {
    return (pred: (s: InteractionSlot) => boolean) =>
      this.layout.slots.filter((s) => (!this.reservations.has(s.id) || this.reservations.get(s.id) === a.id) && this.mayEnter(a, s.roomId) && pred(s));
  }

  private goTo(a: AgentSnapshot, target: string, slot: InteractionSlot | null) {
    // Rerouted mid-segment (commands interrupt walks): finish the current segment, then follow the new path.
    const midWalk = a.state === 'WALKING' && a.segT > 0 && a.pathIndex < a.path.length - 1;
    const origin = midWalk ? a.path[a.pathIndex + 1]! : a.node;
    const path = this.pathFor(a, origin, target);
    if (!path) return this.recover(a, `no path ${origin} -> ${target}`);
    if (slot) {
      this.reservations.set(slot.id, a.id);
      a.slot = slot.id;
    }
    if (midWalk) {
      a.path = [a.node, ...path];
      a.pathIndex = 0;
      a.walkTime = 0;
      return;
    }
    if (path.length <= 1) return this.arrive(a);
    a.path = path;
    a.pathIndex = 0;
    a.segT = 0;
    a.walkTime = 0;
    a.anim = 'walk';
    this.setState(a, 'WALKING');
  }

  private walk(a: AgentSnapshot, dt: number) {
    a.walkTime += dt;
    if (a.walkTime > WATCHDOG) return this.recover(a, 'walk watchdog');
    let budget = dt;
    while (budget > 0 && a.pathIndex < a.path.length - 1) {
      const from = this.layout.nav.node(a.path[a.pathIndex]!).position;
      const to = this.layout.nav.node(a.path[a.pathIndex + 1]!).position;
      // A closed door ahead: stop just before it and reach for the handle until it is open enough.
      const door = this.doors.get(a.path[a.pathIndex + 1]!);
      if (door && door.open < 0.7 && dist(a.position, to) < 0.5) {
        a.anim = 'interact';
        return;
      }
      if (a.anim !== 'walk') a.anim = 'walk';
      const len = Math.max(dist(from, to), 1e-6);
      const meta = this.layout.nav.edgeMeta(a.path[a.pathIndex]!, a.path[a.pathIndex + 1]!);
      const floors = Math.max(1, Math.round(Math.abs(to[1] - from[1]) / 3));
      const traversalSeconds = meta.traversal?.waitSeconds !== undefined && meta.traversal.secondsPerFloor !== undefined ? meta.traversal.waitSeconds + meta.traversal.secondsPerFloor * floors : 0;
      const speed = meta.traversal?.speed ?? (traversalSeconds > 0 ? len / traversalSeconds : meta.kind === 'stairs' || Math.abs(to[1] - from[1]) > 0.1 ? STAIR_SPEED : WALK_SPEED);
      const remaining = (1 - a.segT) * len;
      const move = Math.min(remaining, speed * budget);
      a.segT += move / len;
      budget -= move / speed;
      a.position = [from[0] + (to[0] - from[0]) * a.segT, from[1] + (to[1] - from[1]) * a.segT, from[2] + (to[2] - from[2]) * a.segT];
      if (Math.hypot(to[0] - from[0], to[2] - from[2]) > 1e-3) a.yaw = Math.atan2(to[0] - from[0], to[2] - from[2]);
      if (a.segT >= 1 - 1e-9) {
        a.pathIndex++;
        a.segT = 0;
        a.node = a.path[a.pathIndex]!;
      }
    }
    if (a.pathIndex >= a.path.length - 1) this.arrive(a);
  }

  private arrive(a: AgentSnapshot) {
    a.path = [];
    a.pathIndex = 0;
    a.segT = 0;
    const slot = a.slot ? this.slots.get(a.slot) : null;
    const act = a.intent && this.routines ? this.routines.activities[a.intent] : undefined;
    a.intent = null;
    const stay = act ? act.duration[0] + this.rng.next() * (act.duration[1] - act.duration[0]) : null;
    if (a.cmd?.type === 'wait') {
      // Stopped by a `wait` mid-walk: stand here; the wait timer is already set.
      a.anim = 'idle';
      return this.setState(a, 'IDLE');
    }
    if (a.cmd) this.finish(a, 'done');
    if (act?.away) {
      a.anim = 'idle';
      this.setState(a, 'AWAY');
      a.timer = stay!;
      return;
    }
    if (slot) {
      a.position = [...slot.position];
      a.yaw = slot.yaw;
      a.anim = slot.animation;
      this.setState(a, STATE_FOR[slot.action]);
      a.timer = stay ?? (slot.action === 'sleep' ? 60 + this.rng.next() * 60 : 8 + this.rng.next() * 12);
    } else if (stay !== null) {
      a.anim = this.rng.next() < 0.25 ? this.rng.pick(['talk', 'wave']) : 'idle';
      this.setState(a, 'IDLE');
      a.timer = stay;
    } else {
      a.anim = 'idle';
      this.setState(a, 'IDLE');
      a.timer = 2 + this.rng.next() * 4;
    }
  }

  /** Recovery: release everything and respawn at a free node of the home room. */
  private recover(a: AgentSnapshot, reason: string) {
    if (a.cmd) this.finish(a, 'failed', reason);
    for (const c of a.queue.splice(0))
      this.emit({ type: 'command', agent: a.id, id: c.id ?? null, command: c.type, status: 'failed', reason: `cancelled: ${reason}`, tick: this.tick });
    if (a.slot) this.reservations.delete(a.slot);
    a.slot = null;
    a.intent = null;
    a.path = [];
    a.node = this.freeNodeIn(a.home);
    a.position = [...this.layout.nav.node(a.node).position];
    a.anim = 'idle';
    a.timer = 2;
    this.setState(a, 'IDLE');
    this.emit({ type: 'recovered', agent: a.id, reason, tick: this.tick });
  }

  private despawn(a: AgentSnapshot) {
    this.release(a);
    this.agents = this.agents.filter((x) => x !== a);
    this.emit({ type: 'despawn', agent: a.id, tick: this.tick });
  }

  /** Canonical animation the renderer should play for an agent. */
  animationFor(a: AgentSnapshot): string {
    return a.gesture?.anim ?? a.anim;
  }

  /* --------------------------- agent control --------------------------- */

  /**
   * Applies one command (see control.ts). Invalid JSON throws; a valid command that cannot run returns
   * `{ ok: false, reason }` and emits a failed `command` event. Long commands report completion via `on()`.
   */
  command(input: unknown): { ok: boolean; reason?: string } {
    const c = AgentCommand.parse(input);
    const a = this.agents.find((x) => x.id === c.agent);
    const fail = (reason: string) => {
      this.emit({ type: 'command', agent: c.agent, id: c.id ?? null, command: c.type, status: 'failed', reason, tick: this.tick });
      return { ok: false, reason };
    };
    if (!a) return fail(`unknown agent ${c.agent}`);
    switch (c.type) {
      case 'say':
        a.bubble = { text: c.text, until: this.time + c.seconds };
        return { ok: true };
      case 'gesture':
        a.gesture = { anim: c.anim, until: this.time + c.seconds };
        return { ok: true };
      case 'control':
        a.control = c.mode;
        return { ok: true };
    }
    const why = this.cannot(a, c);
    if (why) return fail(why);
    if (c.queue && (a.cmd || a.queue.length)) {
      a.queue.push(c);
      return { ok: true };
    }
    if (a.cmd) this.finish(a, 'failed', 'interrupted');
    for (const q of a.queue.splice(0))
      this.emit({ type: 'command', agent: a.id, id: q.id ?? null, command: q.type, status: 'failed', reason: 'interrupted', tick: this.tick });
    return this.start(a, c);
  }

  /** Why a timed command cannot run now (null = it can). Checked up front so failures never teleport agents. */
  private cannot(a: AgentSnapshot, c: QueuedCommand): string | null {
    if (c.type === 'wait') return null;
    if (c.type === 'activity') return this.routines?.activities[c.activity] ? null : `unknown activity ${c.activity}`;
    const t = this.resolveTarget(a, c.target);
    return typeof t === 'string' ? t : null;
  }

  private resolveTarget(a: AgentSnapshot, target: string): { node: string; slot: InteractionSlot | null } | string {
    const slot = this.slots.get(target);
    const room = this.layout.rooms.find((r) => r.id === target);
    const node = slot?.nodeId ?? room?.centerNode ?? (this.layout.nav.has(target) ? target : null);
    if (!node) return `unknown target ${target}`;
    const roomId = slot?.roomId ?? room?.id ?? this.layout.nav.node(node).roomId;
    if (!this.mayEnter(a, roomId)) return `${roomId} is a private apartment`;
    const opening = this.layout.architecture?.connections.find((c) => c.id === node);
    if (opening?.rooms.some((id) => !this.mayEnter(a, id))) return `${target} leads into a private apartment`;
    if (slot && this.reservations.has(slot.id) && this.reservations.get(slot.id) !== a.id) return `slot ${slot.id} is taken`;
    if (a.state !== 'AWAY' && !this.pathFor(a, a.state === 'WALKING' && a.segT > 0 ? a.path[a.pathIndex + 1]! : a.node, node)) return `no path to ${target}`;
    return { node, slot: slot ?? null };
  }

  private start(a: AgentSnapshot, c: QueuedCommand): { ok: boolean; reason?: string } {
    const why = this.cannot(a, c);
    if (why) {
      this.finish(a, 'failed', why, c);
      return { ok: false, reason: why };
    }
    a.cmd = { id: c.id ?? null, type: c.type };
    a.intent = null;
    if (a.state === 'AWAY') {
      const entry = this.boundaryNodes('entry')[0] ?? a.node;
      a.node = entry;
      a.position = [...this.layout.nav.node(entry).position];
      this.setState(a, 'IDLE');
    }
    if (a.state === 'WALKING') {
      if (a.slot) this.reservations.delete(a.slot);
      a.slot = null;
    } else {
      this.release(a);
      if (a.state !== 'IDLE') this.setState(a, 'IDLE');
    }
    if (c.type === 'wait') {
      if (a.state === 'WALKING')
        a.path = a.path.slice(0, a.pathIndex + 2); // stop at the next node
      else this.setState(a, 'IDLE');
      a.anim = a.state === 'WALKING' ? 'walk' : 'idle';
      a.timer = c.seconds;
      return { ok: true };
    }
    if (c.type === 'activity') {
      if (!this.tryActivity(a, c.activity)) {
        const reason = `no free target for ${c.activity}`;
        this.finish(a, 'failed', reason);
        return { ok: false, reason };
      }
      return { ok: true };
    }
    const t = this.resolveTarget(a, c.target);
    if (typeof t === 'string') {
      this.finish(a, 'failed', t);
      return { ok: false, reason: t };
    }
    this.goTo(a, t.node, t.slot);
    return { ok: true };
  }

  private finish(a: AgentSnapshot, status: 'done' | 'failed', reason?: string, c?: QueuedCommand) {
    const cur = c ? { id: c.id ?? null, type: c.type } : a.cmd;
    if (!c) a.cmd = null;
    if (!cur) return;
    this.emit({ type: 'command', agent: a.id, id: cur.id, command: cur.type, status, ...(reason ? { reason } : {}), tick: this.tick });
  }

  /** What one agent perceives, as compact JSON for an AI controller. */
  observe(agentId: string) {
    const a = this.agents.find((x) => x.id === agentId);
    if (!a) return null;
    const roomOf = (x: AgentSnapshot) => (x.slot ? this.slots.get(x.slot)!.roomId : this.layout.nav.node(x.node).roomId);
    const roomId = a.state === 'AWAY' ? null : roomOf(a);
    const room = this.layout.rooms.find((r) => r.id === roomId);
    return {
      tick: this.tick,
      day: this.day,
      hour: Math.round(this.hour * 100) / 100,
      self: {
        id: a.id,
        name: a.name,
        role: a.role,
        home: a.home,
        control: a.control,
        state: a.state,
        activity: a.intent,
        command: a.cmd,
        queued: a.queue.length,
        room: roomId,
      },
      here: room
        ? {
            room: { id: room.id, label: room.label, type: room.type, apartment: this.roomApartment.get(room.id) ?? null },
            people: this.agents
              .filter((o) => o !== a && o.state !== 'AWAY' && roomOf(o) === room.id)
              .map((o) => ({ id: o.id, name: o.name, role: o.role, state: o.state, says: o.bubble?.text ?? null })),
            slots: this.freeSlotsFor(a)((s) => s.roomId === room.id).map((s) => ({ id: s.id, action: s.action, asset: s.assetId })),
          }
        : null,
      rooms: this.layout.rooms
        .filter((r) => r.type !== 'stairwell' && this.mayEnter(a, r.id))
        .map((r) => ({ id: r.id, label: r.label, type: r.type, floor: r.floorId })),
      activities: Object.keys(this.routines?.activities ?? {}),
    };
  }

  /** Whole-world summary: clock plus every agent's location and status. */
  state() {
    return {
      worldId: this.layout.config.id,
      tick: this.tick,
      day: this.day,
      hour: Math.round(this.hour * 100) / 100,
      agents: this.agents.map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        control: a.control,
        state: a.state,
        room: a.state === 'AWAY' ? null : a.slot ? this.slots.get(a.slot)!.roomId : this.layout.nav.node(a.node).roomId,
        activity: a.intent,
        command: a.cmd,
        queued: a.queue.length,
      })),
    };
  }

  /* ---------------------------- live events ---------------------------- */

  handleLiveEvent(input: unknown): boolean {
    const ev = LiveEvent.parse(input);
    let handled = true;
    const target = this.agents.find((a) => a.id === `visitor:${ev.userId}`) ?? (this.agents.length ? this.rng.pick(this.agents) : null);
    switch (ev.type) {
      case 'join': {
        const visitors = this.agents.filter((a) => a.role === 'visitor').length;
        if (visitors >= this.opts.maxVisitors || this.agents.some((a) => a.id === `visitor:${ev.userId}`) || !this.layout.nav.has(this.entry)) {
          handled = false;
          break;
        }
        const v = this.spawn(
          { id: `visitor:${ev.userId}`, name: ev.username.slice(0, 24), seed: `visitor:${ev.userId}`, role: 'visitor', home: this.sim.visitorHome },
          this.entry,
        );
        v.bubble = { text: `${this.sim.visitorGreeting} (${v.name})`, until: this.time + 4 };
        break;
      }
      case 'like':
        if (target) target.gesture = { anim: 'wave', until: this.time + 2.4 };
        break;
      case 'comment':
        if (target) target.bubble = { text: String(ev.payload.text ?? '').slice(0, 60), until: this.time + 5 };
        break;
      case 'gift':
        for (const a of this.agents) a.gesture = { anim: 'wave', until: this.time + 3 };
        break;
      default:
        handled = false;
    }
    this.emit({ type: 'live', event: ev, handled, tick: this.tick });
    return handled;
  }

  /* ---------------------------- persistence ---------------------------- */

  snapshot(): SimSnapshot {
    return structuredClone({
      version: 1 as const,
      worldId: this.layout.config.id,
      tick: this.tick,
      time: this.time,
      rngState: this.rng.state(),
      agents: this.agents,
      reservations: Object.fromEntries(this.reservations),
      doors: Object.fromEntries(this.doors),
      layoutRevision: layoutRevisionHash(this.layout),
    });
  }

  /**
   * Restores a snapshot. Snapshots from an older layout (other world id, renamed rooms/nodes) are migrated,
   * never dropped: agents keep identity/state; ones on unknown nodes or with unknown homes are re-homed
   * (configured home, else the visitor home) and emit `recovered` with reason `migrated: ...`;
   * configured residents missing from the snapshot are spawned.
   */
  restore(input: unknown) {
    const s = SimSnapshot.parse(input);
    this.tick = s.tick;
    this.time = s.time;
    this.rng = createRng(s.rngState);
    this.agents = structuredClone(s.agents);
    this.accumulator = 0;
    const nodesOk = (a: AgentSnapshot) => [a.node, ...a.path].every((n) => this.layout.nav.has(n)) && (!a.slot || this.slots.has(a.slot));
    const valid = new Set(this.agents.filter(nodesOk).map((a) => a.id));
    this.reservations = new Map(
      Object.entries(s.reservations).filter(
        ([slot, agent]) => this.slots.has(slot) && this.agents.some((a) => a.id === agent && valid.has(a.id) && a.slot === slot),
      ),
    );
    for (const [id, door] of Object.entries(s.doors)) if (this.doors.has(id)) this.doors.set(id, door);
    const currentRevision = layoutRevisionHash(this.layout);
    const migrated = s.worldId !== this.layout.config.id || (s.layoutRevision !== undefined && s.layoutRevision !== currentRevision);
    for (const a of this.agents) {
      const def = this.residents.find((r) => r.id === a.id);
      const reasons: string[] = [];
      if (def && def.home !== a.home) reasons.push(`home ${a.home} -> ${def.home}`);
      if (!def && !this.homeRooms(a.home).length) reasons.push(`home ${a.home} -> ${this.sim.visitorHome}`);
      if (!valid.has(a.id)) reasons.push('position not in current layout');
      if (!reasons.length) continue;
      a.home = def?.home ?? (this.homeRooms(a.home).length ? a.home : this.sim.visitorHome);
      a.slot = valid.has(a.id) ? a.slot : null;
      this.recover(a, `migrated${migrated ? ` from ${s.worldId}` : ''}: ${reasons.join(', ')}`);
    }
    for (const r of this.residents) if (!this.agents.some((a) => a.id === r.id)) this.spawn(r);
  }

  private get sim() {
    return this.layout.config.simulation;
  }

  private get entry() {
    return this.layout.entries[0] ?? '';
  }
}
