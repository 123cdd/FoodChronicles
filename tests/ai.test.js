// AI 协议、动作解析与对话编排（T-102）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeStore, makeTempDataDir, rmDir, mockFetch, chatResponse, jsonResponse,
} from './helpers.mjs';

const TODAY = '2026-12-11';

function fenced(payload) {
  return '好的，记到午餐了。\n\n```json\n' + JSON.stringify(payload) + '\n```';
}

async function makeChat({ reply, fetchImpl, config = true } = {}) {
  const { store, cleanup: cleanupStore } = await makeStore();
  const { createConfig } = await import('../server/lib/config.js');
  const dataDir = await makeTempDataDir();
  const cfg = await createConfig({ dataDir });
  if (config) {
    await cfg.update({
      base_url: 'https://api.example.com/v1',
      model: 'test-model',
      api_key: 'sk-test',
    });
  }
  const { createChatService } = await import('../server/lib/chat.js');
  const f = fetchImpl ?? mockFetch([chatResponse(reply ?? '好的')]);
  const chat = await createChatService({ store, config: cfg, fetchImpl: f, timeoutMs: 2000 });
  return {
    store, chat, config: cfg, fetchImpl: f,
    async dispose() { await cleanupStore(); await rmDir(dataDir); },
  };
}

test('解析：```json 围栏', async () => {
  const { parseActions } = await import('../server/lib/parser.js');
  const { actions, rest } = parseActions(fenced({
    actions: [{ type: 'add_entry', items: [{ name: '饺子', kcal: 700 }] }],
  }));
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_entry');
  assert.equal(actions[0].items[0].name, '饺子');
  assert.ok(rest.includes('记到午餐'));
  assert.ok(!rest.includes('```'));
});

test('解析：整段就是 JSON', async () => {
  const { parseActions } = await import('../server/lib/parser.js');
  const { actions, rest } = parseActions('{"actions":[{"type":"add_entry","items":[{"name":"苹果","kcal":100}]}]}');
  assert.equal(actions.length, 1);
  assert.equal(rest.trim(), '');
});

test('解析：非 json 围栏与普通花括号不当数据', async () => {
  const { parseActions } = await import('../server/lib/parser.js');
  const { actions, rest } = parseActions('```js\nconst a = {x: 1};\n```\n今天吃了 {两碗饭}');
  assert.equal(actions.length, 0);
  assert.ok(rest.includes('今天吃了'));
});

test('解析：一条消息三样食物（E2）', async () => {
  const { parseActions } = await import('../server/lib/parser.js');
  const { actions } = parseActions(fenced({
    actions: [{
      type: 'add_entry', time: '12:30', meal: '午餐',
      items: [
        { name: '饺子', count: 10, kcal: 700, protein: 35, sodium: 1200 },
        { name: '青菜', grams: 150, kcal: 68, protein: 3.6, sodium: 97 },
        { name: '豆浆', grams: 300, kcal: 90, protein: 9, sodium: 15 },
      ],
    }],
  }));
  assert.equal(actions[0].items.length, 3);
});

test('解析：嵌套对象不被首个 } 截断（X3）', async () => {
  const { parseActions } = await import('../server/lib/parser.js');
  const text = '前面说一句 {"actions":[{"type":"add_entry","items":[{"name":"饺子","meta":{"nested":{"deep":1}},"kcal":700}]}]} 后面再一句';
  const { actions } = parseActions(text);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].items[0].kcal, 700);
  assert.equal(actions[0].items[0].meta.nested.deep, 1);
});

test('解析：多个 JSON 块逐个处理（X2）', async () => {
  const { parseActions } = await import('../server/lib/parser.js');
  const text = fenced({ actions: [{ type: 'add_entry', items: [{ name: '苹果', kcal: 100 }] }] })
    + '\n还有：\n'
    + fenced({ actions: [{ type: 'add_entry', items: [{ name: '香蕉', kcal: 90 }] }] });
  const { actions } = parseActions(text);
  assert.equal(actions.length, 2);
  assert.equal(actions[1].items[0].name, '香蕉');
});

test('解析：坏 JSON 不抛错，返回空动作', async () => {
  const { parseActions } = await import('../server/lib/parser.js');
  const { actions, rest } = parseActions('```json\n{"actions":[{"type":}\n```\n吃好了');
  assert.equal(actions.length, 0);
  assert.ok(rest.includes('吃好了'));
  assert.equal(parseActions('').actions.length, 0);
});

