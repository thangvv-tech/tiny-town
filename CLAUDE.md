# Project rules

## Model routing
- Phân tích, chốt nghiệp vụ, thiết kế, review quyết định: dùng model Claude prefix `cc/` (vd `cc/claude-opus-5-5`).
- Sau khi đã chốt: việc tay chân (implement, tìm hiểu code, chạy lệnh, gọi subagent) giao cho model Codex prefix `cx/`.
- Subagent: set `model: cx/...` trong frontmatter `.claude/agents/*.md`.
