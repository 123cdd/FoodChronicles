// 今日记录：纯函数渲染 + 事件委托绑定。顶层不访问 DOM。

import { escapeHtml, fmt1, fmtKcal, mealOrder } from '../format.js';

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function sortEntries(entries) {
  return [...entries].sort((a, b) => {
    const byTime = String((a && a.time) || '').localeCompare(String((b && b.time) || ''));
    if (byTime !== 0) return byTime;
    return String((a && a.created_at) || '').localeCompare(String((b && b.created_at) || ''));
  });
}

function totalsOfEntry(entry) {
  const totals = entry && entry.totals;
  if (
    totals &&
    Number.isFinite(Number(totals.kcal)) &&
    Number.isFinite(Number(totals.protein)) &&
    Number.isFinite(Number(totals.sodium))
  ) {
    return {
      kcal: Number(totals.kcal),
      protein: Number(totals.protein),
      sodium: Number(totals.sodium),
    };
  }

  const items = Array.isArray(entry && entry.items) ? entry.items : [];
  return items.reduce(
    (acc, item) => ({
      kcal: acc.kcal + toNumber(item && item.kcal),
      protein: acc.protein + toNumber(item && item.protein),
      sodium: acc.sodium + toNumber(item && item.sodium),
    }),
    { kcal: 0, protein: 0, sodium: 0 },
  );
}

function sumEntries(entries) {
  return entries.reduce(
    (acc, entry) => {
      const totals = totalsOfEntry(entry);
      return {
        kcal: acc.kcal + totals.kcal,
        protein: acc.protein + totals.protein,
        sodium: acc.sodium + totals.sodium,
      };
    },
    { kcal: 0, protein: 0, sodium: 0 },
  );
}

function buildGroups(state) {
  const day = (state && state.day) || {};
  const provided = Array.isArray(day.groups) ? day.groups : [];
  const populated = provided.reduce(
    (count, group) => count + (Array.isArray(group && group.entries) ? group.entries.length : 0),
    0,
  );

  // 正常情况用服务端分好的 5 组；夹具里组内条目可能没回填，则按 day.entries 现分。
  if (populated > 0) {
    return mealOrder.map((meal) => {
      const group = provided.find((item) => item && item.meal === meal);
      return {
        meal,
        entries: sortEntries((group && Array.isArray(group.entries) && group.entries) || []),
      };
    });
  }

  const entries = Array.isArray(day.entries) ? sortEntries(day.entries) : [];
  return mealOrder.map((meal) => ({
    meal,
    entries: entries.filter((entry) => entry && entry.meal === meal),
  }));
}

function renderEntry(entry, meal) {
  const id = entry && entry.id ? String(entry.id) : '';
  const time = (entry && entry.time) || '--:--';
  const planned = Boolean(entry && entry.planned);
  const items = Array.isArray(entry && entry.items) ? entry.items : [];
  const summary = items.length
    ? items.map((item) => escapeHtml((item && item.name) || '')).join('、')
    : '（无条目）';
  const totals = totalsOfEntry(entry);
  const note = entry && entry.note ? String(entry.note) : '';

  const plannedTag = planned ? '<span class="tag">计划</span>' : '';
  const noteLine = note ? `<span class="entry-note">${escapeHtml(note)}</span>` : '';
  const deleteButton = id
    ? `<button type="button" class="delete-btn" data-delete-id="${escapeHtml(id)}" aria-label="删除 ${escapeHtml(meal)} ${escapeHtml(time)} 的记录">删除</button>`
    : '';

  return `<li class="entry${planned ? ' is-planned' : ''}">
      <span class="entry-time num">${escapeHtml(time)}</span>
      <span class="entry-main">
        <span class="entry-items">${summary}${plannedTag}</span>
        ${noteLine}
      </span>
      <span class="entry-totals num">${fmtKcal(totals.kcal)} kcal · ${fmt1(totals.protein)} g 蛋白 · ${fmt1(totals.sodium)} mg 钠</span>
      ${deleteButton}
    </li>`;
}

export function renderRecords(state = {}) {
  const day = state.day || {};
  const groups = buildGroups(state).filter((group) => group.entries.length > 0);

  const dayTotals = day.totals && typeof day.totals === 'object'
    ? {
        kcal: toNumber(day.totals.kcal),
        protein: toNumber(day.totals.protein),
        sodium: toNumber(day.totals.sodium),
      }
    : sumEntries(groups.flatMap((group) => group.entries));

  const header = `<div class="section-head">
      <h2>今日记录</h2>
      <div class="section-total num">合计 ${fmtKcal(dayTotals.kcal)} kcal · 蛋白 ${fmt1(dayTotals.protein)} g · 钠 ${fmt1(dayTotals.sodium)} mg</div>
    </div>`;

  if (groups.length === 0) {
    return `${header}<p class="empty">今天还没记。跟右边的助手说一句「中午吃了十个饺子」就行。</p>`;
  }

  const body = groups
    .map((group) => {
      const totals = sumEntries(group.entries);
      const rows = group.entries.map((entry) => renderEntry(entry, group.meal)).join('');
      return `<div class="meal-group">
        <div class="meal-head">
          <h3>${escapeHtml(group.meal)}</h3>
          <span class="num meal-total">${fmtKcal(totals.kcal)} kcal</span>
        </div>
        <ul class="entry-list">${rows}</ul>
      </div>`;
    })
    .join('');

  return `${header}${body}`;
}

// 事件委托：删除按钮由容器统一处理，重渲染后无需重新绑定。
export function bindRecords(root, actions = {}) {
  if (!root || typeof root.addEventListener !== 'function') return;
  root.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const button = target.closest('[data-delete-id]');
    if (!button || !root.contains(button)) return;
    const id = button.getAttribute('data-delete-id');
    if (!id) return;
    const handler = actions.delete || actions.deleteEntry;
    if (typeof handler === 'function') handler(id, event);
  });
}
