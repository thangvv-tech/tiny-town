import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const P = {
  root: ROOT,
  assets: join(ROOT, 'assets'),
  sources: join(ROOT, 'assets/sources'),
  manual: join(ROOT, 'assets/sources/manual'),
  raw: join(ROOT, 'assets/raw'),
  staging: join(ROOT, 'assets/staging'),
  processed: join(ROOT, 'assets/processed'),
  thumbnails: join(ROOT, 'assets/thumbnails'),
  licenses: join(ROOT, 'assets/licenses'),
  manifests: join(ROOT, 'assets/manifests'),
  overrides: join(ROOT, 'configs/assets/overrides.json'),
};

// Generic client name per Poly Haven API guidance; no personal details.
export const USER_AGENT = 'SceneKit-asset-pipeline/0.1 (+local build tool)';

export const log = (...a: unknown[]) => console.log('[assets]', ...a);

export function readJson<T>(path: string, fallback?: T): T {
  if (!existsSync(path)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing ${path}`);
  }
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Stable JSON writer: only touches the file when content changes (keeps reruns idempotent). */
export function writeJson(path: string, data: unknown): boolean {
  mkdirSync(dirname(path), { recursive: true });
  const text = JSON.stringify(data, null, 2) + '\n';
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return false;
  writeFileSync(path, text);
  return true;
}

export async function hashFile(path: string, algo: 'sha256' | 'md5' = 'sha256'): Promise<string> {
  const h = createHash(algo);
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch with retry + exponential backoff on network errors, 429 and 5xx. */
export async function fetchRetry(url: string, init: RequestInit = {}, attempts = 4): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { ...init, headers: { 'user-agent': USER_AGENT, ...init.headers } });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status} for ${url}`);
      return res;
    } catch (e) {
      lastErr = e;
      const wait = 500 * 2 ** i;
      log(`retry ${i + 1}/${attempts} in ${wait}ms: ${(e as Error).message}`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

/** Download to `dest` with resume support (HTTP Range on a .part file). */
export async function downloadFile(url: string, dest: string, headers: Record<string, string> = {}): Promise<number> {
  mkdirSync(dirname(dest), { recursive: true });
  const part = dest + '.part';
  const have = existsSync(part) ? statSync(part).size : 0;
  const res = await fetchRetry(url, { headers: { ...headers, ...(have ? { range: `bytes=${have}-` } : {}) } });
  if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status} downloading ${url}`);
  if (!res.body) throw new Error(`Empty body for ${url}`);
  const append = res.status === 206 && have > 0;
  if (have && !append) log(`server ignored range request; restarting ${dest}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part, { flags: append ? 'a' : 'w' }));
  renameSync(part, dest);
  return statSync(dest).size;
}

export async function dirSize(path: string): Promise<number> {
  if (!existsSync(path)) return 0;
  let total = 0;
  for (const e of await readdir(path, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) total += (await stat(join(e.parentPath, e.name))).size;
  }
  return total;
}

export const mb = (b: number) => `${(b / 1048576).toFixed(2)} MB`;

export function slug(s: string): string {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}
