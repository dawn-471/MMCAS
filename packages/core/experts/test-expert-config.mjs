#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'write-expert-config.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-config-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function run(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', windowsHide: true });
  return { code: result.status, out: ((result.stdout || '') + (result.stderr || '')).trim() };
}

console.log('\n[EC1] guide patch');
{
  const home = path.join(ROOT, 'home-guide');
  mkdirSync(path.join(home, 'profiles', 'guide'), { recursive: true });
  const persona = path.join(ROOT, 'guide.md');
  writeFileSync(persona, 'You are Guide.\nRead-only.\n');
  const result = run(['--home', home, '--mode', 'guide', '--model', 'deepseek-flash', '--apiKeyEnv', 'GUIDE_TEST_KEY', '--baseUrl', 'http://127.0.0.1:3999', '--persona', persona, '--no-init']);
  check('EC1 exit 0', result.code === 0, result.out);
  const file = path.join(home, 'profiles', 'guide', 'cordis.patch.yml');
  check('EC1 patch 存在', existsSync(file));
  const text = readFileSync(file, 'utf8');
  check('EC1 persona', /You are Guide\.\n      Read-only\./.test(text), text.slice(0, 120));
  check('EC1 model/apiKeyEnv/baseURL', /model: deepseek-flash/.test(text) && /apiKeyEnv: GUIDE_TEST_KEY/.test(text) && /baseURL: 'http:\/\/127\.0\.0\.1:3999'/.test(text), text.slice(0, 300));
  const again = run(['--home', home, '--mode', 'guide', '--model', 'x', '--apiKeyEnv', 'X', '--no-init']);
  check('EC1 不覆盖', again.code !== 0 && /--force/.test(again.out), again.out.slice(0, 80));
  const forced = run(['--home', home, '--mode', 'guide', '--model', 'm2', '--apiKeyEnv', 'K2', '--no-init', '--force']);
  check('EC1 --force', forced.code === 0 && /model: m2/.test(readFileSync(file, 'utf8')), forced.out);
}

console.log('\n[EC2] reviewer 默认人格 + dry-run');
{
  const home = path.join(ROOT, 'home-reviewer');
  const dry = run(['--home', home, '--mode', 'reviewer', '--model', 'reviewer-model', '--apiKeyEnv', 'R_KEY', '--no-init', '--dry-run']);
  check('EC2 dry-run 输出', dry.code === 0 && /You are Reviewer/.test(dry.out), dry.out.slice(0, 120));
  check('EC2 dry-run 不写文件', !existsSync(path.join(home, 'profiles', 'reviewer', 'cordis.patch.yml')));
  const result = run(['--home', home, '--mode', 'reviewer', '--model', 'reviewer-model', '--apiKeyEnv', 'R_KEY', '--no-init']);
  check('EC2 写入', result.code === 0 && existsSync(path.join(home, 'profiles', 'reviewer', 'cordis.patch.yml')), result.out);
}

console.log('\n[EC3] 非法参数');
{
  const result = run(['--home', ROOT, '--mode', 'nope', '--no-init']);
  check('EC3 非法 mode', result.code === 2, result.out.slice(0, 80));
  const missing = run(['--mode', 'guide']);
  check('EC3 缺 home', missing.code === 2, missing.out.slice(0, 80));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