test('prompt：注入日期、当日合计与 json 协议', async () => {
  const { buildSystemPrompt, buildMessages } = await import('../server/lib/prompt.js');
  const p = buildSystemPrompt({
    profile: { sex: 'male', weight_kg: 62 },
    targets: { kcal: { lower: 1800, upper: 1900 }, protein: { target: 93 } },
    date: TODAY,
    today: TODAY,
    totals: { kcal: 1927, protein: 105.8, sodium: 2180 },
    recentEntries: [{ meal: '午餐', items: [{ name: '饺子', kcal: 700 }] }],
  });
  assert.ok(p.includes(TODAY));
  assert.ok(p.includes('1927'));
  assert.ok(p.includes('json'));
  assert.ok(!/undefined|NaN/.test(p), 'prompt 里出现了 undefined/NaN');

  const msgs = buildMessages({ system: p, history: [{ role: 'user', content: '早' }], user: '中午吃了饺子' });
  assert.equal(msgs[0].role, 'system');
  assert.equal(msgs.at(-1).role, 'user');
  assert.equal(msgs.at(-1).content, '中午吃了饺子');
});

test('AI：请求体与鉴权头合规（X4）', async () => {
  const { requestChat } = await import('../server/lib/ai.js');
  const f = mockFetch([chatResponse('好')]);
  const res = await requestChat({
    base_url: 'https://api.example.com/v1/',
    api_key: 'sk-test',
    model: 'test-model',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: f,
  });
  assert.equal(res.content, '好');
  const { url, init } = f.calls[0];
  assert.equal(url, 'https://api.example.com/v1/chat/completions');
  assert.equal(init.headers.Authorization, 'Bearer sk-test');
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'test-model');
  assert.ok(body.max_tokens >= 2000, `max_tokens=${body.max_tokens}`);
  assert.ok(body.temperature >= 0.2 && body.temperature <= 0.5, `temperature=${body.temperature}`);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hi' }]);
});

test('AI：上游错误与超时映射', async () => {
  const { requestChat, AIError } = await import('../server/lib/ai.js');
  await assert.rejects(
    () => requestChat({
      base_url: 'https://api.example.com/v1', api_key: 'k', model: 'm',
      messages: [], fetchImpl: mockFetch([jsonResponse({ error: 'bad key' }, 401)]),
    }),
    (err) => err instanceof AIError && err.code === 'upstream_status' && err.status === 401,
  );
  await assert.rejects(
    () => requestChat({
      base_url: 'https://api.example.com/v1', api_key: 'k', model: 'm',
      messages: [], fetchImpl: mockFetch([new TypeError('fetch failed')]),
    }),
    (err) => err instanceof AIError && err.code === 'network',
  );
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
  await assert.rejects(
    () => requestChat({
      base_url: 'https://api.example.com/v1', api_key: 'k', model: 'm',
      messages: [], fetchImpl: mockFetch([abort]),
    }),
    (err) => err instanceof AIError && err.code === 'timeout',
  );
  await assert.rejects(
    () => requestChat({
      base_url: 'https://api.example.com/v1', api_key: 'k', model: 'm',
      messages: [], fetchImpl: mockFetch([jsonResponse({ choices: [] })]),
    }),
    (err) => err instanceof AIError && err.code === 'empty_response',
  );
});

test('对话：一句话记账，落库并回显（R1/R2/R4）', async () => {
  const h = await makeChat({
    reply: fenced({
      actions: [{
        type: 'add_entry', date: TODAY, time: '12:30', meal: '午餐',
        items: [{ name: '饺子', count: 10, kcal: 700, protein: 35, sodium: 1200 }],
      }],
    }),
  });
  try {
    const r = await h.chat.handleMessage({ message: '中午吃了十个饺子', date: TODAY });
    assert.equal(r.ok, true);
    assert.equal(r.recorded, 1);
    assert.ok(!r.reply.includes('```'), 'reply 不应包含动作块');
    assert.ok(!r.reply.includes('"actions"'));
    const day = await h.store.day(TODAY);
    assert.equal(day.entries.length, 1);
    assert.equal(day.entries[0].meal, '午餐');
    assert.equal(day.totals.kcal, 700);
  } finally {
    await h.dispose();
  }
});

test('对话：日期缺省用当前查看日（E1）', async () => {
  const h = await makeChat({
    reply: fenced({ actions: [{ type: 'add_entry', meal: '早餐', items: [{ name: '豆浆', kcal: 90 }] }] }),
  });
  try {
    await h.chat.handleMessage({ message: '昨天早上喝了豆浆', date: '2026-12-10' });
    const y = await h.store.day('2026-12-10');
    assert.equal(y.entries.length, 1);
    assert.equal((await h.store.day(TODAY)).entries.length, 0);
  } finally {
    await h.dispose();
  }
});

