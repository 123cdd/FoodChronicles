// JSON 数据存取：档案、记录、按日/周汇总、导入导出。
// 规格：docs/spec/architecture.md 4.2、docs/spec/domain.md 第 1、4 节。
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';

export const MEALS = ['早餐', '午餐', '晚餐', '加餐', '睡前'];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID_RE = /^[0-9a-f]{8}$/;
const PROFILE_KEYS = ['sex', 'age', 'height_cm', 'weight_kg', 'goal', 'activity', 'protein_per_kg'];

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.code = 'validation';
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localTime(date = new Date()) {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function parseLocalDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  return date;
}

function checkDate(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const match = DATE_RE.exec(text);
  if (!match) {
    throw new ValidationError(`日期不合法：${String(value)}（应为 YYYY-MM-DD）`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(2000, 0, 1, 12);
  probe.setFullYear(year, month - 1, day);
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) {
    throw new ValidationError(`日期不合法：${text}`);
  }
  return text;
}

function checkTime(value) {
  if (typeof value !== 'string' || !TIME_RE.test(value)) {
    throw new ValidationError(`时间不合法：${String(value)}（应为 HH:MM）`);
  }
  return value;
}

function inferMeal(time) {
  const hour = Number(time.slice(0, 2));
  if (hour < 10) return '早餐';
  if (hour < 15) return '午餐';
  if (hour < 21) return '晚餐';
  return '加餐';
}

function round3(value) {
  return Math.round((value + Math.abs(value) * 1e-12) * 1000) / 1000;
}

function numericAmount(value, label, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new ValidationError(`${label}必须大于等于 0（非负）`);
  }
  return number;
}

function normalizeItem(raw, index) {
  if (!isPlainObject(raw)) {
    throw new ValidationError(`第 ${index + 1} 个食物缺少名称`);
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) {
    throw new ValidationError(`第 ${index + 1} 个食物的名称不能为空`);
  }
  return {
    name,
    grams: numericAmount(raw.grams, `食物「${name}」的克数`, null),
    count: numericAmount(raw.count, `食物「${name}」的数量`, null),
    kcal: numericAmount(raw.kcal, `食物「${name}」的热量`, 0),
    protein: numericAmount(raw.protein, `食物「${name}」的蛋白质`, 0),
    sodium: numericAmount(raw.sodium, `食物「${name}」的钠`, 0),
  };
}

function totalsOfItems(items) {
  const totals = { kcal: 0, protein: 0, sodium: 0 };
  for (const item of items) {
    totals.kcal += item.kcal;
    totals.protein += item.protein;
    totals.sodium += item.sodium;
  }
  return {
    kcal: round3(totals.kcal),
    protein: round3(totals.protein),
    sodium: round3(totals.sodium),
  };
}

function sumTotals(entries) {
  const totals = { kcal: 0, protein: 0, sodium: 0 };
  for (const entry of entries) {
    const entryTotals = entry && entry.totals ? entry.totals : {};
    totals.kcal += Number(entryTotals.kcal) || 0;
    totals.protein += Number(entryTotals.protein) || 0;
    totals.sodium += Number(entryTotals.sodium) || 0;
  }
  return {
    kcal: round3(totals.kcal),
    protein: round3(totals.protein),
    sodium: round3(totals.sodium),
  };
}

function compareEntries(a, b) {
  return String(a.date).localeCompare(String(b.date))
    || String(a.time).localeCompare(String(b.time))
    || String(a.created_at).localeCompare(String(b.created_at))
    || String(a.id).localeCompare(String(b.id));
}

function randomId(used) {
  let id = randomBytes(4).toString('hex');
  while (used.has(id)) id = randomBytes(4).toString('hex');
  return id;
}

function cloneValue(value) {
  if (value === null || typeof value !== 'object') return value;
  return structuredClone(value);
}

function normalizeProfileFields(input, base) {
  if (!isPlainObject(input)) throw new ValidationError('档案格式不正确');
  const profile = { ...base };
  for (const key of PROFILE_KEYS) {
    if (!(key in input) || input[key] === undefined) continue;
    const value = input[key];
    if (key === 'sex' || key === 'goal') {
      profile[key] = value === '' || value === null ? null : String(value);
      continue;
    }
    if (value === '' || value === null || value === 0) {
      profile[key] = null;
      continue;
    }
    const number = Number(value);
    if (!Number.isFinite(number)) {
      throw new ValidationError(`档案字段 ${key} 必须是数字`);
    }
    profile[key] = number;
  }
  return profile;
}

