// 启动器契约（B1/B2）：--dry-run 只做探测并输出 JSON，不拉起浏览器。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('launcher --dry-run 输出探测结果', () => {
  const proc = spawnSync(process.execPath, ['launcher.mjs', '--dry-run'], {
    cwd: root, encoding: 'utf8', timeout: 20000,
  });
  assert.equal(proc.status, 0, `退出码 ${proc.status}\n${proc.stderr}`);
  const line = proc.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
  let info;
  try {
    info = JSON.parse(line);
  } catch {
    assert.fail(`最后一行不是 JSON：${line}`);
  }
  assert.equal(info.ok, true);
  assert.ok(info.browser, '应探测到浏览器路径');
  assert.ok(info.url.startsWith('http://127.0.0.1:'), `url=${info.url}`);
  assert.ok(typeof info.port === 'number' && info.port > 0);
});

test('launcher --help 打印用法', () => {
  const proc = spawnSync(process.execPath, ['launcher.mjs', '--help'], {
    cwd: root, encoding: 'utf8', timeout: 20000,
  });
  assert.equal(proc.status, 0);
  assert.match(proc.stdout, /食纪|用法|--dry-run/);
});
