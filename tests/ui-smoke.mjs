// 浏览器冒烟：真实启动服务，用本机 Edge/Chrome 无头渲染首页并检查关键结构。
// 用法：node tests/ui-smoke.mjs [--keep]
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeTempDataDir, rmDir } from './helpers.mjs';

const CANDIDATES = [
  process.env.SHIJI_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

function findBrowser() {
  for (const p of CANDIDATES) if (existsSync(p)) return p;
  return null;
}

const browser = findBrowser();
if (!browser) {
  console.error('[ui-smoke] 找不到 Edge/Chrome；设置 SHIJI_BROWSER 指向浏览器可执行文件。');
  process.exit(2);
}

const dataDir = await makeTempDataDir();
const profileDir = mkdtempSync(join(tmpdir(), 'shiji-browser-'));
let app;
let exitCode = 0;

try {
  const { createStore } = await import('../server/lib/store.js');
  const { seedIfEmpty } = await import('../server/lib/seed.js');
  const { createApp } = await import('../server/server.js');

  const store = await createStore({ dataDir });
  await store.init();
  await seedIfEmpty(store);

  app = await createApp({ dataDir });
  const { port } = await app.listen(0);

  // 必须用异步 spawn：服务跑在本进程里，spawnSync 会阻塞事件循环导致页面请求永远拿不到响应。
  const proc = spawn(browser, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    `--user-data-dir=${profileDir}`,
    '--virtual-time-budget=8000',
    '--dump-dom',
    `http://127.0.0.1:${port}/`,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let dom = '';
  let stderr = '';
  proc.stdout.on('data', (chunk) => { dom += chunk; });
  proc.stderr.on('data', (chunk) => { stderr += chunk; });
  const status = await new Promise((resolve) => {
    const timer = setTimeout(() => { proc.kill(); resolve(null); }, 40000);
    proc.on('close', (code) => { clearTimeout(timer); resolve(code); });
    proc.on('error', () => { clearTimeout(timer); resolve(null); });
  });

  const must = ['食纪', '今日概览', '今日记录', '本周视图', '设置'];
  const missing = must.filter((s) => !dom.includes(s));
  if (status !== 0 || missing.length) {
    console.error(`[ui-smoke] 失败：status=${status} 缺少 ${JSON.stringify(missing)}`);
    if (stderr) console.error(stderr.slice(0, 2000));
    console.error(dom.slice(0, 1500));
    exitCode = 1;
  } else {
    console.log(`[ui-smoke] 通过：${browser} 渲染 ${dom.length} 字节 DOM，关键区块齐全。`);
  }
} catch (err) {
  console.error('[ui-smoke] 异常：', err && err.message);
  exitCode = 1;
} finally {
  if (app) await app.close().catch(() => {});
  if (!process.argv.includes('--keep')) {
    await rmDir(dataDir);
    rmSync(profileDir, { recursive: true, force: true });
  }
}

process.exit(exitCode);
