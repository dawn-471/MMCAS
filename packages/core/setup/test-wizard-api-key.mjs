#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, resolveApiKey, validateApiKeyOnline, writeApiKey } from './wizard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'wizard.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-wizard-api-'));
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

const keyFile = path.join(ROOT, 'provider.key');
writeFileSync(keyFile, 'sk-test-runtime-key\n');
const home = path.join(ROOT, 'home');
const baseArgs = parseArgs(['--role', 'coder', '--mode', 'team', '--transport', 'github-only',
  '--repo', 'git@example.com:team/ws.git', '--api-key-file', keyFile,
  '--base', ROOT, '--mmcas-home', home, '--non-interactive']);

console.log('\n[WA1] team 读取 API key');
{
  const resolved = resolveApiKey(baseArgs);
  check('WA1 读取成功', resolved && resolved.key === 'sk-test-runtime-key', JSON.stringify(resolved && { source: resolved.source }));
  writeApiKey(baseArgs, resolved.key);
  const file = path.join(home, 'secrets', 'coder', 'provider.key');
  check('WA1 写入 provider.key', existsSync(file) && readFileSync(file, 'utf8').trim() === 'sk-test-runtime-key', file);
  check('WA1 不写入安装目录', !existsSync(path.join(ROOT, 'pkg', 'secrets')));
}

console.log('\n[WA2] team 缺 key 非交互拒绝');
{
  const args = parseArgs(['--role', 'coder', '--mode', 'team', '--transport', 'github-only',
    '--repo', 'git@example.com:team/ws.git', '--base', ROOT, '--mmcas-home', home, '--non-interactive']);
  let error = null;
  try { resolveApiKey(args); } catch (caught) { error = caught; }
  check('WA2 抛错', error !== null, error && error.message);
  check('WA2 提示 api-key-file', error && /api-key-file|API key/i.test(error.message), error && error.message);

  const bin = path.join(ROOT, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'dsh.cmd'), '@echo off\r\necho 0.2.2-rc.5\r\n');
  const cli = spawnSync(process.execPath, [CLI, '--role', 'coder', '--mode', 'team', '--transport', 'github-only',
    '--repo', 'git@example.com:team/ws.git', '--non-interactive', '--base', ROOT, '--mmcas-home', home,
    '--dsh-home', path.join(ROOT, 'dsh')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, MMCAS_DSH_HOME: path.join(ROOT, 'dsh') },
    timeout: 30000,
  });
  check('WA2 CLI exit2', cli.status === 2, String(cli.status));
}

console.log('\n[WA3] solo 忽略 API key');
{
  const args = parseArgs(['--role', 'coder', '--mode', 'solo', '--api-key-file', keyFile,
    '--base', ROOT, '--mmcas-home', path.join(ROOT, 'solo-home'), '--non-interactive']);
  const resolved = resolveApiKey(args);
  check('WA3 返回 null', resolved === null, JSON.stringify(resolved));
  check('WA3 不创建 secrets', !existsSync(path.join(ROOT, 'solo-home', 'secrets')));
}

console.log('\n[WA4] key 不出现在日志');
{
  const bin = path.join(ROOT, 'bin');
  const cli = spawnSync(process.execPath, [CLI, '--role', 'coder', '--mode', 'team', '--transport', 'github-only',
    '--repo', 'git@example.com:team/ws.git', '--api-key-file', keyFile, '--non-interactive', '--json', '--plan-only',
    '--base', ROOT, '--mmcas-home', home, '--dsh-home', path.join(ROOT, 'dsh')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, MMCAS_DSH_HOME: path.join(ROOT, 'dsh') },
    timeout: 30000,
  });
  check('WA4 输出不含明文 key', !(cli.stdout || '').includes('sk-test-runtime-key') && !(cli.stderr || '').includes('sk-test-runtime-key'), (cli.stdout || cli.stderr || '').slice(0, 120));
  check('WA4 exit0', cli.status === 0, String(cli.status));
}

console.log('\n[WA5] --online 失败只告警');
{
  const result = await validateApiKeyOnline('sk-test', 'http://127.0.0.1:1', 300);
  check('WA5 不可达返回 false', result.ok === false, JSON.stringify(result));
  check('WA5 不抛异常', typeof result.error === 'string' || typeof result.status === 'number', JSON.stringify(result));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
