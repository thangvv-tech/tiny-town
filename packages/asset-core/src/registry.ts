import { Registry, type AssetCategory, type RegistryEntry } from './schemas.ts';

export interface AssetQuery {
  text?: string;
  category?: AssetCategory;
  tags?: string[];
  sourceId?: string;
  kind?: RegistryEntry['kind'];
}

/** Read-only, indexed view over a validated registry. */
export class AssetRegistry {
  readonly version: number;
  readonly assets: readonly RegistryEntry[];
  private byId = new Map<string, RegistryEntry>();

  constructor(data: unknown) {
    const reg = Registry.parse(data);
    this.version = reg.version;
    this.assets = reg.assets;
    for (const a of reg.assets) {
      if (this.byId.has(a.id)) throw new Error(`Duplicate asset id ${a.id}`);
      this.byId.set(a.id, a);
    }
  }

  get(id: string): RegistryEntry {
    const a = this.byId.get(id);
    if (!a) throw new Error(`Unknown asset id: ${id}`);
    return a;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  query(q: AssetQuery = {}): RegistryEntry[] {
    const text = q.text?.toLowerCase().trim();
    return this.assets.filter(
      (a) =>
        (!q.category || a.category === q.category) &&
        (!q.kind || a.kind === q.kind) &&
        (!q.sourceId || a.sourceId === q.sourceId) &&
        (!q.tags?.length || q.tags.every((t) => a.tags.includes(t))) &&
        (!text || a.id.includes(text) || a.name.toLowerCase().includes(text) || a.tags.some((t) => t.includes(text))),
    );
  }

  /** Characters whose skeleton matches the given rig family (verified by the pipeline). */
  rigFamily(family: string): RegistryEntry[] {
    return this.assets.filter((a) => a.skeleton?.rigFamily === family);
  }

  licenses(): Map<string, RegistryEntry[]> {
    const m = new Map<string, RegistryEntry[]>();
    for (const a of this.assets) m.set(a.license.type, [...(m.get(a.license.type) ?? []), a]);
    return m;
  }
}
