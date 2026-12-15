import { useEffect, useState, type CSSProperties } from 'react';
import type { GameWorld } from '../world.ts';
import { useUi } from '../store.ts';
import { cameraState } from '../scene/CameraRig.tsx';
import { currentWeather } from '../scene/Lighting.tsx';
import { Icon, type IconName } from './icons.tsx';
import { activity, fmtHour, roomAt } from './describe.ts';

interface Toast {
  id: number;
  icon: IconName;
  who: string;
  text: string;
  tone: 'arrival' | 'gift';
  until: number;
  count: number;
}

/**
 * LIVE 9:16 overlay. Everything shown comes from real state: sim clock, rendered weather, agents,
 * handled live events. No voting/countdown widgets: the simulation has no such data yet.
 */
export function LiveHud({ world }: { world: GameWorld }) {
  const { sim, layout, live } = world;
  const [, tick] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [tip, setTip] = useState(0);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    const o = setInterval(() => setTip((n) => (n + 1) % live.onboarding.length), live.onboardingSeconds * 1000);
    return () => {
      clearInterval(t);
      clearInterval(o);
    };
  }, [live]);

  // Arrivals and gifts: toast + cinematic event camera.
  useEffect(() => {
    let n = 0;
    return sim.on((e) => {
      if (e.type !== 'live' || !e.handled) return;
      const now = performance.now();
      const who = e.event.username.slice(0, 24);
      const push = (t: Omit<Toast, 'id' | 'until' | 'count'>) =>
        setToasts((xs) => {
          const live_ = xs.filter((x) => x.until > now);
          const last = live_.at(-1);
          const until = now + live.toastSeconds * 1000;
          // Same person, same event again: bump a counter instead of stacking duplicates.
          if (last && last.who === t.who && last.text === t.text) return [...live_.slice(0, -1), { ...last, count: last.count + 1, until }];
          return [...live_.slice(-2), { ...t, id: ++n, until, count: 1 }];
        });
      if (e.event.type === 'join') {
        push({ icon: 'home', who, text: world.presentation.liveText.arrival.replace('{world}', layout.config.name), tone: 'arrival' });
        useUi
          .getState()
          .set({ eventShot: { mode: 'follow', agent: `visitor:${e.event.userId}`, until: now + live.eventCameraSeconds * 1000, caption: `${who} đến chơi` } });
      } else if (e.event.type === 'gift') {
        push({ icon: 'gift', who, text: world.presentation.liveText.gift, tone: 'gift' });
        useUi.getState().set({ eventShot: { mode: 'building', agent: null, until: now + 4000, caption: world.presentation.liveText.giftCaption } });
      }
    });
  }, [sim, live, layout, world.presentation]);

  useEffect(() => {
    const t = setInterval(() => setToasts((xs) => (xs.some((x) => x.until <= performance.now()) ? xs.filter((x) => x.until > performance.now()) : xs)), 500);
    return () => clearInterval(t);
  }, []);

  const ui = useUi.getState();
  const hour = ui.hourOverride ?? sim.hour;
  const weather = currentWeather(world);
  const night = hour < 6 || hour >= 18.5;
  const residents = sim.agents.filter((a) => a.role !== 'visitor').length;
  const visitors = sim.agents.length - residents;

  // Contextual caption for the current shot (subject, activity, place).
  const shot = cameraState.shot;
  const ev = ui.eventShot && ui.eventShot.until > performance.now() ? ui.eventShot : null;
  let caption: { title: string; sub: string } | null = null;
  if (shot?.mode === 'follow' && shot.agent) {
    const a = sim.agents.find((x) => x.id === shot.agent);
    if (a) caption = { title: a.name, sub: `${activity(a)} · ${roomAt(layout, a.position)?.label ?? 'ngoài phố'}` };
  } else if (shot?.mode === 'room' && shot.room) {
    const r = layout.rooms.find((x) => x.id === shot.room);
    const here = sim.agents.filter((a) => roomAt(layout, a.position)?.id === shot.room);
    if (r) caption = { title: r.label, sub: here.length ? here.map((a) => a.name).join(', ') : 'không có ai' };
  } else if (shot?.mode === 'floor' && shot.floor) {
    caption = { title: layout.floors.find((f) => f.id === shot.floor)?.name ?? '', sub: layout.config.name };
  }
  if (ev && caption) caption.title = ev.caption;

  const [rw = 1080, rh = 1920] = live.reference;
  const z = live.safeZones;
  const style = {
    '--safe-top': `${(z.top / rh) * 100}%`,
    '--safe-bottom': `${(z.bottom / rh) * 100}%`,
    '--safe-left': `${(z.left / rw) * 100}%`,
    '--safe-right': `${(z.right / rw) * 100}%`,
  } as CSSProperties;

  return (
    <div className="live-hud" style={style} data-testid="live-hud">
      <header className="live-top">
        <div className="wordmark">
          <b>
            {world.presentation.brand.name.slice(0, -world.presentation.brand.highlight.length)}
            <span>{world.presentation.brand.highlight}</span>
          </b>
          <small>{world.presentation.brand.tagline}</small>
        </div>
        <div className="live-stats">
          <span className="stat" data-testid="live-clock">
            <Icon name={night ? 'moon' : 'sun'} size={18} />
            {fmtHour(hour)}
          </span>
          <span className="stat">
            <Icon name={weather === 'rain' ? 'rain' : night ? 'moon' : 'sun'} size={18} />
            {weather === 'rain' ? 'Mưa' : night ? 'Trời quang' : 'Nắng'}
          </span>
          <span className="stat">
            <Icon name="users" size={18} />
            {residents} cư dân{visitors ? ` · ${visitors} khách` : ''}
          </span>
        </div>
      </header>

      {caption && (
        <div className="live-caption" key={caption.title}>
          <b>{caption.title}</b>
          <span>{caption.sub}</span>
        </div>
      )}

      <div className="live-bottom">
        <ol className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <li key={t.id} className={`toast ${t.tone}`}>
              <Icon name={t.icon} size={22} />
              <p>
                <b>{t.who}</b> {t.text}
                {t.count > 1 && <em className="count">×{t.count}</em>}
              </p>
            </li>
          ))}
        </ol>
        <div className="onboarding" key={tip}>
          <Icon name="sparkle" size={18} />
          {live.onboarding[tip]}
        </div>
      </div>
    </div>
  );
}
