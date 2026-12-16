// Operator Studio: toolbar / hierarchy / viewport / inspector / timeline around the game canvas.
import { useEffect, useState } from 'react';
import type { GameWorld } from '../world.ts';
import { useUi, type CameraMode, type Quality, type UiState } from '../store.ts';
import { saveSnapshot } from '../live.ts';
import { currentWeather } from '../scene/Lighting.tsx';
import { Icon } from './icons.tsx';
import { activity, fmtHour, roomAt } from './describe.ts';

/** Re-render on a slow interval: sim state lives outside React. */
function usePoll(ms = 250) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

const cam = (cameraMode: CameraMode, extra: Partial<UiState> = {}) => useUi.getState().set({ cameraMode, ...extra });
const ROOM_TYPE: Record<string, string> = {
  apartment: 'Căn hộ',
  living: 'Sinh hoạt',
  reception: 'Sảnh',
  corridor: 'Hành lang',
  stairwell: 'Cầu thang',
  rooftop: 'Sân thượng',
  service: 'Dịch vụ',
};

export function Toolbar({ world }: { world: GameWorld }) {
  usePoll();
  const ui = useUi();
  const { sim } = world;
  const hour = ui.hourOverride ?? sim.hour;
  const weather = currentWeather(world);
  return (
    <header className="toolbar" role="toolbar" aria-label="Điều khiển mô phỏng">
      <div className="brand">
        {world.presentation.brand.name.slice(0, -world.presentation.brand.highlight.length)}
        <span>{world.presentation.brand.highlight}</span> <small>{world.presentation.brand.studio}</small>
      </div>
      <div className="group">
        <button
          className="btn icon"
          onClick={() => (sim.paused ? sim.resume() : sim.pause())}
          aria-label={sim.paused ? 'Chạy' : 'Dừng'}
          title="Chạy/Dừng (Space)"
        >
          <Icon name={sim.paused ? 'play' : 'pause'} />
        </button>
        <div className="seg" role="group" aria-label="Tốc độ mô phỏng">
          {[0.5, 1, 2, 4, 8].map((s) => (
            <button key={s} className={sim.speed === s ? 'btn on' : 'btn'} onClick={() => sim.setSpeed(s)}>
              ×{s}
            </button>
          ))}
        </div>
      </div>
      <div className="group readout">
        <Icon name="clock" />
        <b data-testid="clock" data-visual-mask>{fmtHour(hour)}</b>
        <span className="dim">ngày {sim.day + 1}</span>
        <Icon name={weather === 'rain' ? 'rain' : hour < 6 || hour >= 18.5 ? 'moon' : 'sun'} />
        <span className="dim">{weather === 'rain' ? 'Mưa' : 'Quang'}</span>
      </div>
      <div className="spacer" />
      <span className={`status ${ui.server}`} title={`Máy chủ ${world.presentation.brand.name} (lưu snapshot, sự kiện live)`}>
        <i /> {ui.server === 'online' ? 'Máy chủ: kết nối' : ui.server === 'offline' ? 'Máy chủ: offline · mock cục bộ' : 'Đang kết nối…'}
      </span>
      <a className="btn" href="?mode=obs" target="_blank" rel="noreferrer">
        <Icon name="external" /> Chế độ OBS
      </a>
    </header>
  );
}

