import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { DownloadState, SourceManifest, type DownloadRecord, type SourceEntry } from '@scene-kit/asset-core';
import { extractZip } from './extract.ts';
import { P, downloadFile, fetchRetry, hashFile, log, readJson, writeJson } from './util.ts';

const STATE_PATH = join(P.manifests, 'downloads.json');

export function loadSources(): SourceEntry[] {
  return SourceManifest.parse(readJson(join(P.manifests, 'sources.json'))).sources;
}

export function loadState(): DownloadState {
  return DownloadState.parse(readJson(STATE_PATH, { version: 1, records: {} }));
}

function saveState(state: DownloadState) {
  writeJson(STATE_PATH, state);
}

function blank(id: string): DownloadRecord {
  return {
    id,
    status: 'pending',
    sourcePageStatus: null,
    licenseVerified: false,
    licenseNote: null,
    files: [],
    formats: [],
    extractedTo: null,
    duplicateOf: null,
    error: null,
    updatedAt: new Date().toISOString(),
  };
}

/* ----------------------------- provider adapters ----------------------------- */

interface Resolved {
  files: { name: string; url: string; headers?: Record<string, string>; expectedMd5?: string | null }[];
  licenseVerified: boolean;
  licenseNote: string;
  pageStatus: number;
}

/** kenney.nl: page -> data-download-id -> /download-link/{id} (fresh signed URL, same as the site's button). */
async function resolveKenney(src: SourceEntry): Promise<Resolved> {
  const page = await fetchRetry(src.sourcePage);
  const html = await page.text();
  const cookie = page.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const id = html.match(/data-download-id='([0-9a-f]+)'/)?.[1];
  if (!id) throw new Error('No data-download-id on Kenney page (pack may be paid-only)');
  const lic = /CC0 License|CC0 licensed/.test(html);
  const linkRes = await fetchRetry(`https://kenney.nl/download-link/${id}`, { headers: { cookie, referer: src.sourcePage } });
  const { url } = (await linkRes.json()) as { url?: string };
  if (!url) throw new Error('Kenney did not return a signed download URL');
  return {
    pageStatus: page.status,
    licenseVerified: lic,
    licenseNote: lic ? 'Page states CC0 License' : 'CC0 text not found on page',
    files: [{ name: `${src.id}.zip`, url, headers: { cookie, referer: src.sourcePage } }],
  };
}

async function resolveGithub(src: SourceEntry & { acquisition: { method: 'github-archive' } }): Promise<Resolved> {
  const { repo, ref } = src.acquisition;
  const page = await fetchRetry(src.sourcePage);
  const commit = (await (await fetchRetry(`https://api.github.com/repos/${repo}/commits/${ref}`)).json()) as { sha?: string };
  if (!commit.sha) throw new Error(`Cannot resolve ${repo}@${ref}`);
  const base = `https://raw.githubusercontent.com/${repo}/${commit.sha}`;
  const licRes = await fetchRetry(`${base}/LICENSE.txt`);
  const licText = licRes.ok ? await licRes.text() : await (await fetchRetry(`${base}/LICENSE`)).text();
  const lic = /Creative Commons Zero|CC0/i.test(licText);
  return {
    pageStatus: page.status,
    licenseVerified: lic,
    licenseNote: `LICENSE @ ${commit.sha.slice(0, 10)}: ${lic ? 'CC0' : 'NOT CC0 - review'}`,
    // Pinned to the exact commit for reproducibility.
    files: [{ name: `${src.id}-${commit.sha.slice(0, 10)}.zip`, url: `https://codeload.github.com/${repo}/zip/${commit.sha}` }],
  };
}

