import { mkdtempSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractZip, isSymlinkEntry, safeEntryPath } from '../tools/asset-pipeline/src/extract.ts';

/** Minimal stored (uncompressed) zip writer for crafting hostile archives. */
function zip(entries: { name: string; data: string; mode?: number }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const data = Buffer.from(e.data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // made by unix
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const tmp = () => mkdtempSync(join(tmpdir(), 'room404-zip-'));

describe('safe extraction', () => {
  it('rejects traversal and absolute paths', () => {
    expect(() => safeEntryPath('/x', '../a')).toThrow();
    expect(() => safeEntryPath('/x', 'a/../../b')).toThrow();
    expect(() => safeEntryPath('/x', '/etc/passwd')).toThrow();
    expect(() => safeEntryPath('/x', 'C:\\Windows\\a')).toThrow();
    expect(safeEntryPath('/x', 'Models/a.glb')).toBe('/x/Models/a.glb');
  });

  it('detects symlink entries', () => {
    expect(isSymlinkEntry((0o120777 << 16) >>> 0)).toBe(true);
    expect(isSymlinkEntry((0o100644 << 16) >>> 0)).toBe(false);
  });

  it('extracts a normal archive', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'ok.zip'), zip([{ name: 'a/b.txt', data: 'hello' }]));
    const files = await extractZip(join(dir, 'ok.zip'), join(dir, 'out'));
    expect(files).toHaveLength(1);
    expect(readFileSync(join(dir, 'out/a/b.txt'), 'utf8')).toBe('hello');
  });

  it('refuses hostile archives without writing outside the destination', async () => {
    const dir = tmp();
    writeFileSync(
      join(dir, 'evil.zip'),
      zip([
        { name: 'ok.txt', data: '1' },
        { name: '../escape.txt', data: 'x' },
      ]),
    );
    await expect(extractZip(join(dir, 'evil.zip'), join(dir, 'out'))).rejects.toThrow();
    expect(existsSync(join(dir, 'escape.txt'))).toBe(false);
    writeFileSync(join(dir, 'link.zip'), zip([{ name: 'link', data: '/etc/passwd', mode: 0o120777 }]));
    await expect(extractZip(join(dir, 'link.zip'), join(dir, 'out2'))).rejects.toThrow(/symlink/);
  });
});
