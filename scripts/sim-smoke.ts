// Headless smoke run: node scripts/sim-smoke.ts (builds the configured world, runs 10 sim-minutes).
import { readFileSync } from 'node:fs';
import { AssetRegistry } from '@scene-kit/asset-core';
import { buildWorld } from '@scene-kit/world-engine';
import { Simulation } from '@scene-kit/simulation-engine';
const reg = new AssetRegistry(JSON.parse(readFileSync('assets/manifests/registry.json', 'utf8')));
const game = JSON.parse(readFileSync('configs/game.json', 'utf8'));
const w = buildWorld(JSON.parse(readFileSync(`configs/worlds/${game.world}.json`, 'utf8')), reg);
const residentFile = game.residents[w.config.id];
if (!residentFile) throw new Error(`No residents configured for ${w.config.id}`);
const res = JSON.parse(readFileSync(`configs/characters/${residentFile}.json`, 'utf8')).residents;
const routines = JSON.parse(readFileSync('configs/characters/routines.json', 'utf8'));
const sim = new Simulation(w, res, { seed: game.seed, startHour: game.startHour, routines });
const counts: Record<string, number> = {};
let rec = 0;
sim.on((e) => {
  if (e.type === 'state') counts[e.to] = (counts[e.to] ?? 0) + 1;
  if (e.type === 'recovered') rec++;
});
for (let i = 0; i < 6000; i++) sim.stepOnce();
console.log(counts, 'recovered', rec, 'hour', sim.hour.toFixed(2));
console.log(sim.agents.map((a) => `${a.id}:${a.state}@${a.node}`).join('  '));
