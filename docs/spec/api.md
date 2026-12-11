# HTTP API 规格

基址：`http://127.0.0.1:<port>`。所有请求/响应 `application/json; charset=utf-8`（导出与静态文件除外）。

错误统一为：

```json
{ "error": "validation", "message": "..." }
```

状态码：400 业务/输入错误；404 资源不存在；413 请求体过大；500 内部错误；502 AI 上游失败。

## 1. GET /api/health

```json
{ "ok": true, "app": "食纪", "version": "0.1.0" }
```

## 2. GET /api/state?date=YYYY-MM-DD

`date` 缺省为本地今天；非法日期 400。响应：

```json
{
  "app": "食纪",
  "version": "0.1.0",
  "date": "2026-12-11",
  "today": "2026-12-11",
  "profile": { "sex": "male", "age": 24, "height_cm": 172, "weight_kg": 62, "goal": "cut", "activity": 1.2, "protein_per_kg": 1.5 },
  "targets": { "source": "profile", "profileComplete": true, "bmr": 1580, "tdee": 1896,
                "kcal": {"target": 1546, "lower": 1500, "upper": 1600},
                "protein": {"target": 93, "lower": 79.1, "upper": 107},
                "sodium": {"max": 2000}, "labels": {...}, "formula": "..." },
  "day": {
    "date": "2026-12-11",
    "entries": [ ... ],
    "groups": [ { "meal": "早餐", "entries": [...], "totals": {"kcal":0,"protein":0,"sodium":0} }, ... 5 组 ],
    "totals": { "kcal": 1927, "protein": 105.8, "sodium": 2180 }
  },
  "week": [ { "date": "2026-12-05", "totals": {"kcal":0,"protein":0,"sodium":0}, "count": 0 }, ... 7 天 ],
  "ai": { "configured": true, "base_url": "https://api.example.com/v1", "model": "gpt-4o-mini", "has_key": true }
}
```

## 3. POST /api/entries

请求：

```json
{
  "id": "可选，8 位小写十六进制",
  "date": "2026-12-11",
  "time": "12:30",
  "meal": "午餐",
  "planned": false,
  "note": "",
  "items": [
    { "name": "饺子", "count": 10, "grams": null, "kcal": 700, "protein": 35, "sodium": 1200 }
  ]
}
```

响应 201：`{ "entry": { ...含 id、totals、created_at... } }`。

缺 `date` 用今天；缺 `time` 用当前 `HH:MM`；缺 `meal` 按时间推断：
`<10` 早餐、`<15` 午餐、`<21` 晚餐、否则加餐。非法返回 400。

## 4. DELETE /api/entries/:id

响应：`{ "deleted": { ...entry... } }`；不存在 404 `{ "error": "not_found" }`。

## 5. PUT /api/profile

请求：`{ "profile": { "sex":"male", "age":24, "height_cm":172, "weight_kg":62, "goal":"cut", "activity":1.2, "protein_per_kg":1.5 } }`

响应：`{ "profile": {...}, "targets": {...} }`。字段可只传部分（合并），但类型非法 400；
`weight_kg: 0` / 空串视为「未填」，不报错，回落到默认目标。

## 6. GET /api/config

```json
{ "base_url": "", "model": "", "has_key": false }
```

## 7. PUT /api/config

请求：`{ "base_url": "https://api.example.com/v1", "model": "gpt-4o-mini", "api_key": "sk-..." }`

- `api_key` 省略：保留原 Key；传 `""`：清除；传非空：更新。
- 响应只返回 `{ base_url, model, has_key }`，**永不回显 Key**。

## 8. POST /api/chat

请求：`{ "message": "中午吃了十个饺子和一碗青菜", "date": "2026-12-11" }`

响应 200：

```json
{
  "reply": "已经记到午餐了。饺子十个大约 700 千卡…",
  "recorded": 1,
  "profileUpdated": false,
  "applied": [ { "type": "add", "entry": { "...": "..." } } ],
  "errors": [],
  "warnings": [],
  "usage": { "prompt_tokens": 0, "completion_tokens": 0 },
  "model": "gpt-4o-mini"
}
```

- 未配置 AI → 400 `{ "error": "ai_not_configured", "message": "还没配置 AI。去设置里填接口地址、模型和 Key。" }`。
- 上游失败 → 502 `{ "error": "upstream_status" | "timeout" | "network" | "empty_response", "message": "..." }`。
- 解析失败但模型有回复 → 200，`recorded:0`，`errors` 非空，`warnings` 含「解析失败，未记录」。
- 空消息（trim 后为空）→ 400 `{ "error": "empty_message" }`。

## 9. GET /api/export

响应头 `Content-Disposition: attachment; filename="shiji-backup-YYYY-MM-DD.json"`，body：

```json
{ "version": 1, "exported_at": "2026-12-11T12:00:00.000Z",
  "data": { "profile": {...}, "entries": [...] } }
```

## 10. POST /api/import

请求体为上一节导出对象，或 `{ "version":1, "profile":..., "entries":[...] }`。

响应：`{ "ok": true, "entries": 12, "profile": {...}|null }`。

## 11. POST /api/heartbeat 与 GET /api/life

- `POST /api/heartbeat` → `{ "ok": true }`，刷新服务端 `last_heartbeat`。
- `GET /api/life` → `{ "alive": true, "last_heartbeat": 1733900000000, "age_ms": 1200 }`。

## 12. 静态资源

- `GET /` → `public/index.html`。
- 其余路径映射到 `public/` 下；不存在 404；禁止 `..` 穿越与访问 `public` 外文件。
- 响应头：`Cache-Control: no-store`（本轮不做缓存策略）。
