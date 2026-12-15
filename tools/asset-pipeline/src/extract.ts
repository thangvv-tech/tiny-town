import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

const MAX_TOTAL_BYTES = 4 * 1024 ** 3; // zip-bomb guard
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

/** Returns the safe absolute target for an archive entry, or throws. Exported for tests. */
export function safeEntryPath(destDir: string, entryName: string): string {
  const name = entryName.replace(/\\/g, '/');
  if (name.includes('\0')) throw new Error(`Unsafe entry (NUL): ${entryName}`);
  if (isAbsolute(name) || /^[a-zA-Z]:/.test(name) || name.startsWith('/')) throw new Error(`Unsafe absolute entry: ${entryName}`);
  if (name.split('/').includes('..')) throw new Error(`Unsafe path traversal entry: ${entryName}`);
  const root = resolve(destDir);
  const target = resolve(root, name);
  const rel = relative(root, target);
  if (rel.startsWith('..') || isAbsolute(rel) || (rel !== '' && rel.split(sep)[0] === '..')) {
    throw new Error(`Entry escapes destination: ${entryName}`);
  }
  return target;
}

export function isSymlinkEntry(externalFileAttributes: number): boolean {
  return ((externalFileAttributes >>> 16) & S_IFMT) === S_IFLNK;
}

/** Safe zip extraction: rejects traversal, absolute paths, symlinks; caps total size. Returns extracted files. */
export function extractZip(zipPath: string, destDir: string, keep: (name: string) => boolean = () => true): Promise<string[]> {
  return new Promise((resolvePromise, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, decodeStrings: true, validateEntrySizes: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      const out: string[] = [];
      let total = 0;
      const fail = (e: unknown) => {
        zip.close();
        reject(e);
      };
      zip.on('error', fail);
      zip.on('end', () => resolvePromise(out));
      zip.on('entry', (entry: yauzl.Entry) => {
        try {
          if (isSymlinkEntry(entry.externalFileAttributes)) throw new Error(`Refusing symlink entry: ${entry.fileName}`);
          const target = safeEntryPath(destDir, entry.fileName);
          if (entry.fileName.endsWith('/') || !keep(entry.fileName)) return zip.readEntry();
          total += entry.uncompressedSize;
          if (total > MAX_TOTAL_BYTES) throw new Error('Archive exceeds extraction size limit');
          mkdirSync(dirname(target), { recursive: true });
          zip.openReadStream(entry, (e2, stream) => {
            if (e2 || !stream) return fail(e2);
            pipeline(stream, createWriteStream(target))
              .then(() => {
                out.push(target);
                zip.readEntry();
              })
              .catch(fail);
          });
        } catch (e) {
          fail(e);
        }
      });
      zip.readEntry();
    });
  });
}
