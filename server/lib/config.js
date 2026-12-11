// AI 配置存取：base_url / model / api_key 只存在服务端本地文件。
// 规格：docs/spec/architecture.md 4.8、docs/spec/api.md 第 6/7 节。
// 任何对外结果都不含 api_key 明文；校验失败时不落盘、不污染内存状态。
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ValidationError } from './store.js';

let tmpCounter = 0;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeLoaded(raw) {
  const source = isPlainObject(raw) ? raw : {};
  return {
    base_url: typeof source.base_url === 'string' ? source.base_url.trim() : '',
    model: typeof source.model === 'string' ? source.model.trim() : '',
    api_key: typeof source.api_key === 'string' ? source.api_key.trim() : '',
  };
}

function checkBaseUrl(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new ValidationError('base_url 必须是字符串');
  }
  const text = value.trim();
  if (text === '') return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new ValidationError('base_url 必须是合法的 http/https 地址，例如 https://api.example.com/v1');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError('base_url 只支持 http/https 协议');
  }
  return text;
}

async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true });
  tmpCounter += 1;
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.${tmpCounter}.tmp`;
  try {
    await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

function publicOf(snapshot) {
  return {
    configured: Boolean(snapshot.base_url && snapshot.model && snapshot.api_key),
    base_url: snapshot.base_url,
    model: snapshot.model,
    has_key: Boolean(snapshot.api_key),
  };
}

export function createConfig({ dataDir } = {}) {
  if (typeof dataDir !== 'string' || dataDir === '') {
    throw new Error('createConfig 需要 dataDir');
  }
  const file = join(dataDir, 'config.json');
  let state = { base_url: '', model: '', api_key: '' };
  let initialized = false;
  let chain = Promise.resolve();

  function enqueue(task) {
    const run = chain.then(task, task);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  async function init() {
    return enqueue(async () => {
      if (initialized) return { created: false };
      await mkdir(dirname(file), { recursive: true });
      try {
        const text = await readFile(file, 'utf8');
        let raw;
        try {
          raw = JSON.parse(text);
        } catch {
          throw new ValidationError('配置文件 config.json 不是合法 JSON');
        }
        state = normalizeLoaded(raw);
        initialized = true;
        return { created: false };
      } catch (error) {
        if (error && error.code === 'ENOENT') {
          initialized = true;
          return { created: true };
        }
        throw error;
      }
    });
  }

  async function ensure() {
    if (!initialized) await init();
    await chain;
    return state;
  }

  async function getPublic() {
    const snapshot = await ensure();
    return publicOf(snapshot);
  }

  async function getRaw() {
    const snapshot = await ensure();
    return { ...snapshot };
  }

  async function update(patch = {}) {
    await ensure();
    if (!isPlainObject(patch)) throw new ValidationError('配置格式不正确');
    return enqueue(async () => {
      const next = { ...state };
      if (Object.prototype.hasOwnProperty.call(patch, 'base_url')) {
        next.base_url = checkBaseUrl(patch.base_url);
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'model')) {
        if (patch.model === undefined || patch.model === null) next.model = '';
        else if (typeof patch.model !== 'string') throw new ValidationError('model 必须是字符串');
        else next.model = patch.model.trim();
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'api_key')) {
        if (patch.api_key === undefined) {
          // 未提供：保留旧 Key。
        } else if (patch.api_key === null || patch.api_key === '') {
          next.api_key = '';
        } else if (typeof patch.api_key !== 'string') {
          throw new ValidationError('api_key 必须是字符串');
        } else {
          next.api_key = patch.api_key.trim();
        }
      }
      // 所有字段校验通过后才写盘；写失败时内存状态不变。
      await writeJsonAtomic(file, next);
      state = next;
      return publicOf(state);
    });
  }

  // 任务卡约定的语义：api_key 为空时保留旧 Key（HTTP 层用 update 的「空串=清除」）。
  async function saveConfig(patch = {}) {
    if (!isPlainObject(patch)) throw new ValidationError('配置格式不正确');
    const next = { ...patch };
    if (next.api_key === undefined || next.api_key === null || next.api_key === '') delete next.api_key;
    return update(next);
  }

  return {
    file,
    dataDir,
    init,
    getPublic,
    getConfig: getPublic,
    getRaw,
    update,
    saveConfig,
  };
}
