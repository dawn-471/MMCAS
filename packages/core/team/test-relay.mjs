#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { relayConfig, relayRemotes, createGitBundle, probeRelay } from './relay.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function git(cwd, args) { return spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }); }

console.log('\n[RL1] profile/remotes');
{
  const github = relayConfig({ transport: { profile: 'github-only' } });
  check('RL1 github-only 关闭 relay', github.enabled === false && relayRemotes(github, 'origin').join(',') === 'origin');
  const hybrid = relayConfig({ transport: { profile: 'relay-hybrid', relay: { url: 'file:///relay' } } });
  check('RL1 hybrid 开启', hybrid.enabled && hybrid.hybrid && hybrid.fallback, JSON.stringify(hybrid));
  check('RL1 hybrid remotes', relayRemotes(hybrid).join(',') === 'mmcas-relay,origin');
  const only = relayConfig({ transport: { profile: 'relay-only', relay: { host: 'relay-host' } } });
  check('RL1 relay-only', only.enabled && only.only && only.backupRequired && relayRemotes(only).join(',') === 'mmcas-relay', JSON.stringify(only));
  const missing = relayConfig({ transport: { profile: 'relay-hybrid' } });
  check('RL1 缺 URL 不启用', missing.enabled === false);
}

console.log('\n[RL2] git bundle 导出');
{
  const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-relay-'));
  const ws = path.join(ROOT, 'ws');
  mkdirSync(ws, { recursive: true });
  git(ws, ['init', '-q']);
  git(ws, ['config', 'user.email', 'test@example.com']);
  git(ws, ['config', 'user.name', 'Test']);
  writeFileSync(path.join(ws, 'README.md'), '# relay test\n');
  git(ws, ['add', '-A']);
  git(ws, ['commit', '-q', '-m', 'init']);
  const result = createGitBundle({ workspace: ws, outDir: path.join(ROOT, 'backups') });
  check('RL2 bundle 成功', result.ok === true && existsSync(result.file) && result.bytes > 0, JSON.stringify(result));
  check('RL2 bundle 是文件', result.file && /\.bundle$/.test(result.file), result.file || '');
  const bad = createGitBundle({ workspace: path.join(ROOT, 'missing'), outDir: path.join(ROOT, 'backups') });
  check('RL2 缺 workspace 拒绝', bad.ok === false, JSON.stringify(bad));
  const bare = path.join(ROOT, 'bare.git');
  git(ROOT, ['init', '--bare', bare]);
  let probe = probeRelay({ url: bare });
  check('RL2 空 relay 可探测', probe.ok === true && probe.empty === true, JSON.stringify(probe));
  const src = path.join(ROOT, 'src');
  git(ROOT, ['clone', bare, src]);
  git(src, ['config', 'user.email', 'test@example.com']);
  git(src, ['config', 'user.name', 'Test']);
  writeFileSync(path.join(src, 'README.md'), '# relay\n');
  git(src, ['add', '-A']);
  git(src, ['commit', '-q', '-m', 'init']);
  git(src, ['push', 'origin', 'HEAD:main']);
  probe = probeRelay({ url: bare, branch: 'main' });
  check('RL2 relay 有分支', probe.ok === true && probe.empty === false && probe.head.length >= 7, JSON.stringify(probe));
  probe = probeRelay({ url: path.join(ROOT, 'missing.git') });
  check('RL2 relay 不可达', probe.ok === false && !!probe.error, JSON.stringify(probe));
  try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
