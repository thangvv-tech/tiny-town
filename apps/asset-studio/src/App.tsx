import { useCallback, useEffect, useMemo, useState } from 'react';
import { AssetCategory, type AssetRegistry, type RegistryEntry } from '@scene-kit/asset-core';
import { assetUrl } from '@scene-kit/character-engine/three';
import { Model, Stage, type ModelInfo, type ViewOptions } from './Viewer.tsx';
import gameConfig from '../../../configs/game.json';
import { CharacterTab } from './Characters.tsx';
import { ReportTab } from './Report.tsx';
import { WorldEditor } from './WorldEditor.tsx';
import { ConfiguredWorldEditor } from './ConfiguredWorldEditor.tsx';

type Tab = 'catalog' | 'characters' | 'report' | 'editor' | 'world';

const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${(n / 1024).toFixed(1)} KB`);

export function App({ registry }: { registry: AssetRegistry }) {
  const params = new URLSearchParams(location.search);
  const [tab, setTab] = useState<Tab>((params.get('visual') === '1' ? 'world' : params.get('tab') as Tab) ?? 'catalog');
  return (
    <div className="app">
      <header>
        <b className="brand">
          {gameConfig.brand.name.slice(0, -gameConfig.brand.highlight.length)}
          <span>{gameConfig.brand.highlight}</span> <small>{gameConfig.brand.assetStudio}</small>
        </b>
        <nav className="tabs">
          {(['catalog', 'characters', 'report', 'editor', 'world'] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t === 'catalog' ? 'Catalog' : t === 'characters' ? 'Character generator' : t === 'editor' ? 'Prefab Editor' : t === 'world' ? 'World Editor' : 'Missing & report'}
            </button>
          ))}
        </nav>
        <small>
          registry v{registry.version} · {registry.assets.length} assets
        </small>
      </header>
      {tab === 'catalog' && <Catalog registry={registry} />}
      {tab === 'characters' && <CharacterTab registry={registry} />}
      {tab === 'report' && <ReportTab registry={registry} />}
      {tab === 'editor' && <WorldEditor registry={registry} />}
      {tab === 'world' && <ConfiguredWorldEditor registry={registry} />}
    </div>
  );
}

function Catalog({ registry }: { registry: AssetRegistry }) {
  const params = new URLSearchParams(location.search);
  const [text, setText] = useState(params.get('q') ?? '');
  const [category, setCategory] = useState<string>('');
  const [source, setSource] = useState<string>('');
  const [selected, setSelected] = useState<string | null>(params.get('asset'));
  const [density, setDensity] = useState<'s' | 'm' | 'l'>('m');
  const sources = useMemo(() => [...new Set(registry.assets.map((a) => a.sourceId))].sort(), [registry]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of registry.assets) m.set(a.category, (m.get(a.category) ?? 0) + 1);
    return m;
  }, [registry]);
  const list = registry.query({ text, category: (category || undefined) as AssetCategory | undefined, sourceId: source || undefined });
  const entry = selected && registry.has(selected) ? registry.get(selected) : null;

  return (
    <div className="catalog">
      <aside className="filters">
        <input
          type="search"
          placeholder="Search id, name, tag…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Search assets"
          data-testid="search"
        />
        <h3>Category</h3>
        <ul>
          <li>
            <button className={!category ? 'on' : ''} onClick={() => setCategory('')}>
              All <small>{registry.assets.length}</small>
            </button>
          </li>
          {AssetCategory.options
            .filter((c) => counts.get(c))
            .map((c) => (
              <li key={c}>
                <button className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>
                  {c} <small>{counts.get(c)}</small>
                </button>
              </li>
            ))}
        </ul>
        <h3>Source</h3>
        <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
          <option value="">All sources</option>
          {sources.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </aside>
      <section className={`grid d-${density}`} data-testid="grid">
        <div className="grid-bar">
          <span>
            {list.length} asset{list.length === 1 ? '' : 's'}
          </span>
          <div className="seg" role="group" aria-label="Grid density">
            {(['s', 'm', 'l'] as const).map((d) => (
              <button key={d} className={density === d ? 'btn on' : 'btn'} onClick={() => setDensity(d)} aria-label={`Thumbnail size ${d.toUpperCase()}`}>
                {d.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        {list.map((a) => (
          <button key={a.id} className={`card ${selected === a.id ? 'on' : ''}`} onClick={() => setSelected(a.id)} title={a.id}>
            {a.thumbnail ? (
              <img src={assetUrl(a.thumbnail)} alt={a.name} loading="lazy" width={128} height={128} />
            ) : (
              <div className="nothumb">no thumbnail</div>
            )}
            <span>{a.name}</span>
            <small>
              <i className={a.model || a.kind === 'texture-set' || a.kind === 'hdri' ? 'dot ok' : 'dot'} title={a.model ? 'processed' : a.kind} />
              {a.stats ? `${a.stats.triangles} tris` : a.kind}
              {a.animations.length > 0 && <em>{a.animations.length} clips</em>}
              <em className="lic">{a.license.type.replace('-1.0', '')}</em>
            </small>
          </button>
        ))}
        {!list.length && <p>No assets match.</p>}
      </section>
      {entry && <Detail key={entry.id} entry={entry} registry={registry} />}
    </div>
  );
}

function Detail({ entry, registry }: { entry: RegistryEntry; registry: AssetRegistry }) {
  const [opts, setOpts] = useState<ViewOptions>({ grid: true, bounds: false, wireframe: false, skeleton: false, lighting: 'studio' });
  const [info, setInfo] = useState<ModelInfo | null>(null);
  const [clip, setClip] = useState<string | null>(entry.animations.find((a) => a.canonical === 'idle')?.name ?? null);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const onInfo = useCallback((i: ModelInfo) => setInfo(i), []);
  useEffect(() => setInfo(null), [entry.id]);
  const toggle = (k: keyof ViewOptions) => setOpts((o) => ({ ...o, [k]: !o[k] }));
  const d = entry.dimensions;
  const h = d ? Math.max(d.height, d.width * 0.7, d.depth * 0.7) : 1; // frame wide pieces too, not just tall ones

  return (
    <section className="detail" data-testid="detail">
      <h2>{entry.name}</h2>
      <code>{entry.id}</code>
      {entry.model ? (
        <>
          <div className="viewer">
            <Stage registry={registry} opts={opts} height={Math.max(0.5, Math.min(h, 12))}>
              <Model url={assetUrl(entry.model)} opts={opts} clip={clip} playing={playing} speed={speed} onInfo={onInfo} />
            </Stage>
          </div>
          <div className="row wrap">
            {(['grid', 'bounds', 'wireframe', 'skeleton'] as const).map((k) => (
              <label key={k}>
                <input type="checkbox" checked={opts[k]} onChange={() => toggle(k)} /> {k}
              </label>
            ))}
            <select
              value={opts.lighting}
              onChange={(e) => setOpts((o) => ({ ...o, lighting: e.target.value as ViewOptions['lighting'] }))}
              aria-label="Lighting preview"
            >
              <option value="studio">studio</option>
              <option value="day">day</option>
              <option value="night">night</option>
            </select>
          </div>
          {entry.animations.length > 0 && (
            <div className="row wrap">
              <select value={clip ?? ''} onChange={(e) => setClip(e.target.value || null)} aria-label="Animation clip">
                <option value="">(bind pose)</option>
                {entry.animations.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name} · {a.duration}s{a.canonical ? ` → ${a.canonical}` : ''}
                  </option>
                ))}
              </select>
              <button onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
              <label>
                speed <input type="range" min={0.1} max={2} step={0.1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} /> {speed.toFixed(1)}×
              </label>
            </div>
          )}
        </>
      ) : entry.kind === 'texture-set' ? (
        <div className="row wrap">
          {entry.files.map((f) => (
            <img key={f} src={assetUrl(f)} alt={f} width={120} height={120} />
          ))}
        </div>
      ) : (
        entry.thumbnail && <img src={assetUrl(entry.thumbnail)} alt={entry.name} width={256} height={256} />
      )}
      <table>
        <tbody>
          <tr>
            <th>Category</th>
            <td>
              {entry.category} / {entry.subcategory}
            </td>
          </tr>
          {entry.dimensions && (
            <tr>
              <th>Dimensions (m)</th>
              <td>
                {entry.dimensions.width} × {entry.dimensions.height} × {entry.dimensions.depth} <small>({entry.provenance.dimensions})</small>
              </td>
            </tr>
          )}
          {entry.stats && (
            <>
              <tr>
                <th>Triangles / vertices</th>
                <td>
                  {entry.stats.triangles} / {entry.stats.vertices}
                </td>
              </tr>
              <tr>
                <th>File size</th>
                <td>
                  {kb(entry.stats.bytes)} <small>(original {kb(entry.stats.originalBytes)})</small>
                </td>
              </tr>
              <tr>
                <th>Materials / textures</th>
                <td>
                  {entry.stats.materials} / {entry.stats.textures}
                </td>
              </tr>
            </>
          )}
          <tr>
            <th>Processing</th>
            <td>
              {entry.processing.status} ({entry.processing.profile}){entry.processing.message ? ` – ${entry.processing.message}` : ''}
            </td>
          </tr>
          {entry.validation && (
            <tr>
              <th>Validation</th>
              <td>
                {entry.validation.errors} errors, {entry.validation.warnings} warnings <small>{entry.validation.validator}</small>
              </td>
            </tr>
          )}
          <tr>
            <th>License</th>
            <td>
              {entry.license.type}
              {entry.license.attribution ? ` – ${entry.license.attribution}` : ' (no attribution required)'}
            </td>
          </tr>
          <tr>
            <th>Source</th>
            <td>
              <a href={entry.license.source} target="_blank" rel="noreferrer">
                {entry.license.source}
              </a>
              <br />
              <small>{entry.sourceFile}</small>
            </td>
          </tr>
          <tr>
            <th>Tags</th>
            <td>{entry.tags.join(', ')}</td>
          </tr>
          {entry.skeleton && (
            <tr>
              <th>Rig</th>
              <td>
                {entry.skeleton.rigFamily} ({entry.skeleton.joints.length} joints)
              </td>
            </tr>
          )}
          {entry.interactionPoints.length > 0 && (
            <tr>
              <th>Interactions</th>
              <td>
                {entry.interactionPoints.map((p) => `${p.id}:${p.action}`).join(', ')} <small>({entry.provenance.interactionPoints})</small>
              </td>
            </tr>
          )}
          <tr>
            <th>Version</th>
            <td>{entry.version}</td>
          </tr>
        </tbody>
      </table>
      {info && (
        <>
          <h3>Materials ({info.materials.length})</h3>
          <ul className="mats">
            {info.materials.map((m, i) => (
              <li key={i}>
                {m.color && <i style={{ background: m.color }} />}
                {m.name}{' '}
                <small>
                  {m.type}
                  {m.maps.length ? ` · ${m.maps.join(', ')}` : ''}
                </small>
              </li>
            ))}
          </ul>
          {info.joints.length > 0 && (
            <>
              <h3>Skeleton ({info.joints.length})</h3>
              <p className="joints">{info.joints.join(' · ')}</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
