// 数字格式化、达标状态与中文文案。
// 纯函数模块：顶层不访问 document / window，可在 Node 测试里直接 import。

export const mealOrder = ['早餐', '午餐', '晚餐', '加餐', '睡前'];

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// 所有动态文本拼进 HTML 前必须经过这里（正文与属性均适用）。
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

// 热量：整数展示。1927.4 -> "1927"。
export function fmtKcal(value) {
  return String(Math.round(toNumber(value)));
}

// 蛋白质 / 钠等：恒为一位小数。44 -> "44.0"。
export function fmt1(value) {
  return toNumber(value).toFixed(1);
}

function targetNumber(targets, metric, field, fallback) {
  const group = targets && targets[metric];
  return toNumber(group && group[field], fallback);
}

// 返回 'low' | 'ok' | 'high'。规则见 docs/spec/domain.md 第 3 节。
export function statusOf(metric, current, targets) {
  const value = toNumber(current);
  if (metric === 'kcal') {
    const lower = targetNumber(targets, 'kcal', 'lower', 1800);
    const upper = targetNumber(targets, 'kcal', 'upper', 1900);
    if (value < lower) return 'low';
    if (value > upper) return 'high';
    return 'ok';
  }
  if (metric === 'protein') {
    const lower = targetNumber(targets, 'protein', 'lower', 70);
    return value < lower ? 'low' : 'ok';
  }
  if (metric === 'sodium') {
    const max = targetNumber(targets, 'sodium', 'max', 2000);
    return value > max ? 'high' : 'ok';
  }
  return 'ok';
}

export function statusClass(status) {
  if (status === 'low') return 'is-low';
  if (status === 'high') return 'is-high';
  return 'is-ok';
}

export function statusLabel(status) {
  if (status === 'low') return '偏低';
  if (status === 'high') return '偏高';
  return '达标';
}

// 悬停说明（概览每行的 title / data-tip）。
export function tipText(metric, current, targets) {
  const value = toNumber(current);
  if (metric === 'kcal') {
    const lower = targetNumber(targets, 'kcal', 'lower', 1800);
    const upper = targetNumber(targets, 'kcal', 'upper', 1900);
    const range = `目标 ${fmtKcal(lower)}–${fmtKcal(upper)} kcal`;
    if (value < lower) return `还差 ${fmtKcal(lower - value)} 千卡（${range}）`;
    if (value > upper) return `热量已超 ${fmtKcal(value - upper)} 千卡（${range}）`;
    return `已达标（${range}）`;
  }
  if (metric === 'protein') {
    const lower = targetNumber(targets, 'protein', 'lower', 70);
    if (value < lower) return `蛋白质还差 ${fmt1(lower - value)} 克（达标线 ${fmt1(lower)} g）`;
    return `已达标（达标线 ${fmt1(lower)} g）`;
  }
  if (metric === 'sodium') {
    const max = targetNumber(targets, 'sodium', 'max', 2000);
    if (value > max) return `钠已超 ${fmt1(value - max)} 毫克（上限 ${fmtKcal(max)} mg）`;
    return `已达标（上限 ${fmtKcal(max)} mg）`;
  }
  return '已达标';
}

// 进度条比例：热量按上限、蛋白质按达标线、钠按上限。可能 >1，由调用方截断。
export function progressRatio(metric, current, targets) {
  const value = toNumber(current);
  let denominator;
  if (metric === 'kcal') denominator = targetNumber(targets, 'kcal', 'upper', 1900);
  else if (metric === 'protein') denominator = targetNumber(targets, 'protein', 'lower', 70);
  else denominator = targetNumber(targets, 'sodium', 'max', 2000);
  if (!Number.isFinite(denominator) || denominator <= 0) return 0;
  return value / denominator;
}
