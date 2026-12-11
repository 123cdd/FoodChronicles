// 极简状态仓库：组件只读 state 快照，app.js 通过 set / load 驱动重渲染。
// 顶层不访问 DOM，可在 Node 测试里直接创建。

import { api } from './api.js';

function initialState() {
  return {
    date: null,
    today: null,
    profile: null,
    targets: null,
    day: {
      date: null,
      entries: [],
      groups: [],
      totals: { kcal: 0, protein: 0, sodium: 0 },
    },
    week: [],
    ai: { configured: false, has_key: false, base_url: '', model: '' },
    config: { base_url: '', model: '', has_key: false },
    status: 'idle',
    error: null,
    chat: { messages: [], pending: false },
    toast: null,
  };
}

export function createStateStore(initial = {}) {
  let state = { ...initialState(), ...initial };
  const subscribers = new Set();

  function get() {
    return state;
  }

  function set(patch) {
    const next = typeof patch === 'function' ? patch(state) : patch;
    state = { ...state, ...(next || {}) };
    for (const subscriber of [...subscribers]) {
      if (typeof subscriber === 'function') subscriber(state);
    }
    return state;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  // 日期切换 / 首次加载都走这里：GET /api/state?date=。
  async function load(date) {
    set({ status: 'loading', error: null });
    try {
      const data = await api.getState(date || undefined);
      const ai = (data && data.ai) || {};
      // 服务端不保存对话历史，本地消息在刷新时不能被清空（chat.pending 同理保留本地值）。
      const localChat = state.chat || { messages: [], pending: false };
      const serverChat = (data && data.chat) || {};
      const merged = set({
        ...data,
        date: data.date || date || null,
        today: data.today || null,
        chat: {
          messages: Array.isArray(serverChat.messages) && serverChat.messages.length
            ? serverChat.messages
            : localChat.messages,
          pending: typeof serverChat.pending === 'boolean' ? serverChat.pending : localChat.pending,
        },
        config: {
          base_url: ai.base_url || '',
          model: ai.model || '',
          has_key: Boolean(ai.has_key),
        },
        status: 'idle',
        error: null,
      });
      return merged;
    } catch (err) {
      set({ status: 'error', error: err.message });
      throw err;
    }
  }

  return { get, set, subscribe, load };
}
