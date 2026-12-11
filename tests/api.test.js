// HTTP 层契约（T-103）。用 createApp 起真实服务，不依赖 CLI。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, mockFetch, chatResponse, jsonResponse,
} from './helpers.mjs';

const TODAY = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD 本地时区

test('GET /api/health', async () => {
  const s = await startTestServer();
  try {
    const r = await s.get('/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.app, '食纪');
  } finally {
    await s.close();
  }
});

test('GET /api/state 默认形状', async () => {
  const s = await startTestServer();
  try {
    const r = await s.get('/api/state');
    assert.equal(r.status, 200);
    assert.equal(r.body.date, TODAY);
    assert.equal(r.body.today, TODAY);
    assert.equal(r.body.profile, null);
    assert.equal(r.body.targets.source, 'default');
    assert.equal(r.body.targets.kcal.lower, 1800);
    assert.equal(r.body.day.date, TODAY);
    assert.deepEqual(r.body.day.entries, []);
    assert.equal(r.body.day.groups.length, 5);
    assert.equal(r.body.week.length, 7);
    assert.equal(r.body.week[6].date, TODAY);
    assert.equal(r.body.ai.configured, false);
    assert.equal(r.body.ai.has_key, false);

    const bad = await s.get('/api/state?date=2026-13-40');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'validation');
  } finally {
    await s.close();
  }
});

test('记录：新增、推断餐次、删除、合计', async () => {
  const s = await startTestServer();
  try {
    const r = await s.send('POST', '/api/entries', {
      date: TODAY,
      time: '12:20',
      items: [{ name: '饺子', count: 10, kcal: 700, protein: 35, sodium: 1200 }],
    });
    assert.equal(r.status, 201);
    assert.match(r.body.entry.id, /^[0-9a-f]{8}$/);
    assert.equal(r.body.entry.meal, '午餐');
    assert.equal(r.body.entry.totals.kcal, 700);

    const b = await s.send('POST', '/api/entries', {
      date: TODAY, time: '08:00',
      items: [{ name: '豆浆', kcal: 90, protein: 9, sodium: 15 }],
    });
    assert.equal(b.body.entry.meal, '早餐');

    const c = await s.send('POST', '/api/entries', {
      date: TODAY, time: '22:30',
      items: [{ name: '酸奶', kcal: 72 }],
    });
    assert.equal(c.body.entry.meal, '加餐');

    const state = await s.get(`/api/state?date=${TODAY}`);
    assert.equal(state.body.day.entries.length, 3);
    assert.equal(state.body.day.totals.kcal, 862);
    assert.equal(state.body.day.groups.find((g) => g.meal === '午餐').entries.length, 1);

    const del = await s.send('DELETE', `/api/entries/${r.body.entry.id}`);
    assert.equal(del.status, 200);
    assert.equal(del.body.deleted.id, r.body.entry.id);
    assert.equal((await s.get(`/api/state?date=${TODAY}`)).body.day.totals.kcal, 162);

    const missing = await s.send('DELETE', '/api/entries/deadbeef');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'not_found');
  } finally {
    await s.close();
  }
});

test('记录：非法输入 400 / 超大 413', async () => {
  const s = await startTestServer();
  try {
    const bad = await s.send('POST', '/api/entries', { date: TODAY, items: [] });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'validation');

    const badJson = await fetch(s.base + '/api/entries', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops',
    });
    assert.equal(badJson.status, 400);

    const huge = await fetch(s.base + '/api/entries', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: TODAY, note: 'x'.repeat(1024 * 1024) }),
    });
    assert.equal(huge.status, 413);
  } finally {
    await s.close();
  }
});