test('对话：一条消息三样食物写成一条 entry 三个 items（E2）', async () => {
  const h = await makeChat({
    reply: fenced({
      actions: [{
        type: 'add_entry', meal: '午餐',
        items: [
          { name: '饺子', kcal: 700 },
          { name: '青菜', kcal: 68 },
          { name: '豆浆', kcal: 90 },
        ],
      }],
    }),
  });
  try {
    const r = await h.chat.handleMessage({ message: '中午吃了饺子青菜和豆浆', date: TODAY });
    assert.equal(r.recorded, 1);
    const day = await h.store.day(TODAY);
    assert.equal(day.entries[0].items.length, 3);
    assert.equal(day.totals.kcal, 858);
  } finally {
    await h.dispose();
  }
});

test('对话：解析失败显示未记录，不写库（R4）', async () => {
  const h = await makeChat({ reply: '```json\n{"actions":[{"type":\n```\n我记好了' });
  try {
    const r = await h.chat.handleMessage({ message: '中午吃了饺子', date: TODAY });
    assert.equal(r.ok, true);
    assert.equal(r.recorded, 0);
    assert.ok(r.errors.length > 0, '应回报解析错误');
    assert.ok(r.warnings.some((w) => /解析|未记录/.test(w)));
    assert.equal((await h.store.day(TODAY)).entries.length, 0);
  } finally {
    await h.dispose();
  }
});

test('对话：update_profile 与 delete_entry', async () => {
  const h = await makeChat({ reply: '收到' });
  try {
    const e = await h.store.addEntry({ date: TODAY, time: '08:00', meal: '早餐', items: [{ name: '粥', kcal: 120 }] });
    const queue = [
      chatResponse(fenced({ actions: [{ type: 'update_profile', profile: { sex: 'male', age: 25, height_cm: 173, weight_kg: 63 } }] })),
      chatResponse(fenced({ actions: [{ type: 'delete_entry', id: e.id }] })),
    ];
    let i = 0;
    const f = mockFetch([() => queue[Math.min(i++, queue.length - 1)]]);
    const { createChatService } = await import('../server/lib/chat.js');
    const chat2 = await createChatService({ store: h.store, config: h.config, fetchImpl: f, timeoutMs: 2000 });

    const r1 = await chat2.handleMessage({ message: '我 25 了，身高 173 体重 63', date: TODAY });
    assert.equal(r1.profileUpdated, true);
    assert.equal((await h.store.getProfile()).weight_kg, 63);

    const r2 = await chat2.handleMessage({ message: '把早上那条删了', date: TODAY });
    assert.equal(r2.applied.some((a) => a.type === 'delete'), true);
    assert.equal((await h.store.day(TODAY)).entries.length, 0);
  } finally {
    await h.dispose();
  }
});

test('对话：空消息与未配置 AI', async () => {
  const h = await makeChat({ reply: '好' });
  try {
    await assert.rejects(
      () => h.chat.handleMessage({ message: '   ', date: TODAY }),
      (err) => err.code === 'empty_message',
    );
  } finally {
    await h.dispose();
  }
  const h2 = await makeChat({ reply: '好', config: false });
  try {
    await assert.rejects(
      () => h2.chat.handleMessage({ message: '吃了', date: TODAY }),
      (err) => err.code === 'ai_not_configured',
    );
  } finally {
    await h2.dispose();
  }
});

test('对话：上游 500 映射为 upstream_status', async () => {
  const h = await makeChat({ fetchImpl: mockFetch([jsonResponse({ error: 'boom' }, 500)]) });
  try {
    await assert.rejects(
      () => h.chat.handleMessage({ message: '吃了', date: TODAY }),
      (err) => err.code === 'upstream_status' && err.status === 500,
    );
  } finally {
    await h.dispose();
  }
});

test('对话：planned 条目被标记为计划', async () => {
  const h = await makeChat({
    reply: fenced({ actions: [{ type: 'add_entry', meal: '晚餐', planned: true, items: [{ name: '鸡胸肉', kcal: 198 }] }] }),
  });
  try {
    await h.chat.handleMessage({ message: '晚上打算吃鸡胸肉', date: TODAY });
    const day = await h.store.day(TODAY);
    assert.equal(day.entries[0].planned, true);
  } finally {
    await h.dispose();
  }
});