function emptyDb(now) {
  return {
    version: 1,
    meta: { seeded: false, created_at: now.toISOString() },
    profile: null,
    entries: [],
  };
}

function normalizeDb(raw, now) {
  const source = isPlainObject(raw) ? raw : {};
  const meta = isPlainObject(source.meta) ? { ...source.meta } : {};
  if (typeof meta.seeded !== 'boolean') meta.seeded = meta.seeded === true;
  if (!meta.created_at) meta.created_at = now.toISOString();
  return {
    version: 1,
    meta,
    profile: isPlainObject(source.profile) ? source.profile : null,
    entries: Array.isArray(source.entries) ? source.entries.filter(isPlainObject) : [],
  };
}

function cloneDb(db) {
  return {
    version: 1,
    meta: { ...db.meta },
    profile: db.profile ? cloneValue(db.profile) : null,
    entries: db.entries.map(cloneValue),
  };
}

let tmpCounter = 0;

async function writeJsonAtomic(file, value) {
  const dir = dirname(file);
  await mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.${tmpCounter += 1}.tmp`;
  try {
    await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

function normalizeEntry(input, usedIds, now) {
  if (!isPlainObject(input)) throw new ValidationError('记录格式不正确（日期不能为空）');
  if (input.date === undefined || input.date === null || input.date === '') {
    throw new ValidationError('日期不能为空');
  }
  const date = checkDate(input.date);

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new ValidationError('食物列表不能为空，至少需要记录一种食物');
  }
  const items = input.items.map((raw, index) => normalizeItem(raw, index));

  const time = input.time === undefined || input.time === null || input.time === ''
    ? localTime(now())
    : checkTime(input.time);

  let meal;
  if (input.meal === undefined || input.meal === null || input.meal === '') {
    meal = inferMeal(time);
  } else {
    if (!MEALS.includes(input.meal)) {
      throw new ValidationError(`餐次不合法：${String(input.meal)}，只能是 ${MEALS.join(' / ')}`);
    }
    meal = input.meal;
  }

  let id;
  if (typeof input.id === 'string' && ID_RE.test(input.id) && !usedIds.has(input.id)) {
    id = input.id;
  } else {
    id = randomId(usedIds);
  }
  usedIds.add(id);

  const created_at = typeof input.created_at === 'string' && Number.isFinite(Date.parse(input.created_at))
    ? input.created_at
    : now().toISOString();

  return {
    id,
    date,
    time,
    meal,
    planned: input.planned === true,
    note: typeof input.note === 'string' ? input.note : '',
    items,
    totals: totalsOfItems(items),
    created_at,
  };
}

export function createStore({ dataDir, file, now = () => new Date() } = {}) {
  if (typeof dataDir !== 'string' || dataDir === '') {
    throw new Error('createStore 需要 dataDir');
  }
  const dbFile = file || join(dataDir, 'db.json');
  let db = null;
  let initialized = false;
  let chain = Promise.resolve();

  function enqueue(task) {
    const run = chain.then(task, task);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  async function init() {
    return enqueue(async () => {
      if (initialized && db) return { created: false };
      await mkdir(dirname(dbFile), { recursive: true });
      try {
        const text = await readFile(dbFile, 'utf8');
        db = normalizeDb(JSON.parse(text), now());
        initialized = true;
        return { created: false };
      } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error;
        const fresh = emptyDb(now());
        await writeJsonAtomic(dbFile, fresh);
        db = fresh;
        initialized = true;
        return { created: true };
      }
    });
  }

  async function ensure() {
    if (!db) await init();
    await chain;
    return db;
  }

  return {
    file: dbFile,
    dataDir,
    init,

    async getProfile() {
      const current = await ensure();
      return current.profile ? cloneValue(current.profile) : null;
    },

    async saveProfile(patch) {
      await ensure();
      return enqueue(async () => {
        const profile = normalizeProfileFields(patch, db.profile || {});
        profile.updated_at = now().toISOString();
        const next = cloneDb(db);
        next.profile = profile;
        await writeJsonAtomic(dbFile, next);
        db = next;
        return cloneValue(profile);
      });
    },

    async listEntries(date) {
      const current = await ensure();
      let entries = current.entries;
      if (date !== undefined && date !== null && date !== '') {
        const targetDate = checkDate(date);
        entries = entries.filter((entry) => entry.date === targetDate);
      }
      return entries.slice().sort(compareEntries).map(cloneValue);
    },

    async addEntry(input) {
      await ensure();
      return enqueue(async () => {
        const used = new Set(db.entries.map((entry) => entry.id));
        const entry = normalizeEntry(input, used, now);
        const next = cloneDb(db);
        next.entries.push(entry);
        await writeJsonAtomic(dbFile, next);
        db = next;
        return cloneValue(entry);
      });
    },

    async deleteEntry(id) {
      await ensure();
      return enqueue(async () => {
        const index = db.entries.findIndex((entry) => entry.id === id);
        if (index === -1) return false;
        const next = cloneDb(db);
        next.entries.splice(index, 1);
        await writeJsonAtomic(dbFile, next);
        db = next;
        return true;
      });
    },

    async day(date) {
      const current = await ensure();
      const targetDate = date === undefined || date === null || date === ''
        ? localDate(now())
        : checkDate(date);
      const entries = current.entries
        .filter((entry) => entry.date === targetDate)
        .sort(compareEntries);
      const groups = MEALS.map((meal) => {
        const groupEntries = entries.filter((entry) => entry.meal === meal);
        return {
          meal,
          entries: groupEntries.map(cloneValue),
          totals: sumTotals(groupEntries),
        };
      });
      return {
        date: targetDate,
        entries: entries.map(cloneValue),
        groups,
        totals: sumTotals(entries),
      };
    },

    async week(endDate) {
      const current = await ensure();
      const end = endDate === undefined || endDate === null || endDate === ''
        ? localDate(now())
        : checkDate(endDate);
      const base = parseLocalDate(end);
      const days = [];
      for (let offset = 6; offset >= 0; offset -= 1) {
        const cursor = new Date(base);
        cursor.setDate(base.getDate() - offset);
        const date = localDate(cursor);
        const dayEntries = current.entries.filter((entry) => entry.date === date);
        days.push({ date, totals: sumTotals(dayEntries), count: dayEntries.length });
      }
      return days;
    },

    async exportData() {
      const current = await ensure();
      return {
        version: 1,
        exported_at: now().toISOString(),
        data: {
          profile: current.profile ? cloneValue(current.profile) : null,
          entries: current.entries.slice().sort(compareEntries).map(cloneValue),
        },
      };
    },

    async importData(payload) {
      await ensure();
      if (!isPlainObject(payload)) throw new ValidationError('备份数据格式不正确');
      if (payload.version !== undefined && Number(payload.version) !== 1) {
        throw new ValidationError('备份版本不支持');
      }
      const data = isPlainObject(payload.data) ? payload.data : payload;
      if (!Array.isArray(data.entries)) {
        throw new ValidationError('备份数据缺少条目列表（entries）');
      }
      const profile = data.profile === undefined || data.profile === null
        ? null
        : normalizeProfileFields(data.profile, {});
      return enqueue(async () => {
        const used = new Set();
        const entries = data.entries.map((raw) => normalizeEntry(raw, used, now));
        const next = cloneDb(db);
        next.profile = profile;
        next.entries = entries;
        next.meta = { ...next.meta, seeded: true };
        await writeJsonAtomic(dbFile, next);
        db = next;
        return {
          ok: true,
          entries: entries.length,
          profile: profile ? cloneValue(profile) : null,
        };
      });
    },

    async getMeta(key) {
      const current = await ensure();
      return current.meta ? current.meta[key] : undefined;
    },

    async setMeta(key, value) {
      await ensure();
      return enqueue(async () => {
        const next = cloneDb(db);
        next.meta = { ...next.meta, [key]: value };
        await writeJsonAtomic(dbFile, next);
        db = next;
        return cloneValue(value);
      });
    },
  };
}
