// AI 对话：纯函数渲染 + 事件委托绑定。顶层不访问 DOM，可在 Node 里直接 import。
//
// 安全约定：用户输入与 AI 回复一律 escapeHtml 后按纯文本渲染（white-space: pre-wrap
// 保留换行），绝不把回复当 HTML 拼进页面。

import { escapeHtml } from '../format.js';

const BOUND_FLAG = '__shijiChatBound';
const ROLE_LABEL = { user: '我', assistant: '助手', system: '系统' };

function toText(value) {
  return value === null || value === undefined ? '' : String(value);
}

// 未配置判断：ai.configured / config.configured 任一明确为 false 即视为未配置。
function isAiConfigured(state) {
  const ai = state && state.ai;
  if (ai && ai.configured === false) return false;
  const config = state && state.config;
  if (config && config.configured === false) return false;
  return true;
}

function warningList(meta) {
  return meta && Array.isArray(meta.warnings) ? meta.warnings.map(toText) : [];
}

// 助手回复下方的执行结果标签；纯闲聊（recorded/applied 均否）不显示标签。
function metaText(meta) {
  if (meta === null || meta === undefined || meta === '') return '';
  if (typeof meta === 'string') return meta;
  if (typeof meta !== 'object') return toText(meta);
  if (meta.error) return '请求失败';

  const notes = [];
  const count = Number(meta.recorded);
  if (meta.profileUpdated) notes.push('已更新档案');
  if (meta.recorded === true) notes.push('已记录');
  else if (Number.isFinite(count) && count > 0) notes.push(`已记录 ${count} 条`);
  else if (warningList(meta).some((warning) => /解析|未记录/.test(warning))) {
    notes.push('未记录（解析失败）');
  } else if (meta.applied === true) {
    notes.push('已执行');
  }
  return notes.join(' · ');
}

function renderMessage(message) {
  const data = message && typeof message === 'object' ? message : {};
  const role = data.role === 'user' || data.role === 'system' ? data.role : 'assistant';
  const text = escapeHtml(toText(data.text));
  const meta = metaText(data.meta);

  if (role === 'system') {
    return `<p class="chat-msg chat-msg-system" data-role="system" style="margin:2px 0;text-align:center;font-size:12px;color:#8A97A8;white-space:pre-wrap;overflow-wrap:anywhere"><span style="font-weight:600;margin-right:4px">${ROLE_LABEL.system}</span>${text}</p>`;
  }

  if (role === 'user') {
    return `<div class="chat-msg chat-msg-user" data-role="user" style="display:flex;flex-direction:column;align-items:flex-end;gap:3px">
        <span class="chat-role" style="font-size:11px;color:#8A97A8">${ROLE_LABEL.user}</span>
        <div class="chat-bubble" style="max-width:86%;padding:8px 12px;border-radius:12px;border-top-right-radius:4px;background:#1F3864;color:#fff;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere">${text}</div>
      </div>`;
  }

  return `<div class="chat-msg chat-msg-assistant" data-role="assistant" style="display:flex;flex-direction:column;align-items:flex-start;gap:3px">
      <span class="chat-role" style="font-size:11px;color:#8A97A8">${ROLE_LABEL.assistant}</span>
      <div class="chat-bubble" style="max-width:86%;padding:8px 12px;border:1px solid #E3E8EF;border-radius:12px;border-top-left-radius:4px;background:#fff;color:#33415C;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere">${text}</div>
      ${meta ? `<span class="chat-meta" style="font-size:12px;color:#5B6B82">${escapeHtml(meta)}</span>` : ''}
    </div>`;
}

function renderSetupNotice() {
  return `<div class="chat-setup" style="margin:2px 0 10px;padding:10px 12px;border:1px dashed #CBD5E1;border-radius:9px;background:#FAFBFD;color:#33415C;font-size:13px">
      <p style="margin:0 0 8px">还没配置 AI。去设置里填接口地址、模型和 Key。</p>
      <button type="button" class="btn btn-small" data-open-settings>去设置</button>
    </div>`;
}

