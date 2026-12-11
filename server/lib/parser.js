// AI 回复里的动作 JSON 解析：json 围栏、整段 JSON、平衡大括号兜底。
// 规格：docs/spec/domain.md 第 5 节、docs/spec/architecture.md 4.4。
// 只负责把模型输出里「像动作协议」的部分抠出来，不做业务校验，也不抛异常。

const ACTION_TYPES = new Set(['add_entry', 'update_profile', 'delete_entry']);
const FENCE_PATTERN = /```[ \t]*([A-Za-z0-9_+.-]*)[ \t]*\r?\n?([\s\S]*?)```/g;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isActionPayload(value) {
  return isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, 'actions');
}

function clip(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

// 把 payload.actions 里的合法动作追加到 actions，非法元素记入 errors（不抛错）。
function collectActions(payload, actions, errors) {
  if (!Array.isArray(payload.actions)) {
    errors.push('动作 JSON 的 actions 字段必须是数组');
    return;
  }
  payload.actions.forEach((raw, index) => {
    if (!isPlainObject(raw)) {
      errors.push(`第 ${index + 1} 个动作不是对象，已忽略`);
      return;
    }
    if (!ACTION_TYPES.has(raw.type)) {
      errors.push(`未知的动作类型：${String(raw.type ?? '')}，已忽略`);
      return;
    }
    actions.push(raw);
  });
}

// 平衡大括号扫描：跳过字符串与转义，返回所有能配对的花括号片段（含嵌套候选）。
function findBalancedObjects(text) {
  const found = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let quote = '';
    let escaped = false;
    for (let j = i; j < text.length; j += 1) {
      const char = text[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) inString = false;
        continue;
      }
      if (char === '"' || char === "'") {
        inString = true;
        quote = char;
        continue;
      }
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          found.push({ start: i, end: j + 1, text: text.slice(i, j + 1) });
          break;
        }
      }
    }
  }
  return found;
}

function parseJsonFence(content, actions, errors) {
  const source = typeof content === 'string' ? content : '';
  const trimmed = source.trim();
  if (!trimmed) {
    errors.push('动作 JSON 为空');
    return;
  }
  try {
    const payload = JSON.parse(trimmed);
    if (isActionPayload(payload)) {
      collectActions(payload, actions, errors);
    } else {
      errors.push('动作 JSON 缺少 actions 数组');
    }
    return;
  } catch {
    // 整块解析失败：用平衡大括号扫描兜底，从多段文本里找动作对象。
  }
  let parsedAny = false;
  for (const candidate of findBalancedObjects(source)) {
    let payload;
    try {
      payload = JSON.parse(candidate.text);
    } catch {
      continue;
    }
    if (!isActionPayload(payload)) continue;
    collectActions(payload, actions, errors);
    parsedAny = true;
  }
  if (!parsedAny) errors.push(`动作 JSON 解析失败：${clip(trimmed)}`);
}

// 处理围栏之外的叙述文本：只吞掉「能整体解析且含 actions」的平衡片段。
function processPlainText(segment, actions, errors) {
  const candidates = findBalancedObjects(segment);
  if (candidates.length === 0) return segment;
  let result = '';
  let cursor = 0;
  for (const candidate of candidates) {
    if (candidate.start < cursor) continue;
    let payload;
    try {
      payload = JSON.parse(candidate.text);
    } catch {
      continue;
    }
    if (!isActionPayload(payload)) continue;
    result += segment.slice(cursor, candidate.start);
    collectActions(payload, actions, errors);
    cursor = candidate.end;
  }
  result += segment.slice(cursor);
  return result;
}

function scan(text) {
  const source = typeof text === 'string' ? text : '';
  const actions = [];
  const errors = [];
  const pieces = [];
  const fenceRe = new RegExp(FENCE_PATTERN.source, 'g');
  let lastIndex = 0;
  let match = fenceRe.exec(source);
  while (match !== null) {
    const before = source.slice(lastIndex, match.index);
    pieces.push(processPlainText(before, actions, errors));
    const language = (match[1] || '').toLowerCase();
    if (language === 'json') {
      parseJsonFence(match[2], actions, errors);
      // json 围栏整块删除，不进入人话。
    } else {
      // 非 json 围栏（如 ```js）原样保留，不当数据。
      pieces.push(match[0]);
    }
    lastIndex = match.index + match[0].length;
    match = fenceRe.exec(source);
  }
  pieces.push(processPlainText(source.slice(lastIndex), actions, errors));
  const rest = pieces.join('').replace(/\n{3,}/g, '\n\n').trim();
  return { actions, rest, errors };
}

export function parseActions(text) {
  return scan(text);
}

export function stripActionBlocks(text) {
  return scan(text).rest;
}
