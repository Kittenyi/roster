# 参与贡献 · 册 Roster

感谢你对「册 Roster」的兴趣。欢迎通过 Issue 反馈问题、在 Discussions 交流想法，或直接提交 Pull Request。

## 本地开发

环境要求：Node.js 20+、pnpm、Rust 1.76+（macOS 桌面构建）。

```bash
pnpm install
npx vite              # 浏览器预览（localhost:1420）
npx tauri dev         # macOS 桌面调试
```

提交前请确保本地检查全部通过：

```bash
pnpm test             # 单元测试
pnpm typecheck        # TypeScript 类型检查
cd src-tauri && cargo check   # 修改 Rust 代码时运行
```

## 架构约定

1. **所有状态写入必须经过 `src/core/reduce.ts`**：新增行为请添加 `Command` 并在 reducer 中处理，不要在组件或 store 里直接修改 `vault.tasks`。
2. **偏好字段两端同步**：`src/core/schema.ts` 的 `Prefs` 与 `src-tauri/src/main.rs` 的 `DesktopPrefs` 字段需保持一致。
3. **一次 PR 聚焦一个改动**：使用语义化提交前缀（如 `feat:`、`fix:`、`docs:`、`refactor:`），并补充必要的单元测试。

## 协议说明

本项目采用 **GNU General Public License v3.0 (GPL-3.0)** 开源协议，提交 PR 即视为同意你的贡献代码按本协议随项目一同发布。
