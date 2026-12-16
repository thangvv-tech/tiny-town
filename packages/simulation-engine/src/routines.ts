import { z } from 'zod';

export const RoutineTarget = z
  .object({ room: z.string().optional(), unit: z.string().optional(), building: z.string().optional(), spaceKind: z.string().optional(), node: z.string().optional() })
  .refine((target) => Object.values(target).filter(Boolean).length === 1, 'target needs exactly one selector');
export type RoutineTarget = z.infer<typeof RoutineTarget>;

export const RoutineWhen = z.object({
  time: z.tuple([z.number().min(0).max(24), z.number().min(0).max(24)]).optional(),
  days: z.array(z.number().int().min(0).max(6)).nonempty().optional(),
  probability: z.number().min(0).max(1).optional(),
  event: z.string().min(1).optional(),
});
export type RoutineWhen = z.infer<typeof RoutineWhen>;

/** Activity: what an agent goes to do. Targets are interaction slots (filtered) or wander nodes. */
export const Activity = z.object({
  scope: z.enum(['home', 'public', 'any']).default('any'),
  actions: z.array(z.string()).optional(),
  roomTypes: z.array(z.string()).optional(),
  /** Substrings matched against the slot's asset id (e.g. "kitchen"). */
  assets: z.array(z.string()).optional(),
  target: RoutineTarget.optional(),
  when: RoutineWhen.optional(),
  wander: z.boolean().default(false),
  /** Leave the building through an exit and stay out (state AWAY) for `duration`. */
  away: z.boolean().default(false),
  /** Walk between the world's guard patrol points. */
  patrol: z.boolean().default(false),
  duration: z.tuple([z.number().positive(), z.number().positive()]),
});
export type Activity = z.infer<typeof Activity>;

const ScheduleStep = z.object({
  from: z.number(),
  to: z.number(),
  weights: z.record(z.string(), z.number().nonnegative()),
  when: RoutineWhen.optional(),
});

export const Routines = z.object({
  doors: z
    .object({ openSeconds: z.number().positive(), holdSeconds: z.number().positive(), reach: z.number().positive() })
    .prefault({ openSeconds: 0.45, holdSeconds: 1.4, reach: 1.3 }),
  wanderExcludeRoomKinds: z.array(z.string()).default(['stairwell', 'elevator']),
  activities: z.record(z.string(), Activity),
  schedules: z.record(z.string(), z.array(ScheduleStep)),
});
export type Routines = z.infer<typeof Routines>;

/** Schedule block active at `hour` (blocks may wrap midnight, e.g. 22.5 -> 5.75). */
export function blockAt(r: Routines, role: string, hour: number) {
  return (r.schedules[role] ?? []).find((b) => (b.from <= b.to ? hour >= b.from && hour < b.to : hour >= b.from || hour < b.to)) ?? null;
}

/** Deterministic time/day/event gate. Probability consumes supplied seeded roll. */
export function matchesWhen(when: RoutineWhen | undefined, hour: number, day: number, events: ReadonlySet<string>, roll: number): boolean {
  if (!when) return true;
  const inWindow = !when.time || (when.time[0] <= when.time[1] ? hour >= when.time[0] && hour < when.time[1] : hour >= when.time[0] || hour < when.time[1]);
  return inWindow && (!when.days || when.days.includes(day % 7)) && (!when.event || events.has(when.event)) && (when.probability === undefined || roll < when.probability);
}

/** Validates that every scheduled activity exists. Returns issues (empty = ok). */
export function checkRoutines(r: Routines): string[] {
  const issues: string[] = [];
  for (const [role, blocks] of Object.entries(r.schedules))
    for (const b of blocks)
      for (const k of Object.keys(b.weights)) if (!r.activities[k]) issues.push(`schedule ${role} ${b.from}-${b.to}: unknown activity ${k}`);
  return issues;
}
