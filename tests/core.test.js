// 领域与存储的契约测试（T-101）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStore, rmDir, makeTempDataDir } from './helpers.mjs';

const PROFILE = {
  sex: 'male', age: 24, height_cm: 172, weight_kg: 62,
  goal: 'cut', activity: 1.2, protein_per_kg: 1.5,
};

const near = (actual, expected, eps = 0.05) =>
  assert.ok(Math.abs(Number(actual) - expected) <= eps,
    `期望 ${expected}，实际 ${actual}`);

test('目标：未填档案回落到 1800–1900 / ≥70g / ≤2000mg', async () => {
  const { computeTargets, isProfileComplete } = await import('../server/lib/targets.js');
  assert.equal(isProfileComplete(null), false);
  const t = computeTargets(null);
  assert.equal(t.source, 'default');
  assert.equal(t.profileComplete, false);
  assert.equal(t.kcal.lower, 1800);
  assert.equal(t.kcal.upper, 1900);
  assert.equal(t.protein.lower, 70);
  assert.equal(t.protein.upper, 80.5);
  assert.equal(t.sodium.max, 2000);
  assert.ok(t.labels.kcal.line.includes('1800'));
});

test('目标：男性减脂档案按公式重算', async () => {
  const { computeTargets, isProfileComplete } = await import('../server/lib/targets.js');
  assert.equal(isProfileComplete(PROFILE), true);
  const t = computeTargets(PROFILE);
  assert.equal(t.source, 'profile');
  near(t.bmr, 1580, 0.1);      // 620 + 1075 − 120 + 5
  near(t.tdee, 1896, 0.1);     // 1580 × 1.2
  near(t.kcal.target, 1546, 0.01);
  assert.equal(t.kcal.lower, 1500);   // round10(1546−50)
  assert.equal(t.kcal.upper, 1600);
  near(t.protein.target, 93, 0.01);   // 62 × 1.5
  near(t.protein.lower, 79.1, 0.01);
  near(t.protein.upper, 107, 0.01);
});

test('目标：女性维持档', async () => {
  const { computeTargets } = await import('../server/lib/targets.js');
  const t = computeTargets({
    sex: 'female', age: 30, height_cm: 165, weight_kg: 55,
    goal: 'maintain', activity: 1.375, protein_per_kg: 1.5,
  });
  near(t.bmr, 1270.3, 0.1);
  near(t.tdee, 1746.6, 0.1);
  near(t.kcal.target, 1746.6, 0.05);
  assert.equal(t.kcal.lower, 1700);
  assert.equal(t.kcal.upper, 1800);
  near(t.protein.target, 82.5, 0.01);
  near(t.protein.lower, 70.1, 0.01);
  near(t.protein.upper, 94.9, 0.01);
});

test('目标：下限不低于 1400 / 1200', async () => {
  const { computeTargets } = await import('../server/lib/targets.js');
  const m = computeTargets({ sex: 'male', age: 70, height_cm: 170, weight_kg: 60, goal: 'cut', activity: 1.2 });
  assert.ok(m.kcal.lower >= 1400, `男性下限 ${m.kcal.lower}`);
  assert.equal(m.kcal.upper, m.kcal.lower + 100);
  const f = computeTargets({ sex: 'female', age: 70, height_cm: 140, weight_kg: 30, goal: 'cut', activity: 1.2 });
  assert.ok(f.kcal.lower >= 1200, `女性下限 ${f.kcal.lower}`);
  assert.equal(f.kcal.upper, f.kcal.lower + 100);
});

test('目标：状态判定与悬停文案', async () => {
  const { computeTargets, statusOf, tipText, statusClass } = await import('../server/lib/targets.js');
  const t = computeTargets(PROFILE);
  assert.equal(statusOf('kcal', 1000, t), 'low');
  assert.equal(statusOf('kcal', 1550, t), 'ok');
  assert.equal(statusOf('kcal', 2500, t), 'high');
  assert.equal(statusOf('protein', 80, t), 'low');
  assert.equal(statusOf('protein', 95, t), 'ok');
  assert.equal(statusOf('sodium', 2100, t), 'high');
  assert.equal(statusClass('ok'), 'is-ok');
  assert.equal(statusClass('low'), 'is-low');
  const tip = tipText('kcal', 2500, t);
  assert.ok(typeof tip === 'string' && tip.length > 4, '悬停文案不能为空');
  assert.ok(!/undefined|NaN/.test(tip));
});

