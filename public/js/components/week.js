// 本周视图：纯函数渲染 SVG 柱状图 + 事件委托绑定。顶层不访问 DOM，可在 Node 里直接 import。
//
// 数据窗口以 state.week 为准（服务端返回截至查看日的最近 7 天）；缺行时按
// state.date 回补，因此无论有没有记录都恒为 7 根柱。目标区间来自 state.targets，
// 缺失时退回 TARGET_KCAL_BAND（与今日概览的默认区间一致）。

import { escapeHtml, fmt1, fmtKcal, statusLabel, statusOf } from '../format.js';

// 导出给测试与组件自身使用；缺省目标区间与 overview.js 的兜底值保持一致。
export const TARGET_KCAL_BAND = Object.freeze({ lower: 1800, upper: 1900 });

const WIDTH = 520;
const HEIGHT = 220;
const PAD_TOP = 30;
const PAD_RIGHT = 12;
const PAD_BOTTOM = 42;
const PAD_LEFT = 44;
const BAR_WIDTH = 34;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
// 柱色：偏低红 / 达标蓝 / 偏高琥珀（docs/spec/frontend.md 第 5 节）。
const STATUS_FILL = { low: '#B42318', ok: '#2E5A88', high: '#A9761C' };
const BOUND_FLAG = '__shijiWeekBound';

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value == null ? '' : value));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // 拒绝 2026-02-31 这类会被 Date 顺延的非法日期。
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) {
    return null;
  }
  return date;
}

