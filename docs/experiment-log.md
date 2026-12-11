# 实验日志

记录每一轮的：时间 / 任务 / 结果 / 教训。由 lead 追加，不覆盖历史。

---

## 第 0 轮 · 立项与规格冻结（2026-12-11）

**范围**：读需求、选栈、冻结 `docs/spec/`、建仓库与 Gitflow 骨架。

**决策**

1. 形态选「Node 本地服务 + 浏览器 `--app` 窗口 + 心跳退出」，而不是 Electron / PyInstaller：
   零依赖、体积小、中文路径风险低，符合需求里「不要外部服务」的红线。
2. 前端无构建（原生 ES Module + CSS），只为了方便子智能体在互不重叠的文件里并行。
3. 目标计算的歧义（0.85 重复乘）按语义取「达标线 = 目标 × 0.85」，写进 README。

**产出**

- `docs/spec/{architecture,domain,api,frontend,acceptance}.md` 冻结；`docs/coordination.md` 定角色与度量。
- `tests/` 在实现之前写完：`core` / `ai` / `api` / `launcher` + 浏览器冒烟，
  作为五张实现卡的可执行契约。
- `main` 初始提交（规格 + 测试 + 骨架），`develop` 由它切出。

**教训（先记，待验证）**

- 规格里同一个概念在不同文件里必须同名同签名。本轮冻结时就发现并修掉了
  `createApp` 返回值、`exportData` 形状、动作协议字段名三处规格漂移——如果不先统一，
  五个实现者会各自按自己读到的那一份写，合并时才炸。

## 第 1 轮 · 并行实现（2026-12-11 11:48–13:31）

**任务板**：6 张实现卡 + 1 张验收卡，按 `blocked_by` 分三批：core/launcher 与前端壳并行；ai 等 core；
api 等 core+ai；live 等壳；验收等全部。

**结果**

| 任务 | 实现者 | 过程 | 分支提交 |
|---|---|---|---|
| T-101 目标/存储/种子 | implementer-core | 首轮 verify 13 项挂 1 项，判定为**我的测试断言笔误**（`statusOf('protein', 80)` 应为 70），改测试后实现零改动通过 | db764ae |
| T-106 启动器 | implementer-launcher | 发现 worktree 缺失，按卡自建后开工；dry-run、--help、心跳退出全绿 | 364f42c |
| T-104 前端壳 | implementer-shell | 10/10；额外用 stub API 在浏览器里点了删除/撤销/设置/导入 | 1cac95b |
| T-102 AI 协议 | implementer-ai | 18/18；主动上报 requirements 6.3 与冻结协议字段不一致 | 0bba71c |
| T-105 本周图/对话 | implementer-live | 6/6；按 app.js 既有调用方式对接（`bindChat` 兼容 send/actions 两种入参） | 9fec2e0 |
| T-103 HTTP API | implementer-api | 11/11 + 真起 CLI 验证 `SHIJI_READY`、静态页、`/api/life` | 164145e |

**lead 合并与集成修复**（feature 一律 `--no-ff`，每卡合并后复跑该卡 verify）

1. `tests/core.test.js:76` 断言笔误修正（80→70），实现未改一行。
2. 对话条数：`app.js` 原先把 `recorded` 压成布尔，改为透传数字，UI 显示「已记录 N 条」。
3. 刷新清空本地对话：`state.js` 的 `load()` 用服务端 state 整体覆盖，把本地 `chat.messages` 冲掉；
   改为保留本地消息与 pending。
4. 浏览器冒烟失败根因：`ui-smoke.mjs` 用 `spawnSync` 起无头浏览器，阻塞了**同进程**的 HTTP 服务，
   页面拿不到 `/api/state`；改异步 `spawn` 后通过（60 个测试 + 15452 字节 DOM）。
5. 服务端默认数据目录从 `%APPDATA%\shiji` 对齐到文档与 launcher 的 `%LOCALAPPDATA%\ShiJi`。

**独立验收（verifier，只读）**

