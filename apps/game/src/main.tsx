import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { loadGameWorld } from './world.ts';
import gameConfig from '../../../configs/game.json';
import './styles.css';

const params = new URLSearchParams(location.search);
const root = createRoot(document.getElementById('root')!);

loadGameWorld(params.get('seed') ?? gameConfig.seed, Number(params.get('start') ?? gameConfig.startHour))
  .then((world) => {
    document.title = world.presentation.brand.name;
    root.render(<App world={world} />);
  })
  .catch((e: Error) => root.render(<pre className="fatal">{e.message}</pre>));
