import { createRoot } from 'react-dom/client';
import { AssetRegistry } from '@scene-kit/asset-core';
import { assetUrl } from '@scene-kit/character-engine/three';
import { App } from './App.tsx';
import gameConfig from '../../../configs/game.json';
import './styles.css';

const visual = new URLSearchParams(location.search).get('visual') === '1';
if (visual) Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
const root = createRoot(document.getElementById('root')!);
fetch(assetUrl('manifests/registry.json'))
  .then((r) => {
    if (!r.ok) throw new Error('Registry not found. Run `pnpm assets:all`.');
    return r.json();
  })
  .then((data) => {
    document.title = `${gameConfig.brand.name} ${gameConfig.brand.assetStudio}`;
    root.render(<App registry={new AssetRegistry(data)} />);
  })
  .catch((e: Error) => root.render(<pre className="fatal">{e.message}</pre>));
