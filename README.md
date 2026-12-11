# 食纪

> 每天记一句，AI 替你记账。本地运行、数据自持的 Windows 饮食记录工具。

「食纪」不是又一个卡路里计算器：它把「记账」这件事压缩成一句自然语言——「中午吃了十个饺子和一碗青菜」，
AI 解析成结构化条目，首页立即更新热量/蛋白质/钠，并对照你的个人目标做达标判定。所有数据保存在本机，
AI Key 只存在本地服务端，换电脑只需导出一份 JSON。

## 为什么这样做

- **零安装、零依赖**：运行时只用 Node.js 标准库，前端是无构建的原生 ES Module。
  没有 Electron、没有供应链依赖，双击启动器即用。
- **数据是自己的**：本地 JSON + 原子写；不注册、不云同步、无遥测；可整份导出/导入。
- **AI 是记账员，不是编译器**：模型只负责把口语变成动作 JSON，数值由本程序校验与求和；
  链接失败、断网时照常看历史。
- **可验证**：每个能力都有一条退出码为 0 的命令作为验收，测试先于实现冻结。

## 快速开始

需要 Windows 10/11 与 Node.js ≥ 20（开发环境为 26）。

```powershell
node launcher.mjs        # 启动服务并打开应用窗口
```

或分开跑：

```powershell
node server/server.js    # 终端会打印 SHIJI_READY <port> 与访问地址
# 浏览器打开 http://127.0.0.1:<port>/
```

首次启动会写入两天示例数据，直接可看。数据目录默认
`%LOCALAPPDATA%\ShiJi\`，可用环境变量 `SHIJI_DATA_DIR` 覆盖。

## 配置 AI

打开右上角「设置」，填三样：

- 接口地址：任意 OpenAI 兼容基址，如 `https://api.openai.com/v1`、`https://api.deepseek.com/v1`；
- 模型名：如 `gpt-4o-mini`、`deepseek-chat`；
- Key：保存后只显示「已保存」，不会回显，也不会写进前端或日志。

不配置也能用：只是不能对话记账（本版不提供手填表单），历史记录、目标计算、导出备份照常。

## 功能

- 一句话记账：食物、数量、餐次、日期从对话解析；一条消息多种食物写进同一条记录。
- 今日概览：热量区间、蛋白质下限、钠上限，三色状态 + 悬停原因。
- 今日记录：按餐次分组、可删除、5 秒内可撤销；支持「计划」条目（预记录明天的饭）。
- 本周视图：7 天柱状图 + 目标区间带。
- 个人目标：Mifflin-St Jeor 估算，减脂/维持/增肌三档，可覆盖蛋白系数。
- 导出/导入：单文件 JSON 备份。

### 目标计算的一处澄清

需求原文同时写了「显示区间 [目标×0.85, 目标×1.15]」与「达标判定用下限 ×0.85」。两者叠加会把达标线
压到目标的 72%，明显偏离语义。本项目取**达标线 = 目标×0.85**（即显示区间下限），并在 UI 上以
「蛋白质 ≥X g」呈现。

## 目录

```
launcher.mjs            启动器（浏览器选择 / 心跳退出）
server/
  server.js             HTTP 入口（CLI 同时写种子）
  lib/                  领域、存储、AI、备份
public/                 无构建前端（index.html + css + js）
docs/spec/              先于代码冻结的规格（架构/领域/API/前端/验收）
docs/experiment-log.md  多智能体实验日志
tests/                  验收契约（node:test + 浏览器冒烟）
```

## 打包分发

两种产物，按目标机器是否装了 Node.js 选择：

```powershell
npm run dist           # 轻量包：dist/ShiJi-<version>-win.zip（需要目标机有 Node.js ≥ 20）
npm run dist:portable  # 便携版：dist/ShiJi-<version>-portable-win-x64.zip（自带运行时，双击即用）
```

