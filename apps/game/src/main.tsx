import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { loadGameWorld } from './world.ts';
import gameConfig from '../../../configs/game.json';
import './styles.css';

const params = new URLSearchParams(location.search);
const visual = params.get('visual') === '1';
const root = createRoot(document.getElementById('root')!);

loadGameWorld(visual ? 'visual-regression-seed' : (params.get('seed') ?? gameConfig.seed), visual ? 10 : Number(params.get('start') ?? gameConfig.startHour))
  .then((world) => {
    document.title = world.presentation.brand.name;
    root.render(<App world={world} />);
  })
  .catch((e: Error) =>
    root.render(
      <main className="fatal" data-testid="game-empty-state">
        {e.message}
      </main>,
    ),
  );
