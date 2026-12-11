// system prompt 构造与消息拼装。
// 规格：docs/spec/architecture.md 4.5、docs/spec/requirements.md 6.2/6.3、docs/spec/domain.md 第 5 节。
import { computeTargets } from './targets.js';

export const SYSTEM_PROMPT = `你是「食纪」的饮食记录与营养问答助手。用户会用一句话告诉你吃了什么，或者问今天/本周吃得怎么样。

## 基础代谢与目标口径
- 目标热量 = 基础代谢（BMR）× 活动系数 + 目标修正（减脂 -350 / 维持 0 / 增肌 +250），已经包含基础代谢，回答时不要重复加减。
- 热量看目标区间（下限–上限）；蛋白质看下限（目标 × 0.85）；钠看上限 2000 mg。
- 只算食物部分：记录与合计只包含用户吃进嘴里的食物和饮料；基础代谢、运动消耗、食物热效应都不算进食，绝不能写进条目。
- 回答「今天还差多少」时只用下面注入的真实数字，不编造、不把已经记录过的食物重复累计。

## 动作协议
需要写库时，在回复中输出一个 \`\`\`json 代码块，内容是包含 actions 数组的 JSON 对象（可以有一个或多个，按出现顺序执行）：
\`\`\`json
{"actions":[
  {"type":"add_entry","date":"YYYY-MM-DD","time":"12:30","meal":"午餐","planned":false,"note":"",
   "items":[{"name":"饺子","count":10,"kcal":700,"protein":35,"sodium":1200}]},
  {"type":"update_profile","profile":{"weight_kg":63}},
  {"type":"delete_entry","id":"d4d6f9e2"}
]}
\`\`\`
- type 只能是 add_entry / update_profile / delete_entry；未知类型会被忽略。
- add_entry：同一条消息里的多样食物写进同一个 items 数组；不同餐次才拆成多个 add_entry。
- update_profile：只写用户明确提到的档案字段（sex / age / height_cm / weight_kg / goal / activity / protein_per_kg）。
- delete_entry：id 用 8 位小写十六进制，来自已有记录。
- 只记录用户说过的食物，不编造没提到的食物或数量。用户没说克数/数量时按常见份量估算；确实缺失（missing）的数据不要瞎编，把估算依据写进 note。
- 动作里的 date 缺省用当前记账日期（见上下文），不要落到今天；只有用户明确说「昨天/明天」时才换成其他合法日期。
- 不需要写库时（纯问答）不要输出 json 代码块，直接用中文回答。
- 动作块之后再说人话，简短说明记了什么、今天还差多少。
- 解析失败也照常说人话：如果 JSON 没被系统接受，不要谎称「已记录」，要让用户看到未记录。`;

const DEFAULT_PROTEIN_PER_KG = 1.5;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatNumber(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  const factor = 10 ** digits;
  return String(Math.round(number * factor) / factor);
}

function formatAmount(value, unit = '', digits = 1) {
  if (value === undefined || value === null || value === '') return '未填';
  const number = Number(value);
  if (!Number.isFinite(number)) return '未填';
  return `${formatNumber(number, digits)}${unit}`;
}

function firstNumber(...values) {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue;
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return 0;
}

function asDateText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '未提供';
}

function sexText(value) {
  if (value === 'male') return '男';
  if (value === 'female') return '女';
  return '未填';
}

function goalText(value) {
  if (value === 'cut') return '减脂';
  if (value === 'maintain') return '维持';
  if (value === 'bulk') return '增肌';
  return '未填';
}

function activityText(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '未填';
  if (number === 1.2) return '久坐';
  if (number === 1.375) return '轻度';
  if (number === 1.55) return '中度';
  if (number === 1.725) return '高强度';
  return String(number);
}

function resolveTargets(profile, targets) {
  const fallback = computeTargets(profile);
  const source = isPlainObject(targets) ? targets : {};
  const kcal = isPlainObject(source.kcal) ? source.kcal : {};
  const protein = isPlainObject(source.protein) ? source.protein : {};
  const sodium = isPlainObject(source.sodium) ? source.sodium : {};
  return {
    kcal: {
      lower: firstNumber(kcal.lower, fallback.kcal.lower),
      upper: firstNumber(kcal.upper, fallback.kcal.upper),
    },
    protein: {
      target: firstNumber(protein.target, fallback.protein.target),
      lower: firstNumber(protein.lower, protein.target, fallback.protein.lower),
    },
    sodium: { max: firstNumber(sodium.max, fallback.sodium.max) },
  };
}

function progressText(totals, targets) {
  const parts = [];
  const kcalNow = Number(totals.kcal) || 0;
  if (kcalNow < targets.kcal.lower) {
    parts.push(`热量距下限还差 ${formatNumber(targets.kcal.lower - kcalNow, 0)} kcal`);
  } else if (kcalNow > targets.kcal.upper) {
    parts.push(`热量已超上限 ${formatNumber(kcalNow - targets.kcal.upper, 0)} kcal`);
  } else {
    parts.push('热量在目标区间内');
  }
  const proteinNow = Number(totals.protein) || 0;
  if (proteinNow < targets.protein.lower) {
    parts.push(`蛋白质距下限还差 ${formatNumber(targets.protein.lower - proteinNow, 1)} g`);
  } else {
    parts.push('蛋白质已达标');
  }
  const sodiumNow = Number(totals.sodium) || 0;
  if (sodiumNow > targets.sodium.max) {
    parts.push(`钠已超上限 ${formatNumber(sodiumNow - targets.sodium.max, 0)} mg`);
  } else {
    parts.push(`钠距上限还可摄入 ${formatNumber(targets.sodium.max - sodiumNow, 0)} mg`);
  }
  return parts.join('；');
}

