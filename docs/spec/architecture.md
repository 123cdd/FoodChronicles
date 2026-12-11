# 架构规格

版本：0.1.0（冻结于 2026-12-11，任何改动先改本文档）

## 1. 形态与技术栈

- **单机 Windows 应用**：`node launcher.mjs`（仓库根）启动本地 HTTP 服务，随后用 Edge/Chrome 的
  `--app` 模式打开一个无地址栏窗口；窗口关闭、心跳消失后启动器杀掉服务并退出。
- **零运行时依赖**：只用 Node.js 标准库（`node:http`、`node:fs/promises`、`node:path`、
  `node:crypto`、`node:child_process`、`node:net`、`node:os`、`node:url`）。
- 前端是**无构建步骤**的原生 ES Module + CSS，由本地服务同源托管；不引 CDN、不引框架。
- 数据是本地 JSON 文件，原子写（临时文件 + rename）。
- 测试用 `node:test`（Node ≥ 20），不装任何包。

## 2. 进程与端口

```
launcher.js
  ├─ 选空闲端口（listen 0 → 取端口 → 关闭）
  ├─ spawn node server/server.js（env: PORT, SHIJI_DATA_DIR, SHIJI_PUBLIC_DIR）
  ├─ 等 stdout 出现 "SHIJI_READY <port>"
  ├─ spawn <browser> --app=http://127.0.0.1:<port>/ --user-data-dir=<临时目录>
  └─ 每秒轮询 /api/life：
       前端每 2s POST /api/heartbeat；last_heartbeat 超过 8s 未更新 → 关闭窗口、杀服务、退出
```

- 服务只监听 `127.0.0.1`。
- 端口由系统分配（`PORT=0` 时 server 从实际 address 取端口并打印 `SHIJI_READY <port>`）。
- 关窗口即退出：launcher 退出时 kill 子进程，清理临时 user-data-dir。

## 3. 目录结构

```
launcher.mjs           # 窗口启动器（浏览器选择、心跳、退出清理；--dry-run 可测）
server/
  server.js            # HTTP 入口 + 路由 + 静态托管 + CLI 启动
  lib/
    store.js           # JSON 数据存取（profile / entries / week / 导入导出）
    targets.js         # Mifflin-St Jeor 目标计算
    seed.js            # 首次启动的示例数据
    parser.js          # AI 回复中的动作 JSON 解析
    prompt.js          # system prompt 构造
    ai.js              # OpenAI 兼容 chat/completions 客户端
    chat.js            # 对话编排：prompt → AI → 解析 → 落库
    config.js          # AI 配置存取（Key 只存在服务端）
    backup.js          # 备份格式校验/归一化
public/
  index.html
  css/app.css
  js/{api,format,state,app}.js
  js/components/{overview,records,week,chat,settings}.js
tests/                 # lead 独占，implementer 只读
docs/                  # lead 独占
data/                  # 运行时数据（gitignore）
```

## 4. 模块契约（实现必须与此一致）

> 测试按这些签名编写。测试失败时先读测试与本节，不要猜。

### 4.1 `server/lib/targets.js`

```js
export const ACTIVITIES = [
  { value: 1.2,  label: '久坐' },
  { value: 1.375, label: '轻度' },
  { value: 1.55, label: '中度' },
  { value: 1.725, label: '高强度' },
];
export const GOALS = [
  { value: 'cut',     label: '减脂', delta: -350 },
  { value: 'maintain',label: '维持', delta: 0 },
  { value: 'bulk',    label: '增肌', delta: 250 },
];

export function isProfileComplete(profile): boolean
export function computeTargets(profile): {
  source: 'profile' | 'default',
  profileComplete: boolean,
  bmr: number | null,
  tdee: number | null,
  kcal:   { target: number | null, lower: number, upper: number },
  protein:{ target: number, lower: number, upper: number },
  sodium: { max: number },          // 2000
  labels: { sex: string, goal: string, activity: string },
  formula: string
}
export function round10(n): number
export function round1(n): number
```

- 档案不完整（sex/age/height/weight 任一缺失或 ≤ 0，goal/activity 不合法）→ `source: 'default'`：
  `kcal {target:null, lower:1800, upper:1900}`、`protein {target:70, lower:70, upper:80.5}`、`sodium.max:2000`。
- 档案完整时按 `docs/spec/domain.md` 第 2 节计算。

### 4.2 `server/lib/store.js`

