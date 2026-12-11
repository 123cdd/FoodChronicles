// 设置抽屉：档案 / AI 配置 / 数据备份。纯函数渲染 + 事件委托绑定。
// 顶层不访问 DOM；Key 永远不回显，输入框恒为空。

import { api } from '../api.js';
import { escapeHtml, fmt1, fmtKcal } from '../format.js';

const SEX_OPTIONS = [
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
];

const GOAL_OPTIONS = [
  { value: 'cut', label: '减脂' },
  { value: 'maintain', label: '维持' },
  { value: 'bulk', label: '增肌' },
];

const ACTIVITY_OPTIONS = [
  { value: 1.2, label: '久坐' },
  { value: 1.375, label: '轻度' },
  { value: 1.55, label: '中度' },
  { value: 1.725, label: '高强度' },
];

function valueOf(value) {
  return value === null || value === undefined ? '' : String(value);
}

function option(value, label, selected) {
  return `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function selectOptions(options, current) {
  return options
    .map((item) => option(item.value, item.label, String(item.value) === String(current)))
    .join('');
}

function numberInput(name, label, value, { min = 0, step = 1, placeholder = '' } = {}) {
  return `<label class="field">${escapeHtml(label)}
      <input name="${name}" type="number" inputmode="decimal" min="${min}" step="${step}" value="${escapeHtml(valueOf(value))}" placeholder="${escapeHtml(placeholder)}">
    </label>`;
}

function formulaText(targets) {
  const formula = targets && typeof targets.formula === 'string' ? targets.formula : '';
  if (!formula) return '';
  return formula.includes('实际以身体反馈为准') ? formula : `${formula}，实际以身体反馈为准`;
}

function targetSummary(targets) {
  if (!targets || !targets.kcal) return '';
  const kcalLower = targets.kcal.lower ?? 1800;
  const kcalUpper = targets.kcal.upper ?? 1900;
  const proteinLower = targets.protein && targets.protein.lower != null ? targets.protein.lower : 70;
  const sodiumMax = targets.sodium && targets.sodium.max != null ? targets.sodium.max : 2000;
  return `目标 ${fmtKcal(kcalLower)}–${fmtKcal(kcalUpper)} kcal · 蛋白 ≥${fmt1(proteinLower)} g · 钠 ≤${fmtKcal(sodiumMax)} mg`;
}

export function renderSettings(state = {}) {
  const profile = state.profile || {};
  const targets = state.targets || {};
  const config = state.config && typeof state.config === 'object' ? state.config : (state.ai || {});
  const hasKey = Boolean(config.has_key);
  const baseUrl = valueOf(config.base_url);
  const model = valueOf(config.model);
  const formula = formulaText(targets);
  const summary = targetSummary(targets);

  const sex = valueOf(profile.sex);
  const goal = valueOf(profile.goal) || 'cut';
  const activity = valueOf(profile.activity) || '1.2';
  const proteinPerKg = profile.protein_per_kg === null || profile.protein_per_kg === undefined
    ? 1.5
    : profile.protein_per_kg;

  return `<div class="drawer-overlay" data-action="close" aria-hidden="true"></div>
    <aside class="drawer" role="dialog" aria-modal="false" aria-label="设置">
      <header class="drawer-head">
        <h2>设置</h2>
        <button type="button" class="icon-btn" data-action="close" aria-label="关闭设置">×</button>
      </header>
      <div class="drawer-body">
        <section class="settings-section">
          <h3>身体档案</h3>
          <form id="profile-form" class="field-grid" autocomplete="off">
            <label class="field">性别
              <select name="sex">${option('', '未填', !sex)}${selectOptions(SEX_OPTIONS, sex)}</select>
            </label>
            ${numberInput('age', '年龄', profile.age, { min: 0, step: 1, placeholder: '岁' })}
            ${numberInput('height_cm', '身高 cm', profile.height_cm, { min: 0, step: 0.1, placeholder: 'cm' })}
            ${numberInput('weight_kg', '体重 kg', profile.weight_kg, { min: 0, step: 0.1, placeholder: 'kg' })}
            <label class="field">目标
              <select name="goal">${selectOptions(GOAL_OPTIONS, goal)}</select>
            </label>
            <label class="field">活动量
              <select name="activity">${selectOptions(ACTIVITY_OPTIONS, activity)}</select>
            </label>
            ${numberInput('protein_per_kg', '蛋白质系数', proteinPerKg, { min: 0, step: 0.1, placeholder: '1.5' })}
            <div class="field field-wide form-actions">
              <button type="button" class="btn" data-action="save-profile">保存档案</button>
            </div>
          </form>
          ${summary ? `<p class="setting-summary num">${escapeHtml(summary)}</p>` : ''}
          ${formula ? `<p class="formula">${escapeHtml(formula)}</p>` : ''}
        </section>

        <section class="settings-section">
          <h3>AI 配置</h3>
          <form id="ai-form" class="field-grid" autocomplete="off">
            <label class="field field-wide">接口地址
              <input name="base_url" type="url" value="${escapeHtml(baseUrl)}" placeholder="https://api.example.com/v1">
            </label>
            <label class="field field-wide">模型
              <input name="model" type="text" value="${escapeHtml(model)}" placeholder="gpt-4o-mini">
            </label>
            <label class="field field-wide">Key
              <input name="api_key" type="password" value="" autocomplete="new-password" placeholder="已保存则不填">
            </label>
            <div class="field field-wide form-actions">
              <button type="button" class="btn" data-action="save-config">保存 AI 配置</button>
            </div>
          </form>
          <p class="key-status${hasKey ? ' has-key' : ''}">${hasKey ? 'Key 已保存' : '未设置 Key'}</p>
          ${!baseUrl || !model ? '<p class="hint">未配置 AI：对话功能需要接口地址、模型与 Key。</p>' : ''}
        </section>

        <section class="settings-section">
          <h3>数据</h3>
          <p class="hint">数据保存在本机，可整份备份拷走</p>
          <div class="form-actions">
            <a class="btn btn-secondary" href="${escapeHtml(api.exportUrl())}" download>导出备份</a>
            <label class="btn btn-secondary file-btn">导入备份
              <input type="file" accept=".json,application/json" data-import hidden>
            </label>
          </div>
        </section>
      </div>
    </aside>`;
}

function fromForm(root, formId) {
  const form = root.querySelector(`#${formId}`);
  if (!form) return null;
  const field = (name) => form.querySelector(`[name="${name}"]`);
  const raw = (name) => {
    const input = field(name);
    return input ? String(input.value ?? '').trim() : '';
  };
  const numeric = (name) => {
    const text = raw(name);
    if (text === '') return '';
    const value = Number(text);
    return Number.isFinite(value) ? value : '';
  };
  return { raw, numeric };
}

