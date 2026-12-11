# 前端规格

无构建步骤：`index.html` 引 `css/app.css`，`js/app.js` 作为入口 ES Module。所有文案中文。

## 1. 页面结构

```html
<body>
  <header class="topbar">
    <div class="brand">食纪</div>
    <div class="datebar">
      <button id="prev-day" aria-label="前一天">←</button>
      <span id="date-label"></span>
      <button id="next-day" aria-label="后一天">→</button>
      <button id="today-btn">今天</button>
    </div>
    <button id="settings-btn">设置</button>
  </header>
  <main class="layout">
    <div class="left">
      <section class="card" data-testid="overview" id="overview"></section>
      <section class="card" data-testid="week" id="week"></section>
      <section class="card" data-testid="records" id="records"></section>
    </div>
    <aside class="chat-pane" data-testid="chat" id="chat"></aside>
  </main>
  <div id="settings-drawer"></div>
  <div id="toast" role="status"></div>
</body>
```

- 宽 ≥1080：两栏，左 2/3、右 1/3；对话区 `position: sticky; top: ...; height: calc(100vh - ...)`。
- <1080：单列，对话区在记录列表下方，高度 60vh。
- 设置是右侧抽屉（`<aside>` 或 fixed 面板），默认隐藏，不抢焦点、不是 modal。

## 2. 视觉 tokens（必须用这些值）

| Token | 值 |
|---|---|
| `--ink` 主色 | `#1F3864` |
| `--blue` 辅色 | `#2E5A88` |
| `--ok` | `#2E7D5B` |
| `--warn` | `#A9761C` |
| `--bad` | `#B42318` |
| `--bg` | `#F4F6F9` |
| 卡片 | 白底、`border-radius:14px`、极轻阴影 |

- 字体：`"Microsoft YaHei","Source Han Sans SC",system-ui,sans-serif`；数字 `font-variant-numeric: tabular-nums`。
- 数字右对齐，单位小一号灰字；所有状态色同时配文字，不只靠颜色。

## 3. 今日概览

- 标题「今日概览」；三行：热量 / 蛋白质 / 钠。
- 每行：名称 + 进度条 + 当前值 / 目标（热量 `1927 / 1800–1900 kcal`；蛋白质 `105.8 / ≥70 g`；钠 `2180 / ≤2000 mg`）。
- 进度条填充宽度：热量按 `current/upper`（>100% 截断为 100% 并加 `.over` 标记）；
  蛋白质按 `current/lower`；钠按 `current/max`。状态类名 `is-ok / is-warn / is-bad`。
- 悬停显示中文说明（用 `title` + 自定义 `data-tip` 均可），文案见 `domain.md` 第 3 节。
- 未填档案时在概览底部显示提示「去设置里填一下身高体重，目标会更准」。
- 当天无记录显示 0，不隐藏。

## 4. 今日记录

- 标题「今日记录」+ 右侧当日合计（热量/蛋白/钠）。
- 按餐次分组：早餐→午餐→晚餐→加餐→睡前；每组标题行显示餐次与组合计；空组不渲染。
- 每条：时间、名称摘要（`items` 用「、」连接；`planned` 的条目加灰色「计划」标签并用虚线边框）、
  合计（kcal/蛋白/钠）、右侧删除按钮（`aria-label="删除 早餐 07:30 的记录"`）。
- 删除：立即调用 API，成功后 toast「已删除，5 秒内可撤销」+「撤销」按钮；撤销用原 entry 重新创建。
- 空态：`今天还没记。跟右边的助手说一句「中午吃了十个饺子」就行。`

## 5. 本周视图

- 标题「本周视图」+ 副标题显示目标区间 `目标 1800–1900 kcal`。
- SVG 柱状图：7 根柱，x 轴日期（`MM-DD`，今天标「今天」），y 轴 0 到 `max(2500, maxKcal+200)`。
- 目标区间用浅色横带 `rgba(46,90,136,0.12)` 标出；柱色按当天热量状态（low 红 / ok 蓝 / high 琥珀）；
  无记录柱高 0 但保留基线。
- 鼠标悬停柱或日期显示当天热量/蛋白/钠三行 tooltip（title 属性最低要求）。
- 没有记录也画 7 根 0 柱。

## 6. AI 对话

- 标题「AI 对话」，右上角小字 `记账日期：2026-12-11`（跟随顶部日期）。
- 消息列表：用户右对齐深色气泡；助手左对齐白底气泡；系统/错误行灰色小字。
- 输入框 `textarea`，占位「说一句，比如：中午吃了十个饺子一碗青菜」；
  Enter 发送，Shift+Enter 换行；空内容或纯标点不发请求；发送中禁用并显示「正在输入…」。