export function renderChat(state = {}) {
  const chat = (state && state.chat) || {};
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  const pending = chat.pending === true;
  const configured = isAiConfigured(state);
  const date = toText(state.date) || toText(state.today);
  const disabled = pending ? ' disabled' : '';

  const head = `<div class="section-head">
      <h2>AI 对话</h2>
      <span class="section-note num">记账日期：${date ? `<time datetime="${escapeHtml(date)}">${escapeHtml(date)}</time>` : '未选择'}</span>
    </div>`;

  let body = '';
  if (!configured) body += renderSetupNotice();

  if (messages.length > 0) {
    body += messages.map(renderMessage).join('');
  } else if (configured && !pending) {
    body = `<p class="chat-placeholder" style="margin:auto 0;text-align:center;color:#8A97A8;font-size:14px">还没有聊过。说一句「中午吃了十个饺子」，我就帮你记下来。</p>`;
  }

  if (pending) {
    body += `<p class="chat-pending" role="status" style="margin:2px 0;font-size:12px;color:#5B6B82">正在输入…</p>`;
  }

  return `${head}
    <div class="chat-messages" data-chat-messages role="log" aria-live="polite" aria-relevant="additions text" style="display:flex;flex-direction:column;gap:10px;flex:1;min-height:140px;max-height:min(52vh,420px);overflow-y:auto;padding:2px">${body}</div>
    <form class="chat-form" data-chat-form style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
      <textarea class="chat-input" data-chat-input rows="2" placeholder="说一句，比如：中午吃了十个饺子一碗青菜" aria-label="给 AI 助手说一句，例如：中午吃了十个饺子" style="width:100%;min-height:60px;max-height:140px;resize:vertical;padding:9px 11px;border:1px solid #CBD5E1;border-radius:9px;background:#fff;color:#1F3864;font:inherit;line-height:1.5"${disabled}></textarea>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <span style="font-size:12px;color:#8A97A8">Enter 发送 · Shift+Enter 换行</span>
        <button type="submit" class="btn btn-small" data-chat-send${disabled}>发送</button>
      </div>
    </form>`;
}

// 事件委托：容器只绑一次；发送函数从 opts.send 或 opts.actions.chat 里取，
// 两者都没有时只做结构检查（不抛错、不清空用户输入）。
export function bindChat(root, opts = {}) {
  if (!root || typeof root.addEventListener !== 'function') return;
  if (root[BOUND_FLAG]) return;
  root[BOUND_FLAG] = true;

  const options = opts && typeof opts === 'object' ? opts : {};
  const actions = options.actions && typeof options.actions === 'object' ? options.actions : {};
  const send = typeof options.send === 'function'
    ? options.send
    : (typeof actions.chat === 'function' ? actions.chat : null);
  const openSettings = typeof options.openSettings === 'function'
    ? options.openSettings
    : (typeof actions.openSettings === 'function' ? actions.openSettings : null);

  function currentInput() {
    return typeof root.querySelector === 'function' ? root.querySelector('[data-chat-input]') : null;
  }

  // 空内容或纯标点不发请求：至少要有字母、数字或汉字。
  function isSendable(text) {
    return Boolean(text) && /[\p{L}\p{N}]/u.test(text);
  }

  function submitFrom(textarea) {
    const text = toText(textarea && textarea.value).trim();
    if (!isSendable(text)) return;
    if (typeof send !== 'function') return;
    send(text);
    if (textarea) textarea.value = '';
  }

  root.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form || typeof form.matches !== 'function' || !form.matches('[data-chat-form]')) return;
    event.preventDefault();
    submitFrom(currentInput());
  });

  root.addEventListener('keydown', (event) => {
    const target = event.target;
    if (!target || typeof target.matches !== 'function' || !target.matches('[data-chat-input]')) return;
    // 输入法组合中的回车不算发送。
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    submitFrom(target);
  });

  root.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const button = target.closest('[data-open-settings]');
    if (!button || !root.contains(button)) return;
    if (typeof openSettings === 'function') openSettings(event);
  });
}