```js
export const MEALS = ['早餐', '午餐', '晚餐', '加餐', '睡前'];
export function createStore({ dataDir, file, now = () => new Date() }): Store
// file 缺省为 path.join(dataDir, 'db.json')

// Store
await store.init()                       => { created: boolean }   // 缺文件时创建空库
await store.getProfile()                 => profile | null
await store.saveProfile(patch)           => profile                 // 合并已知字段
await store.listEntries(date?)           => entry[]                 // 省略 date 取全部；按 date、time、created_at 升序
await store.addEntry(input)              => entry                   // 校验、算 totals、落盘
await store.deleteEntry(id)              => boolean                 // 删到了 true
await store.day(date)                    => { date, entries, groups, totals }
await store.week(endDate)                => [{ date, totals, count }]  // 7 天，升序，最后一天=endDate
await store.exportData()                 => { version:1, exported_at, data:{ profile, entries } }
await store.importData(payload)          => { ok:true, entries:number, profile }
await store.getMeta(key) / setMeta(key, value)
```

- `groups` 固定 5 项、按 `MEALS` 顺序：`{ meal, entries, totals }`；空组 `totals` 为 0。
- `totals` 恒为 `{ kcal, protein, sodium }`，由条目 items 求和后固化为条目字段，**不信任调用方传入的 totals**。
- 校验失败抛 `ValidationError`（见 4.10），消息必须包含这些关键词：
  非法/缺失日期 → `日期`；`items` 为空 → `食物`；item 名称为空 → `名称`；
  数值为负或非有限数 → `非负`；非法餐次 → `餐次`；`time` 非法 → `时间`。
- `addEntry` 支持调用方带合法 `id`（用于撤销删除）；不带则生成 8 位小写十六进制。
- `saveProfile` 里 `weight_kg/height_cm/age` 传 `0` 或 `''` 视为未填，存为 `null`。
- 写入必须原子：同目录 `.tmp` 文件写完 `rename`。
- `importData` 接受 `{version:1, data:{profile,entries}}` 或 `{version:1, profile, entries}`。

### 4.3 `server/lib/seed.js`

```js
export function buildSeedEntries(today = 'YYYY-MM-DD' | Date): entry[]   // 昨天 + 今天
export async function seedIfEmpty(store, { now } = {}): Promise<{ seeded: boolean }>
```

`today` 传字符串（本地日期）时按它生成「昨天」；传 Date 时按本地时区换算。日期计算用本地时间，
不要用 `toISOString().slice(0,10)`（会漂移时区）。

- 首次启动（`store.getMeta('seeded') !== true` 且库为空）时写入 2 天示例数据并把 `seeded` 置 true。
- 示例数据与 `docs/spec/domain.md` 第 6 节一致，必须能被求和校验。

### 4.4 `server/lib/parser.js`

```js
export function parseActions(text): {
  actions: object[],        // {type:'add_entry'|'update_profile'|'delete_entry', ...}，不负责业务校验
  rest: string,             // 去掉动作块后的人话（= stripActionBlocks(text)）
  errors: string[]          // JSON 语法错误
}
export function stripActionBlocks(text): string   // 去掉 json 围栏与整段 JSON 后的人话
```

解析规则见 `domain.md` 第 5 节。

### 4.5 `server/lib/prompt.js`

```js
export function buildSystemPrompt({ profile, targets, date, today = date,
  totals, dayEntries = [], week = [], recentEntries = [] }): string
export function buildMessages({ system, history = [], user }): [
  { role:'system', content }, ...history, { role:'user', content }
]
```

- prompt 必须包含：当前记账日期、当日合计（热量/蛋白/钠）、动作 JSON 协议与示例、
  「只记录用户说过的食物，不编造数量」「解析失败也照常说人话」。
- 不允许出现 `undefined` / `NaN`。

### 4.6 `server/lib/ai.js`

```js
export class AIError extends Error { code; status? }
export async function requestChat({ base_url, api_key, model, messages, fetchImpl = fetch, timeoutMs = 60000 })
  => { content, usage, raw }
```

- URL：`base_url` 去掉尾部 `/`；若已以 `/chat/completions` 结尾则原样，否则拼 `/chat/completions`。
- 请求体：`{ model, messages, temperature: 0.3, max_tokens: 2000, stream: false }`。
- 头：`Authorization: Bearer <key>`、`Content-Type: application/json`。
- 非 2xx / 空 choices / 超时 / 网络错误 → `AIError`，`code` 分别为
  `upstream_status` / `empty_response` / `timeout` / `network` / `bad_config`。

### 4.7 `server/lib/chat.js`

```js
export class ChatError extends Error { code; status }
export function createChatService({ store, config, fetchImpl = fetch, timeoutMs = 60000, now = () => new Date() })
// config 即 4.8 的 Config 对象（服务端内部用 getRaw()）
// chatService.handleMessage({ message, date }) =>
{
  ok: true,
  reply: string,             // 去掉动作块后的人话；为空时补默认一句
  raw: string,               // 模型原始输出（仅内存返回，不落盘）
  recorded: number,          // 实际写入条目数
  profileUpdated: boolean,
  applied: Array<{ type:'add', entry } | { type:'profile', fields:string[] } | { type:'delete', id }>,
  errors: string[],          // 解析/落库问题
  warnings: string[],
  usage: object | null,
  model: string
}
```

