// 应用引导：唯一允许操作 DOM 的模块。
// week / chat 由并行实现者提供，用动态 import 接入；缺失时渲染占位，不影响今日视图。

import { api } from './api.js';
import { createStateStore } from './state.js';
import { renderOverview } from './components/overview.js';
import { renderRecords, bindRecords } from './components/records.js';
import { renderSettings, bindSettings } from './components/settings.js';

const HEARTBEAT_MS = 2000;
const UNDO_MS = 5000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const store = createStateStore();
const modules = { week: null, chat: null };

let undoEntry = null;
let toastTimer = 0;
let heartbeatTimer = 0;
let heartbeatOnline = true;

function $(selector) {
  return document.querySelector(selector);
}

/* ---------- 日期工具 ---------- */

function parseIso(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toIso(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function shiftIso(value, delta) {
  const date = parseIso(value);
  if (!date) return null;
  date.setDate(date.getDate() + delta);
  return toIso(date);
}

function dateLabelText(date, today) {
  const parsed = parseIso(date);
  if (!parsed) return '今天';
  const text = `${parsed.getMonth() + 1} 月 ${parsed.getDate()} 日 ${WEEKDAYS[parsed.getDay()]}`;
  return date === today ? `今天 · ${text}` : text;
}

/* ---------- 轻提示 ---------- */

function hideToast() {
  const host = $('#toast');
  if (host) host.replaceChildren();
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = 0;
  }
}

function showToast(message, { kind = 'info', actionLabel = '', onAction = null, duration = 4000 } = {}) {
  const host = $('#toast');
  if (!host) return;

  hideToast();
  const item = document.createElement('div');
  item.className = `toast-item toast-${kind}`;
  const text = document.createElement('span');
  text.textContent = String(message == null ? '' : message);
  item.append(text);

  if (actionLabel && typeof onAction === 'function') {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'toast-action';
    action.textContent = actionLabel;
    action.addEventListener('click', () => {
      hideToast();
      onAction();
    });
    item.append(action);
  }

  host.append(item);
  if (duration > 0) {
    toastTimer = window.setTimeout(() => {
      if (host.contains(item)) hideToast();
    }, duration);
  }
}

function showError(err) {
  const message = (err && err.message) || '出了点问题，请稍后再试';
  showToast(message, { kind: 'error', duration: 6000 });
}

/* ---------- 状态与渲染 ---------- */

function collectEntries(state) {
  const found = new Map();
  const groups = (state.day && Array.isArray(state.day.groups) && state.day.groups) || [];
  for (const group of groups) {
    for (const entry of (group && group.entries) || []) {
      if (entry && entry.id) found.set(String(entry.id), entry);
    }
  }
  const flat = (state.day && Array.isArray(state.day.entries) && state.day.entries) || [];
  for (const entry of flat) {
    if (entry && entry.id) found.set(String(entry.id), entry);
  }
  return found;
}

function renderMain(state) {
  const overview = $('#overview');
  if (overview) overview.innerHTML = renderOverview(state);

  const records = $('#records');
  if (records) records.innerHTML = renderRecords(state);
}

function renderWeek(state) {
  const host = $('#week');
  if (!host) return;
  const mod = modules.week;
  if (mod && typeof mod.renderWeek === 'function') {
    host.innerHTML = mod.renderWeek(state);
    return;
  }
  // 并行任务未落地时给出占位，不拖累今日视图。
  host.innerHTML = `<div class="section-head">
      <h2>本周视图</h2>
      <span class="section-note">最近 7 天</span>
    </div>
    <p class="chat-placeholder">本周视图加载中…</p>`;
}

function renderChat(state) {
  const host = $('#chat');
  if (!host) return;
  const mod = modules.chat;
  if (mod && typeof mod.renderChat === 'function') {
    host.innerHTML = mod.renderChat(state);
    return;
  }
  host.innerHTML = `<div class="section-head">
      <h2>AI 对话</h2>
      <span class="section-note">说一句就能记</span>
    </div>
    <p class="chat-placeholder">对话模块加载中…</p>`;
}

function renderDatebar(state) {
  const button = $('#date-label');
  const time = button && button.querySelector('time');
  const date = state.date || '';
  if (time) {
    time.textContent = dateLabelText(date, state.today);
    if (date) time.setAttribute('datetime', date);
    else time.removeAttribute('datetime');
  }
  if (button) button.setAttribute('aria-label', `选择日期，当前 ${date ? dateLabelText(date, state.today) : '今天'}`);

  const picker = $('#date-picker');
  if (picker) {
    if (state.today) picker.max = state.today;
    if (date && picker.value !== date) picker.value = date;
  }

  const next = $('#next-day');
  if (next) next.disabled = !date || !state.today || date >= state.today;

  const todayBtn = $('#today-btn');
  if (todayBtn) todayBtn.disabled = Boolean(state.today && date === state.today);
}

function renderStatus(state) {
  const dot = $('#status-dot');
  if (!dot) return;
  const text = dot.querySelector('.status-text');
  let mode = 'idle';
  let label = '已连接';
  if (state.status === 'error' || !heartbeatOnline) {
    mode = 'offline';
    label = '离线';
  } else if (state.status === 'loading') {
    mode = 'loading';
    label = '同步中';
  }
  dot.setAttribute('data-state', mode);
  if (text) text.textContent = label;
}

function renderErrorBanner(state) {
  const banner = $('#error-banner');
  if (!banner) return;
  if (state.status !== 'error' || !state.error) {
    banner.hidden = true;
    banner.replaceChildren();
    return;
  }
  banner.hidden = false;
  banner.replaceChildren();
  const text = document.createElement('span');
  text.textContent = `载入失败：${state.error}`;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-small';
  retry.textContent = '重试';
  retry.addEventListener('click', () => {
    refresh();
  });
  banner.append(text, retry);
}

function renderAll() {
  const state = store.get();
  renderMain(state);
  renderWeek(state);
  renderChat(state);
  renderDatebar(state);
  renderStatus(state);
  renderErrorBanner(state);
}

/* ---------- 设置抽屉 ---------- */

function isSettingsOpen() {
  const drawer = $('#settings-drawer');
  return Boolean(drawer && !drawer.hidden);
}

function syncDrawer() {
  const drawer = $('#settings-drawer');
  if (!drawer || drawer.hidden) return;
  drawer.innerHTML = renderSettings(store.get());
}

function openSettings() {
  const drawer = $('#settings-drawer');
  if (!drawer) return;
  drawer.innerHTML = renderSettings(store.get());
  drawer.hidden = false;
  document.body.classList.add('drawer-open');
  const settingsButton = $('#settings-btn');
  if (settingsButton) settingsButton.setAttribute('aria-expanded', 'true');
}

function closeSettings() {
  const drawer = $('#settings-drawer');
  if (!drawer) return;
  drawer.hidden = true;
  drawer.replaceChildren();
  document.body.classList.remove('drawer-open');
  const settingsButton = $('#settings-btn');
  if (settingsButton) settingsButton.setAttribute('aria-expanded', 'false');
}

/* ---------- 数据操作 ---------- */

async function refresh() {
  const date = store.get().date || undefined;
  try {
    await store.load(date);
  } catch (err) {
    showError(err);
  }
}

async function changeDate(nextDate) {
  if (!nextDate || nextDate === store.get().date) return;
  try {
    await store.load(nextDate);
  } catch (err) {
    showError(err);
  }
}

async function handleDelete(id) {
  const entry = collectEntries(store.get()).get(String(id)) || null;
  try {
    await api.deleteEntry(id);
    undoEntry = entry;
    await refresh();
    showToast('已删除，5 秒内可撤销', {
      kind: 'warn',
      actionLabel: '撤销',
      onAction: handleUndo,
      duration: UNDO_MS,
    });
  } catch (err) {
    showError(err);
  }
}

async function handleUndo() {
  const entry = undoEntry;
  undoEntry = null;
  if (!entry) return;
  try {
    await api.addEntry(entry);
    await refresh();
    showToast('已恢复');
  } catch (err) {
    showError(err);
  }
}

async function handleSaveProfile(profile) {
  try {
    const result = await api.saveProfile(profile);
    if (result && typeof result === 'object') {
      const patch = {};
      if (result.profile) patch.profile = result.profile;
      if (result.targets) patch.targets = result.targets;
      if (Object.keys(patch).length) store.set(patch);
    }
    await refresh();
    syncDrawer();
    showToast('档案已保存');
  } catch (err) {
    showError(err);
  }
}

async function handleSaveConfig(config) {
  try {
    await api.saveConfig(config);
    await refresh();
    syncDrawer();
    showToast('AI 配置已保存');
  } catch (err) {
    showError(err);
  }
}

async function handleImport(file) {
  if (!file) return;
  let payload;
  try {
    payload = JSON.parse(await file.text());
  } catch {
    showToast('导入失败：文件不是有效的 JSON', { kind: 'error', duration: 6000 });
    return;
  }
  try {
    await api.importBackup(payload);
    await refresh();
    showToast('已导入备份');
  } catch (err) {
    showError(err);
  }
}

function setChat(messages, pending) {
  const chat = store.get().chat || { messages: [], pending: false };
  store.set({ chat: { ...chat, messages, pending } });
}

async function handleChatSend(message) {
  const text = String(message == null ? '' : message).trim();
  if (!text || store.get().chat.pending) return;
  const date = store.get().date || undefined;
  const messages = [...(store.get().chat.messages || []), { role: 'user', text }];
  setChat(messages, true);

  try {
    const result = await api.chat(text, date);
    const reply = (result && (result.reply || result.message)) || '（没有回复）';
    const warnings = (result && Array.isArray(result.warnings) && result.warnings) || [];
    const applied = result && result.applied;
    const meta = {
      recorded: Number(result && result.recorded) || 0,
      profileUpdated: Boolean(result && result.profileUpdated),
      applied: Boolean(applied && (Array.isArray(applied) ? applied.length : true)),
      warnings,
    };
    setChat([...messages, { role: 'assistant', text: reply, meta }], false);
    await refresh();
  } catch (err) {
    const message = (err && err.message) || '请求失败';
    setChat([...messages, { role: 'assistant', text: `出错了：${message}`, meta: { error: true } }], false);
    showError(err);
  }
}

/* ---------- 事件与心跳 ---------- */

function openDatePicker() {
  const picker = $('#date-picker');
  if (!picker) return;
  if (typeof picker.showPicker === 'function') {
    try {
      picker.showPicker();
      return;
    } catch {
      /* 部分浏览器要求元素可见，退回 focus */
    }
  }
  picker.focus();
  picker.click();
}

function bindAppEvents() {
  const prev = $('#prev-day');
  if (prev) prev.addEventListener('click', () => {
    const current = store.get().date || store.get().today;
    const next = current ? shiftIso(current, -1) : null;
    if (next) changeDate(next);
  });

  const next = $('#next-day');
  if (next) next.addEventListener('click', () => {
    const current = store.get().date || store.get().today;
    const target = current ? shiftIso(current, 1) : null;
    if (target) changeDate(target);
  });

  const todayBtn = $('#today-btn');
  if (todayBtn) todayBtn.addEventListener('click', () => {
    const today = store.get().today;
    if (today) changeDate(today);
  });

  const dateLabel = $('#date-label');
  if (dateLabel) dateLabel.addEventListener('click', openDatePicker);

  const picker = $('#date-picker');
  if (picker) picker.addEventListener('change', () => {
    if (picker.value) changeDate(picker.value);
  });

  const settingsBtn = $('#settings-btn');
  if (settingsBtn) settingsBtn.addEventListener('click', () => {
    if (isSettingsOpen()) closeSettings();
    else openSettings();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isSettingsOpen()) closeSettings();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });

  const records = $('#records');
  if (records) bindRecords(records, { delete: handleDelete });

  const drawer = $('#settings-drawer');
  if (drawer) {
    bindSettings(drawer, {
      close: closeSettings,
      saveProfile: handleSaveProfile,
      saveConfig: handleSaveConfig,
      importFile: handleImport,
    });
  }
}

