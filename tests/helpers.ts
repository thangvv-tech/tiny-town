import { readFileSync } from 'node:fs';
import { AssetRegistry } from '@scene-kit/asset-core';

export const root = new URL('..', import.meta.url).pathname;
export const readJson = (p: string) => JSON.parse(readFileSync(root + p, 'utf8'));
/** Real registry produced by the asset pipeline (committed manifest). */
export const registry = () => new AssetRegistry(readJson('assets/manifests/registry.json'));
export const loadWorld = (id: string) => readJson(`configs/worlds/${id}.json`);
export const configuredWorld = () => loadWorld(readJson('configs/game.json').world);
export const loadResidents = (id: string) => readJson(`configs/characters/${readJson('configs/game.json').residents[id]}.json`).residents;
export const residents = () => loadResidents(configuredWorld().id);
