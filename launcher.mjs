#!/usr/bin/env node
// 食纪启动器：探测浏览器 → 选空闲端口 → 拉起本地服务 → 开 --app 窗口 → 心跳消失后清理退出。
// 零依赖，只用 Node.js 内置模块。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const ROOT = dirname(fileURLToPath(import.meta.url));

const POLL_INTERVAL_MS = 1000;
// 窗口被最小化/遮挡时 Chromium 会把定时器节流到约 1 次/分钟，心跳会变慢；
// 因此“窗口关闭”以浏览器进程退出为准，心跳只做超长兜底（渲染进程卡死）。
const HEARTBEAT_TIMEOUT_MS = 300000;
const FIRST_HEARTBEAT_GRACE_MS = 30000;
const READY_TIMEOUT_MS = 20000;
const HTTP_TIMEOUT_MS = 2000;
const START_ATTEMPTS = 3;
const MAX_FAILED_POLLS = 5;

const HELP_TEXT = `食纪 · 启动器

用法：
  node launcher.mjs            启动本地服务，并用 Edge/Chrome 打开应用窗口
  node launcher.mjs --dry-run  只探测浏览器与空闲端口，输出一行 JSON 后退出
  node launcher.mjs --help     显示本帮助

环境变量：
  SHIJI_BROWSER    指定浏览器可执行文件（优先于自动探测）
  SHIJI_DATA_DIR   指定数据目录（默认 %LOCALAPPDATA%\\ShiJi；不可写时回退到程序目录\\data、临时目录\\ShiJi-data）

说明：
  窗口关闭、浏览器进程退出，或前端心跳超过 8 秒未更新时，
  启动器会结束本地服务、清理临时配置目录并退出。
`;

let serverProc = null;
let browserProc = null;
let profileDir = null;
let cleaned = false;

function usage() {
  process.stdout.write(HELP_TEXT);
}

function findBrowser() {
  const candidates = [];
  if (process.env.SHIJI_BROWSER) candidates.push(process.env.SHIJI_BROWSER);

  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || '';
    candidates.push(
      join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    );
    if (localAppData) {
      candidates.push(join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/snap/bin/chromium',
    );
  }

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }

  // PATH 兜底：装在非默认目录时仍能找到。
  const names = process.platform === 'win32'
    ? ['msedge.exe', 'chrome.exe']
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];
  const dirs = (process.env.PATH || '').split(delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function findFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.unref();
    probe.once('error', rejectPort);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      probe.close(() => resolvePort(port));
    });
  });
}

// 浏览器临时配置目录：优先 %TEMP%；低完整性进程可能写不了 %TEMP%（EPERM），
// 此时回退到程序目录下的 data\\window。
async function createProfileDir() {
  try {
    return await mkdtemp(join(tmpdir(), 'shiji-window-'));
  } catch {
    const base = join(ROOT, 'data', 'window');
    await mkdir(base, { recursive: true });
    return mkdtemp(join(base, 's-'));
  }
}

async function isWritableDir(dir) {
  try {
    await mkdir(dir, { recursive: true });
  } catch {
    return false;
  }
  const probe = join(dir, `.write-probe-${process.pid}`);
  try {
    await writeFile(probe, 'ok');
    await rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

// 依次尝试：显式配置 → %LOCALAPPDATA%\\ShiJi → 程序目录\\data → 临时目录\\ShiJi-data。
// 低完整性（如从被标为 Low IL 的目录启动）进程写不了 %LOCALAPPDATA%，必须能回退，
// 否则服务端创建数据文件失败、进程静默退出，用户只看到“双击没反应”。
async function resolveDataDir() {
  const explicit = process.env.SHIJI_DATA_DIR;
  if (explicit) {
    const dir = resolve(explicit);
    if (await isWritableDir(dir)) return dir;
    throw new Error(`SHIJI_DATA_DIR 指定的目录不可写：${dir}`);
  }

  const localAppData = process.env.LOCALAPPDATA || homedir();
  const candidates = [
    join(localAppData, 'ShiJi'),
    join(ROOT, 'data'),
    join(tmpdir(), 'ShiJi-data'),
  ];
  const rejected = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const dir = candidates[i];
    if (await isWritableDir(dir)) {
      if (i > 0) console.log(`[食纪] 默认数据目录不可写，已回退到：${dir}`);
      return dir;
    }
    rejected.push(dir);
  }
  throw new Error(`没有可写的数据目录，已尝试：${rejected.join('；')}`);
}

function buildUrl(port) {
  return `http://127.0.0.1:${port}/`;
}

function sleep(ms) {
  return new Promise((resolveSleep) => { setTimeout(resolveSleep, ms); });
}

function isRunning(child) {
  return Boolean(child) && child.exitCode === null && child.signalCode === null;
}

async function terminate(child) {
  if (!isRunning(child)) return;
  if (process.platform === 'win32') {
    // 浏览器会派生多个子进程，按进程树结束，避免窗口残留。
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  try {
    if (child.spawnargs) process.kill(-child.pid, 'SIGTERM');
    else child.kill('SIGTERM');
  } catch {
    try { child.kill('SIGTERM'); } catch { /* 已退出 */ }
  }
  for (let i = 0; i < 10 && isRunning(child); i += 1) await sleep(50);
  if (isRunning(child)) {
    try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
  }
}

async function removeProfileDir(dir) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
      return;
    } catch {
      await sleep(200);
    }
  }
  console.warn(`[食纪] 临时目录未能完全清理：${dir}`);
}

