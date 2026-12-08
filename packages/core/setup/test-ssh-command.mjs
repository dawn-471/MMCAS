#!/usr/bin/env node
/**
 * Regression coverage for GitHub SSH-over-443 routing and the repo-level
 * core.sshCommand refresher.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSshCommand, isGitHubRemote } from './ssh-command.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'update-ssh-command.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-ssh-command-'));
let pass = 0;
let fail = 0;

function check(name, condition, extra) {
  if (condition) {
    pass++;
    console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : ''));
  } else {
    fail++;
    console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : ''));
  }
}

function writeConfig(name, origin, sshCommand = '') {
  const ws = path.join(ROOT, name);
  mkdirSync(path.join(ws, '.git'), { recursive: true });
  const lines = ['[core]', '\trepositoryformatversion = 0'];
  if (sshCommand) lines.push(`\tsshCommand = ${sshCommand}`);
  lines.push('[remote "origin"]', `\turl = ${origin}`, '');
  writeFileSync(path.join(ws, '.git', 'config'), lines.join('\n'));
  return ws;
}

function run(ws, ...args) {
  return spawnSync(process.execPath, [SCRIPT, ...args, ws, 'C:\\keys\\id_ed25519'], { encoding: 'utf8' });
}

console.log('\n[SC1] buildSshCommand 主机/端口');
{
  const github = buildSshCommand('git@github.com:org/ws.git', 'C:\\keys\\id_ed25519');
  check('SC1 GitHub scp 走 ssh.github.com:443',
    github.includes('-p 443') && github.includes('HostName=ssh.github.com') && github.includes('HostKeyAlias=github.com'), github);
  check('SC1 GitHub 不再出现 github.com:443', !/github\.com:443/.test(github), github);
  check('SC1 非 GitHub 不加 443', !buildSshCommand('git@gitee.com:org/ws.git', 'C:/keys/id').includes('-p 443'));
  check('SC1 显式 22 保持 22', !buildSshCommand('ssh://git@github.com:22/org/ws.git', 'C:/keys/id').includes('-p 443'));
  check('SC1 显式 443 改主机', buildSshCommand('ssh://git@github.com:443/org/ws.git', 'C:/keys/id').includes('HostName=ssh.github.com'));
  check('SC1 相似域名不误判', isGitHubRemote('git@notgithub.com:org/ws.git') === false);
}

console.log('\n[SC2] update-ssh-command 刷新与 --check');
{
  const ws = writeConfig('github', 'git@github.com:org/ws.git');
  const first = run(ws);
  check('SC2 首次刷新 exit0', first.status === 0, (first.stderr || first.stdout || '').slice(0, 200));
  const text = readFileSync(path.join(ws, '.git', 'config'), 'utf8');
  check('SC2 写入 ssh.github.com:443', /sshCommand = ssh -i "C:\/keys\/id_ed25519" .* -p 443 -o HostName=ssh\.github\.com/.test(text), text);
  const checkOk = run(ws, '--check');
  check('SC2 --check 一致 exit0', checkOk.status === 0, (checkOk.stderr || checkOk.stdout || '').slice(0, 200));
  const again = run(ws);
  const againText = readFileSync(path.join(ws, '.git', 'config'), 'utf8');
  check('SC2 幂等', again.status === 0 && againText === text, againText);
  check('SC2 仅一条 sshCommand', (againText.match(/sshCommand\s*=/g) || []).length === 1);
}

console.log('\n[SC3] update-ssh-command 迁移旧坏命令');
{
  const ws = writeConfig('legacy', 'git@github.com:org/ws.git',
    'ssh -i "C:/old/key" -p 443 -o HostKeyAlias=github.com');
  const before = run(ws, '--check');
  check('SC3 旧命令 --check exit1', before.status === 1, String(before.status));
  const refresh = run(ws);
  const text = readFileSync(path.join(ws, '.git', 'config'), 'utf8');
  check('SC3 刷新后主机正确', refresh.status === 0 && text.includes('HostName=ssh.github.com') && text.includes('C:/keys/id_ed25519'), text);
  check('SC3 旧 key 已移除', !text.includes('C:/old/key'), text);
  check('SC3 刷新后 --check exit0', run(ws, '--check').status === 0);
}

console.log('\n[SC4] update-ssh-command 非 SSH origin 拒绝写入');
{
  const ws = writeConfig('https', 'https://github.com/org/ws.git');
  const before = readFileSync(path.join(ws, '.git', 'config'), 'utf8');
  const result = run(ws);
  check('SC4 HTTPS origin exit1', result.status === 1, String(result.status));
  check('SC4 config 不变', readFileSync(path.join(ws, '.git', 'config'), 'utf8') === before);
  const missing = path.join(ROOT, 'missing');
  mkdirSync(path.join(missing, '.git'), { recursive: true });
  writeFileSync(path.join(missing, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');
  const noOrigin = run(missing);
  check('SC4 缺 origin exit1', noOrigin.status === 1, String(noOrigin.status));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