export function Hierarchy({ world }: { world: GameWorld }) {
  usePoll(500);
  const ui = useUi();
  const { sim, layout } = world;
  const occupants = (roomId: string) => sim.agents.filter((a) => roomAt(layout, a.position)?.id === roomId).length;
  return (
    <nav className="hierarchy" aria-label="Thế giới">
      <h2 className="section-title">Thế giới</h2>
      <button className={ui.cameraMode === 'building' ? 'tree-row on' : 'tree-row'} onClick={() => cam('building', { selectedRoom: null })}>
        <Icon name="building" /> {layout.config.name}
      </button>
      {[...layout.floors].reverse().map((f) => (
        <div key={f.id} className="tree-group">
          <button
            className={ui.cameraMode === 'floor' && ui.focusFloor === f.id ? 'tree-row lvl1 on' : 'tree-row lvl1'}
            onClick={() => cam('floor', { focusFloor: f.id, selectedRoom: null })}
          >
            <Icon name="layers" /> {f.name}
          </button>
          {layout.config.apartments
            .filter((a) => a.floorId === f.id)
            .map((a) => (
              <button
                key={a.id}
                className={ui.cameraMode === 'apartment' && ui.focusApartment === a.id ? 'tree-row lvl2 on' : 'tree-row lvl2'}
                onClick={() => cam('apartment', { focusApartment: a.id, selectedRoom: null })}
              >
                <Icon name="door" />{' '}
                <span>
                  Căn {a.number} · {a.label}
                </span>
                {sim.agents.filter((x) => x.home === a.id).length > 0 && <em>{sim.agents.filter((x) => x.home === a.id).length}</em>}
              </button>
            ))}
          {layout.rooms
            .filter((r) => r.floorId === f.id && r.type !== 'stairwell' && !apartmentOf(layout, r.id))
            .map((r) => (
              <button
                key={r.id}
                className={ui.selectedRoom === r.id ? 'tree-row lvl2 on' : 'tree-row lvl2'}
                onClick={() => cam('room', { focusRoom: r.id, selectedRoom: r.id })}
              >
                <Icon name="door" /> <span>{r.label}</span>
                {occupants(r.id) > 0 && <em>{occupants(r.id)}</em>}
              </button>
            ))}
        </div>
      ))}
      <h2 className="section-title">Cư dân ({sim.agents.length})</h2>
      <ul className="agents">
        {sim.agents.map((a) => (
          <li key={a.id}>
            <button
              className={ui.followAgent === a.id && ui.cameraMode === 'follow' ? 'tree-row on' : 'tree-row'}
              onClick={() => cam('follow', { followAgent: a.id, selectedRoom: null })}
            >
              <Icon name="user" /> <span>{a.name}</span>
              <small>
                {a.state} · {a.anim}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Inspector({ world }: { world: GameWorld }) {
  usePoll();
  const ui = useUi();
  const { sim, layout } = world;
  const agent = ui.cameraMode === 'follow' ? sim.agents.find((a) => a.id === ui.followAgent) : undefined;
  const room = !agent && ui.selectedRoom ? layout.rooms.find((r) => r.id === ui.selectedRoom) : undefined;
  const apt = !agent && !room && ui.cameraMode === 'apartment' ? layout.config.apartments.find((a) => a.id === ui.focusApartment) : undefined;
  const aptRooms = apt ? layout.config.floors.flatMap((f) => f.rooms.filter((r) => r.apartment === apt.id)) : [];
  return (
    <aside className="inspector" data-testid="panel" aria-label="Thuộc tính">
      <h2 className="section-title">Đối tượng</h2>
      <div className="card">
        {agent ? (
          <dl className="props">
            <dt>Tên</dt>
            <dd>{agent.name}</dd>
            <dt>Vai trò</dt>
            <dd>{agent.role === 'guard' ? 'Bảo vệ' : agent.role === 'visitor' ? 'Khách live' : 'Cư dân'}</dd>
            <dt>Hoạt động</dt>
            <dd>{activity(agent)}</dd>
            <dt>Trạng thái</dt>
            <dd className="mono">
              {agent.state} · {agent.anim}
            </dd>
            <dt>Vị trí</dt>
            <dd>{roomAt(layout, agent.position)?.label ?? 'Ngoài phố'}</dd>
            <dt>Nhà</dt>
            <dd>
              {(() => {
                const a = layout.config.apartments.find((x) => x.id === agent.home);
                return a ? `Căn ${a.number}` : (layout.rooms.find((r) => r.id === agent.home)?.label ?? agent.home);
              })()}
            </dd>
            <dt>Seed</dt>
            <dd className="mono">{agent.seed}</dd>
          </dl>
        ) : room ? (
          <dl className="props">
            <dt>Phòng</dt>
            <dd>{room.label}</dd>
            <dt>Loại</dt>
            <dd>{ROOM_TYPE[room.type] ?? room.type}</dd>
            <dt>Kích thước</dt>
            <dd className="mono">
              {(room.max[0] - room.min[0]).toFixed(1)} × {(room.max[2] - room.min[2]).toFixed(1)} m
            </dd>
            <dt>Đồ vật</dt>
            <dd>{layout.pieces.filter((p) => p.roomId === room.id && p.role === 'object').length}</dd>
            <dt>Điểm tương tác</dt>
            <dd>{layout.slots.filter((s) => s.roomId === room.id).length}</dd>
            <dt>Đang ở đây</dt>
            <dd>
              {sim.agents
                .filter((a) => roomAt(layout, a.position)?.id === room.id)
                .map((a) => a.name)
                .join(', ') || '—'}
            </dd>
          </dl>
        ) : apt ? (
          <dl className="props">
            <dt>Căn hộ</dt>
            <dd>
              {apt.number} · {apt.label}
            </dd>
            <dt>Mẫu</dt>
            <dd className="mono">{apt.template ?? '—'}</dd>
            <dt>Phòng</dt>
            <dd>{aptRooms.map((r) => r.label ?? r.id).join(', ')}</dd>
            <dt>Diện tích</dt>
            <dd className="mono">{aptRooms.reduce((n, r) => n + r.size[0] * r.size[2], 0).toFixed(1)} m²</dd>
            <dt>Cư dân</dt>
            <dd>
              {sim.agents
                .filter((a) => a.home === apt.id)
                .map((a) => a.name)
                .join(', ') || 'Bỏ trống'}
            </dd>
          </dl>
        ) : (
          <p className="dim">Chọn phòng hoặc cư dân ở cột trái.</p>
        )}
      </div>

      <h2 className="section-title">Camera</h2>
      <div className="card">
        <div className="seg wrap">
          {(
            [
              ['auto', 'Đạo diễn tự động'],
              ['building', 'Toàn nhà'],
              ['exterior', 'Toàn cảnh'],
              ['debug', 'Orbit (dev)'],
            ] as const
          ).map(([m, label]) => (
            <button key={m} className={ui.cameraMode === m ? 'btn on' : 'btn'} onClick={() => cam(m)}>
              {label}
            </button>
          ))}
        </div>
        <div className="seg wrap" aria-label="Chế độ hiển thị">
          {(
            [
              ['cutaway', 'Cắt mặt trước'],
              ['exterior', 'Mặt ngoài'],
              ['circulation', 'Lưu thông'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={ui.view === v ? 'btn on' : 'btn'} onClick={() => ui.set({ view: v })}>
              {label}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={ui.safeFrame} onChange={(e) => ui.set({ safeFrame: e.target.checked })} /> Khung LIVE 9:16
        </label>
        <label className="check">
          <input type="checkbox" checked={ui.showNav} onChange={(e) => ui.set({ showNav: e.target.checked })} /> Nav graph
        </label>
      </div>

      <h2 className="section-title">Môi trường</h2>
      <div className="card">
        <label className="check">
          <input type="checkbox" checked={ui.hourOverride === null} onChange={(e) => ui.set({ hourOverride: e.target.checked ? null : sim.hour })} /> Giờ theo
          mô phỏng
        </label>
        {ui.hourOverride !== null && (
          <input
            className="range"
            type="range"
            min={0}
            max={23.9}
            step={0.1}
            value={ui.hourOverride}
            onChange={(e) => ui.set({ hourOverride: Number(e.target.value) })}
            aria-label="Giờ trong ngày"
          />
        )}
        <div className="row-label">Thời tiết</div>
        <div className="seg">
          {(
            [
              [null, 'Theo lịch'],
              ['clear', 'Quang'],
              ['rain', 'Mưa'],
            ] as const
          ).map(([w, label]) => (
            <button key={label} className={ui.weatherOverride === w ? 'btn on' : 'btn'} onClick={() => ui.set({ weatherOverride: w })}>
              {label}
            </button>
          ))}
        </div>
        <div className="row-label">Chất lượng đồ họa</div>
        <div className="seg">
          <button className={ui.autoQuality ? 'btn on' : 'btn'} onClick={() => ui.set({ autoQuality: true })} title="Tự hạ/nâng theo FPS đo được">
            Tự động
          </button>
          {(['low', 'medium', 'high'] as Quality[]).map((q) => (
            <button key={q} className={!ui.autoQuality && ui.quality === q ? 'btn on' : 'btn'} onClick={() => ui.set({ quality: q, autoQuality: false })}>
              {q === 'low' ? 'Thấp' : q === 'medium' ? 'Vừa' : 'Cao'}
            </button>
          ))}
        </div>
      </div>

      <h2 className="section-title">Live</h2>
      <div className="card">
        <label className="check">
          <input type="checkbox" checked={ui.liveEnabled} onChange={(e) => ui.set({ liveEnabled: e.target.checked })} /> Nhận sự kiện live (mock khi offline)
        </label>
        <button className="btn" onClick={async () => ui.log((await saveSnapshot(sim)) ? 'snapshot saved' : 'server offline: snapshot not saved')}>
          <Icon name="save" /> Lưu
        </button>
      </div>
    </aside>
  );
}

export function Timeline({ world }: { world: GameWorld }) {
  const feed = useUi((s) => s.feed);
  const log = useUi((s) => s.log);
  const { sim } = world;
  useEffect(
    () =>
      sim.on((e) => {
        if (e.type === 'spawn' || e.type === 'despawn') log(`${fmtHour(sim.hour)} ${e.type === 'spawn' ? '+' : '−'} ${e.agent}`);
        else if (e.type === 'recovered') log(`${fmtHour(sim.hour)} ! ${e.agent} recovered: ${e.reason}`);
      }),
    [sim, log],
  );
  return (
    <section className="timeline" aria-label="Nhật ký sự kiện">
      <h2 className="section-title">Nhật ký</h2>
      <ol className="feed">
        {feed.map((l, i) => (
          <li key={feed.length - i}>{l}</li>
        ))}
      </ol>
    </section>
  );
}

const apartmentOf = (layout: GameWorld['layout'], roomId: string) => layout.config.floors.some((f) => f.rooms.some((r) => r.id === roomId && r.apartment));
