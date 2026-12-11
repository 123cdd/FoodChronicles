// 首次启动的示例数据。
// 规格：docs/spec/domain.md 第 6 节；签名：docs/spec/architecture.md 4.3。
import { randomBytes } from 'node:crypto';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function shiftDate(dateText, offset) {
  const [year, month, day] = dateText.split('-').map(Number);
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  date.setDate(date.getDate() + offset);
  return localDate(date);
}

function resolveToday(today) {
  if (today instanceof Date) return localDate(today);
  if (typeof today === 'string' && DATE_RE.test(today)) return today;
  return localDate();
}

function round3(value) {
  return Math.round((value + Math.abs(value) * 1e-12) * 1000) / 1000;
}

function item(name, amount, kcal, protein, sodium) {
  const grams = amount && amount.grams !== undefined ? amount.grams : null;
  const count = amount && amount.count !== undefined ? amount.count : null;
  return { name, grams, count, kcal, protein, sodium };
}

function makeEntry({ date, time, meal, items }) {
  const totals = items.reduce((acc, food) => ({
    kcal: acc.kcal + food.kcal,
    protein: acc.protein + food.protein,
    sodium: acc.sodium + food.sodium,
  }), { kcal: 0, protein: 0, sodium: 0 });
  return {
    id: randomBytes(4).toString('hex'),
    date,
    time,
    meal,
    planned: false,
    note: '',
    items,
    totals: {
      kcal: round3(totals.kcal),
      protein: round3(totals.protein),
      sodium: round3(totals.sodium),
    },
    created_at: new Date(`${date}T${time}:00`).toISOString(),
  };
}

export function buildSeedEntries(today) {
  const todayDate = resolveToday(today);
  const yesterday = shiftDate(todayDate, -1);

  const todayEntries = [
    makeEntry({
      date: todayDate,
      time: '07:30',
      meal: '早餐',
      items: [
        item('全麦面包', { grams: 100 }, 245, 9, 350),
        item('牛奶', { grams: 250 }, 160, 8, 100),
        item('鸡蛋', { count: 2 }, 140, 12, 140),
      ],
    }),
    makeEntry({
      date: todayDate,
      time: '12:20',
      meal: '午餐',
      items: [
        item('饺子', { count: 10 }, 700, 35, 1200),
        item('清炒青菜', { count: 1 }, 80, 4, 80),
      ],
    }),
    makeEntry({
      date: todayDate,
      time: '18:40',
      meal: '晚餐',
      items: [
        item('米饭', { grams: 150 }, 174, 4, 2),
        item('鸡胸肉', { grams: 120 }, 198, 27.8, 60),
        item('西兰花', { grams: 200 }, 68, 5.6, 66),
      ],
    }),
    makeEntry({
      date: todayDate,
      time: '21:10',
      meal: '加餐',
      items: [
        item('苹果', { grams: 200 }, 104, 0.4, 4),
        item('杏仁', { grams: 10 }, 58, 0, 178),
      ],
    }),
  ];

  const yesterdayEntries = [
    makeEntry({
      date: yesterday,
      time: '07:20',
      meal: '早餐',
      items: [
        item('豆浆', { grams: 300 }, 90, 9, 15),
        item('包子', { count: 2 }, 260, 11, 285),
      ],
    }),
    makeEntry({
      date: yesterday,
      time: '12:10',
      meal: '午餐',
      items: [
        item('米饭', { grams: 200 }, 232, 5.4, 3),
        item('红烧牛肉', { grams: 150 }, 350, 36, 1100),
        item('炒青菜', { grams: 150 }, 68, 3.6, 97),
      ],
    }),
    makeEntry({
      date: yesterday,
      time: '18:30',
      meal: '晚餐',
      items: [
        item('米饭', { grams: 150 }, 174, 4, 2),
        item('鸡胸肉', { grams: 70 }, 115.5, 16.3, 35),
        item('西兰花', { grams: 170 }, 51, 4.3, 51),
        item('凉拌汁', { grams: 10 }, 59.5, 0.4, 512),
      ],
    }),
    makeEntry({
      date: yesterday,
      time: '21:00',
      meal: '加餐',
      items: [
        item('酸奶', { grams: 100 }, 72, 4, 50),
        item('香蕉', { grams: 50 }, 22, 1, 1),
        item('海苔', { grams: 2 }, 0, 0, 99),
      ],
    }),
  ];

  return [...yesterdayEntries, ...todayEntries];
}

export async function seedIfEmpty(store, { now } = {}) {
  const seeded = await store.getMeta('seeded');
  if (seeded === true) return { seeded: false };

  const existing = await store.listEntries();
  if (existing.length > 0) return { seeded: false };

  const clock = now instanceof Date
    ? now
    : typeof now === 'function' ? now() : new Date();
  const entries = buildSeedEntries(clock);
  for (const entry of entries) {
    await store.addEntry(entry);
  }
  await store.setMeta('seeded', true);
  return { seeded: true };
}