- 发送后把助手回复渲染为纯文本（保留换行，不解析 HTML，防 XSS）。
- 助手消息下方灰色标签显示实际执行结果：
  - 有记录：`已记录 N 条`
  - 更新档案：`已更新档案`
  - 解析失败：`未记录（解析失败）`
  - 上游/配置错误：`请求失败：...`
- AI 说「已记录」但 `recorded:0` 时，标签必须是「未记录」，不能显示已记录。
- 未配置 AI：显示「还没配置 AI。去设置里填接口地址、模型和 Key。」和「去设置」按钮。
- 发送成功且 `recorded>0` 或 `profileUpdated`：刷新 state（当日/本周/目标）。

## 7. 设置抽屉

- 标题「设置」+ 关闭按钮（`aria-label="关闭设置"`）。
- 档案表单：性别（男/女）、年龄、身高 cm、体重 kg、目标（减脂/维持/增肌）、
  活动量（久坐/轻度/中度/高强度，值 1.2/1.375/1.55/1.725）、蛋白质系数（默认 1.5）。
- 保存按钮「保存档案」→ `PUT /api/profile`，成功后刷新首页并在抽屉里显示
  `目标 1800–1900 kcal · 由 … 估算，实际以身体反馈为准`。
- AI 配置：接口地址、模型、Key（password，占位「已保存则不填」）；保存按钮「保存 AI 配置」。
  保存后只显示 `has_key` 状态「Key 已保存」/「未设置 Key」，不回显 Key。
- 数据区：「导出备份」链接 `GET /api/export`；「导入备份」文件选择 → 读 JSON → `POST /api/import`；
  成功后刷新。提示「数据保存在本机，可整份备份拷走」。
- 抽屉打开时点击遮罩关闭；Esc 关闭。

## 8. 前端模块契约

```
js/api.js       export const api = { getState, addEntry, deleteEntry, saveProfile,
                                    getConfig, saveConfig, chat, exportUrl,
                                    importBackup, heartbeat }
js/format.js    export function fmtKcal(n), fmt1(n), statusOf(metric, current, targets),
                tipText(metric, current, targets), statusClass(status), mealOrder
js/state.js     export function createStateStore(); store.get(); store.set(patch);
                store.load(date); store.subscribe(fn)
js/components/overview.js  export function renderOverview(state): string
js/components/records.js   export function renderRecords(state): string;
                           export function bindRecords(root, actions)
js/components/week.js      export function renderWeek(state): string
js/components/chat.js      export function renderChat(state): string;
                           export function bindChat(root, { state, actions })
js/components/settings.js  export function renderSettings(state): string;
                           export function bindSettings(root, actions)
js/app.js       bootstrap；动态 import week/chat，缺失时显示占位（便于并行开发）
```

前端 state 形状（组件入参，测试夹具同此）：

```js
{
  date, today,
  profile, targets,
  day: { date, entries, groups, totals },
  week,
  ai: { configured, has_key, base_url, model },
  config: { base_url, model, has_key },
  status: 'idle' | 'loading' | 'error',
  error: string | null,
  chat: { messages: [{ role:'user'|'assistant'|'system', text, meta? }], pending: boolean },
  toast: { message, action? } | null
}
```

- `format.fmtKcal(n)` 返回整数字符串（`1927`）；`format.fmt1(n)` 恒为一位小数（`44` → `44.0`）。
- 本周柱状图每根柱子必须带 `data-date="YYYY-MM-DD"`（测试与 E2E 依赖）。
- 渲染函数只返回 HTML 字符串，**不得在模块顶层触碰 `document`/`window`**，否则 Node 测试无法导入。
- `app.js` 每次 state 变化后重渲染各区块；不要在渲染里直接绑定事件，绑定统一走 `bind*`。
- 所有动态文本用 `textContent` / 转义，禁止把 AI 回复或用户输入直接 `innerHTML`。
- 前端每 2s `POST /api/heartbeat`；`document.visibilityState === 'hidden'` 时继续（窗口关闭即停）。
- 日期切换：改 `state.date` 后 `GET /api/state?date=`，刷新全部区块与对话区「记账日期」。

## 9. 可访问性与细节

- 交互元素用 `<button>`；图标按钮有 `aria-label`；抽屉 Esc 关闭。
- 焦点样式可见（`outline` 不被移除）。
- 数字列右对齐；空态有文案；不弹 `alert/confirm`。
