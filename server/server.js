// HTTP 入口：路由、静态托管、CLI 启动。
// 规格：docs/spec/api.md、docs/spec/architecture.md 第 2 节与 4.9–4.11。
import http from 'node:http';
import os from 'node:os';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createChatService, ChatError } from './lib/chat.js';
import { createConfig } from './lib/config.js';
import { createStore, ValidationError } from './lib/store.js';
import { computeTargets } from './lib/targets.js';
import { seedIfEmpty } from './lib/seed.js';
import { createBackup, normalizeBackup } from './lib/backup.js';

export const APP_NAME = '食纪';
export const APP_VERSION = '0.1.0';

const JSON_BODY_LIMIT = 1024 * 1024;
const IMPORT_BODY_LIMIT = 5 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60000;
const ENTRY_PATH_RE = /^\/api\/(?:entries|entry)\/([^/]+)$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const MANUAL_FIELDS = {
  kcal: ['target', 'lower', 'upper'],
  protein: ['target', 'lower', 'upper'],
  sodium: ['max'],
};

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

class BodyTooLargeError extends Error {
  constructor(limit) {
    super(`请求体过大（上限 ${Math.max(1, Math.round(limit / 1024 / 1024))} MB）`);
    this.name = 'BodyTooLargeError';
    this.code = 'payload_too_large';
    this.status = 413;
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

function localToday() {
  return localDate(new Date());
}

function isValidDateText(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  const match = DATE_RE.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(2000, 0, 1, 12);
  probe.setFullYear(year, month - 1, day);
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day;
}

function defaultDataDir() {
  // 与 launcher.mjs 和 README 保持一致：%LOCALAPPDATA%\ShiJi（非 Roaming）。
  const base = process.env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local');
  return join(base, 'ShiJi');
}

function defaultPublicDir() {
  const configured = process.env.SHIJI_PUBLIC_DIR;
  return configured && configured.trim() ? configured.trim() : join(REPO_ROOT, 'public');
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded || res.destroyed) return;
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(text);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { ok: false, error: code, message: message || code });
}

function methodNotAllowed(res, allowed) {
  res.setHeader('Allow', allowed.join(', '));
  sendError(res, 405, 'method_not_allowed', `只支持 ${allowed.join(' / ')} 方法`);
}

function allowMethod(req, res, allowed) {
  const method = (req.method || 'GET').toUpperCase();
  if (allowed.includes(method)) return true;
  methodNotAllowed(res, allowed);
  return false;
}

function readBody(req, limit) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;

    function finish(fn, value) {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('aborted', onAborted);
      fn(value);
    }

    function onData(chunk) {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    }

    function onEnd() {
      if (tooLarge) finish(rejectBody, new BodyTooLargeError(limit));
      else finish(resolveBody, Buffer.concat(chunks).toString('utf8'));
    }

    function onError(error) {
      finish(rejectBody, error);
    }

    function onAborted() {
      const error = new Error('请求已中断');
      error.code = 'request_aborted';
      finish(rejectBody, error);
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  });
}

async function readJson(req, limit = JSON_BODY_LIMIT) {
  const text = await readBody(req, limit);
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError('请求体不是合法 JSON');
  }
}

function normalizeManualTargets(input) {
  if (!isPlainObject(input)) {
    throw new ValidationError('目标覆盖格式不正确');
  }
  const result = {};
  let count = 0;
  for (const [metric, fields] of Object.entries(MANUAL_FIELDS)) {
    const metricInput = input[metric];
    if (metricInput !== undefined) {
      if (!isPlainObject(metricInput)) {
        throw new ValidationError(`目标覆盖 ${metric} 必须是对象`);
      }
      const values = {};
      for (const field of fields) {
        if (metricInput[field] === undefined || metricInput[field] === null) continue;
        const number = Number(metricInput[field]);
        if (!Number.isFinite(number) || number < 0) {
          throw new ValidationError(`目标覆盖 ${metric}.${field} 必须是非负数字`);
        }
        values[field] = number;
        count += 1;
      }
      if (Object.keys(values).length > 0) result[metric] = values;
    }
    // 兼容扁平写法：kcal_lower / protein_target / sodium_max …
    for (const field of fields) {
      const flat = input[`${metric}_${field}`];
      if (flat === undefined || flat === null) continue;
      const number = Number(flat);
      if (!Number.isFinite(number) || number < 0) {
        throw new ValidationError(`目标覆盖 ${metric}_${field} 必须是非负数字`);
      }
      result[metric] = { ...(result[metric] || {}), [field]: number };
      count += 1;
    }
  }
  if (count === 0) {
    throw new ValidationError('目标覆盖没有可用的字段');
  }
  return result;
}

