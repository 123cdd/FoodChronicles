# Gitflow 执行细则

## 分支模型

```
main ──●────────────────────────●──────────────●──▶
        \                      /              /
         \  release/0.1.0 ────●              /
          \                                /
develop ───●──●──●──●──●──●──●──●──●──●──●──▶
            \    /    \      /    \  /
      feature/T-101  feature/T-102 ...
```

| 分支 | 来源 | 合并去向 | 命名 |
|---|---|---|---|
| `main` | — | — | `main` |
| `develop` | `main` | — | `develop` |
| feature | `develop` | `develop`（`--no-ff`） | `feature/T-101-backend-core` |
| release | `develop` | `main`（`--no-ff` + tag）与 `develop` | `release/0.1.0` |
| hotfix | `main` | `main` + `develop` | `hotfix/0.1.1` |

## 一个任务的完整生命周期

1. lead 在 `develop` 上提交规格与失败测试；
2. `git worktree add ../worktrees/fc-T-101 -b feature/T-101-<slug> develop`；
3. implementer 在 worktree 内实现、跑 `verify`、提交（不合并）；
4. lead 审 diff、在 `develop` 上 `git merge --no-ff feature/T-101-<slug>`；
5. lead 在 `develop` 上复跑该卡 `verify`，记入实验日志；
6. `git worktree remove`、删除已合并的 feature 分支；
7. 全部任务完成后，`release/0.1.0` → 回归 → 合入 `main` 并打 `v0.1.0` → 合回 `develop`。

## 提交信息

- `feat(scope): …` 新能力
- `fix(scope): …` 修复
- `test(scope): …` 测试
- `docs(scope): …` 文档
- `chore(scope): …` 构建/杂务

scope 用模块名：`targets`、`store`、`ai`、`api`、`ui`、`launcher`。

## 禁止事项

- implementer 不得在自己的 worktree 里切到 `develop` / `main`。
- 任何人不 force push、不改写已推送历史。
- 禁止把 `data/`、`.env`、Key、`node_modules/` 提交进仓库。