test('档案：保存后目标重算（G1/G3）', async () => {
  const s = await startTestServer();
  try {
    const r = await s.send('PUT', '/api/profile', {
      profile: { sex: 'male', age: 24, height_cm: 172, weight_kg: 62, goal: 'cut', activity: 1.2, protein_per_kg: 1.5 },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.targets.source, 'profile');
    assert.equal(r.body.targets.kcal.lower, 1500);
    assert.equal(r.body.targets.kcal.upper, 1600);
    assert.ok(Math.abs(r.body.targets.protein.target - 93) < 0.01);

    const zero = await s.send('PUT', '/api/profile', { profile: { weight_kg: 0 } });
    assert.equal(zero.status, 200);
    assert.equal(zero.body.profile.weight_kg, null);

    const state = await s.get('/api/state');
    assert.equal(state.body.targets.source, 'default');
  } finally {
    await s.close();
  }
});

test('AI 配置：保存后不回显 Key（X5）', async () => {
  const s = await startTestServer();
  try {
    const put = await s.send('PUT', '/api/config', {
      base_url: 'https://api.example.com/v1', model: 'gpt-test', api_key: 'sk-secret-123',
    });
    assert.equal(put.status, 200);
    assert.equal(put.body.has_key, true);
    const text = JSON.stringify(put.body);
    assert.ok(!text.includes('sk-secret'), '响应里不能有 Key');

    const get = await s.get('/api/config');
    assert.equal(get.body.base_url, 'https://api.example.com/v1');
    assert.equal(get.body.model, 'gpt-test');
    assert.equal(get.body.has_key, true);
    assert.ok(!JSON.stringify(get.body).includes('sk-secret'));

    const state = await s.get('/api/state');
    assert.equal(state.body.ai.configured, true);
    assert.ok(!JSON.stringify(state.body).includes('sk-secret'));

    const keep = await s.send('PUT', '/api/config', { model: 'gpt-2' });
    assert.equal(keep.body.has_key, true);

    const clear = await s.send('PUT', '/api/config', { api_key: '' });
    assert.equal(clear.body.has_key, false);

    const bad = await s.send('PUT', '/api/config', { base_url: 'not a url' });
    assert.equal(bad.status, 400);
  } finally {
    await s.close();
  }
});

test('对话：未配置 400，配置后可记账，坏 JSON 未记录', async () => {
  const aiFetch = mockFetch([
    chatResponse('记好了。\n\n```json\n{"actions":[{"type":"add_entry","time":"12:30","meal":"午餐","items":[{"name":"饺子","count":10,"kcal":700,"protein":35,"sodium":1200}]}]}\n```'),
    chatResponse('```json\n{"actions":[{"type":}\n```\n我记好了'),
  ]);
  const s = await startTestServer({ aiFetch });
  try {
    const unconfigured = await s.send('POST', '/api/chat', { message: '中午吃了饺子' });
    assert.equal(unconfigured.status, 400);
    assert.equal(unconfigured.body.error, 'ai_not_configured');

    await s.send('PUT', '/api/config', { base_url: 'https://api.example.com/v1', model: 'gpt-test', api_key: 'sk-x' });

    const empty = await s.send('POST', '/api/chat', { message: '  ' });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error, 'empty_message');

    const ok = await s.send('POST', '/api/chat', { message: '中午吃了十个饺子', date: TODAY });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.recorded, 1);
    assert.equal(ok.body.applied[0].type, 'add');
    assert.ok(!ok.body.reply.includes('```'));

    const day = await s.get(`/api/state?date=${TODAY}`);
    assert.equal(day.body.day.entries.length, 1);
    assert.equal(day.body.day.totals.kcal, 700);

    const badParse = await s.send('POST', '/api/chat', { message: '又吃了点', date: TODAY });
    assert.equal(badParse.status, 200);
    assert.equal(badParse.body.recorded, 0);
    assert.ok(badParse.body.errors.length > 0);
  } finally {
    await s.close();
  }
});

test('对话：上游 502', async () => {
  const aiFetch = mockFetch([jsonResponse({ error: 'boom' }, 500)]);
  const s = await startTestServer({ aiFetch });
  try {
    await s.send('PUT', '/api/config', { base_url: 'https://api.example.com/v1', model: 'm', api_key: 'k' });
    const r = await s.send('POST', '/api/chat', { message: '吃了' });
    assert.equal(r.status, 502);
    assert.equal(r.body.error, 'upstream_status');
  } finally {
    await s.close();
  }
});

test('导出与导入（D2）', async () => {
  const s = await startTestServer();
  try {
    await s.send('PUT', '/api/profile', { profile: { sex: 'female', age: 30, height_cm: 165, weight_kg: 55, goal: 'maintain', activity: 1.375 } });
    await s.send('POST', '/api/entries', { date: TODAY, time: '07:30', meal: '早餐', items: [{ name: '鸡蛋', kcal: 70, protein: 6 }] });

    const res = await fetch(s.base + '/api/export');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /shiji-backup-\d{4}-\d{2}-\d{2}\.json/);
    const dump = await res.json();
    assert.equal(dump.version, 1);
    assert.equal(dump.data.entries.length, 1);

    const imp = await s.send('POST', '/api/import', dump);
    assert.equal(imp.status, 200);
    assert.equal(imp.body.entries, 1);

    const bad = await s.send('POST', '/api/import', { nope: true });
    assert.equal(bad.status, 400);
  } finally {
    await s.close();
  }
});

test('心跳与存活探测', async () => {
  const s = await startTestServer();
  try {
    const r = await s.send('POST', '/api/heartbeat');
    assert.equal(r.status, 200);
    const life = await s.get('/api/life');
    assert.equal(life.body.alive, true);
    assert.ok(life.body.last_heartbeat > 0);
  } finally {
    await s.close();
  }
});

test('静态资源与 404', async () => {
  const s = await startTestServer();
  try {
    const res = await fetch(s.base + '/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('食纪'), '首页应含「食纪」');

    const css = await fetch(s.base + '/css/app.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);

    const missing = await fetch(s.base + '/nope.js');
    assert.equal(missing.status, 404);

    const traversal = await fetch(s.base + '/../package.json');
    assert.equal(traversal.status, 404);

    const api404 = await s.get('/api/nope');
    assert.equal(api404.status, 404);
    assert.equal(api404.body.error, 'not_found');
  } finally {
    await s.close();
  }
});
