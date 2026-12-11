# 食纪 · 多智能体协作约定

本仓库是一场「多智能体协调开发 + Gitflow」实验的产物。先读本文件，再读 `docs/spec/`。

## 角色与写权限

| 角色 | 可以写 | 不可以写 |
|---|---|---|
| lead（主控，唯一合并者） | 一切 | — |
| implementer（实现者） | 任务卡 `allowed_paths` 列出的文件 | `tests/`、`docs/`、`AGENTS.md`、`package.json`、`.gitignore`、其他任务的文件 |
| verifier（验收者） | 无（只读） | 任何文件 |

- implementer 在**独立 git worktree + feature 分支**里工作，**不得 merge、不得 push、不得切分支**。
- implementer 完成后在 feature 分支上 `git add <allowed_paths>` + `git commit`，提交信息用 Conventional Commits（`feat: …` / `fix: …` / `test: …`）。
- verifier 只跑命令、读文件、回报退出码与原始输出。

## 三条铁律

1. **verify 不过，不算完成。** 任务卡里的 `verify` 是一条可直接执行的命令，退出码 0 才是通过。
2. **NOOP 不算完成。** verify 之前先看 `git status --porcelain -- <allowed_paths>`；若为空，说明没有任何改动，判 NOOP，不提交、不标完成。
3. **测试是契约，不是草稿。** 测试由 lead 编写。implementer 不得修改 `tests/`；认为测试有错就停下来上报，不许绕开或改断言。

## Gitflow

- `main`：只接收 `release/*` 与 `hotfix/*` 的合并，每次合并打 tag。
- `develop`：集成分支。feature 分支从它切出，合并回它。
- `feature/<task-id>-<slug>`：一项任务一条分支，一个 worktree。
- `release/<version>`：发布前从 develop 切出，只修发布问题，分别合回 main 与 develop。
- `hotfix/<version>`：线上问题从 main 切出，合回 main 与 develop。
- 功能分支一律 `git merge --no-ff` 合并，保留任务边界。

## 协作文档

- `docs/spec/`：架构、领域、API、前端、验收，先于代码冻结。
- `docs/experiment-log.md`：lead 追加的实验日志（时间 / 任务 / 结果 / 教训）。
- `docs/coordination.md`：角色分工、任务板、度量口径。
- 三者之外不靠对话记忆传状态；新实例只读这里和任务板。

## 技术红线

- 运行时只用 Node.js 标准库，**不新增 npm 依赖**（测试也用 `node:test`）。
- 不把 AI Key 写入源码、前端代码、日志或 git。
- 除用户配置的 AI 接口外，不请求任何外部服务；无遥测。
- 数据只存本地 JSON；不做账号、云同步。
- 面向 Windows 10/11，中文路径必须可用。
