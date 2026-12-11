// 测试公共工具：临时数据目录、启动被测服务、动态导入。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function makeTempDataDir() {
  return mkdtemp(join(tmpdir(), 'shiji-test-'));
}

export async function rmDir(dir) {
  if (dir) await rm(dir, { recursive: true, force: true });
}

// 直接构造一个 store（用于领域测试），不经过 HTTP。
export async function makeStore() {
  const { createStore } = await import('../server/lib/store.js');
  const dataDir = await makeTempDataDir();
  const store = await createStore({ dataDir });
  await store.init();
  return { store, dataDir, cleanup: () => rmDir(dataDir) };
}

// 用 createApp 起一个真实 HTTP 服务（port 0 = 随机端口）。
export async function startTestServer({ dataDir, aiFetch, timeoutMs = 3000 } = {}) {
  const dir = dataDir ?? (await makeTempDataDir());
  const { createApp } = await import('../server/server.js');
  const app = await createApp({ dataDir: dir, aiFetch, timeoutMs });
  const { port } = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;
  return {
    app,
    port,
    base,
    dataDir: dir,
    async get(pathname) {
      const res = await fetch(base + pathname);
      return { status: res.status, headers: res.headers, body: await json(res) };
    },
    async send(method, pathname, payload) {
      const res = await fetch(base + pathname, {
        method,
        headers: { 'content-type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      return { status: res.status, headers: res.headers, body: await json(res) };
    },
    async close() {
      await app.close();
      if (!dataDir) await rmDir(dir);
    },
  };
}

async function json(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { __text: text };
  }
}

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// 构造一个 OpenAI 兼容的假响应。content 是模型正文。
export function chatResponse(content, { usage } = {}) {
  return jsonResponse({
    id: 'chatcmpl-test',
    object: 'chat.completion',
    model: 'test-model',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: usage ?? { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  });
}

// 记录 fetch 调用并按队列返回假响应。
export function mockFetch(handlers) {
  const calls = [];
  let i = 0;
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const handler = handlers[Math.min(i, handlers.length - 1)];
    i += 1;
    if (typeof handler === 'function') return handler(url, init);
    if (handler instanceof Error) throw handler;
    return handler;
  };
  fn.calls = calls;
  return fn;
}