- `node --test tests` → exit 0，60/60。
- `node tests/ui-smoke.mjs` → exit 0，Edge 渲染 15452 字节，关键区块齐全。
- `node launcher.mjs --dry-run` → exit 0，单行合法 JSON。
- 红线：无 `require(`、无 npm 依赖、仅 AI base_url 出站、Key 不硬编码/不回显、中文数据目录往返通过。
- 发现 2 处文档问题（`delete_entry` keyword 声明与实现不符；acceptance 缺 A 组），均已在发布前修正。

**教训**

- **让实现者读测试再开工是对的**：两个真问题（测试笔误、需求文档协议漂移）都是子智能体在
  「测试-规格-文档」三方对照时发现的，lead 自己未必会去查。
- **并行前要提供「对接契约」**：app.js 与 week/chat 属于不同实现者，若不在任务卡里写清
  `renderX/bindX` 的调用方式，合并后必然要返工；本轮的写法（先写壳、live 按壳的调用方式实现、
  bind 兼容两种入参）把这一处成本压到了 0。
- **测试基础设施也是代码**：`spawnSync` 阻塞同进程服务这种坑，单看断言根本发现不了，只能靠真实冒烟。

## 第 2 轮 · 发布与收尾（2026-12-11）

- `release/0.1.0` 从 `develop` 切出 → 只跑发布检查，不夹带功能 → `--no-ff` 合入 `main`，打 `v0.1.0`；
  再合回 `develop`，推远端。
- 全量证据：60 个 `node:test` 用例、1 条浏览器冒烟、1 条启动器 dry-run，全部 exit 0。
- 发布后补做**真窗口生命周期实测**（临时数据目录、专属 `--user-data-dir`）：服务就绪 → 窗口打开 →
  收到前端心跳 → 关闭窗口进程 → launcher 清理并 `exit 0`，残留 msedge 进程 0。A1 不再是纸面结论。

## 第 3 轮 · 打包与 0.1.1（2026-12-11）

- 补 `scripts/package.ps1`：按 `package.json` 版本产出 `dist/ShiJi-<version>-win.zip`，只含
  `launcher.mjs`、`server/`、`public/`、`package.json`、`README.md`；打包后自动解压到临时目录跑
  `launcher.mjs --dry-run` 自检，失败即删包并以非 0 退出。
- `npm run dist` 暴露同一入口；`dist/` 已在 `.gitignore`。
- 0.1.1 走完整 Gitflow：`release/0.1.1` → `main` 打 `v0.1.1` → 合回 `develop`，三个 ref 推送远端。
- 经验：Windows PowerShell 5.1 会把无 BOM 的 UTF-8 脚本按 ANSI 解析，中文输出直接变成
  「字符串缺少终止符」；脚本正文与消息一律用 ASCII，中文只留在文档里。

## 第 4 轮 · 便携版（0.2.0，2026-12-11）

- 目标：让没装 Node.js 的 Windows 机器也能双击运行。没有引入 npm 依赖，也没有上 Electron：
  - `scripts/launcher.cs`：50 行 C# 图形入口，定位同目录 `node.exe` + `launcher.mjs` 后静默启动，
    退出码透传，找不到文件时用 MessageBox 说明；
  - `scripts/build-portable.ps1`：用 Windows 自带的 .NET Framework `csc.exe` 编译入口（`/codepage:65001`），
    复制当前 `node.exe`，打 `dist/ShiJi-<version>-portable-win-x64.zip`（36.9 MB）；
    自检会解压并分别跑 `node.exe launcher.mjs --dry-run` 与 `ShiJi.exe --dry-run`。
- 真机 E2E（便携包解压到独立目录 + 独立数据目录）：双击 `ShiJi.exe` → 窗口开在 56006 →
  `/api/state` 200、种子 4 条 → 只杀该窗口的 Edge 进程 → 包装器 `exit 0`、残留进程 0。
- 取舍：单文件 exe 需要 Node SEA + 资源注入 + 模块打包，会把「零依赖、无构建」的架构推翻；
  便携包用「自带 node.exe + 20 行 C# 外观」换同样的双击体验，构建链仍只有系统自带工具。
