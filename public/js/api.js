// 本地 HTTP API 客户端。只封装 fetch，模块顶层不做任何请求，可在 Node 中安全导入。

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'unknown', body = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json; charset=utf-8';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    throw new ApiError('无法连接本地服务', { code: 'network' });
  }

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message = (payload && payload.message) || `请求失败（HTTP ${response.status}）`;
    throw new ApiError(message, {
      status: response.status,
      code: (payload && payload.error) || 'http',
      body: payload,
    });
  }
  return payload;
}

export const api = {
  getState(date) {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    return request(`/api/state${query}`);
  },

  addEntry(entry) {
    return request('/api/entries', { method: 'POST', body: entry });
  },

  deleteEntry(id) {
    return request(`/api/entries/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  saveProfile(profile) {
    return request('/api/profile', { method: 'PUT', body: { profile } });
  },

  getConfig() {
    return request('/api/config');
  },

  saveConfig(config) {
    return request('/api/config', { method: 'PUT', body: config });
  },

  chat(message, date) {
    return request('/api/chat', { method: 'POST', body: { message, date } });
  },

  exportUrl() {
    return '/api/export';
  },

  importBackup(payload) {
    return request('/api/import', { method: 'POST', body: payload });
  },

  heartbeat() {
    return request('/api/heartbeat', { method: 'POST', body: {} });
  },

  health() {
    return request('/api/health');
  },
};
