// 今日概览：纯函数，state -> HTML 字符串。顶层不访问 DOM。

import {
  escapeHtml,
  fmt1,
  fmtKcal,
  progressRatio,
  statusClass,
  statusLabel,
  statusOf,
  tipText,
} from '../format.js';

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function targetNumber(targets, metric, field, fallback) {
  const group = targets && targets[metric];
  return toNumber(group && group[field], fallback);
}

// 今天的合计以服务端整日数据为准：
// /api/state 的 week 中当天那一行与 day.totals 在正常情况下恒等；
// 夹具里只有 week 承载了种子整日数据，而 day 只放了部分条目，
// 因此优先取 week 中与当前日期匹配的行，缺失时再退回 day.totals。
function currentTotals(state) {
  const day = state.day || {};
  const week = Array.isArray(state.week) ? state.week : [];
  const wanted = state.date || day.date || state.today;
  const row = week.find((item) => item && item.date === wanted);
  if (row && row.totals && typeof row.totals === 'object') return row.totals;
  if (day.totals && typeof day.totals === 'object') return day.totals;
  const last = week[week.length - 1];
  if (last && last.totals && typeof last.totals === 'object') return last.totals;
  return { kcal: 0, protein: 0, sodium: 0 };
}

function metricRow({ metric, name, current, readout, targets }) {
  const status = statusOf(metric, current, targets);
  const cls = statusClass(status);
  const ratio = progressRatio(metric, current, targets);
  const percent = Math.max(0, Math.min(100, ratio * 100));
  const over = ratio > 1;
  const tip = tipText(metric, current, targets);

  return `<div class="metric ${cls}${over ? ' over' : ''}" title="${escapeHtml(tip)}" data-tip="${escapeHtml(tip)}">
      <div class="metric-head">
        <span class="metric-name">${name}</span>
        <span class="status-tag ${cls}">${statusLabel(status)}</span>
        <span class="metric-value num">${readout}</span>
      </div>
      <div class="bar" role="img" aria-label="${escapeHtml(name)}进度">
        <div class="bar-fill ${cls}" style="width:${percent.toFixed(1)}%"></div>
      </div>
    </div>`;
}

export function renderOverview(state = {}) {
  const targets = state.targets || {};
  const totals = currentTotals(state);
  const kcal = toNumber(totals.kcal);
  const protein = toNumber(totals.protein);
  const sodium = toNumber(totals.sodium);

  const kcalLower = targetNumber(targets, 'kcal', 'lower', 1800);
  const kcalUpper = targetNumber(targets, 'kcal', 'upper', 1900);
  const proteinLower = targetNumber(targets, 'protein', 'lower', 70);
  const sodiumMax = targetNumber(targets, 'sodium', 'max', 2000);

  const rows = [
    metricRow({
      metric: 'kcal',
      name: '热量',
      current: kcal,
      readout: `${fmtKcal(kcal)} / ${fmtKcal(kcalLower)}–${fmtKcal(kcalUpper)} <span class="unit">kcal</span>`,
      targets,
    }),
    metricRow({
      metric: 'protein',
      name: '蛋白质',
      current: protein,
      readout: `${fmt1(protein)} / ≥${fmt1(proteinLower)} <span class="unit">g</span>`,
      targets,
    }),
    metricRow({
      metric: 'sodium',
      name: '钠',
      current: sodium,
      readout: `${fmt1(sodium)} / ≤${fmtKcal(sodiumMax)} <span class="unit">mg</span>`,
      targets,
    }),
  ].join('');

  const profileIncomplete = !state.profile || targets.profileComplete === false;
  const hint = profileIncomplete
    ? '<p class="hint overview-hint">去设置里填一下身高体重，目标会更准</p>'
    : '';

  return `<div class="section-head">
      <h2>今日概览</h2>
      ${state.date ? `<span class="section-note num">${escapeHtml(state.date)}</span>` : ''}
    </div>
    ${rows}
    ${hint}`;
}