function readProfile(root) {
  const form = fromForm(root, 'profile-form');
  if (!form) return {};
  const { raw, numeric } = form;
  const profile = {
    age: numeric('age'),
    height_cm: numeric('height_cm'),
    weight_kg: numeric('weight_kg'),
    protein_per_kg: numeric('protein_per_kg'),
  };
  const sex = raw('sex');
  if (sex) profile.sex = sex;
  const goal = raw('goal');
  if (goal) profile.goal = goal;
  const activity = numeric('activity');
  if (activity !== '') profile.activity = activity;
  if (profile.protein_per_kg === '') profile.protein_per_kg = 1.5;
  return profile;
}

function readConfig(root) {
  const form = fromForm(root, 'ai-form');
  if (!form) return {};
  const config = {
    base_url: form.raw('base_url'),
    model: form.raw('model'),
  };
  // 空 Key = 保留服务端已有 Key（占位文案「已保存则不填」）。
  const apiKey = form.raw('api_key');
  if (apiKey) config.api_key = apiKey;
  return config;
}

export function bindSettings(root, actions = {}) {
  if (!root || typeof root.addEventListener !== 'function') return;

  root.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const actionEl = target.closest('[data-action]');
    if (!actionEl || !root.contains(actionEl)) return;

    const action = actionEl.getAttribute('data-action');
    if (action === 'close') {
      if (typeof actions.close === 'function') actions.close(event);
      return;
    }
    if (action === 'save-profile') {
      if (typeof actions.saveProfile === 'function') actions.saveProfile(readProfile(root), event);
      return;
    }
    if (action === 'save-config') {
      if (typeof actions.saveConfig === 'function') actions.saveConfig(readConfig(root), event);
    }
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (!target || typeof target.matches !== 'function') return;
    if (!target.matches('input[type="file"][data-import]')) return;
    const file = target.files && target.files[0];
    if (!file) return;
    if (typeof actions.importFile === 'function') actions.importFile(file, event);
  });

  root.addEventListener('submit', (event) => event.preventDefault());
}
