#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DAEMON = path.join(HERE, 'sync-daemon.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-sync-daemon-hint-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr || result.stdout}`);
  return (result.stdout || '').trim();
}
async function waitFor(fn, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
}

const remote = path.join(ROOT, 'remote.git');
git(ROOT, ['-c', 'init.defaultBranch=main', 'init', '--bare', remote]);
const ws = path.join(ROOT, 'ws');
git(ROOT, ['clone', remote, ws]);
git(ws, ['config', 'user.email', 'test@mmcas.local']);
git(ws, ['config', 'user.name', 'MMCAS Test']);
writeFileSync(path.join(ws, 'README.md'), 'init\n');
git(ws, ['add', '-A']);
git(ws, ['commit', '-m', 'init']);
git(ws, ['push', '-u', 'origin', 'main']);

const logDir = path.join(ROOT, 'logs');
mkdirSync(logDir, { recursive: true });
const cfgFile = path.join(ROOT, 'sync.config.json');
writeFileSync(cfgFile, JSON.stringify({
  repoDir: ws,
  gitBin: 'git',
  pullIntervalSec: 60,
  conflictRetrySec: 30,
  pushMaxRetries: 2,
  authorName: 'mmcas-test',
  authorEmail: 'test@mmcas.local',
  remote: 'origin',
  branch: 'main',
  logDir,
}, null, 2) + '\n');

const child = spawn(process.execPath, [DAEMON, '--config', cfgFile], { encoding: 'utf8', windowsHide: true });
let output = '';
child.stdout.on('data', (d) => { output += d; });
child.stderr.on('data', (d) => { output += d; });

console.log('\n[SD1] 初始同步 + 计时');
{
  const state = await waitFor(() => {
    try { return JSON.parse(readFileSync(path.join(logDir, 'sync.state.json'), 'utf8')); } catch { return null; }
  }, 12000);
  check('SD1 state 可读', !!state && state.mode === 'normal', JSON.stringify(state || {}));
  check('SD1 phases 存在', !!state?.phases && typeof state.phases.lsRemoteMs === 'number', JSON.stringify(state?.phases || {}));
}

console.log('\n[SD2] 文件监听触发 commit/push + hint');
{
  let beforeAt = '';
  try { beforeAt = JSON.parse(readFileSync(path.join(logDir, 'sync-hint.json'), 'utf8')).at || ''; } catch {}
  mkdirSync(path.join(ws, 'tasks'), { recursive: true });
  writeFileSync(path.join(ws, 'tasks', 'T-001.md'), '---\nid: T-001\nstatus: todo\n---\n');
  const hint = await waitFor(() => {
    try {
      const value = JSON.parse(readFileSync(path.join(logDir, 'sync-hint.json'), 'utf8'));
      return value.at && value.at !== beforeAt ? value : null;
    } catch { return null; }
  }, 15000);
  check('SD2 hint 生成', !!hint && /^[0-9a-f]{7,}$/.test(hint.head || ''), JSON.stringify(hint || {}));
  const head = git(ws, ['rev-parse', 'HEAD']);
  check('SD2 hint=head', hint?.head === head, `${hint?.head} / ${head}`);
  const state = JSON.parse(readFileSync(path.join(logDir, 'sync.state.json'), 'utf8'));
  check('SD2 commit 计时', typeof state.phases?.commitMs === 'number', JSON.stringify(state.phases || {}));
  check('SD2 push 计时', typeof state.phases?.pushMs === 'number', JSON.stringify(state.phases || {}));
  check('SD2 远端已收到', git(remote, ['log', '-1', '--pretty=%s']).includes('mmcas-sync'));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { child.kill('SIGKILL'); } catch {}
await new Promise((resolve) => setTimeout(resolve, 300));
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