test('存储：首次启动为空，档案可存可读', async () => {
  const { store, cleanup } = await makeStore();
  try {
    assert.equal(await store.getProfile(), null);
    const saved = await store.saveProfile(PROFILE);
    assert.equal(saved.weight_kg, 62);
    assert.ok(saved.updated_at);
    const again = await store.getProfile();
    assert.equal(again.height_cm, 172);
  } finally {
    await cleanup();
  }
});

test('存储：体重 0 与空串视为未填，不抛错', async () => {
  const { store, cleanup } = await makeStore();
  try {
    await store.saveProfile({ ...PROFILE, weight_kg: 0 });
    const p = await store.getProfile();
    assert.equal(p.weight_kg, null);
    await store.saveProfile({ ...PROFILE, weight_kg: '' });
    assert.equal((await store.getProfile()).weight_kg, null);
  } finally {
    await cleanup();
  }
});

test('存储：增删记录与按日汇总', async () => {
  const { store, cleanup } = await makeStore();
  const date = '2026-12-11';
  try {
    const a = await store.addEntry({
      date, time: '07:30', meal: '早餐',
      items: [
        { name: '全麦面包', grams: 100, kcal: 245, protein: 9, sodium: 350 },
        { name: '牛奶', grams: 250, kcal: 160, protein: 8, sodium: 100 },
      ],
    });
    assert.match(a.id, /^[0-9a-f]{8}$/);
    near(a.totals.kcal, 405, 0.001);
    near(a.totals.protein, 17, 0.001);
    near(a.totals.sodium, 450, 0.001);

    const b = await store.addEntry({
      date, time: '12:20', meal: '午餐',
      items: [{ name: '饺子', count: 10, kcal: 700, protein: 35, sodium: 1200 }],
    });

    const day = await store.day(date);
    assert.equal(day.entries.length, 2);
    near(day.totals.kcal, 1105, 0.001);
    near(day.totals.protein, 52, 0.001);
    near(day.totals.sodium, 1650, 0.001);
    assert.equal(day.groups[0].meal, '早餐');
    assert.equal(day.groups.find((g) => g.meal === '午餐').entries[0].id, b.id);

    assert.equal(await store.deleteEntry(a.id), true);
    assert.equal(await store.deleteEntry(a.id), false);
    near((await store.day(date)).totals.kcal, 700, 0.001);

    const empty = await store.day('2026-01-01');
    assert.equal(empty.entries.length, 0);
    assert.equal(empty.totals.kcal, 0);
  } finally {
    await cleanup();
  }
});

test('存储：校验非法输入', async () => {
  const { store, cleanup } = await makeStore();
  try {
    await assert.rejects(() => store.addEntry({ date: '2026-13-01', items: [{ name: 'x', kcal: 1 }] }), /日期/);
    await assert.rejects(() => store.addEntry({ date: '2026-12-11', items: [] }), /食物/);
    await assert.rejects(() => store.addEntry({ date: '2026-12-11', items: [{ name: '', kcal: 1 }] }), /名称/);
    await assert.rejects(() => store.addEntry({ date: '2026-12-11', items: [{ name: 'x', kcal: -1 }] }), /非负|大于等于 0/);
    await assert.rejects(() => store.addEntry({ date: '2026-12-11', meal: '宵夜', items: [{ name: 'x', kcal: 1 }] }), /餐次/);
  } finally {
    await cleanup();
  }
});