- **轻量包**只含 `launcher.mjs`、`server/`、`public/`、`package.json`、`README.md`；解压后 `node launcher.mjs`。
- **便携版**额外内置 `node.exe` 与 `ShiJi.exe`（C# 写的图形入口）：解压后双击 `ShiJi.exe` 即可，
  目标机无需安装 Node.js；窗口关闭时服务与临时浏览器配置一并清理。
- 两个脚本都会在打包后解压产物做自检（`launcher.mjs --dry-run`，便携版还会真跑一次 `ShiJi.exe --dry-run`），
  失败即删包并以非 0 退出。
- 便携包未做代码签名，首次运行 Windows SmartScreen 可能提示「更多信息 → 仍要运行」。
- 解压到任意可写目录再双击；若目录带低完整性标签，0.2.2 起会自动以普通权限重新启动（见 `启动日志.txt`）。

### 0.2.2 · 低完整性目录下「窗口空白」

在带 Low 完整性标签的目录里双击时，Windows 会按镜像标签把进程降为 Low IL；Chromium 的低完整性
渲染进程起不来，结果窗口出现但整页空白，随后又因收不到前端心跳而退出。0.2.2 起：

- 包装器检测到自身运行在 Low IL（且不是 `--dry-run` 这类带参数场景）时，弹窗并写日志说明原因，
  提示把整个文件夹复制到桌面/下载目录（或重新解压）后再双击——普通目录里启动就是普通权限，页面正常渲染。
  实测 `explorer.exe` 转交与 `Shell.Application` 转交都会被系统重新降回 Low，自动提权做不到，所以只做明确告警。
  `SHIJI_QUIET=1` 可关闭弹窗（日志仍写）。
- 「窗口关闭」以浏览器进程退出为准；心跳超时阈值放宽到 5 分钟，只作为渲染进程卡死的兜底，
  窗口最小化/被遮挡时被系统节流的定时器不会再误杀进程。

### 0.2.1 · 双击「没反应」的修复

便携版曾出现双击后毫无反应：若程序文件带有 **低完整性标签**（Low IL，例如在沙箱/受限工作区里就地解压出的副本），
Windows 会按镜像标签把进程降为 Low IL，进程写不了 `%LOCALAPPDATA%` 与 `%TEMP%`，
服务端起不来、包装器又静默退出，用户只看到「没反应」。0.2.1 起：

- 数据目录按 `SHIJI_DATA_DIR` → `%LOCALAPPDATA%\ShiJi` → `程序目录\data` → `%TEMP%\ShiJi-data`
  依次探测，取第一个真正可写的；浏览器临时配置目录同样回退到 `程序目录\data\window`。
- 启动失败不再静默：子进程输出写入程序目录的 `启动日志.txt` 并弹窗说明退出码与原因。
- 想让数据固定在指定位置，设置 `SHIJI_DATA_DIR`（不可写时会明确报错，不会悄悄换目录）。

## 测试

```powershell
node --test tests                 # 单元 + HTTP 全链路
node tests/ui-smoke.mjs           # 用本机 Edge/Chrome 无头渲染冒烟
```

`tests/` 由主控独占编写；实现者不得改动。

## 安全与隐私

- 服务只监听 `127.0.0.1`。
- API Key 只存 `<数据目录>/config.json`，只由服务端读取；HTTP 永远只返回 `has_key`。
- 除你配置的 AI 基址外不发起任何外部请求；无遥测、无统计上报。
- 前端把模型回复当纯文本渲染，不解析 HTML。

## 开发方式

本项目是一场多智能体协作实验的产物：主控写规格与测试、按写范围拆任务、开 worktree，
子智能体在各自分支实现，独立验收后由主控 `--no-ff` 合并。实验设计与度量见
[docs/coordination.md](docs/coordination.md)，逐轮记录见 [docs/experiment-log.md](docs/experiment-log.md)。

分支流：`feature/*` → `develop` → `release/*` → `main`，详见 [docs/gitflow.md](docs/gitflow.md)。
