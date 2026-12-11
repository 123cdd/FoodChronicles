# 验收矩阵

对照《食纪-需求文档》第九章，逐条给出验证方式。标记：

- **AUTO**：`node --test` / `node tests/ui-smoke.mjs` 覆盖
- **E2E**：用真实服务 + Edge 无头/有头驱动程序化验证
- **MANUAL**：交付前人工点一遍（记录在实验日志）

| # | 验收项 | 方式 | 覆盖点 |
|---|---|---|---|
| B1 | 双击快捷方式 3 秒内出界面 | MANUAL/E2E | launcher 启动到窗口可见；`SHIJI_READY` 计时 |
| B2 | 关窗口后无残留进程、端口释放 | E2E | 关浏览器 → 心跳 8s 超时 → launcher 退出；`netstat` 检查端口 |
| B3 | 断网能打开、能看历史，仅 AI 不可用 | E2E | 无网络仍能 `GET /api/state`；AI 调用报错但页面正常 |
| R1 | 「中午吃了十个饺子和一碗青菜」写进当天午餐 | AUTO | chat 测试用 mock AI 返回 add 动作；写入 date/meal/items |
| R2 | 写入后首页三指标即时更新 | AUTO/E2E | `GET /api/state` totals 变化；UI 重渲染 |
| R3 | 「今天还差多少蛋白」数字与首页一致，不编造 | AUTO | prompt 注入当日 totals；mock 回复仅文字时 recorded=0 |
| R4 | AI 说已记录但解析失败 → 显示「未记录」 | AUTO | parser/chat：坏 JSON → recorded 0、errors、未写库 |
| R5 | 删除记录后合计回落 | AUTO | DELETE 后 day.totals 更新 |
| G1 | 填档案保存后目标按公式重算 | AUTO | targets 单测 + PUT /api/profile |
| G2 | 不填档案用 1800–1900 / 70g / 2000mg | AUTO | computeTargets(null) |
| G3 | 体重 0/空不报错 | AUTO | saveProfile 接受并回落默认 |
| D1 | 关软件重开数据不丢 | AUTO | store 重新 init 读回 |
| D2 | 导出备份可导入新电脑 | AUTO | export → 新 store import → 数据一致 |
| E1 | 切到昨天能看记录、不能误写今天 | AUTO | `GET /api/state?date=昨天`；chat date 缺省用昨天 |
| E2 | 一条消息三样食物拆三条 items | AUTO | mock AI 返回 3 items；解析落库 |
| E3 | 输入为空/纯标点不发请求 | AUTO | chat 400 empty_message；前端禁用发送 |
| X1 | 动作协议：只认 ```json 或整段 JSON | AUTO | parser 单测（非 json 围栏忽略） |
| X2 | 多个 JSON 块逐个处理 | AUTO | parser/chat 单测 |
| X3 | 嵌套对象不被首个 `}` 截断 | AUTO | parser 平衡括号单测 |
| X4 | max_tokens ≥2000、temperature 0.2–0.5 | AUTO | ai 单测断言请求体 |
| X5 | Key 不落前端/日志 | AUTO | GET /api/config 无 key；页面无 key 字符串 |
| X6 | 全本地、无遥测、无外部请求 | MANUAL | 抓包/审代码；只连 base_url |
| U1 | 概览三色与悬停文案 | E2E | DOM 断言 + 截图 |
| U2 | 本周柱状图 7 柱 + 区间带 + tooltip | E2E | DOM/SVG 断言 + 截图 |
| U3 | 日期条、今天按钮、切日重载 | E2E | 点击 → URL/state 更新 |
| U4 | 设置抽屉、保存刷新 | E2E | 填表保存 → 目标变化 |
| U5 | 空态文案 | E2E | 清库后页面文案 |

## A 组：端到端验收清单（发布前逐条勾）

| # | 验收项 | 方式 |
|---|---|---|
| A1 | 启动链：`node launcher.mjs` 探测浏览器 → 起服务 → `SHIJI_READY` → `--app` 开窗；关窗/心跳消失后退出 0 且无残留 | E2E/MANUAL |
| A2 | 今日概览：热量区间、蛋白质下限、钠上限的数字与三色状态 | AUTO + E2E |
| A3 | 添加一条记录即时更新；删除后合计回落；5 秒内可撤销 | AUTO + E2E |
| A4 | AI 对话：成功写库；坏 JSON 显示「未记录」且库不变；未配置给「去设置」 | AUTO + E2E |
| A5 | 本周视图 7 根柱 + 目标区间带 + tooltip；无记录也有 7 根 0 柱 | AUTO + E2E |
| A6 | 设置抽屉保存档案/接口；Key 不回显（输入框 password、响应无 api_key） | AUTO + E2E |
| A7 | 导出备份 JSON 可导入到新数据目录，数据一致 | AUTO |
| A8 | 边界：0 条记录、非法日期、超大 body、缺 AI 配置 | AUTO |

## 自动化命令

```powershell
node --test tests/core.test.js       # 目标/存储/种子
node --test tests/ai.test.js         # 解析/prompt/AI/chat
node --test tests/api.test.js        # HTTP 全链路
node tests/ui-smoke.mjs              # Edge 无头渲染冒烟
node --test tests/launcher.test.js   # launcher --dry-run
node --test tests                 # 全量
```

UI 深度验收用 chrome-devtools MCP 驱动 Edge/Chrome，截图存 `docs/evidence/`（可选）。
