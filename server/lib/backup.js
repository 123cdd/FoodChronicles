// 备份格式校验/归一化与备份配置读取。
// 规格：docs/spec/architecture.md 4.9、docs/spec/api.md 第 9/10 节。
import { ValidationError } from './store.js';

export { ValidationError };

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 接受两种形状：
//   { version:1, exported_at, data:{ profile, entries } }
//   { version:1, profile, entries }
// 只做结构校验；条目与档案字段的细节交给 store.importData 归一化。
export function normalizeBackup(payload) {
  if (!isPlainObject(payload)) {
    throw new ValidationError('备份数据格式不正确');
  }
  if (payload.version !== undefined && Number(payload.version) !== 1) {
    throw new ValidationError('备份版本不支持');
  }
  const data = isPlainObject(payload.data) ? payload.data : payload;
  if (!Array.isArray(data.entries)) {
    throw new ValidationError('备份数据缺少条目列表（entries）');
  }
  if (data.profile !== undefined && data.profile !== null && !isPlainObject(data.profile)) {
    throw new ValidationError('备份数据中的档案格式不正确');
  }
  return {
    profile: data.profile === undefined || data.profile === null ? null : data.profile,
    entries: data.entries,
  };
}

// 生成一份可直接落盘/下载的备份对象（与 GET /api/export 的 body 一致）。
export async function createBackup(store) {
  if (!store || typeof store.exportData !== 'function') {
    throw new ValidationError('createBackup 需要 store');
  }
  return store.exportData();
}

// 读取备份配置。当前没有自动备份的写入方，默认关闭；cfg 可带
// { backup: { enabled, dir } } 或直接的 { enabled, dir }。
export function configBackup(cfg = {}) {
  const source = isPlainObject(cfg) ? cfg : {};
  const backup = isPlainObject(source.backup) ? source.backup : source;
  const dir = typeof backup.dir === 'string' && backup.dir.trim() ? backup.dir.trim() : null;
  return { enabled: backup.enabled === true, dir };
}
