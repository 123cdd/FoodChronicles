// 对话编排：prompt → AI → 解析动作 → 落库。
// 规格：docs/spec/architecture.md 4.7、docs/spec/domain.md 第 5/7 节、docs/spec/api.md 第 8 节。
import { AIError, requestChat } from './ai.js';
import { parseActions } from './parser.js';
import { buildMessages, buildSystemPrompt } from './prompt.js';
import { computeTargets } from './targets.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_TIMEOUT_MS = 60000;

export class ChatError extends Error {
  constructor(code, message, status = 502) {
    super(message || code);
    this.name = 'ChatError';
    this.code = code;
    this.status = status;
  }
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isValidDateText(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!DATE_RE.test(text)) return false;
  const [year, month, day] = text.split('-').map(Number);
  const probe = new Date(2000, 0, 1, 12);
  probe.setFullYear(year, month - 1, day);
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day;
}

function shiftDate(dateText, days) {
  const [year, month, day] = dateText.split('-').map(Number);
  const cursor = new Date(2000, 0, 1, 12);
  cursor.setFullYear(year, month - 1, day);
  cursor.setDate(cursor.getDate() + days);
  return localDate(cursor);
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return String(error);
}

function buildEntryInput(action, fallbackDate) {
  const input = {};
  const actionDate = typeof action.date === 'string' ? action.date.trim() : '';
  input.date = actionDate || fallbackDate;
  if (typeof action.time === 'string' && action.time.trim()) input.time = action.time.trim();
  if (typeof action.meal === 'string' && action.meal.trim()) input.meal = action.meal.trim();
  input.planned = action.planned === true;
  if (typeof action.note === 'string') input.note = action.note;
  if (Array.isArray(action.items)) input.items = action.items;
  return input;
}

function defaultReply({ recorded, profileUpdated, applied, errors }) {
  if (recorded > 0) return '已记下，具体条目见首页。';
  if (profileUpdated) return '档案已更新。';
  if (applied.some((item) => item.type === 'delete')) return '已删除这条记录。';
  if (errors.length > 0) return '这次没有记录成功，具体原因见错误提示。';
  return '好的。';
}

export function createChatService({
  store,
  config,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = () => new Date(),
} = {}) {
  if (!store || typeof store.addEntry !== 'function') {
    throw new Error('createChatService 需要 store');
  }
  if (!config || typeof config.getRaw !== 'function') {
    throw new Error('createChatService 需要 config');
  }

  async function handleMessage({ message, date } = {}) {
    const text = typeof message === 'string' ? message.trim() : '';
    if (!text) {
      throw new ChatError('empty_message', '消息不能为空', 400);
    }

    const rawConfig = await config.getRaw();
    if (!rawConfig || !rawConfig.base_url || !rawConfig.model || !rawConfig.api_key) {
      throw new ChatError('ai_not_configured', '还没配置 AI。去设置里填接口地址、模型和 Key。', 400);
    }

    const today = localDate(now());
    const viewDate = isValidDateText(date) ? date.trim() : today;

    const profile = await store.getProfile();
    const targets = computeTargets(profile);
    const day = await store.day(viewDate);
    const week = await store.week(viewDate);
    const recentStart = shiftDate(viewDate, -6);
    const allEntries = await store.listEntries();
    const recentEntries = allEntries.filter((entry) => entry.date >= recentStart && entry.date <= viewDate);

    const system = buildSystemPrompt({
      profile,
      targets,
      date: viewDate,
      today,
      totals: day.totals,
      dayEntries: day.entries,
      week,
      recentEntries,
    });
    const messages = buildMessages({ system, history: [], user: text });

    let completion;
    try {
      completion = await requestChat({
        base_url: rawConfig.base_url,
        api_key: rawConfig.api_key,
        model: rawConfig.model,
        messages,
        fetchImpl,
        timeoutMs,
      });
    } catch (error) {
      if (error instanceof AIError) {
        throw new ChatError(error.code, error.message, error.status ?? 502);
      }
      throw error;
    }

    const parsed = parseActions(completion.content);
    const errors = [];
    const warnings = [];
    for (const problem of parsed.errors) {
      if (problem.includes('动作类型')) warnings.push(problem);
      else errors.push(problem);
    }

    const applied = [];
    let recorded = 0;
    let profileUpdated = false;

    for (const action of parsed.actions) {
      if (action.type === 'add_entry') {
        try {
          const entry = await store.addEntry(buildEntryInput(action, viewDate));
          recorded += 1;
          applied.push({ type: 'add', entry });
        } catch (error) {
          errors.push(errorMessage(error));
        }
      } else if (action.type === 'update_profile') {
        const patch = action.profile;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          errors.push('update_profile 缺少 profile 对象');
          continue;
        }
        try {
          await store.saveProfile(patch);
          profileUpdated = true;
          applied.push({ type: 'profile', fields: Object.keys(patch) });
        } catch (error) {
          errors.push(errorMessage(error));
        }
      } else if (action.type === 'delete_entry') {
        const id = typeof action.id === 'string' ? action.id.trim() : '';
        if (!id) {
          errors.push('delete_entry 缺少 id');
          continue;
        }
        try {
          const deleted = await store.deleteEntry(id);
          if (deleted) {
            applied.push({ type: 'delete', id });
          } else {
            errors.push(`未找到要删除的记录：${id}`);
          }
        } catch (error) {
          errors.push(errorMessage(error));
        }
      }
    }

    if (errors.length > 0 && parsed.actions.length === 0) {
      warnings.push('解析失败，未记录');
    } else if (errors.length > 0 && applied.length > 0) {
      warnings.push('部分动作未执行，详见错误');
    } else if (errors.length > 0 && parsed.actions.length > 0) {
      warnings.push('动作未能落库，详见错误');
    }

    let reply = parsed.rest.trim();
    if (!reply) reply = defaultReply({ recorded, profileUpdated, applied, errors });

    return {
      ok: true,
      reply,
      raw: completion.content,
      recorded,
      profileUpdated,
      applied,
      errors,
      warnings,
      usage: completion.usage ?? null,
      model: rawConfig.model,
    };
  }

  return { handleMessage };
}
