# Chuẩn bị đưa Scene Kit và config mẫu lên Git

## Phạm vi

Repo dùng để chia sẻ **mã nguồn + cấu hình + manifest nguồn asset**, không phải gói game đã build. Sau khi clone phải chạy `pnpm assets:all` rồi mới chạy game/test. Hướng dẫn ở [README](../README.md). Chưa có giấy phép mã nguồn: chủ sở hữu phải chọn trước khi cho phép người khác tái sử dụng; không tự chọn hộ. Giấy phép CC0 của asset bên thứ ba **không** cấp phép cho code, UI, tài liệu hay tên/biển hiệu trong config mẫu.

## Trước commit

1. Kiểm tra các file dự định đưa lên: `git status --short --untracked-files=all`. Repo hiện chưa có commit; `.gitignore` chặn cache, SQLite, IDE, file local, archive tải về, raw, staging, GLB/texture đã xử lý, thumbnail và screenshot/benchmark trong `artifacts/`.
2. Kiểm tra lại mọi file cấu hình, manifest, tài liệu và ảnh định thêm; không commit token, cookie, URL tải có chữ ký, dữ liệu người xem, snapshot SQLite. `assets/manifests/downloads.json` chỉ lưu URL nguồn ổn định, nhưng cần kiểm tra lại sau mỗi lần chạy pipeline.
3. `pnpm assets:all` (mạng + Chromium; tải ~47 MB), rồi `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build`. Xác minh đường dẫn trong `assets/manifests/registry.json` tồn tại sau bước tạo asset. Nếu đăng công khai ảnh demo, kiểm tra lại nội dung/nguồn từng ảnh thay vì đưa cả thư mục `artifacts/`.
4. Quyết định giấy phép mã nguồn + phạm vi dùng thương hiệu với chủ sở hữu, rồi thêm `LICENSE` phù hợp. Không gộp văn bản giấy phép của mã nguồn với `assets/licenses/ATTRIBUTION.md` (giấy phép bên thứ ba).
5. Nếu muốn deploy website chạy ngay mà không cần bước build asset, đóng gói `dist/` tạo sau `pnpm assets:all && pnpm build` thành release artifact; không commit asset gốc hay file build vào repo theo mặc định.

## Vận hành và an toàn

- Server Fastify chỉ bind `127.0.0.1` (`apps/server/src/main.ts`). API `/api/agents/commands`, `/api/live/events`, `/api/snapshots` chưa có xác thực; **không public server hoặc proxy tới cổng 4040**. Không coi CORS là xác thực. Để public cần auth, phân quyền, rate limit và cơ chế chống lệnh giả.
- Studio/OBS dùng game từ trình duyệt, giả lập LIVE khi server không sẵn sàng; không có kết nối TikTok thật.
- Trạng thái game lưu trong `data/*.sqlite*`, đã ignore. Sao lưu riêng khi nâng cấp; đừng commit dữ liệu mô phỏng/người xem.
- Không có CI/CD hoặc publish tự động được cấu hình. Chưa chạy thử fresh clone trên mọi OS/GPU; hiệu năng ghi trong tài liệu cũ chỉ phản ánh bản đo trước lần sửa hiện tại.
