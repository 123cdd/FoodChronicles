// 前端组件测试用的状态夹具。
export function fixture(overrides = {}) {
  const base = {
    date: '2026-12-11',
    today: '2026-12-11',
    profile: { sex: 'male', age: 24, height_cm: 172, weight_kg: 62, goal: 'cut', activity: 1.2, protein_per_kg: 1.5 },
    targets: {
      source: 'profile', profileComplete: true,
      bmr: 1580, tdee: 1896,
      kcal: { target: 1546, lower: 1500, upper: 1600 },
      protein: { target: 93, lower: 79.1, upper: 107 },
      sodium: { max: 2000 },
      labels: { sex: '男', goal: '减脂', activity: '久坐' },
      formula: '目标 1500–1600 kcal · 由 体重62kg 估算',
    },
    day: {
      date: '2026-12-11',
      entries: [
        {
          id: 'a1b2c3d4', date: '2026-12-11', time: '07:30', meal: '早餐', planned: false,
          items: [{ name: '全麦面包', grams: 100, kcal: 245, protein: 9, sodium: 350 }],
          totals: { kcal: 245, protein: 9, sodium: 350 },
        },
        {
          id: 'e5f6a7b8', date: '2026-12-11', time: '12:20', meal: '午餐', planned: false,
          items: [{ name: '饺子', count: 10, kcal: 700, protein: 35, sodium: 1200 }],
          totals: { kcal: 700, protein: 35, sodium: 1200 },
        },
      ],
      groups: [
        { meal: '早餐', entries: [], totals: { kcal: 245, protein: 9, sodium: 350 } },
        { meal: '午餐', entries: [], totals: { kcal: 700, protein: 35, sodium: 1200 } },
        { meal: '晚餐', entries: [], totals: { kcal: 0, protein: 0, sodium: 0 } },
        { meal: '加餐', entries: [], totals: { kcal: 0, protein: 0, sodium: 0 } },
        { meal: '睡前', entries: [], totals: { kcal: 0, protein: 0, sodium: 0 } },
      ],
      totals: { kcal: 945, protein: 44, sodium: 1550 },
    },
    week: [
      { date: '2026-12-05', totals: { kcal: 0, protein: 0, sodium: 0 }, count: 0 },
      { date: '2026-12-06', totals: { kcal: 0, protein: 0, sodium: 0 }, count: 0 },
      { date: '2026-12-07', totals: { kcal: 0, protein: 0, sodium: 0 }, count: 0 },
      { date: '2026-12-08', totals: { kcal: 0, protein: 0, sodium: 0 }, count: 0 },
      { date: '2026-12-09', totals: { kcal: 0, protein: 0, sodium: 0 }, count: 0 },
      { date: '2026-12-10', totals: { kcal: 1494, protein: 95, sodium: 2250 }, count: 4 },
      { date: '2026-12-11', totals: { kcal: 1927, protein: 105.8, sodium: 2180 }, count: 4 },
    ],
    ai: { configured: true, has_key: true, base_url: 'https://api.example.com/v1', model: 'gpt-test' },
    config: { base_url: 'https://api.example.com/v1', model: 'gpt-test', has_key: true },
    status: 'idle',
    chat: { messages: [], pending: false },
    toast: null,
  };
  return { ...base, ...overrides };
}