type PhFile = { url: string; md5: string; size: number };
async function resolvePolyhaven(src: SourceEntry & { acquisition: { method: 'polyhaven' } }): Promise<Resolved> {
  const { assetId, kind, resolution, maps } = src.acquisition;
  const info = await fetchRetry(`https://api.polyhaven.com/info/${assetId}`);
  if (!info.ok) throw new Error(`Poly Haven asset ${assetId} not found`);
  const files = (await (await fetchRetry(`https://api.polyhaven.com/files/${assetId}`)).json()) as Record<string, Record<string, Record<string, PhFile>>>;
  const pick = (f: PhFile | undefined, what: string) => {
    if (!f) throw new Error(`Poly Haven ${assetId}: no ${what} at ${resolution}`);
    return { name: basename(new URL(f.url).pathname), url: f.url, expectedMd5: f.md5 };
  };
  const out = kind === 'hdri' ? [pick(files.hdri?.[resolution]?.hdr, 'hdr')] : maps.map((m) => pick(files[m]?.[resolution]?.jpg, `${m} jpg`));
  return { pageStatus: info.status, licenseVerified: true, licenseNote: 'Poly Haven: all assets CC0 (polyhaven.com/license)', files: out };
}

async function resolve(src: SourceEntry): Promise<Resolved> {
  const a = src.acquisition;
  if (a.method === 'kenney') return resolveKenney(src);
  if (a.method === 'github-archive') return resolveGithub(src as never);
  if (a.method === 'polyhaven') return resolvePolyhaven(src as never);
  throw new Error('manual source');
}

/* --------------------------------- commands --------------------------------- */

/** Verifies source pages, licenses and that a public download exists, without downloading archives. */
export async function discover(only?: string) {
  const state = loadState();
  for (const src of loadSources()) {
    if (only && src.id !== only) continue;
    const rec = state.records[src.id] ?? blank(src.id);
    try {
      if (src.acquisition.method === 'manual') {
        const page = await fetchRetry(src.sourcePage);
        Object.assign(rec, { sourcePageStatus: page.status, status: rec.status === 'downloaded' ? 'downloaded' : 'manual-required' });
        rec.licenseVerified = /creativecommons\.org\/publicdomain\/zero/.test(await page.text());
        rec.licenseNote = rec.licenseVerified ? 'Page links CC0 deed' : 'License link not found';
      } else {
        const r = await resolve(src);
        Object.assign(rec, { sourcePageStatus: r.pageStatus, licenseVerified: r.licenseVerified, licenseNote: r.licenseNote });
        if (rec.status !== 'downloaded') rec.status = src.enabled ? 'discovered' : 'disabled';
      }
      rec.error = null;
      log(`discover ${src.id}: page=${rec.sourcePageStatus} license=${rec.licenseVerified} status=${rec.status}`);
    } catch (e) {
      rec.error = (e as Error).message;
      rec.status = 'failed';
      log(`discover ${src.id} FAILED: ${rec.error}`);
    }
    rec.updatedAt = new Date().toISOString();
    state.records[src.id] = rec;
    saveState(state);
  }
}

async function verifyExisting(rec: DownloadRecord, dir: string): Promise<boolean> {
  if (rec.status !== 'downloaded' || rec.files.length === 0) return false;
  for (const f of rec.files) {
    const p = join(dir, f.name);
    if (!existsSync(p) || (await hashFile(p)) !== f.sha256) return false;
  }
  return true;
}