test('存储：重启后数据还在（D1）', async () => {
  const dataDir = await makeTempDataDir();
  try {
    const { createStore } = await import('../server/lib/store.js');
    const s1 = await createStore({ dataDir });
    await s1.init();
    await s1.saveProfile(PROFILE);
    const e = await s1.addEntry({ date: '2026-12-10', time: '12:00', meal: '午餐', items: [{ name: '米饭', kcal: 200 }] });

    const s2 = await createStore({ dataDir });
    await s2.init();
    assert.equal((await s2.getProfile()).weight_kg, 62);
    assert.equal((await s2.listEntries()).length, 1);
    assert.equal((await s2.listEntries())[0].id, e.id);
  } finally {
    await rmDir(dataDir);
  }
});

test('存储：导出可导入新库（D2）', async () => {
  const src = await makeStore();
  const dstDir = await makeTempDataDir();
  try {
    await src.store.saveProfile(PROFILE);
    await src.store.addEntry({ date: '2026-12-11', time: '07:30', meal: '早餐', items: [{ name: '鸡蛋', kcal: 70, protein: 6 }] });
    await src.store.addEntry({ date: '2026-12-11', time: '12:20', meal: '午餐', items: [{ name: '饺子', kcal: 700, protein: 35 }] });

    const dump = await src.store.exportData();
    assert.equal(dump.version, 1);
    assert.ok(dump.exported_at);
    assert.equal(dump.data.entries.length, 2);
    assert.equal(dump.data.profile.weight_kg, 62);

    const { createStore } = await import('../server/lib/store.js');
    const dst = await createStore({ dataDir: dstDir });
    await dst.init();
    const res = await dst.importData(dump);
    assert.equal(res.ok, true);
    assert.equal(res.entries, 2);
    assert.equal((await dst.getProfile()).weight_kg, 62);
    near((await dst.day('2026-12-11')).totals.kcal, 770, 0.001);

    // 也接受扁平形状
    const dst2 = await createStore({ dataDir: (await makeTempDataDir()) });
    await dst2.init();
    const res2 = await dst2.importData({ version: 1, profile: PROFILE, entries: dump.data.entries });
    assert.equal(res2.entries, 2);
  } finally {
    await src.cleanup();
    await rmDir(dstDir);
  }
});

test('种子：昨天/今天合计精确（AUTO）', async () => {
  const { buildSeedEntries } = await import('../server/lib/seed.js');
  const today = '2026-12-11';
  const entries = buildSeedEntries(today);
  assert.ok(entries.length >= 6, `种子条目太少：${entries.length}`);
  const days = new Set(entries.map((e) => e.date));
  assert.ok(days.has(today));
  assert.ok(days.has('2026-12-10'));

  const sum = (date) => entries
    .filter((e) => e.date === date)
    .reduce((acc, e) => ({
      kcal: acc.kcal + e.items.reduce((s, i) => s + i.kcal, 0),
      protein: acc.protein + e.items.reduce((s, i) => s + i.protein, 0),
      sodium: acc.sodium + e.items.reduce((s, i) => s + i.sodium, 0),
    }), { kcal: 0, protein: 0, sodium: 0 });

  const y = sum('2026-12-10');
  near(y.kcal, 1494, 0.5);
  near(y.protein, 95, 0.5);
  near(y.sodium, 2250, 0.5);
  const t = sum(today);
  near(t.kcal, 1927, 0.5);
  near(t.protein, 105.8, 0.5);
  near(t.sodium, 2180, 0.5);
});

test('种子：只写一次，不覆盖用户数据', async () => {
  const { store, cleanup } = await makeStore();
  try {
    const { seedIfEmpty } = await import('../server/lib/seed.js');
    const first = await seedIfEmpty(store);
    assert.ok(first.seeded);
    const before = (await store.listEntries()).length;
    const second = await seedIfEmpty(store);
    assert.equal(second.seeded, false);
    assert.equal((await store.listEntries()).length, before);
    await store.addEntry({ date: '2026-12-11', time: '07:30', meal: '早餐', items: [{ name: '鸡蛋', kcal: 70 }] });
    const third = await seedIfEmpty(store);
    assert.equal(third.seeded, false);
    assert.equal((await store.listEntries()).length, before + 1);
  } finally {
    await cleanup();
  }
});
