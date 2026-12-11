# 多智能体协作设计

## 1. 实验假设

1. 写入范围完全不相交时，两个子智能体可以并行，合并成本接近 0；
2. 有依赖的任务必须串行，用任务板 `blocked_by` 表达，而不是让 agent 自行猜测；
3. 验收必须是可执行命令，且 NOOP（没有改动）不得算完成；
4. 独立 verifier 只读验收，比实现者自证更可靠；
5. Gitflow 的 feature 分支 + worktree 能给每个 agent 一个隔离的「工作台」，同时保留可审计的提交边界。

## 2. 角色

| 角色 | 实例 | 写权限 | 产出 |
|---|---|---|---|
| lead（root） | 1 | 全部 | 规格、测试、种子、合并、启动器、发布、实验日志 |
| implementer-be-core | 子智能体 | `server/lib/{store,targets,seed}.js` | 领域与存储 |
| implementer-be-ai | 子智能体 | `server/lib/{parser,prompt,ai,chat,config}.js` | AI 协议、对话编排、AI 配置 |
| implementer-be-api | 子智能体 | `server/{server.js}`, `server/lib/backup.js` | HTTP API |
| implementer-fe-shell | 子智能体 | `public/{index.html,css/**}`, `public/js/{api,format,state,app}.js`, `public/js/components/{overview,records,settings}.js` | 壳、今日页、设置 |
| implementer-fe-live | 子智能体 | `public/js/components/{week,chat}.js` | 本周图、对话 |
| implementer-launcher | 子智能体 | `launcher.mjs` | 启动器与心跳退出 |
| verifier | 子智能体 | 无 | 全量验收报告（命令 + 退出码 + 原始输出） |

## 3. 任务板

使用 Agent Teams 的共享任务板。每张卡包含：

- `subject`：`T-101 后端核心（目标/存储/种子）`
- `description`：验收标准、`allowed_paths`、`verify` 命令、依赖、worktree 路径
- `write_scopes`：与 `allowed_paths` 相同的仓库相对路径
- `blocked_by`：前置任务 id

主控创建卡 → 子智能体认领（或主控指派）→ 完成后主控验收并合并。任务卡状态与 Git 提交是唯一事实来源。

> 注：本实验同时保留 `runs/` 式证据思路，但用 git 提交 + 测试输出 + 任务板代替。所有 verify 输出写入
> `docs/experiment-log.md`。

## 4. 并发策略

- **并行**：写范围不相交且无数据依赖的任务（T-101 与 T-102）。
- **串行**：API 依赖 core/ai（T-103）；前端对话依赖壳（T-105）；启动器依赖 API（T-106）。
- **合并点**：每个 feature 合并后立即在 `develop` 复跑该卡 verify，再放开下游卡。

## 5. 度量口径

| 指标 | 定义 |
|---|---|
| 一次通过率 | 首次 verify exit 0 的任务 / 总任务 |
| 返工轮数 | 每张卡从首次提交到合并前，verify 失败次数 |
| 合并冲突 | 合并时产生的冲突文件数 |
| 墙钟时间 | 卡片创建到合并的时间 |
| 越界次数 | implementer 改动 `allowed_paths` 之外文件的次数 |
| NOOP 拦截 | 因无改动被拦下的卡数 |

低于经验阈值（一次通过率 <60%、平均返工 >1.5）时，在实验日志里记「任务卡写得不够细」或「依赖没表达清楚」。

## 5.1 本轮实测（2026-12-11，0.1.0）

| 任务 | 实现者 | 首轮 verify | 返工 | 合并 |
|---|---|---|---|---|
| T-101 core | implementer-core | ✗（lead 测试断言笔误：protein 80→70） | 1 轮（只改测试，实现未动） | 98a8331 |
| T-102 ai | implementer-ai | ✓ | 0 | d7df2f6 |
| T-103 api | implementer-api | ✓ | 0 | 3ea52f2 |
| T-104 fe-shell | implementer-shell | ✓ | 0 | f2898c8 |
| T-105 fe-live | implementer-live | ✓ | 0 | 7b2fe45 |
| T-106 launcher | implementer-launcher | ✓ | 0 | a22ca92 |
| T-107 验收 | verifier | ✓（60/60、冒烟通过、红线通过） | 0 | 报告见实验日志 |

- 一次通过率：5/6 ≈ 83%（唯一失败源于 lead 测试笔误，非实现缺陷）。
- 合并冲突：0；越界改动：0；NOOP 拦截：0。
- 墙钟：首个子智能体 11:48 派发 → 全部功能合并 13:30，约 1 h 42 min（含一次 1.5 h 的机器空闲）。
- 合并后由 lead 修的集成缺陷：对话条数透传、刷新清空本地对话、ui-smoke 的 `spawnSync` 阻塞同进程服务、
  服务端默认数据目录与文档不一致。

## 6. 失败处理

- verify 失败 ≤2 次：lead 把原始输出追加到 worktree 的 `.agent-feedback.md`（不提交），让同一实现者修。
- 第 3 次失败：lead 接手或换实现者，并在日志里记录该任务不适合该角色。
- implementer 越界：lead 丢弃该分支，重新起卡，并收紧 `allowed_paths`。
- 合并冲突：lead 解决，并把冲突原因记入日志（通常说明写范围划分错了）。