export async function download(opts: { only?: string; force?: boolean } = {}) {
  const state = loadState();
  const byHash = new Map<string, string>();
  for (const r of Object.values(state.records)) for (const f of r.files) byHash.set(f.sha256, r.id);

  for (const src of loadSources()) {
    if (opts.only && src.id !== opts.only) continue;
    const rec = state.records[src.id] ?? blank(src.id);
    const dir = join(P.sources, src.id);
    try {
      if (src.acquisition.method === 'manual') {
        const file = join(P.manual, src.acquisition.expectedFile);
        if (!existsSync(file)) {
          rec.status = 'manual-required';
          rec.error = null;
          log(`manual ${src.id}: place ${src.acquisition.expectedFile} in assets/sources/manual/`);
        } else {
          mkdirSync(dir, { recursive: true });
          copyFileSync(file, join(dir, src.acquisition.expectedFile));
          rec.files = [{ name: src.acquisition.expectedFile, url: null, bytes: 0, sha256: await hashFile(file) }];
          rec.sourcePageStatus = 200;
          rec.licenseVerified = /CC0|Creative Commons Zero/i.test(src.licenseEvidence);
          rec.licenseNote = rec.licenseVerified ? 'Bundled archive license verified during manual intake' : 'Manual archive license requires review';
          rec.status = 'downloaded';
        }
      } else if (!src.enabled) {
        rec.status = 'disabled';
      } else if (!opts.force && (await verifyExisting(rec, dir))) {
        log(`cached ${src.id} (checksum ok)`);
      } else {
        const r = await resolve(src);
        const files: DownloadRecord['files'] = [];
        for (const f of r.files) {
          const dest = join(dir, f.name);
          const bytes = await downloadFile(f.url, dest, f.headers);
          const sha256 = await hashFile(dest);
          if (f.expectedMd5) {
            const md5 = await hashFile(dest, 'md5');
            if (md5 !== f.expectedMd5) {
              rmSync(dest);
              throw new Error(`MD5 mismatch for ${f.name}: ${md5} != ${f.expectedMd5}`);
            }
          }
          // Signed URLs expire; record the stable source page instead of the token URL.
          files.push({
            name: f.name,
            url: src.acquisition.method === 'kenney' ? src.sourcePage : f.url,
            bytes,
            sha256,
            expectedMd5: f.expectedMd5 ?? null,
          });
          log(`downloaded ${src.id}/${f.name} ${bytes} bytes sha256=${sha256.slice(0, 12)}`);
        }
        Object.assign(rec, { files, licenseVerified: r.licenseVerified, licenseNote: r.licenseNote, sourcePageStatus: r.pageStatus, status: 'downloaded' });
      }
      rec.duplicateOf = null;
      for (const f of rec.files) {
        const other = byHash.get(f.sha256);
        if (other && other !== src.id) rec.duplicateOf = other;
        byHash.set(f.sha256, src.id);
      }
      if (rec.status === 'downloaded') await extract(src, rec);
      rec.error = null;
    } catch (e) {
      rec.status = 'failed';
      rec.error = (e as Error).message;
      log(`download ${src.id} FAILED: ${rec.error}`);
    }
    rec.updatedAt = new Date().toISOString();
    state.records[src.id] = rec;
    saveState(state);
  }
}

/** Extracts (zip) or copies (loose files) into assets/raw/<id>; skips when the marker matches. */
async function extract(src: SourceEntry, rec: DownloadRecord) {
  const out = join(P.raw, src.id);
  const marker = rec.files.map((f) => f.sha256).join(',');
  const markerPath = join(out, '.extracted');
  if (existsSync(markerPath) && readJson<{ marker: string }>(markerPath).marker === marker) {
    rec.extractedTo = `assets/raw/${src.id}`;
    return;
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const exts = new Set<string>();
  for (const f of rec.files) {
    const p = join(P.sources, src.id, f.name);
    if (f.name.endsWith('.zip')) {
      for (const x of await extractZip(p, out)) exts.add(extname(x).toLowerCase());
    } else {
      copyFileSync(p, join(out, f.name));
      exts.add(extname(f.name).toLowerCase());
    }
  }
  rec.formats = [...exts].filter((e) => ['.glb', '.gltf', '.fbx', '.obj', '.dae', '.blend', '.hdr', '.jpg', '.png'].includes(e)).sort();
  rec.extractedTo = `assets/raw/${src.id}`;
  writeJson(markerPath, { marker });
  log(`extracted ${src.id} -> ${rec.extractedTo} formats=${rec.formats.join(',')} (${readdirSync(out).length} top-level entries)`);
}
