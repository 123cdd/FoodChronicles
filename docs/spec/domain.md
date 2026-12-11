# 领域规格

## 1. 数据模型

```json
{
  "version": 1,
  "meta": { "seeded": true, "created_at": "2026-12-11T11:00:00.000Z" },
  "profile": {
    "sex": "male",
    "age": 24,
    "height_cm": 172,
    "weight_kg": 62,
    "goal": "cut",
    "activity": 1.2,
    "protein_per_kg": 1.5
  },
  "entries": [
    {
      "id": "d4d6f9e2",
      "date": "2026-12-11",
      "time": "07:30",
      "meal": "早餐",
      "planned": false,
      "note": "",
      "items": [
        { "name": "全麦面包", "grams": 100, "count": null, "kcal": 245, "protein": 9, "sodium": 350 }
      ],
      "totals": { "kcal": 245, "protein": 9, "sodium": 350 },
      "created_at": "2026-12-11T07:30:00.000Z"
    }
  ]
}
```

规则：

- `date`：`YYYY-MM-DD`（本地时区）；`time`：`HH:MM`（本地时区）。
- `meal` 只能是 `早餐 / 午餐 / 晚餐 / 加餐 / 睡前`。
- `id`：8 位小写十六进制；不传则服务端生成。
- `items` 非空，每项 `name` 非空、`kcal/protein/sodium` 为 ≥0 的有限数；`grams`、`count` 可为 `null`。
- `totals` = items 求和（`protein`/`sodium` 保留 3 位小数，`kcal` 保留 3 位小数），写入时固化；调用方传入的 `totals` 忽略。
- `planned` 默认 false；`note` 默认空串。
- 删除是硬删除；撤销由前端用原 entry（含 id）重新 `POST /api/entries`。

## 2. 目标计算（Mifflin-St Jeor）

```
BMR 男 = 10×weight + 6.25×height − 5×age + 5
BMR 女 = 10×weight + 6.25×height − 5×age − 161
TDEE   = BMR × activity
目标热量 = TDEE + goalDelta          // 减脂 -350 / 维持 0 / 增肌 +250
区间下限 = round10(目标热量 − 50)
区间下限 = max(区间下限, 男 1400 / 女 1200)
区间上限 = 区间下限 + 100
蛋白质目标 = weight × protein_per_kg（默认 1.5；未填体重用 70）
蛋白质显示区间 = [round1(目标×0.85), round1(目标×1.15)]
蛋白质达标线 = 蛋白质显示区间下限
钠上限 = 2000 mg
```

> 需求原文「达标判定用下限 ×0.85」与「显示区间 [目标×0.85, 目标×1.15]」重复乘了 0.85。
> 本项目按语义取「达标线 = 目标×0.85」，即显示区间下限；据此实现并在 README 注明。

档案不完整（性别缺失、年龄/身高/体重 ≤0 或非数、goal/activity 非法）：

- 热量 `1800–1900`，蛋白质目标 70、达标线 70，钠 2000。
- 概览提示「去设置里填一下身高体重，目标会更准」。

`formula` 文案（档案完整时）：

```
目标 {lower}–{upper} kcal · 由 体重{weight}kg / 身高{height}cm / {sexLabel} / {age}岁 / {activityLabel} / {goalLabel} 估算，实际以身体反馈为准
```

## 3. 达标状态与文案

| 指标 | low（红） | ok（绿/深蓝） | high（琥珀） |
|---|---|---|---|
| 热量 | `current < lower` | `lower ≤ current ≤ upper` | `current > upper` |
| 蛋白质 | `current < lower` | `current ≥ lower` | 不出现 |
| 钠 | 不出现 | `current ≤ max` | `current > max` |

- 热量 low：`还差 {lower-current} 千卡`；high：`热量已超 {current-upper} 千卡`；ok：`已达标`。
- 蛋白质 low：`蛋白质还差 {lower-current} 克`；否则 `已达标`。
- 钠 high：`钠已超 {current-max} 毫克`；否则 `已达标`。
- 热量取整展示；蛋白质、钠 1 位小数；所有数值用 tabular 数字。

## 4. 餐次与排序

- 餐次顺序：早餐 → 午餐 → 晚餐 → 加餐 → 睡前。
- `day.groups` 固定 5 组；组内按 `time` 升序，时间相同按 `created_at` 升序。
- 组内合计 = 该组 entries 的 totals 之和。

