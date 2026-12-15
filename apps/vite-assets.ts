import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Serves processed runtime assets at /scene-assets/* in dev and copies them into dist on build. */
const ASSETS = resolve(import.meta.dirname, '../assets');
const PUBLIC = ['processed', 'thumbnails', 'manifests'];
const BUNDLE_MANIFESTS = new Set(['registry.json', 'pending-assets.json']);
const MIME: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.json': 'application/json',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.hdr': 'application/octet-stream',
};

export function sceneAssets(): Plugin {
  let outDir = 'dist';
  return {
    name: 'scene-assets',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/scene-assets', (req, res, next) => {
        const rel = normalize(decodeURIComponent((req.url ?? '').split('?')[0]!)).replace(/^([/\\])+/, '');
        const top = rel.split(/[/\\]/)[0]!;
        const file = join(ASSETS, rel);
        if (
          !PUBLIC.includes(top) ||
          (top === 'manifests' && !BUNDLE_MANIFESTS.has(rel.slice('manifests/'.length))) ||
          !file.startsWith(ASSETS) ||
          !existsSync(file) ||
          !statSync(file).isFile()
        )
          return next();
        res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream');
        res.setHeader('cache-control', 'no-cache');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      for (const d of PUBLIC)
        if (existsSync(join(ASSETS, d)))
          cpSync(join(ASSETS, d), join(outDir, 'scene-assets', d), {
            recursive: true,
            filter: (src) =>
              !src.includes('_profiles') && (d !== 'manifests' || src === join(ASSETS, d) || BUNDLE_MANIFESTS.has(src.slice(join(ASSETS, d).length + 1))),
          });
    },
  };
}
