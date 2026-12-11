// 本周视图与 AI 对话（T-105）。纯字符串渲染，Node 里直接测。
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures.mjs';

test('week：7 根柱、目标区间带、今天标记', async () => {
  const { renderWeek } = await import('../public/js/components/week.js');
  const html = renderWeek(fixture());
  assert.ok(html.includes('本周视图'));
  assert.ok(html.includes('<svg'), '应是 SVG 图');
  const dates = html.match(/data-date="\d{4}-\d{2}-\d{2}"/g) || [];
  assert.equal(dates.length, 7, `柱子数不对：${dates.length}`);
  assert.ok(html.includes('data-date="2026-12-11"'));
  assert.ok(html.includes('目标'), '缺目标区间说明');
  assert.ok(html.includes('1,?927') || html.includes('1927'), '缺今天热量数值');
});

test('week：无记录时仍画 7 根 0 柱', async () => {
  const { renderWeek } = await import('../public/js/components/week.js');
  const f = fixture();
  f.week = f.week.map((d) => ({ ...d, totals: { kcal: 0, protein: 0, sodium: 0 }, count: 0 }));
  const html = renderWeek(f);
  const dates = html.match(/data-date="\d{4}-\d{2}-\d{2}"/g) || [];
  assert.equal(dates.length, 7);
  assert.ok(html.includes('<svg'));
});

test('chat：输入框、标题、记账日期与消息', async () => {
  const { renderChat } = await import('../public/js/components/chat.js');
  const f = fixture();
  f.chat.messages = [
    { role: 'user', text: '中午吃了十个饺子' },
    { role: 'assistant', text: '已经记到午餐了。', meta: '已记录 1 条' },
  ];
  const html = renderChat(f);
  assert.ok(html.includes('AI 对话'));
  assert.ok(html.includes('说一句'), '缺输入框占位文案');
  assert.ok(html.includes('textarea'));
  assert.ok(html.includes('记账日期'));
  assert.ok(html.includes('2026-12-11'));
  assert.ok(html.includes('中午吃了十个饺子'));
  assert.ok(html.includes('已记录 1 条'));
});

test('chat：回复按纯文本渲染（XSS）', async () => {
  const { renderChat } = await import('../public/js/components/chat.js');
  const f = fixture();
  f.chat.messages = [
    { role: 'assistant', text: '<img src=x onerror=alert(1)> <script>alert(2)</script>' },
  ];
  const html = renderChat(f);
  assert.ok(!html.includes('<img'), '不能把回复当 HTML 渲染');
  assert.ok(!html.includes('<script>'), '不能把回复当 HTML 渲染');
});

test('chat：未配置 AI 给出设置入口', async () => {
  const { renderChat } = await import('../public/js/components/chat.js');
  const f = fixture({ ai: { configured: false, has_key: false } });
  const html = renderChat(f);
  assert.ok(html.includes('还没配置 AI'));
  assert.ok(html.includes('去设置'));
  assert.equal(typeof html, 'string');
});

test('chat：发送中禁用输入', async () => {
  const { renderChat } = await import('../public/js/components/chat.js');
  const f = fixture();
  f.chat.pending = true;
  const html = renderChat(f);
  assert.ok(/disabled/.test(html), '发送中应禁用输入');
  assert.ok(html.includes('正在输入'));
});