## 5. AI 动作协议与解析

模型输出约定：回复里带一个（或多个）` ```json ` 代码块，内容是动作对象；其余是人话。

```json
{"actions":[
  {"type":"add_entry","date":"2026-12-11","time":"12:30","meal":"午餐","planned":false,
   "items":[{"name":"饺子","count":10,"kcal":700,"protein":35,"sodium":1200}]}
]}
```

或：

```json
{"actions":[{"type":"update_profile","profile":{"weight_kg":63}}]}
```

或：

```json
{"actions":[{"type":"delete_entry","id":"d4d6f9e2"}]}
```

- `type` 只认 `add_entry` / `update_profile` / `delete_entry`；未知类型记入 `warnings`、不落库。
- 一条消息三样食物：三样都写进**同一条 entry 的 items**；不同餐次才拆成多个 `add_entry`。

解析规则（`parser.js`）：

1. 只认 ` ```json ` 围栏（大小写不敏感）里的内容；**整条回复本身是合法 JSON** 也接受；
   叙述中出现的、能整体解析且含 `actions` 的平衡大括号片段也接受。
2. 围栏内容先整体 `JSON.parse`；失败则用「平衡大括号扫描」——从 `{` 开始，跳过字符串与转义，
   找到配对的 `}`，取该片段再解析；仍失败记入 `errors`，不产生 action（不抛异常）。
3. 支持一条回复里多个 json 块，按出现顺序合并 `actions`。
4. 非 json 围栏（如 ` ```text `）与叙述中无法解析的花括号**不当数据**。
5. `stripActionBlocks` 删除所有 json 围栏内容与整段 JSON 回复；若解析后没有剩余人话，返回空串，
   服务端补一句默认回复（如「已记下，具体条目见首页」）。

## 6. 种子数据

首次启动写入昨天、今天各一天记录（`date` 相对首次启动日）。`totals` 必须精确等于：

| 日期 | 热量 kcal | 蛋白质 g | 钠 mg |
|---|---|---|---|
| 昨天 | 1494 | 95.0 | 2250 |
| 今天 | 1927 | 105.8 | 2180 |

示例条目（可直接采用，`totals` 由求和校验）：

**今天**

- 早餐 07:30：全麦面包 100g 245/9/350；牛奶 250ml 160/8/100；鸡蛋 2 个 140/12/140。
- 午餐 12:20：饺子 10 个 700/35/1200；清炒青菜 1 碗 80/4/80。
- 晚餐 18:40：米饭 150g 174/4/2；鸡胸肉 120g 198/27.8/60；西兰花 200g 68/5.6/66。
- 加餐 21:10：苹果 200g 104/0.4/4；杏仁 10g 58/0/178。

**昨天**

- 早餐 07:20：豆浆 300ml 90/9/15；包子 2 个 260/11/285。
- 午餐 12:10：米饭 200g 232/5.4/3；红烧牛肉 150g 350/36/1100；炒青菜 150g 68/3.6/97。
- 晚餐 18:30：米饭 150g 174/4/2；鸡胸肉 70g 115.5/16.3/35；西兰花 170g 51/4.3/51；凉拌汁 10g 59.5/0.4/512。
- 加餐 21:00：酸奶 100g 72/4/50；香蕉 50g 22/1/1；海苔 2g 0/0/99。

## 7. 日期切换与记账

- 顶部日期可前后切换；默认今天。切换到非今天时，对话区显示「记账日期：YYYY-MM-DD」，
  AI 动作里的 `date` 缺省用当前查看日期，**不得落到今天**。
- 用户明确说「记到昨天 / 明天」时，动作里可以带别的日期；服务端照写，但日期必须合法。
- 顶栏「今天」按钮回到今天。

## 8. 空态

- 当天无记录：列表显示「今天还没记。跟右边的助手说一句『中午吃了十个饺子』就行。」
- 档案为空：概览下方显示「去设置里填一下身高体重，目标会更准」。
- 本周无记录：柱状图仍画 7 根 0 值柱，不隐藏。
- AI 未配置：对话区显示「还没配置 AI。去设置里填接口地址、模型和 Key。」

## 9. 删除与撤销

- 删除立即生效，返回被删 entry；前端 toast「已删除，5 秒内可撤销」。
- 撤销：把原 entry（含 id）原样 `POST /api/entries`，服务端照常校验并重算 totals。