async function cleanup(code, reason) {
  if (cleaned) return;
  cleaned = true;
  if (pollTimer) clearInterval(pollTimer);
  if (reason) console.error(`[食纪] ${reason}`);
  await terminate(browserProc);
  await terminate(serverProc);
  if (profileDir) await removeProfileDir(profileDir);
  process.exit(code);
}

function finish(code, reason) {
  if (cleaned) return;
  console.log(`[食纪] ${reason}，正在退出…`);
  void cleanup(code);
}

function fail(message) {
  if (cleaned) return;
  console.error(`[食纪] ${message}`);
  void cleanup(1);
}

function spawnServer(port, dataDir) {
  const child = spawn(process.execPath, ['server/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      SHIJI_DATA_DIR: dataDir,
      SHIJI_PUBLIC_DIR: join(ROOT, 'public'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  });

  let stderrTail = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk).slice(-4000);
  });

  const ready = new Promise((resolveReady, rejectReady) => {
    let settled = false;
    let timer = null;
    const rl = createInterface({ input: child.stdout });

    function settle(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      child.removeListener('error', onError);
      child.removeListener('exit', onExit);
      if (error) rejectReady(error);
      else resolveReady(value);
    }

    timer = setTimeout(() => {
      settle(new Error(`服务启动超时（${READY_TIMEOUT_MS / 1000} 秒内未输出 SHIJI_READY）`));
    }, READY_TIMEOUT_MS);

    function onLine(line) {
      const match = /^SHIJI_READY\s+(\d+)\s*$/.exec(line.trim());
      if (match) settle(null, { port: Number(match[1]) });
    }

    function onError(error) {
      settle(error);
    }

    function onExit(code, signal) {
      const tail = stderrTail.trim();
      settle(new Error(`服务进程提前退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）${tail ? `\n${tail}` : ''}`));
    }

    rl.on('line', onLine);
    child.once('error', onError);
    child.once('exit', onExit);
  });

  return { child, ready };
}

function waitForSpawn(child) {
  return new Promise((resolveSpawn, rejectSpawn) => {
    function onSpawn() {
      child.removeListener('error', onError);
      resolveSpawn();
    }
    function onError(error) {
      child.removeListener('spawn', onSpawn);
      rejectSpawn(error);
    }
    child.once('spawn', onSpawn);
    child.once('error', onError);
  });
}

let pollTimer = null;
let polling = false;
let heartbeatSeen = false;
let lastHeartbeat = 0;
let lastHeartbeatAt = 0;
let failedPolls = 0;
let monitorStartedAt = 0;

function startHeartbeatMonitor(url) {
  monitorStartedAt = Date.now();
  pollTimer = setInterval(() => { void checkLife(url); }, POLL_INTERVAL_MS);
}