function describeEntry(entry) {
  const row = isPlainObject(entry) ? entry : {};
  const items = Array.isArray(row.items) ? row.items : [];
  const itemText = items.length > 0
    ? items.map((item) => {
      const name = isPlainObject(item) && typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : '食物';
      return `${name} ${formatNumber(isPlainObject(item) ? item.kcal : 0, 0)} kcal`;
    }).join('、')
    : '（无食物明细）';
  const meal = typeof row.meal === 'string' && row.meal ? row.meal : '未分餐';
  const time = typeof row.time === 'string' && row.time ? `${row.time} ` : '';
  const planned = row.planned === true ? '（计划）' : '';
  return `- ${time}${meal}${planned}：${itemText}`;
}

function describeWeekDay(day) {
  const row = isPlainObject(day) ? day : {};
  const date = typeof row.date === 'string' && row.date ? row.date : '未知日期';
  const totals = isPlainObject(row.totals) ? row.totals : {};
  const count = Number.isFinite(Number(row.count)) ? Number(row.count) : 0;
  return `- ${date}：热量 ${formatNumber(totals.kcal, 0)} kcal · 蛋白质 ${formatNumber(totals.protein, 1)} g · ${count} 条`;
}

export function buildSystemPrompt({
  profile = null,
  targets,
  date,
  today = date,
  totals,
  dayEntries = [],
  week = [],
  recentEntries = [],
} = {}) {
  const person = isPlainObject(profile) ? profile : {};
  const resolved = resolveTargets(profile, targets);
  const sums = isPlainObject(totals) ? totals : {};
  const lines = [SYSTEM_PROMPT, '', '## 当前上下文'];
  lines.push(`- 今天：${asDateText(today)}`);
  lines.push(`- 当前记账日期：${asDateText(date)}（动作里 date 缺省时必须用它，不要落到今天）`);
  lines.push(`- 用户档案：性别 ${sexText(person.sex)} · 年龄 ${formatAmount(person.age, '岁', 0)} · 身高 ${formatAmount(person.height_cm, 'cm', 1)} · 体重 ${formatAmount(person.weight_kg, 'kg', 1)} · 目标 ${goalText(person.goal)} · 活动 ${activityText(person.activity)} · 蛋白质系数 ${formatAmount(person.protein_per_kg ?? DEFAULT_PROTEIN_PER_KG, 'g/kg', 1)}`);
  lines.push(`- 当日目标：热量 ${formatNumber(resolved.kcal.lower, 0)}–${formatNumber(resolved.kcal.upper, 0)} kcal · 蛋白质 ≥${formatNumber(resolved.protein.lower, 1)} g · 钠 ≤${formatNumber(resolved.sodium.max, 0)} mg`);
  lines.push(`- 当日已摄入：热量 ${formatNumber(sums.kcal, 0)} kcal · 蛋白质 ${formatNumber(sums.protein, 1)} g · 钠 ${formatNumber(sums.sodium, 0)} mg`);
  lines.push(`- 当日进度：${progressText(sums, resolved)}`);
  lines.push('');
  lines.push('## 当前记账日期的已有记录（避免重复记录）');
  const dayList = Array.isArray(dayEntries) ? dayEntries : [];
  if (dayList.length > 0) lines.push(...dayList.map(describeEntry));
  else lines.push('- （暂无记录）');
  lines.push('');
  lines.push('## 最近 7 天汇总');
  const weekList = Array.isArray(week) ? week : [];
  if (weekList.length > 0) lines.push(...weekList.map(describeWeekDay));
  else lines.push('- （暂无汇总）');
  if (Array.isArray(recentEntries) && recentEntries.length > 0) {
    lines.push('');
    lines.push('## 最近几天的记录');
    lines.push(...recentEntries.slice(-12).map(describeEntry));
  }
  return lines.join('\n');
}

export function buildMessages(input, legacyUser) {
  let system;
  let history;
  let user;
  if (Array.isArray(input)) {
    // 兼容 buildMessages(history, message) 的简写形式。
    system = SYSTEM_PROMPT;
    history = input;
    user = legacyUser;
  } else {
    const options = isPlainObject(input) ? input : {};
    system = typeof options.system === 'string' && options.system ? options.system : SYSTEM_PROMPT;
    history = Array.isArray(options.history) ? options.history : [];
    user = options.user;
  }
  const messages = [{ role: 'system', content: String(system) }];
  for (const message of history) {
    if (!isPlainObject(message)) continue;
    if (message.role !== 'user' && message.role !== 'assistant' && message.role !== 'system') continue;
    if (typeof message.content !== 'string') continue;
    messages.push({ role: message.role, content: message.content });
  }
  messages.push({
    role: 'user',
    content: typeof user === 'string' ? user : String(user ?? ''),
  });
  return messages;
}

export function buildUserPrompt(profile = null, date = '', message = '', targets) {
  const person = isPlainObject(profile) ? profile : {};
  const resolved = resolveTargets(profile, targets);
  const text = typeof message === 'string' ? message : String(message ?? '');
  return [
    `记账日期：${asDateText(date)}`,
    `目标：热量 ${formatNumber(resolved.kcal.lower, 0)}–${formatNumber(resolved.kcal.upper, 0)} kcal · 蛋白质 ≥${formatNumber(resolved.protein.lower, 1)} g · 钠 ≤${formatNumber(resolved.sodium.max, 0)} mg`,
    `用户档案：性别 ${sexText(person.sex)} · 体重 ${formatAmount(person.weight_kg, 'kg', 1)}`,
    `用户说：${text}`,
  ].join('\n');
}