function bindDynamicModule(name, mod) {
  if (name === 'week' && typeof mod.bindWeek === 'function') {
    const host = $('#week');
    if (host) mod.bindWeek(host, { changeDate });
  }
  if (name === 'chat' && typeof mod.bindChat === 'function') {
    const host = $('#chat');
    if (host) mod.bindChat(host, { send: handleChatSend });
  }
}

function loadDynamicModules() {
  import('./components/week.js')
    .then((mod) => {
      modules.week = mod;
      renderWeek(store.get());
      bindDynamicModule('week', mod);
    })
    .catch(() => {
      modules.week = null;
      renderWeek(store.get());
    });

  import('./components/chat.js')
    .then((mod) => {
      modules.chat = mod;
      renderChat(store.get());
      bindDynamicModule('chat', mod);
    })
    .catch(() => {
      modules.chat = null;
      renderChat(store.get());
    });
}

function startHeartbeat() {
  const beat = () => {
    api
      .heartbeat()
      .then(() => {
        heartbeatOnline = true;
        renderStatus(store.get());
      })
      .catch(() => {
        heartbeatOnline = false;
        renderStatus(store.get());
      });
  };
  beat();
  if (heartbeatTimer) window.clearInterval(heartbeatTimer);
  heartbeatTimer = window.setInterval(() => {
    if (document.hidden) return;
    beat();
  }, HEARTBEAT_MS);
}

function init() {
  store.subscribe(() => renderAll());
  bindAppEvents();
  renderAll();
  loadDynamicModules();
  startHeartbeat();
  refresh();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
