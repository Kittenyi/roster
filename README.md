# 册 Roster

[![release](https://img.shields.io/github/v/release/Kittenyi/roster?label=release&color=b5432a)](https://github.com/Kittenyi/roster/releases/latest)
[![CI](https://github.com/Kittenyi/roster/actions/workflows/ci.yml/badge.svg)](https://github.com/Kittenyi/roster/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/Kittenyi/roster?color=6b6257)](./LICENSE)
[![platform](https://img.shields.io/badge/platform-macOS%20arm64-6b6257)](https://github.com/Kittenyi/roster/releases/latest)

一枚停在桌面右下角的「册」字球。点开，才看见今天要做的事；合上，屏幕重新安静下来。

macOS 桌面应用，默认离线使用，无需账号。可选开启任务加密同步，也可以让本机 AI 助手批量添加待办。

> 册，是名册的册。每天该做的几件事，记在一本册子上，做完就划掉。

[看全屏工作时怎么记一条待办](https://royi.one/skills/roster/) · [最新安装包](https://github.com/Kittenyi/roster/releases/latest)

## 下载与安装

### 方式一：Homebrew（推荐，支持一键更新）

```bash
brew install --cask kittenyi/tap/roster
```

后续更新：

```bash
brew upgrade --cask roster
```

### 方式二：直接下载安装包

从 [Releases](https://github.com/Kittenyi/roster/releases/latest) 取 `roster_x.y.z_arm64.dmg`，打开后把「册」拖进 Applications。

本地 ad-hoc 签名、未做 Apple 公证，首次打开会被 Gatekeeper 拦一下：Finder 里右键 → 打开，或执行
`xattr -dr com.apple.quarantine /Applications/册.app`。仅支持 Apple Silicon。

## 在手机上使用册

1. 在 Mac 打开「设置 → 设备与同步」，点「开启加密同步」。首次上传后，请把恢复密钥保存到密码管理器。
2. 点击「添加手机」，用手机相机扫描二维码。二维码五分钟内有效，只能兑换一次，切勿转发。
3. 在浏览器中选择「添加到主屏幕」。如果主屏幕应用没有继承浏览器的配对状态，可在[手机版](https://roversea.one/roster/)粘贴恢复密钥连接。

手机可以新增任务、轻点标题修改、点击圆圈切换完成状态。首次联网加载成功后可离线使用，重连会合并更改。已同步的任务在电脑关机时也可使用。Mac 开着册时约每 15 秒同步一次，手机页面在前台约每 12 秒同步一次。相同任务的同一字段被同时编辑时优先采用修改时间较晚的值。请先备份重要数据。

同步范围包括任务、备注、标签、归档和回收站，大小上限为 2 MiB。桌面偏好保留在本机。客户端使用 Web Crypto 的 AES-GCM 加密，服务端保存密文、访问凭据摘要和版本，能观察请求时间、网络地址和数据大小。密钥和本地任务保留在设备本地存储。仅在可信设备上配对，丢失全部设备和密钥后无法从服务端恢复。断开一台设备不会撤销其他设备的密钥。需要更换密钥时，先确保所有修改已同步，在 Mac 删除云端副本，重新开启并再次配对。此操作保留各设备本地数据。

## 让 AI 助手写入册

在「设置 → 连接 AI 助手」选择 Codex、Claude Code、Gemini CLI 或 Cursor，点击安装后重新打开助手。使用客户端已有的听写功能或直接输入「记到册，核对报价，下午三点开会」。助手需要有运行本地命令的权限。也可选择 MCP，将生成的配置合并到支持本地 stdio 的客户端，调用 `roster_add`。只提供新增操作。任务先在本机排队，打开册后接收。重复提交相同日期、相同顺序的整批任务会去重。

技能写入对应客户端的用户技能目录，辅助程序位于 `~/.local/share/roster/roster`。升级后重新点击安装可更新辅助程序。无需安装 Python 或 Node。口述内容会由所选 Agent 处理，请留意相应服务的数据使用设置。

## 它长什么样

- **悬浮球**：启动即 80×80 的圆球，球里是宋体「册」字，外沿一枚朱砂角标显示未完成数量
  （超过 9 显示 9+，全部做完角标消失）。单击展开成 320×430 的面板，
  面板头部的小圆点再收回球体。展开和收起都以球的右下角为锚点，不会跳到屏幕另一侧。
  球和面板常驻所有桌面，切换 Space 不会把它留在原地。
- **主窗口**：顶部标签导航（今天 / 收集箱 / 全部 / 已完成 / 归档 / 回收站），单栏编辑式排版，
  暖纸底色、宋体标题、朱砂强调色，用发丝线代替卡片和投影。
- **快速记录**：`⌥⇧Space` 从任何应用唤起一条输入框，回车即存，`⇧⏎` 连续记录。

## 怎么用

一句话录入，标记写在自然语言里：

| 写法 | 含义 |
| --- | --- |
| `明天 交设计稿` | 排到明天 |
| `周五 复盘` | 下一个周五 |
| `15:00 打电话` | 今天 15:00 |
| `每天 背单词` | 每日固定（当天勾完保留，次日 00:00 自动回到待完成） |
| `置顶 核心任务` | 直接置顶在列表最上方 |
| `#工作 #设计` | 打两个标签 |
| `!` / `!!` / `!!!` | 优先级 P1 / P2 / P3 |

快捷键（可在设置页改）：

| 组合 | 作用 |
| --- | --- |
| `⌥⇧Space` | 快速记录 |
| `⌥⇧T` | 显示 / 隐藏悬浮球 |
| `⌥⇧O` | 打开主窗口 |
| `⌥⇧L` | 关闭点击穿透 |

其他：双击任务行就地编辑，拖动排序，置顶，归档，软删除进回收站，JSON 备份导出导入。
已完成列表可多选，批量放入回收站；回收站保留时长可选 1 / 3 / 7 / 30 / 60 天，到期自动清空。

## 代码结构

```
src/
  core/            纯函数层，不依赖 Vue
    schema.ts      记录与存档的字段契约
    clock.ts       日期键 / 日序号 / 当天分钟数
    parse.ts       一句话录入的切词解析
    reduce.ts      命令 → 新存档的唯一入口
    select.ts      读取侧的派生列表
    vault.ts       落盘格式、旧数据迁移、自动归档
    clip.ts        剪贴板内容清洗
  store/           Pinia，只做缓存、去抖落盘、投影
  services/        Tauri 边界、剪贴板读写、IndexedDB
  views/           三个窗口的界面
src-tauri/         窗口、快捷键、文件写入
```

设计上的两个约定：

1. **状态只从 `reduce(vault, command)` 走**。视图不直接改记录，新增行为就加一个 command，
   在 reducer 里写清楚它动了哪些字段。reducer 返回新对象，旧引用不变，方便回滚和测试。
2. **不存派生状态**。是否逾期、今天还剩几件，全部在 `select.ts` 里按当前时间算出来，
   存档里没有会过期的字段。

存档格式（`vault.json`）：

```json
{
  "schema": "roster.vault/3",
  "savedAt": "2026-12-11T13:00:00.000Z",
  "tasks": [
    {
      "id": "…",
      "text": "交设计稿",
      "detail": "",
      "bucket": "plan",
      "weight": 2,
      "labels": ["工作"],
      "plan": { "day": "2026-12-12", "minute": 600 },
      "rank": 1765000000000,
      "pinned": false,
      "origin": "main",
      "rev": 3,
      "trail": { "created": "…", "touched": "…", "done": null, "shelved": null, "dropped": null }
    }
  ],
  "lists": [],
  "prefs": {}
}
```

`bucket` 五个取值：`inbox` 收集箱、`plan` 已排期、`done` 已完成、`shelf` 归档、`trash` 回收站。

旧存档不需要手动处理：`liubai.todo/2`（改名前）与更早的 `version: 1` 都在读取时翻译成上面的结构，
并立刻用新标识写回。

## 开发

```bash
pnpm install
npx vite              # 浏览器预览（localhost:1420）
npx tauri dev         # 桌面调试
pnpm test             # 单元测试
pnpm typecheck        # 类型检查
```

提交到 `main` 或开 PR 会触发 CI，跑 `vue-tsc` 与 `vitest`（`.github/workflows/ci.yml`）。

## 构建

```bash
npx vite build
npx tauri build
```

产物：`src-tauri/target/release/bundle/macos/册.app`

本地 ad-hoc 签名，未做 Apple 公证，首次打开需要在 Finder 里右键 → 打开。

## 数据位置

```
~/Library/Application Support/one.royi.roster/
  vault.json      当前存档（原子写入）
  snapshots/      手动备份，保留最近 30 份
```

从旧版本升级时，首次启动会把 `com.local.liubaitodo/vault.json`（或更早的 `com.local.floatingtodo/`）
自动搬到新目录，不需要手动迁移。旧目录会保留，确认无误后可自行删除。

剪贴板条目存在 WebView 的 IndexedDB（`roster-clipboard`），因为图片是 base64，不适合塞进 JSON。

## 图标

纸底朱砂，一套图形两个用途：Dock 用「三条清单」，菜单栏用同构的 22px 模板图（`trayTemplate.png`，
跟随系统深浅色自动反色）。母版在 `src-tauri/icons/icon.png`，改动后用 `npx tauri icon` 重新生成全套。

## 开源协议

本项目基于 [GNU General Public License v3.0](./LICENSE) 协议开源。你可以自由使用、学习与修改代码；
若基于本项目进行二次分发或衍生作品发布，需同样遵循 MIT 协议开放源代码并保留原作者版权声明。

欢迎阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 参与贡献。
