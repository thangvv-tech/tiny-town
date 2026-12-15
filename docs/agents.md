# Điều khiển nhân vật bằng tác nhân AI

Một hợp đồng lệnh duy nhất (`packages/simulation-engine/src/control.ts`, zod + JSON Schema) dùng được ở ba nơi:

| Nơi                                      | Lệnh                                                | Quan sát                                                               |
| ---------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------- |
| Trong tiến trình (test, sim headless)    | `sim.command(cmd)`                                  | `sim.observe(id)`, `sim.state()`, `sim.on(e => e.type === 'command')`  |
| Trình duyệt (Playwright / devtools)      | `window.sceneAgents.command(cmd)`                   | `window.sceneAgents.observe(id)`, `.state()`, `.events()`, `.schema()` |
| HTTP (server `:4040`, game phải đang mở) | `POST /api/agents/commands` (1 lệnh hoặc mảng ≤ 50) | `GET /api/agents/:id`, `GET /api/agents/state` (game đẩy lên mỗi 1 s)  |

`GET /api/agents/schema` trả JSON Schema lệnh. Dùng `GET /api/agents/sessions` để lấy `worldId` và `sessionId`, rồi truyền cả hai qua query string cho các API lệnh và trạng thái. Server chuyển lệnh duy nhất tới session được chọn và chỉ xác nhận **đã chuyển**, không đợi nhân vật hoàn thành; đọc `events` để biết kết quả. Server chỉ nghe localhost, **không có xác thực**; không đưa cổng 4040 ra Internet. Khi game đóng/reload, quan sát server có thể cũ: kiểm tra `receivedAt` trước khi ra lệnh. [Hướng dẫn publish](publishing.md).

## Lệnh

| type       | Trường                            | Ý nghĩa                                                                                              |
| ---------- | --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `goto`     | `target`                          | id phòng / nav node / slot (slot = tới và dùng: ngồi, ngủ, nấu…)                                     |
| `activity` | `activity`                        | chạy hoạt động trong `configs/characters/routines.json` (`eatOut`, `away`, `sleep`…)                 |
| `wait`     | `seconds`                         | đứng yên; nếu đang đi thì dừng ở nút kế tiếp                                                         |
| `say`      | `text`, `seconds?`                | bong bóng thoại (tức thì)                                                                            |
| `gesture`  | `anim` (`wave`/`talk`/`interact`) | cử chỉ (tức thì)                                                                                     |
| `control`  | `mode` `ai`/`routine`             | `ai`: chỉ làm theo lệnh, xong thì giữ nguyên tư thế; `routine`: theo lịch (lệnh vẫn chen ngang được) |

Chung: `agent` (bắt buộc), `id` (tuỳ chọn, trả lại trong kết quả), `queue: true` để xếp hàng thay vì ngắt lệnh đang chạy.

`goto`/`activity`/`wait` kết thúc bằng sự kiện `{type:'command', agent, id, command, status:'done'|'failed', reason?}`.
Lệnh bị ngắt hoặc huỷ → `failed` với `reason: 'interrupted'`. Đích không hợp lệ (căn hộ người khác, không có đường, slot có người) bị từ chối ngay, nhân vật không bị dịch chuyển.
Hàng đợi lệnh và chế độ điều khiển được lưu trong snapshot. Trình duyệt tự nối lại SSE sau mất kết nối tạm thời; dữ liệu sự kiện được giữ để gửi lại nếu POST thất bại trong phiên trang. Server không lưu trữ sự kiện lệnh dài hạn (chỉ giữ 200 kết quả gần nhất trong bộ nhớ).

## Cấu hình

`configs/characters/residents.json`: thêm `"control": "ai"` để nhân vật khởi động ở chế độ AI. Mặc định `routine` (không dùng LLM cho di chuyển thường ngày).

## Ví dụ

```bash
pnpm dev:server & pnpm dev          # mở game trên trình duyệt
curl -s localhost:4040/api/agents/sessions # lấy worldId và sessionId
node scripts/agent-bot.ts mai http://127.0.0.1:4040 "$WORLD_ID" "$SESSION_ID"
curl -s "localhost:4040/api/agents/mai?worldId=$WORLD_ID&sessionId=$SESSION_ID" | jq .observation.here
curl -s -XPOST "localhost:4040/api/agents/commands?worldId=$WORLD_ID&sessionId=$SESSION_ID" -H 'content-type: application/json' \
  -d '{"agent":"mai","type":"goto","target":"pho","id":"an-pho"}'
```

Thay hàm `decide` trong `scripts/agent-bot.ts` bằng lời gọi LLM để có tác nhân tự hoạt động.