function formatIso(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function validIso(value) {
  return parseIsoDate(value) ? String(value) : '';
}

function shiftIso(value, delta) {
  const date = parseIsoDate(value);
  if (!date) return '';
  date.setDate(date.getDate() + delta);
  return formatIso(date);
}

function weekdayLabel(iso) {
  const date = parseIsoDate(iso);
  return date ? WEEKDAYS[date.getDay()] : '';
}

function monthDay(iso) {
  return `${String(iso).slice(5, 7)}-${String(iso).slice(8, 10)}`;
}

function localTodayIso() {
  return formatIso(new Date());
}

// 目标热量区间：state.targets.kcal.lower/upper 优先，缺失或反向时回落/纠正。
function kcalBand(targets) {
  const group = (targets && targets.kcal) || {};
  let lower = toNumber(group.lower, TARGET_KCAL_BAND.lower);
  let upper = toNumber(group.upper, TARGET_KCAL_BAND.upper);
  if (lower > upper) [lower, upper] = [upper, lower];
  return { lower, upper };
}

// 组装恰好 7 天：优先用 state.week 自带的日期（服务端窗口），不足再按查看日回补。
function buildDays(state) {
  const rows = Array.isArray(state.week) ? state.week : [];
  const byDate = new Map();
  for (const row of rows) {
    const date = validIso(row && row.date);
    if (date) byDate.set(date, row);
  }

  const known = [...byDate.keys()].sort();
  let dates;
  if (known.length >= 7) {
    dates = known.slice(-7);
  } else {
    const end =
      validIso(state.date) ||
      known[known.length - 1] ||
      validIso(state.today) ||
      localTodayIso();
    dates = [];
    for (let offset = 6; offset >= 0; offset -= 1) dates.push(shiftIso(end, -offset));
  }

  return dates.map((date) => {
    const row = byDate.get(date);
    const totals = row && row.totals && typeof row.totals === 'object' ? row.totals : {};
    return {
      date,
      totals: {
        kcal: toNumber(totals.kcal),
        protein: toNumber(totals.protein),
        sodium: toNumber(totals.sodium),
      },
      count: toNumber(row && row.count, 0),
    };
  });
}

function barTip(day, band, targets) {
  const date = day.date;
  const dateText = `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日 ${weekdayLabel(date)}`;
  const range = `目标 ${fmtKcal(band.lower)}–${fmtKcal(band.upper)} kcal`;
  if (day.count <= 0 && day.totals.kcal <= 0) return `${dateText}：没有记录（${range}）`;
  const status = statusLabel(statusOf('kcal', day.totals.kcal, targets));
  return `${dateText}：热量 ${fmtKcal(day.totals.kcal)} kcal（${range}，${status}）· 蛋白质 ${fmt1(day.totals.protein)} g · 钠 ${fmt1(day.totals.sodium)} mg`;
}

function renderLegend(band) {
  const item = (color, label) => `<span style="display:inline-flex;align-items:center;gap:5px">
      <span aria-hidden="true" style="width:9px;height:9px;border-radius:2px;background:${color}"></span>${label}
    </span>`;
  return `<p class="week-legend" style="display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin:8px 0 0;font-size:12px;color:#5B6B82">
      ${item(STATUS_FILL.low, '偏低')}
      ${item(STATUS_FILL.ok, '达标')}
      ${item(STATUS_FILL.high, '偏高')}
      <span style="display:inline-flex;align-items:center;gap:5px">
        <span aria-hidden="true" style="display:inline-block;width:14px;height:0;border-top:2px dashed #2E5A88;opacity:0.5"></span>
        目标 ${fmtKcal(band.lower)}–${fmtKcal(band.upper)} kcal
      </span>
    </p>`;
}

export function renderWeek(state = {}) {
  const targets = state.targets || {};
  const band = kcalBand(targets);
  const days = buildDays(state);
  const today = validIso(state.today);

  const left = PAD_LEFT;
  const right = WIDTH - PAD_RIGHT;
  const top = PAD_TOP;
  const bottom = HEIGHT - PAD_BOTTOM;
  const plotWidth = right - left;
  const plotHeight = bottom - top;
  const slot = plotWidth / 7;

  const maxKcal = days.reduce((max, day) => Math.max(max, day.totals.kcal), 0);
  const maxY = Math.max(2500, maxKcal + 200);
  const yOf = (value) => bottom - Math.min(1, Math.max(0, value / maxY)) * plotHeight;

  // 目标区间：浅色横带 + 上下虚线，并在图内提供文字说明（title 原生 tooltip）。
  const bandUpperY = yOf(band.upper);
  const bandLowerY = yOf(band.lower);
  const bandTop = Math.min(bandUpperY, bandLowerY);
  const bandHeight = Math.max(0, Math.abs(bandLowerY - bandUpperY));
  const bandTip = `目标区间 ${fmtKcal(band.lower)}–${fmtKcal(band.upper)} kcal：柱高在区间内为达标，低于下限偏低、高于上限偏高。`;

  const ticks = [0, maxY / 2, maxY];
  const grid = ticks
    .map((tick) => {
      const y = yOf(tick).toFixed(1);
      const text = fmtKcal(tick);
      return `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="#E3E8EF" stroke-width="1"${tick === 0 ? '' : ' stroke-dasharray="3 4"'}></line>
      <text x="${left - 6}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#8A97A8">${text}</text>`;
    })
    .join('');

  const bandLayer = `<g class="week-target-band">
      <title>${escapeHtml(bandTip)}</title>
      <rect x="${left}" y="${bandTop.toFixed(1)}" width="${plotWidth}" height="${bandHeight.toFixed(1)}" fill="#2E5A88" fill-opacity="0.12"></rect>
      <line x1="${left}" y1="${bandUpperY.toFixed(1)}" x2="${right}" y2="${bandUpperY.toFixed(1)}" stroke="#2E5A88" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="4 4"></line>
      <line x1="${left}" y1="${bandLowerY.toFixed(1)}" x2="${right}" y2="${bandLowerY.toFixed(1)}" stroke="#2E5A88" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="4 4"></line>
    </g>`;

  const bars = days
    .map((day, index) => {
      const kcal = day.totals.kcal;
      const barHeight = Math.min(plotHeight, (kcal / maxY) * plotHeight);
      const barX = left + slot * index + (slot - BAR_WIDTH) / 2;
      const barY = bottom - barHeight;
      const status = statusOf('kcal', kcal, targets);
      const fill = STATUS_FILL[status] || STATUS_FILL.ok;
      const tip = barTip(day, band, targets);
      const isToday = Boolean(today) && day.date === today;
      const dateLabel = isToday ? '今天' : monthDay(day.date);
      const valueY = Math.max(top + 10, barY - 5);
      const centerX = barX + BAR_WIDTH / 2;

      return `<g class="week-col" data-date="${day.date}" role="button" tabindex="0" aria-label="${escapeHtml(tip)}">
        <title>${escapeHtml(tip)}</title>
        <rect x="${barX.toFixed(1)}" y="${barY.toFixed(1)}" width="${BAR_WIDTH}" height="${barHeight.toFixed(1)}" rx="4" fill="${fill}" fill-opacity="${kcal > 0 ? '0.94' : '0.22'}" title="${escapeHtml(tip)}"></rect>
        <text x="${centerX.toFixed(1)}" y="${valueY.toFixed(1)}" text-anchor="middle" font-size="10.5" fill="#33415C" style="font-variant-numeric:tabular-nums">${fmtKcal(kcal)}</text>
        <text x="${centerX.toFixed(1)}" y="${(bottom + 18).toFixed(1)}" text-anchor="middle" font-size="11" fill="${isToday ? '#1F3864' : '#5B6B82'}" font-weight="${isToday ? '700' : '400'}">${weekdayLabel(day.date)}</text>
        <text x="${centerX.toFixed(1)}" y="${(bottom + 32).toFixed(1)}" text-anchor="middle" font-size="10" fill="${isToday ? '#1F3864' : '#8A97A8'}">${escapeHtml(dateLabel)}</text>
      </g>`;
    })
    .join('');

  return `<div class="section-head">
      <h2>本周视图</h2>
      <span class="section-note">近 7 天 · 目标 ${fmtKcal(band.lower)}–${fmtKcal(band.upper)} kcal</span>
    </div>
    <svg class="week-chart" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="近 7 天热量柱状图，目标 ${fmtKcal(band.lower)}–${fmtKcal(band.upper)} kcal" style="display:block;width:100%;height:auto">
      <desc>每根柱是当天热量（向上取整显示数值），浅色横带是目标区间，点柱子可跳到那一天。</desc>
      ${grid}
      ${bandLayer}
      ${bars}
    </svg>
    ${renderLegend(band)}`;
}

// 事件委托：容器只绑一次，重渲染后柱子依旧可点；没有 changeDate 时静默降级。
export function bindWeek(root, opts = {}) {
  if (!root || typeof root.addEventListener !== 'function') return;
  if (root[BOUND_FLAG]) return;
  root[BOUND_FLAG] = true;

  const changeDate = opts && typeof opts.changeDate === 'function' ? opts.changeDate : null;

  function dateOf(element) {
    if (!element || typeof element.closest !== 'function') return '';
    const column = element.closest('[data-date]');
    if (!column || !root.contains(column)) return '';
    return column.getAttribute('data-date') || '';
  }

  root.addEventListener('click', (event) => {
    const date = dateOf(event.target);
    if (!date || !changeDate) return;
    changeDate(date);
  });

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
    const date = dateOf(event.target);
    if (!date) return;
    event.preventDefault();
    if (changeDate) changeDate(date);
  });
}
