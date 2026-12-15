# Scene Kit — mẫu Khu Tập Thể 404

**Scene Kit** là engine mô phỏng 3D nhận cấu hình JSON cho world, cư dân, lịch hoạt động, camera, ánh sáng, hiệu ứng và giao diện. **Khu Tập Thể 404** chỉ là world mẫu đang chọn trong `configs/game.json`, không phải tên/luật cố định của engine. Live event đang dùng dữ liệu giả; chưa kết nối TikTok thật.

## Yêu cầu

- Node.js >= 24 (chạy TypeScript trực tiếp; server dùng `node:sqlite`)
- pnpm 12 (`corepack enable`)
- Chromium cho thumbnail và e2e: `pnpm exec playwright install chromium`
- Blender tuỳ chọn cho nguồn FBX/OBJ/BLEND; các pack đang dùng không cần Blender.

Hỗ trợ Linux, macOS và Windows; hiệu năng chỉ được đo trên một máy Linux, chưa kiểm tra mọi GPU/OS.

## Chạy từ bản clone

```bash
corepack enable
pnpm install
pnpm exec playwright install chromium
pnpm assets:all             # tải ~47 MB từ nguồn CC0, tạo GLB/texture, thumbnail và registry
```

Sau đó mở các terminal riêng:

```bash
pnpm dev:server             # tùy chọn: SQLite + SSE + HTTP agent tại http://127.0.0.1:4040
pnpm dev                    # game: http://localhost:5173
pnpm dev:studio             # Asset Studio: http://localhost:5174
```

**Bắt buộc chạy `pnpm assets:all` trước khi mở game/studio hoặc chạy test:** `assets/processed/`, `assets/thumbnails/`, archive nguồn và dữ liệu tạm không đưa lên Git. `assets/manifests/registry.json` có sẵn để tra cứu, nhưng các đường dẫn model/texture trong đó chỉ hoạt động sau khi tạo asset. Cần mạng và Chromium; pipeline kiểm tra giấy phép, checksum và phát sinh lại registry theo nguồn trong `assets/manifests/sources.json`. 4 pack Quaternius đang chờ tải thủ công, không cần cho game hiện tại. Chi tiết: [docs/asset-pipeline.md](docs/asset-pipeline.md).

## Game

- Operator Studio: `http://localhost:5173/` – toolbar (play/pause, speed, clock, weather, server status), world
  hierarchy (floors, rooms, residents), viewport, inspector (selection, camera, weather, time, graphics quality, live,
  save), event log. "Khung LIVE 9:16" overlays the LIVE frame on the viewport.
- LIVE / OBS: `http://localhost:5173/?mode=obs` – 9:16 presentation with HUD (wordmark, sim clock, weather, resident
  count, shot caption, arrival/gift toasts, onboarding). Add as Browser Source at 1080x1920. Safe zones for the
  platform overlays: `configs/presentation/live.json`.
- `configs/game.json` chọn world, file cư dân tương ứng, tên hiển thị, seed và giờ khởi đầu; `?world=<id>` thay world trong phiên. Hai config mẫu: `configs/worlds/ktt-404.json` và `configs/worlds/room404-demo.json`. Bố cục mẫu hiện tại: [docs/architecture-standard.md](docs/architecture-standard.md).
- Agent: API lệnh/quan sát trong sim, `window.sceneAgents` hoặc HTTP `/api/agents/*`; bot minh họa không dùng LLM: `node scripts/agent-bot.ts mai`. Server chỉ nghe localhost, không có xác thực; **không mở cổng 4040 ra Internet**. [docs/agents.md](docs/agents.md).
- Đổi nội dung mẫu: chỉnh `configs/worlds/*.json` (cấu trúc/đạo cụ), `configs/characters/*.json` (cư dân, rig, lịch), `configs/lighting/day-night.json`, `configs/art/*.json`, `configs/presentation/*.json`, `configs/game.json`. Engine không lấy tên/ID 404 làm điều kiện xử lý.
- URL options: `camera=auto|building|exterior|floor|apartment|room|follow|debug`, `view=cutaway|exterior|circulation`,
  `floor=floor-2`, `apartment=201`, `room=hall-3`, `follow=lan`, `world=ktt-404`,
  `hour=22` (freeze lighting hour), `start=17` (sim start hour), `seed=...`, `live=off`, `nav`,
  `weather=rain|clear`, `quality=low|medium|high` (mặc định tự động, khởi đầu `medium`, chọn preset qua URL để cố định).
