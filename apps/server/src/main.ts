import { resolve } from 'node:path';
import { openDb } from './db.ts';
import { buildServer } from './app.ts';
import liveConfig from '../../../configs/presentation/live.json' with { type: 'json' };

const db = openDb(process.env.SCENE_KIT_DB ?? resolve(import.meta.dirname, '../../../data/scene-kit.sqlite'));
const app = buildServer(db, { mockLive: process.env.MOCK_LIVE !== 'off', mockContent: liveConfig.mock });
const port = Number(process.env.PORT ?? 4040);
await app.listen({ host: '127.0.0.1', port });
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}