- 又踩一次编码坑：临时 PowerShell 脚本里写死中文路径，5.1 按 ANSI 读成乱码导致找不到 zip；
  改为由调用方通过环境变量传入路径。0.1.1 的教训同样适用于测试脚本。

## 第 5 轮 · hotfix 0.2.1：双击没反应（2026-12-11）

- 症状：用户双击 `dist/食纪-0.2.0-便携版/ShiJi.exe`，无窗口、无进程、无事件日志、无 Defender 记录。
- 定位链（每一步都留证，不靠猜）：
  1. 同目录复制到 `%TEMP%\shiji-ascii-test` 与 `%TEMP%\食纪测试` 都能正常开窗 → 排除中文路径；
  2. 目录内跑探测程序：`whoami /all` 显示 **`Mandatory Label\Low Mandatory Level`**，而 Desktop 新建目录为 Medium；
  3. 探测程序写 `%TEMP%` 抛 `UnauthorizedAccessException`，写自身目录成功 → Low IL 进程被强制策略挡住写 Medium 对象；
  4. 结论：DSH 工作区目录树带 Low 完整性标签，子文件继承；从该树启动的 exe 按镜像标签以 Low IL 运行，
     写不了 `%LOCALAPPDATA%`/`%TEMP%`，服务端起不来、包装器静默退出。
- 修复（0.2.1，hotfix 分支从 main 切出）：
  - `launcher.mjs`：数据目录改为可写性探测 + 四级回退（显式 env → LOCALAPPDATA → 程序目录\data → TEMP\ShiJi-data）；
    浏览器临时目录同理回退到 `程序目录\data\window`；显式 `SHIJI_DATA_DIR` 不可写时明确报错。
  - `scripts/launcher.cs`：重定向子进程 stdout/stderr，非零退出时写 `启动日志.txt` 并弹 MessageBox（`SHIJI_QUIET=1` 可抑制），
    不再静默返回。
- 验证矩阵（同一份 0.2.1 包）：
  - Low IL 目录（工作区里解压）：进程 Low、窗口开、`/api/state` 200、数据落 `程序目录\data\db.json`、关闭窗口后 node 归零、临时配置清理；
  - Medium 目录（Desktop 解压）：照常使用 `%LOCALAPPDATA%\ShiJi`，不产生旁路 data 目录；
  - 故障注入（`SHIJI_DATA_DIR=C:\Windows\System32`）：退出码 1、日志如实记录「数据目录不可用」。
- 教训：**「静默失败」是多智能体/自动化环境里最贵的 bug**。子进程退出码与 stderr 必须被上层捕获并可见；
  另外把「从工作区直接运行产物」当成不可靠前提，产品要么自愈（可写回退），要么报错到用户看得见的地方。

## 第 6 轮 · 2026-12-11 · Low IL 白屏修复（hotfix 0.2.2）

- 现象：同一条"双击无反应"反馈修好后仍有子问题——在带低完整性标签的目录里双击，窗口出现但整页空白、随后退出。
- 取证：低 IL 运行 16 秒轮询 /api/life，服务器活着但 hb_age 始终为空 → 页面 JS 根本没执行（Chromium 低 IL 渲染进程起不来）。
  另用 cmd start 可见启动后 2 秒轮询，心跳年龄 565→1558→4325→7079ms 后被 8 秒阈值误杀：窗口最小化时 Chromium 会节流定时器。
- 修复：包装器检测 Low IL 且无参数时弹窗+写日志，明确指引「把文件夹复制到桌面/下载目录再双击」；心跳阈值 8s→300s，窗口关闭改以浏览器进程退出为准。
- 未能自动提权：explorer.exe <exe> 实际不启动程序、Shell.Application.ShellExecute 调用成功但无进程——低完整性镜像标签会被系统在所有启动路径上强制生效。
- 教训：生命周期判据要选"不会被系统优化掉"的信号；8 秒心跳在桌面应用里必然被节流误伤。
