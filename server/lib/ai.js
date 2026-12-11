// OpenAI 兼容 chat/completions 客户端。只用 Node 内置 fetch，不引依赖。
// 规格：docs/spec/architecture.md 4.6、docs/spec/requirements.md 6.1/6.4。
// 安全红线：api_key 只出现在请求头里，不写日志、不进错误文案。

const DEFAULT_TIMEOUT_MS = 60000;

export class AIError extends Error {
  constructor(code, message, { status, cause } = {}) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    if (status !== undefined) this.status = status;
    if (cause !== undefined) this.cause = cause;
  }
}

function buildEndpoint(baseUrl) {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!base) return '';
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

function isAbortError(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.code === 'ABORT_ERR');
}

function extractDetail(text) {
  if (!text) return '';
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object') {
      const candidate = body.error && typeof body.error === 'object' ? body.error.message : body.error;
      const message = candidate || body.message;
      if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 200);
    }
  } catch {
    // 不是 JSON 就按原文截断。
  }
  return String(text).replace(/\s+/g, ' ').trim().slice(0, 200);
}

export async function requestChat({
  base_url,
  api_key,
  model,
  messages,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const baseUrl = String(base_url ?? '').trim();
  const key = String(api_key ?? '');
  const modelName = String(model ?? '').trim();
  if (!baseUrl || !key || !modelName) {
    throw new AIError('bad_config', 'AI 配置不完整：base_url、model 与 api_key 都不能为空');
  }
  if (typeof fetchImpl !== 'function') {
    throw new AIError('bad_config', '当前运行环境没有可用的 fetch 实现');
  }
  const endpoint = buildEndpoint(baseUrl);
  const budget = Number(timeoutMs);
  const timeout = Number.isFinite(budget) && budget > 0 ? budget : DEFAULT_TIMEOUT_MS;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  if (controller) {
    timer = setTimeout(() => controller.abort(), timeout);
    if (typeof timer.unref === 'function') timer.unref();
  }

  const payload = {
    model: modelName,
    messages: Array.isArray(messages) ? messages : [],
    temperature: 0.3,
    max_tokens: 2000,
    stream: false,
  };
  const init = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  };
  if (controller) init.signal = controller.signal;

  try {
    let response;
    try {
      response = await fetchImpl(endpoint, init);
    } catch (error) {
      if ((controller && controller.signal.aborted) || isAbortError(error)) {
        throw new AIError('timeout', `AI 请求超时（${timeout}ms）`, { cause: error });
      }
      const detail = error && error.message ? error.message : '未知错误';
      throw new AIError('network', `AI 网络请求失败：${detail}`, { cause: error });
    }

    if (!response || typeof response.ok !== 'boolean') {
      throw new AIError('upstream_status', 'AI 上游返回了无法识别的响应');
    }
    if (!response.ok) {
      const status = Number(response.status) || 0;
      let detail = '';
      try {
        detail = extractDetail(await response.text());
      } catch {
        // 读不到错误正文时仍按状态码报错。
      }
      throw new AIError('upstream_status', `AI 上游返回 ${status}${detail ? `：${detail}` : ''}`, { status });
    }

    let raw;
    try {
      raw = await response.json();
    } catch (error) {
      if ((controller && controller.signal.aborted) || isAbortError(error)) {
        throw new AIError('timeout', `AI 请求超时（${timeout}ms）`, { cause: error });
      }
      throw new AIError('upstream_status', `AI 上游返回了无法解析的 JSON（HTTP ${Number(response.status) || 0}）`, {
        status: Number(response.status) || 0,
      });
    }

    const content = raw && typeof raw === 'object'
      ? raw.choices?.[0]?.message?.content
      : undefined;
    if (typeof content !== 'string' || content.trim() === '') {
      throw new AIError('empty_response', 'AI 返回为空（choices 中没有可用的文本回复）');
    }
    return {
      content,
      usage: raw && typeof raw === 'object' && raw.usage ? raw.usage : null,
      raw,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