async function checkLife(url) {
  if (polling || cleaned) return;
  polling = true;
  try {
    const response = await fetch(`${url}api/life`, {
      headers: { 'cache-control': 'no-store' },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const life = await response.json();
    failedPolls = 0;

    const now = Date.now();
    const last = Number(life && life.last_heartbeat);
    const hasHeartbeat = Number.isFinite(last) && last > 0;

    if (life && life.alive === false) {
      // 启动初期尚无第一次心跳时给页面加载留出宽限，避免误杀。
      if (heartbeatSeen || now - monitorStartedAt > FIRST_HEARTBEAT_GRACE_MS) {
        finish(0, '服务报告前端已失联');
        return;
      }
    }

    if (hasHeartbeat) {
      if (!heartbeatSeen) {
        heartbeatSeen = true;
        console.log('[食纪] 已收到前端心跳。');
      }
      if (last !== lastHeartbeat) {
        lastHeartbeat = last;
        lastHeartbeatAt = now;
      }
      const serverAge = Number(life.age_ms);
      const age = Number.isFinite(serverAge) && serverAge >= 0 ? serverAge : now - last;
      const stale = Math.max(age, now - lastHeartbeatAt);
      if (stale > HEARTBEAT_TIMEOUT_MS) {
        finish(0, `前端心跳已 ${Math.round(stale / 1000)} 秒未更新，窗口可能已关闭`);
      }
    } else if (!heartbeatSeen && now - monitorStartedAt > FIRST_HEARTBEAT_GRACE_MS) {
      finish(0, '窗口未上报心跳，按已关闭处理');
    }
  } catch {
    failedPolls += 1;
    if (failedPolls >= MAX_FAILED_POLLS) finish(1, '连续无法连接本地服务');
  } finally {
    polling = false;
  }
}

async function runApp(browser) {
  let dataDir;
  try {
    dataDir = await resolveDataDir();
  } catch (error) {
    fail(`数据目录不可用：${error.message}`);
    return;
  }
  let lastError = null;

  for (let attempt = 1; attempt <= START_ATTEMPTS; attempt += 1) {
    const wantedPort = await findFreePort();
    const { child, ready } = spawnServer(wantedPort, dataDir);
    serverProc = child;

    let readyInfo;
    try {
      readyInfo = await ready;
    } catch (error) {
      lastError = error;
      await terminate(child);
      serverProc = null;
      console.error(`[食纪] 第 ${attempt} 次启动服务失败：${error.message}`);
      continue;
    }

    const port = readyInfo.port || wantedPort;
    const url = buildUrl(port);
    console.log(`[食纪] 本地服务已就绪：${url}`);

    try {
      profileDir = await createProfileDir();
    } catch (error) {
      fail(`无法创建浏览器临时目录：${error.message}`);
      return;
    }
    browserProc = spawn(browser, [
      `--app=${url}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
    ], {
      stdio: 'ignore',
      windowsHide: false,
      detached: process.platform !== 'win32',
    });

    try {
      await waitForSpawn(browserProc);
    } catch (error) {
      fail(`无法启动浏览器（${browser}）：${error.message}`);
      return;
    }

    console.log('[食纪] 应用窗口已打开；关闭窗口即退出。');

    browserProc.once('exit', (code, signal) => {
      if (cleaned) return;
      finish(0, `窗口已关闭（浏览器退出 code=${code ?? 'null'}, signal=${signal ?? 'null'}）`);
    });
    serverProc.once('exit', (code, signal) => {
      if (cleaned) return;
      finish(1, `本地服务意外退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）`);
    });

    startHeartbeatMonitor(url);
    return;
  }

  fail(`本地服务连续 ${START_ATTEMPTS} 次启动失败${lastError ? `：${lastError.message}` : ''}`);
}

async function main() {
  const args = process.argv.slice(2);
  const known = new Set(['--dry-run', '--help']);
  const unknown = args.filter((arg) => !known.has(arg));

  if (unknown.length > 0) {
    console.error(`[食纪] 未知参数：${unknown.join(' ')}`);
    usage();
    process.exitCode = 1;
    return;
  }

  if (args.includes('--help')) {
    usage();
    process.exitCode = 0;
    return;
  }

  const browser = findBrowser();
  if (!browser) {
    console.error('[食纪] 找不到可用的浏览器（Edge/Chrome）。请安装，或用 SHIJI_BROWSER 指定可执行文件路径。');
    process.exitCode = 2;
    return;
  }

  if (args.includes('--dry-run')) {
    const port = await findFreePort();
    const info = { ok: true, browser, url: buildUrl(port), port };
    process.stdout.write(`${JSON.stringify(info)}\n`);
    process.exitCode = 0;
    return;
  }

  process.on('SIGINT', () => { finish(0, '收到中断信号'); });
  process.on('SIGTERM', () => { finish(0, '收到终止信号'); });

  await runApp(browser);
}

main().catch((error) => {
  fail(`启动失败：${error && error.message ? error.message : String(error)}`);
});
