import { z } from 'zod';

/**
 * Commands any controller (LLM agent, script, UI, test) can send to one agent. Plain JSON, validated here,
 * so the same contract works in-process (`sim.command`), over HTTP (/api/agents/commands) and in the browser
 * (`window.sceneAgents.command`). `goto`/`activity`/`wait` take time and finish with a `command` event;
 * `queue: true` appends instead of interrupting. `say`/`gesture`/`control` apply instantly.
 */
const base = {
  agent: z.string().min(1).max(100).describe('agent id (see observe/state)'),
  id: z.string().max(64).optional().describe('caller id echoed in the result event'),
  queue: z.boolean().default(false).describe('append after queued commands instead of interrupting'),
};

export const AgentCommand = z.discriminatedUnion('type', [
  z.object({
    ...base,
    type: z.literal('goto'),
    target: z.string().min(1).max(200).describe('room id, nav node id, or interaction slot id (slot = walk there and use it)'),
  }),
  z.object({ ...base, type: z.literal('activity'), activity: z.string().min(1).max(64).describe('activity key from configs/characters/routines.json') }),
  z.object({ ...base, type: z.literal('wait'), seconds: z.number().positive().max(3600) }),
  z.object({ ...base, type: z.literal('say'), text: z.string().min(1).max(120), seconds: z.number().min(1).max(15).default(5) }),
  z.object({ ...base, type: z.literal('gesture'), anim: z.enum(['wave', 'talk', 'interact']), seconds: z.number().min(0.5).max(10).default(2.4) }),
  z.object({
    ...base,
    type: z.literal('control'),
    mode: z.enum(['ai', 'routine']).describe('ai = only acts on commands and holds position when idle; routine = daily schedule (commands still override)'),
  }),
]);
export type AgentCommand = z.infer<typeof AgentCommand>;
export type QueuedCommand = Extract<AgentCommand, { type: 'goto' | 'activity' | 'wait' }>;

/** JSON Schema of the command contract, ready to use as an LLM tool definition. */
export const commandJsonSchema = () => z.toJSONSchema(AgentCommand, { io: 'input' });