function applyManualTargets(base, manual) {
  if (!manual) return base;
  const next = {
    ...base,
    kcal: { ...base.kcal },
    protein: { ...base.protein },
    sodium: { ...base.sodium },
  };
  for (const metric of Object.keys(MANUAL_FIELDS)) {
    const values = manual[metric];
    if (!values) continue;
    for (const [field, number] of Object.entries(values)) {
      next[metric][field] = number;
    }
  }
  return next;
}

function profileView(profile, manual) {
  if (!manual) return profile;
  return profile ? { ...profile, manual_targets: manual } : { manual_targets: manual };
}

function contentTypeOf(filePath) {
  return CONTENT_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
}

export async function createApp({
  dataDir,
  aiFetch = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  publicDir,
} = {}) {
  const resolvedDataDir = typeof dataDir === 'string' && dataDir.trim() ? dataDir.trim() : defaultDataDir();
  const publicRoot = resolve(
    typeof publicDir === 'string' && publicDir.trim() ? publicDir.trim() : defaultPublicDir(),
  );

  const store = createStore({ dataDir: resolvedDataDir });
  await store.init();
  const config = createConfig({ dataDir: resolvedDataDir });
  await config.init();
  const chat = createChatService({
    store,
    config,
    fetchImpl: typeof aiFetch === 'function' ? aiFetch : globalThis.fetch,
    timeoutMs,
  });

  let lastHeartbeat = 0;

  async function loadManualTargets() {
    let value;
    try {
      value = await store.getMeta('manual_targets');
    } catch {
      return null;
    }
    if (!isPlainObject(value)) return null;
    try {
      return normalizeManualTargets(value);
    } catch {
      return null;
    }
  }

  async function buildState(viewDate) {
    const [storedProfile, configPublic] = await Promise.all([store.getProfile(), config.getPublic()]);
    const manual = await loadManualTargets();
    const [day, week] = await Promise.all([store.day(viewDate), store.week(viewDate)]);
    const today = localToday();
    const byMeal = {};
    for (const group of day.groups) byMeal[group.meal] = group.entries;
    return {
      app: APP_NAME,
      version: APP_VERSION,
      date: viewDate,
      today,
      profile: profileView(storedProfile, manual),
      targets: applyManualTargets(computeTargets(storedProfile), manual),
      day: { ...day, by_meal: byMeal },
      week,
      entries: day.entries,
      ai: {
        configured: configPublic.configured,
        base_url: configPublic.base_url,
        model: configPublic.model,
        has_key: configPublic.has_key,
      },
      config: {
        configured: configPublic.configured,
        base_url: configPublic.base_url,
        model: configPublic.model,
        has_key: configPublic.has_key,
      },
      chat: { history: [], messages: [], pending: false },
      meta: {
        date: viewDate,
        source: 'local',
        locked: false,
        last_heartbeat: lastHeartbeat,
      },
    };
  }

  async function handleApi(req, res, url) {
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (pathname === '/api/health') {
      if (!allowMethod(req, res, ['GET'])) return;
      sendJson(res, 200, { ok: true, app: APP_NAME, version: APP_VERSION });
      return;
    }

    if (pathname === '/api/state') {
      if (!allowMethod(req, res, ['GET'])) return;
      const rawDate = url.searchParams.get('date');
      const viewDate = rawDate === null || rawDate.trim() === '' ? localToday() : rawDate.trim();
      if (!isValidDateText(viewDate)) {
        throw new ValidationError(`日期不合法：${String(rawDate)}（应为 YYYY-MM-DD）`);
      }
      sendJson(res, 200, await buildState(viewDate));
      return;
    }

    if (pathname === '/api/heartbeat') {
      if (!allowMethod(req, res, ['POST'])) return;
      await readJson(req);
      lastHeartbeat = Date.now();
      sendJson(res, 200, { ok: true, locked: false, last_heartbeat: lastHeartbeat });
      return;
    }

    if (pathname === '/api/entries' || pathname === '/api/entry') {
      if (!allowMethod(req, res, ['POST'])) return;
      const body = await readJson(req);
      if (!isPlainObject(body)) {
        throw new ValidationError('记录格式不正确（日期不能为空）');
      }
      const input = { ...body };
      if (input.date === undefined || input.date === null || input.date === '') {
        input.date = localToday();
      }
      const entry = await store.addEntry(input);
      sendJson(res, 201, { ok: true, entry });
      return;
    }

    const entryMatch = ENTRY_PATH_RE.exec(pathname);
    if (entryMatch) {
      if (!allowMethod(req, res, ['DELETE'])) return;
      let id;
      try {
        id = decodeURIComponent(entryMatch[1]);
      } catch {
        id = entryMatch[1];
      }
      const existing = (await store.listEntries()).find((entry) => entry.id === id) || null;
      const deleted = await store.deleteEntry(id);
      if (!deleted) {
        sendError(res, 404, 'not_found', '找不到要删除的记录');
        return;
      }
      sendJson(res, 200, { ok: true, deleted: existing || { id } });
      return;
    }

    if (pathname === '/api/profile') {
      if (!allowMethod(req, res, ['PUT'])) return;
      const body = await readJson(req);
      const patch = isPlainObject(body) && Object.prototype.hasOwnProperty.call(body, 'profile')
        ? body.profile
        : body;
      if (!isPlainObject(patch)) {
        throw new ValidationError('档案格式不正确');
      }
      const saved = await store.saveProfile(patch);
      const manual = await loadManualTargets();
      sendJson(res, 200, {
        ok: true,
        profile: profileView(saved, manual),
        targets: applyManualTargets(computeTargets(saved), manual),
      });
      return;
    }

    if (pathname === '/api/targets') {
      if (!allowMethod(req, res, ['PUT'])) return;
      const body = await readJson(req);
      let value;
      if (body === null) value = null;
      else if (isPlainObject(body) && Object.prototype.hasOwnProperty.call(body, 'targets')) value = body.targets;
      else value = body;
      const manual = value === null ? null : normalizeManualTargets(value);
      await store.setMeta('manual_targets', manual);
      const storedProfile = await store.getProfile();
      sendJson(res, 200, {
        ok: true,
        profile: profileView(storedProfile, manual),
        targets: applyManualTargets(computeTargets(storedProfile), manual),
      });
      return;
    }

    if (pathname === '/api/config') {
      if (method === 'GET') {
        sendJson(res, 200, await config.getPublic());
        return;
      }
      if (method === 'PUT') {
        const body = await readJson(req);
        if (!isPlainObject(body)) {
          throw new ValidationError('配置格式不正确');
        }
        const patch = {};
        for (const key of ['base_url', 'model', 'api_key']) {
          if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key];
        }
        const saved = await config.update(patch);
        sendJson(res, 200, {
          ok: true,
          configured: saved.configured,
          base_url: saved.base_url,
          model: saved.model,
          has_key: saved.has_key,
          config: {
            configured: saved.configured,
            base_url: saved.base_url,
            model: saved.model,
            has_key: saved.has_key,
          },
        });
        return;
      }
      methodNotAllowed(res, ['GET', 'PUT']);
      return;
    }

    if (pathname === '/api/chat') {
      if (!allowMethod(req, res, ['POST'])) return;
      const body = await readJson(req);
      const payload = isPlainObject(body) ? body : {};
      const result = await chat.handleMessage({ message: payload.message, date: payload.date });
      sendJson(res, 200, result);
      return;
    }

    if (pathname === '/api/export') {
      if (!allowMethod(req, res, ['GET'])) return;
      const dump = await createBackup(store);
      const today = localToday();
      const asciiName = `shiji-backup-${today}.json`;
      const chineseName = `食纪备份-${today}.json`;
      sendJson(res, 200, dump, {
        'content-disposition':
          `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(chineseName)}`,
      });
      return;
    }

    if (pathname === '/api/import') {
      if (!allowMethod(req, res, ['POST'])) return;
      const body = await readJson(req, IMPORT_BODY_LIMIT);
      const normalized = normalizeBackup(body);
      const result = await store.importData({
        version: 1,
        profile: normalized.profile,
        entries: normalized.entries,
      });
      sendJson(res, 200, { ok: true, entries: result.entries, profile: result.profile });
      return;
    }

    if (pathname === '/api/backup') {
      if (!allowMethod(req, res, ['GET'])) return;
      const today = localToday();
      const [week, entries] = await Promise.all([store.week(today), store.listEntries()]);
      sendJson(res, 200, {
        ok: true,
        total: entries.length,
        days: week,
        week,
        last_heartbeat: lastHeartbeat,
      });
      return;
    }

    if (pathname === '/api/life') {
      if (!allowMethod(req, res, ['GET'])) return;
      const now = Date.now();
      sendJson(res, 200, {
        ok: true,
        alive: true,
        locked: false,
        last_heartbeat: lastHeartbeat,
        age_ms: lastHeartbeat > 0 ? now - lastHeartbeat : null,
      });
      return;
    }

    sendError(res, 404, 'not_found', '接口不存在');
  }

  async function serveStatic(req, res, url) {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      methodNotAllowed(res, ['GET', 'HEAD']);
      return;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(url.pathname);
    } catch {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }
    if (decoded.includes('\0')) {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }

    let relativePath = decoded.replace(/^[/\\]+/, '');
    if (relativePath === '') relativePath = 'index.html';
    if (/^[a-zA-Z]:/.test(relativePath)) {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }

    const parts = relativePath.split(/[\\/]+/).filter((part) => part !== '' && part !== '.');
    if (parts.some((part) => part === '..')) {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }

    const filePath = resolve(publicRoot, ...parts);
    const rootLower = publicRoot.toLowerCase();
    const fileLower = filePath.toLowerCase();
    if (fileLower !== rootLower && !fileLower.startsWith(rootLower + sep)) {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }

    let info;
    try {
      info = await stat(filePath);
    } catch {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }
    if (!info.isFile()) {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }

    let data;
    try {
      data = await readFile(filePath);
    } catch {
      sendError(res, 404, 'not_found', '文件不存在');
      return;
    }

    if (res.writableEnded || res.destroyed) return;
    res.writeHead(200, {
      'content-type': contentTypeOf(filePath),
      'content-length': data.length,
      'cache-control': 'no-store',
    });
    res.end(method === 'HEAD' ? undefined : data);
  }

  async function handleRequest(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
      } else {
        await serveStatic(req, res, url);
      }
    } catch (error) {
      if (res.writableEnded || res.destroyed) return;
      if (error instanceof BodyTooLargeError) {
        sendError(res, error.status, error.code, error.message);
        return;
      }
      if (error instanceof ValidationError) {
        sendError(res, 400, 'validation', error.message);
        return;
      }
      if (error instanceof ChatError) {
        const status = error.status === 400 ? 400 : 502;
        sendError(res, status, error.code || 'chat_error', error.message);
        return;
      }
      if (error && error.code === 'request_aborted') return;
      const message = error && error.message ? error.message : String(error);
      console.error(`[食纪] 请求处理失败：${message}`);
      sendError(res, 500, 'internal', '服务器内部错误');
    }
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  function listen(port = 0) {
    return new Promise((resolveListen, rejectListen) => {
      function onError(error) {
        server.removeListener('listening', onListening);
        rejectListen(error);
      }
      function onListening() {
        server.removeListener('error', onError);
        const address = server.address();
        resolveListen({ port: address && typeof address === 'object' ? address.port : 0 });
      }
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  }

  function close() {
    return new Promise((resolveClose) => {
      if (!server.listening) {
        resolveClose();
        return;
      }
      server.close(() => resolveClose());
      if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    });
  }

  return { server, store, config, chat, listen, close };
}

async function runCli() {
  const portText = process.env.PORT;
  const parsedPort = portText === undefined || portText === '' ? 0 : Number(portText);
  const port = Number.isInteger(parsedPort) && parsedPort >= 0 ? parsedPort : 0;
  const dataDir = process.env.SHIJI_DATA_DIR || defaultDataDir();
  const publicDir = defaultPublicDir();

  const app = await createApp({ dataDir, publicDir });
  await app.store.init();
  await seedIfEmpty(app.store);
  const { port: actualPort } = await app.listen(port);

  console.log(`SHIJI_READY ${actualPort}`);
  console.log(`[食纪] 已启动：http://127.0.0.1:${actualPort}/`);
  console.log(`[食纪] 数据目录：${dataDir}`);

  let stopping = false;
  async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    console.log(`[食纪] 收到 ${signal}，正在关闭…`);
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  }

  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
}

const isMain = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(resolve(entry)).href.toLowerCase() === import.meta.url.toLowerCase();
  } catch {
    return false;
  }
})();

if (isMain) {
  runCli().catch((error) => {
    console.error(`[食纪] 启动失败：${error && error.message ? error.message : error}`);
    process.exitCode = 1;
  });
}