- Keys (Operator): `Space` pause, `B` building, `1-6` floors, `F` follow next resident, `D` debug camera, `N` nav graph,
  `V` cycle view (cutaway → exterior → circulation).
- Architecture evidence: `node scripts/arch-review.ts after` (11 fixed shots) and `node scripts/arch-perf.ts`
  write to `artifacts/architectural-redesign/`.
- Visual regression evidence: `node scripts/visual-review.ts <label> --gpu` (needs game + studio dev servers) writes
  fixed-seed screenshots + draw-call/FPS stats to `artifacts/visual-review/<label>/`.

## Asset Studio

Catalog with search/category/source filters and rendered thumbnails; 3D preview (orbit, zoom, grid, bounding box,
wireframe, skeleton, studio/day/night HDRI), material and joint inspection, clip selection with play/pause/speed;
dimensions, triangles, size, validation, license, source URL, processing status. Character generator tab (seeded,
serialized JSON, reconstruction check, clip coverage per canonical state). Missing & report tab.

## Repository

```
apps/game            React Three Fiber game (scene, camera, lighting, UI)
apps/asset-studio    Asset Studio + headless thumbnail renderer page
apps/server          Fastify + node:sqlite (snapshots, live events, agent relay)
packages/asset-core         schemas, registry, PRNG
packages/world-engine       world config -> layout + navigation
packages/character-engine   appearance, animation mapping, three.js character/animation runtime
packages/simulation-engine  deterministic simulation, schedules, doors, command/observe API
tools/asset-pipeline        acquisition/normalization/optimization/validation/thumbnails/report CLI
tools/blender               Blender background conversion script
configs/                    worlds, templates, residents, rigs/appearance, routines, lighting, art, quality, cameras, UI branding
assets/manifests            sources (authored), downloads/import/optimize/validation/registry (generated)
assets/licenses             license texts + ATTRIBUTION.md
docs/                       art direction, pipeline, agents, architecture, publishing
tests/                      Vitest suites + Playwright e2e
```

## Kiểm tra trước commit

Sau khi chạy `pnpm assets:all`:

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build
```

`pnpm format` sửa toàn bộ repo; `pnpm exec prettier --check ...` chỉ kiểm tra các file bạn vừa đổi. E2E dùng SQLite trong `data/` (đã ignore) và cần cổng 4040/5173/5174 trống hoặc server tương thích. Xem [docs/publishing.md](docs/publishing.md) trước khi đưa lên Git.

## Asset và giấy phép

Các asset đã tích hợp lấy từ Kenney, KayKit và Poly Haven, ghi CC0 theo từng nguồn tại `assets/manifests/sources.json` và `assets/licenses/ATTRIBUTION.md`; pipeline kiểm tra giấy phép từng pack khi tải. Quaternius chỉ ở danh sách chờ (`assets/manifests/pending-assets.json`), chưa tích hợp hoặc đưa archive vào Git. `assets/manifests/missing-assets.json` chỉ nêu ứng viên, **không** xác nhận giấy phép. Giấy phép **mã nguồn dự án chưa được chủ sở hữu chọn**: đừng coi giấy phép CC0 của asset là giấy phép code. Xem [docs/publishing.md](docs/publishing.md).

## Known limitations (Phase 1)

- Characters: head/body/accessory/tint modularity on one verified rig; no separate hair/top/bottom/shoe meshes
  (see `docs/characters.md`). No lying/sleep, stand-up, dance, clap, scared clips in the primary rig; fallbacks and
  a procedural lie-down are used and labelled.
- No KTX2 (palette textures); Rapier not used (graph navigation is enough); no real TikTok connection.
- Vật thể tĩnh được gộp theo tầng/chất liệu; cánh cửa và quạt tách riêng để hoạt ảnh. Số draw call phụ thuộc góc nhìn, preset và hiệu ứng; số đo cũ trong [docs/visual-redesign.md](docs/visual-redesign.md) không phải benchmark của bản hiện tại.
- Xe máy, hơi nước, ánh TV và quạt dùng hiệu ứng/procedural stand-in; không phải model chi tiết. Tài sản còn thiếu và nguồn đề xuất (chưa xác nhận giấy phép): `assets/manifests/missing-assets.json`. Biến thể nội thất từng căn đã có schema nhưng config mặc định chưa khai báo nên các căn cùng mẫu vẫn giống nhau.