- 未配置（base_url/model/key 任一为空）→ 抛 `ChatError('ai_not_configured')`，HTTP 映射 400。
- 空消息（trim 后为空）→ 抛 `ChatError('empty_message')`，HTTP 映射 400。
- 解析失败：**不写库**，`recorded:0`，`errors` 非空，`reply` 照常返回，`warnings` 含「解析失败，未记录」。
- 部分条目非法：只写合法条目，`errors` 记录非法原因，**不整批丢弃、也不假装全记上**。
- `add_entry` 缺 `date` 时用本次请求的 `date`；缺 `time` 用当前 `HH:MM`；缺 `meal` 按时间推断。
- `update_profile`：合并写入 `profile`。
- `delete_entry`：按 `id` 删除；未找到记 `errors`。
- 未知 `type` 记 `warnings`，不写库。
- 上游 `AIError` 一律包装成 `ChatError(err.code, err.status)`，响应 502。

### 4.8 `server/lib/config.js`

```js
export function createConfig({ dataDir }): Config     // file = join(dataDir, 'config.json')
await config.init()                                     // 幂等；update/get 也会按需惰性 init
await config.getPublic()   => { base_url, model, has_key }
await config.getRaw()      => { base_url, model, api_key }   // 只在服务端内部用
await config.update({ base_url?, model?, api_key? }) => public
```

- `base_url` 必须能通过 `new URL()` 解析且协议为 http/https，否则抛 `ValidationError`。

- `api_key` 传 `''` 表示清除；传 `undefined` 表示不改；任何情况下 `getPublic()` 不返回 Key。
- 文件权限失败要报错，不静默。

### 4.9 `server/lib/backup.js`

```js
export function normalizeBackup(payload): { profile, entries }   // 非法时抛 ValidationError
```

### 4.10 错误类型

`store.js` / `backup.js` 导出 `ValidationError extends Error { code = 'validation' }`；
`chat.js` 导出 `ChatError`；`ai.js` 导出 `AIError`。HTTP 层统一映射为
`{ error: code, message }` + 状态码 400（业务校验）/ 502（上游 AI）。

### 4.11 `server/server.js`

```js
export async function createApp({ dataDir, aiFetch, timeoutMs = 60000 } = {})
  => { server, store, config, chat, listen(port = 0): Promise<{ port: number }>, close(): Promise<void> }
```

- 默认 `dataDir = process.env.SHIJI_DATA_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(), 'ShiJi')`；
  目录不存在时创建。`aiFetch` 透传给 chat 服务（测试注入假 fetch）。
- `createApp` 只做 `store.init()` + `config.init()`，**不写种子数据**（测试需要空库）。
- CLI（直接 `node server/server.js`）：`store.init()` → `seedIfEmpty(store)` → `listen(PORT || 0)`，
  在 stdout 打印一行 `SHIJI_READY <port>`（launcher 依赖它），再打印访问地址；收到 SIGINT/SIGTERM 优雅关闭。
- `launcher.mjs`（仓库根）：探测浏览器 → 选端口 → spawn `node server/server.js`（继承
  `SHIJI_DATA_DIR`）→ 等 `SHIJI_READY` → 开 `--app` 窗口 → 心跳超时后退出。
  `--dry-run` 只探测并输出一行 JSON `{ ok, browser, url, port }`，然后退出 0。

## 5. 数据目录

| 文件 | 内容 |
|---|---|
| `<dataDir>/db.json` | `{version:1, meta:{seeded,created_at}, profile, entries}` |
| `<dataDir>/config.json` | `{base_url, model, api_key}` |

- `SHIJI_DATA_DIR` 可覆盖（测试用临时目录）。
- 数据可整目录拷走；`GET /api/export` 产出单文件备份。

## 6. 安全

- Key 只存在 `config.json`，只由服务端读取；HTTP 响应只给 `has_key`。
- 前端不直连 AI；所有请求经 `POST /api/chat`。
- 静态服务做路径穿越防护；JSON body 上限 1 MB（导入 5 MB）。
- 不记录 Key 到 stdout / 日志 / git。

## 7. 代码风格

- ESM、2 空格缩进、单引号、分号；函数命名与契约一致。
- 不做「顺手重构」：只改任务卡 `allowed_paths`。
- 所有用户可见文案用中文。

## 8. 需求文档漂移记录（以实现口径为准）

- `docs/requirements.md` 6.3 旧写法 `{"action":"add","entries":[...]}` 已被 4.5 的
  `{"actions":[{"type":"add_entry",...}]}` 取代；测试与实现都是后者。
- `requirements.md` 6.3 的「需确认」项统一按 4.5 处理：AI 回复解析失败 → 失败提示 + warnings，
  不写库；`delete_entry` **只按 `id` 删除**（缺少 id 记入 errors，不误删；按关键词删除不在 0.1.0 范围）。
