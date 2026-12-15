import { useEffect, useState } from 'react';
import type { AssetRegistry } from '@scene-kit/asset-core';
import { bindClips, CANONICAL_ANIMATIONS } from '@scene-kit/character-engine';
import appearanceConfig from '../../../configs/characters/appearance.json';
import { assetUrl } from '@scene-kit/character-engine/three';

interface Pending {
  id: string;
  name: string;
  sourcePage: string;
  license: string;
  status: string;
  reason: string | null;
}

export function ReportTab({ registry }: { registry: AssetRegistry }) {
  const [pending, setPending] = useState<Pending[] | null>(null);
  useEffect(() => {
    fetch(assetUrl('manifests/pending-assets.json'))
      .then((r) => r.json())
      .then((d: { pending: Pending[] }) => setPending(d.pending))
      .catch(() => setPending([]));
  }, []);
  const rig = registry.rigFamily(appearanceConfig.rigFamily);
  const clipNames = [...(rig[0]?.animations.map((a) => a.name) ?? []), 'authored:wave', 'authored:talk'];
  const bindings = bindClips(clipNames);
  const noThumb = registry.assets.filter((a) => !a.thumbnail);
  const failed = registry.assets.filter((a) => a.processing.status !== 'processed');
  const over = registry.assets.filter((a) => a.processing.message?.startsWith('over'));
  const unverifiedRigs = registry.assets.filter((a) => a.skeleton && a.skeleton.rigFamily !== appearanceConfig.rigFamily);
  const warned = registry.assets.filter((a) => (a.validation?.warnings ?? 0) > 0);

  return (
    <div className="report" data-testid="report">
      <h2>Pending / manual assets ({pending?.length ?? '…'})</h2>
      <table>
        <thead>
          <tr>
            <th>Source</th>
            <th>Status</th>
            <th>License</th>
            <th>Reason / instructions</th>
          </tr>
        </thead>
        <tbody>
          {pending?.map((p) => (
            <tr key={p.id}>
              <td>
                <a href={p.sourcePage} target="_blank" rel="noreferrer">
                  {p.name}
                </a>
              </td>
              <td>{p.status}</td>
              <td>{p.license}</td>
              <td>{p.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>
        Animation coverage – rig {appearanceConfig.rigFamily} ({rig.length} characters)
      </h2>
      <table>
        <thead>
          <tr>
            <th>Canonical</th>
            <th>Quality</th>
            <th>Clip</th>
          </tr>
        </thead>
        <tbody>
          {CANONICAL_ANIMATIONS.map((c) => (
            <tr key={c} className={`q-${bindings[c].quality}`}>
              <td>{c}</td>
              <td>{bindings[c].quality}</td>
              <td>{bindings[c].clip ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <small>authored:* clips are authored in code (packages/character-engine/src/three/authoredClips.ts), not from the source pack.</small>
      </p>

      <h2>Processing</h2>
      <ul>
        <li>Failed processing: {failed.length}</li>
        <li>Missing thumbnails: {noThumb.length}</li>
        <li>Characters not on primary rig: {unverifiedRigs.length}</li>
        <li>Over triangle budget (kept, non-destructive): {over.map((a) => a.id).join(', ') || 'none'}</li>
        <li>
          Validator warnings: {warned.length} assets ({[...new Set(warned.map((a) => a.sourceId))].join(', ')}) – NODE_SKINNED_MESH_NON_ROOT, present in source
          files
        </li>
      </ul>
    </div>
  );
}
