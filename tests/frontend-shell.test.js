// 前端壳、工具函数、今日概览/记录/设置（T-104）。
// 组件是「纯函数返回 HTML 字符串」，所以可以在 Node 里直接测，不需要浏览器。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { repoRoot } from './helpers.mjs';
import { fixture } from './fixtures.mjs';


test('index.html 结构齐全', async () => {
  const html = await readFile(join(repoRoot, 'public/index.html'), 'utf8');
  for (const id of ['overview', 'records', 'week', 'chat', 'settings-drawer', 'date-label', 'settings-btn']) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺 #${id}`);
  }
  assert.ok(html.includes('js/app.js'), '应引入 js/app.js');
  assert.ok(html.includes('lang="zh-CN"'));
  assert.ok(html.includes('data-testid="overview"'));
});

test('app.css 使用规定的视觉 tokens', async () => {
  const css = await readFile(join(repoRoot, 'public/css/app.css'), 'utf8');
  assert.ok(css.includes('#1F3864'), '缺少主色 #1F3864');
  assert.ok(css.includes('#2E5A88'));
  assert.ok(css.includes('#F4F6F9') || css.toUpperCase().includes('#F4F6F9'.toUpperCase()));
  assert.ok(css.includes('--ink'));
  assert.ok(css.includes('border-radius'));
});

test('format：数字与状态', async () => {
  const fmt = await import('../public/js/format.js');
  assert.equal(fmt.fmtKcal(1927), '1927');
  assert.equal(fmt.fmtKcal(1927.4), '1927');
  assert.equal(fmt.fmt1(105.8), '105.8');
  assert.equal(fmt.fmt1(44), '44.0');
  const f = fixture();
  assert.equal(fmt.statusOf('kcal', 1200, f.targets), 'low');
  assert.equal(fmt.statusOf('kcal', 1550, f.targets), 'ok');
  assert.equal(fmt.statusOf('kcal', 2000, f.targets), 'high');
  assert.equal(fmt.statusOf('protein', 70, f.targets), 'low');
  assert.equal(fmt.statusOf('protein', 80, f.targets), 'ok');
  assert.equal(fmt.statusOf('sodium', 1900, f.targets), 'ok');
  assert.equal(fmt.statusOf('sodium', 2200, f.targets), 'high');
  assert.equal(fmt.statusClass('ok'), 'is-ok');
  assert.equal(fmt.statusClass('high'), 'is-high');
  const tip = fmt.tipText('kcal', 1200, f.targets);
  assert.ok(tip.includes('300'), `还差 300 千卡，实际：${tip}`);
  assert.ok(fmt.tipText('sodium', 2200, f.targets).includes('200'));
  assert.ok(Array.isArray(fmt.mealOrder) && fmt.mealOrder[0] === '早餐');
});

test('api.js 暴露全部接口方法', async () => {
  const { api } = await import('../public/js/api.js');
  for (const k of ['getState', 'addEntry', 'deleteEntry', 'saveProfile', 'getConfig',
    'saveConfig', 'chat', 'exportUrl', 'importBackup', 'heartbeat']) {
    assert.equal(typeof api[k], 'function', `api.${k} 缺失`);
  }
  assert.equal(api.exportUrl(), '/api/export');
});

test('state store：set 触发订阅', async () => {
  const { createStateStore } = await import('../public/js/state.js');
  const store = createStateStore();
  let hits = 0;
  store.subscribe(() => { hits += 1; });
  store.set({ date: '2026-12-10' });
  assert.equal(store.get().date, '2026-12-10');
  assert.ok(hits >= 1);
});

test('overview：数值、目标与状态类', async () => {
  const { renderOverview } = await import('../public/js/components/overview.js');
  const html = renderOverview(fixture());
  assert.ok(html.includes('今日概览'));
  assert.ok(html.includes('热量'));
  assert.ok(html.includes('蛋白质'));
  assert.ok(html.includes('钠'));
  assert.ok(/1,?927/.test(html), '热量数字缺失');
  assert.ok(/1,?500|1500/.test(html), '热量下限缺失');
  assert.ok(/1,?600|1600/.test(html), '热量上限缺失');
  assert.ok(html.includes('79.1'), '蛋白质达标线缺失');
  assert.ok(html.includes('2000'), '钠上限缺失');
  assert.ok(/is-ok|is-low|is-high/.test(html), '缺状态类名');
});

test('overview：档案为空给提示', async () => {
  const { renderOverview } = await import('../public/js/components/overview.js');
  const f = fixture({ profile: null });
  f.targets = { ...f.targets, source: 'default', profileComplete: false };
  const html = renderOverview(f);
  assert.ok(html.includes('去设置里填一下身高体重'), '缺档案提示缺失');
});

test('records：分组、条目、删除按钮与计划标签', async () => {
  const mod = await import('../public/js/components/records.js');
  const f = fixture();
  f.day.groups[0].entries = [f.day.entries[0]];
  f.day.groups[1].entries = [f.day.entries[1]];
  const html = mod.renderRecords(f);
  assert.ok(html.includes('今日记录'));
  assert.ok(html.includes('早餐'));
  assert.ok(html.includes('午餐'));
  assert.ok(html.includes('饺子'));
  assert.ok(html.includes('全麦面包'));
  assert.ok(html.includes('data-delete-id="e5f6a7b8"') || html.includes('data-id="e5f6a7b8"'), '删除按钮缺少 id');
  assert.ok(/aria-label="删除/.test(html), '删除按钮缺少 aria-label');

  const planned = fixture();
  planned.day.entries[0].planned = true;
  planned.day.groups[0].entries = [planned.day.entries[0]];
  planned.day.groups[1].entries = [planned.day.entries[1]];
  assert.ok(mod.renderRecords(planned).includes('计划'));
  assert.equal(typeof mod.bindRecords, 'function');
});

test('records：空态文案', async () => {
  const { renderRecords } = await import('../public/js/components/records.js');
  const f = fixture();
  f.day.entries = [];
  f.day.groups = f.day.groups.map((g) => ({ ...g, entries: [] }));
  f.day.totals = { kcal: 0, protein: 0, sodium: 0 };
  assert.ok(renderRecords(f).includes('今天还没记'));
});

test('settings：表单字段与 Key 不回显', async () => {
  const mod = await import('../public/js/components/settings.js');
  const html = mod.renderSettings(fixture());
  assert.ok(html.includes('设置'));
  assert.ok(html.includes('接口地址'));
  assert.ok(html.includes('模型'));
  assert.ok(html.includes('保存档案'));
  assert.ok(html.includes('保存 AI 配置'));
  assert.ok(html.includes('type="password"'), 'Key 输入框应为 password');
  assert.ok(html.includes('已保存') || html.includes('Key 已保存'));
  assert.ok(!html.includes('sk-test'), '不能回显 Key');
  assert.equal(typeof mod.bindSettings, 'function');

  const noKey = mod.renderSettings(fixture({ config: { base_url: '', model: '', has_key: false } }));
  assert.ok(noKey.includes('未设置') || noKey.includes('未配置'));
});
