#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'setup-experts.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-setup-experts-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function write(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}
function run(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}

const BASE = path.join(ROOT, 'base');
const EXPERT_HOME = path.join(ROOT, 'expert-home');
const MMCAS_HOME = path.join(ROOT, 'mmcas');
write(path.join(BASE, 'pkg', 'guide', 'role.md'), 'Guide persona\n');
write(path.join(BASE, 'pkg', 'reviewer', 'role.md'), 'Reviewer persona\n');
write(path.join(EXPERT_HOME, 'profiles', 'guide', 'package.json'), '{"name":"g"}\n');
write(path.join(EXPERT_HOME, 'profiles', 'reviewer', 'package.json'), '{"name":"r"}\n');
write(path.join(MMCAS_HOME, 'guide.json'), JSON.stringify({ model: 'guide-model', apiKeyEnv: 'GUIDE_KEY' }));
write(path.join(MMCAS_HOME, 'reviewer.json'), JSON.stringify({ model: 'reviewer-model', apiKeyEnv: 'REVIEW_KEY' }));

console.log('\n[SE1] 未启用专家时跳过');
{
  write(path.join(BASE, 'workspace', 'team.json'), JSON.stringify({ version: 1, experts: { host: '', mode: 'off' } }));
  const r = run(['--base', BASE, '--dsh-home', EXPERT_HOME, '--mmcas-home', MMCAS_HOME, '--expert-home', EXPERT_HOME]);
  check('SE1 跳过', r.code === 0 && /跳过/.test(r.out), r.out.slice(0, 200));
}

console.log('\n[SE2] 生成 guide/reviewer profile');
{
  write(path.join(BASE, 'workspace', 'team.json'), JSON.stringify({
    version: 1,
    experts: { host: 'coder', mode: 'observe', guide: { enabled: true }, reviewer: { enabled: true } },
  }));
  const r = run(['--base', BASE, '--dsh-home', EXPERT_HOME, '--mmcas-home', MMCAS_HOME, '--expert-home', EXPERT_HOME]);
  check('SE2 运行成功', r.code === 0 && /guide expert profile OK/.test(r.out) && /reviewer expert profile OK/.test(r.out), r.out.slice(0, 400));
  for (const mode of ['guide', 'reviewer']) {
    const file = path.join(EXPERT_HOME, 'profiles', mode, 'cordis.patch.yml');
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    check(`SE2 ${mode} patch 生成`, /system-prompt/.test(text) && new RegExp(`${mode}-model`).test(text), text.slice(0, 160));
  }
  const guide = readFileSync(path.join(EXPERT_HOME, 'profiles', 'guide', 'cordis.patch.yml'), 'utf8');
  check('SE2 persona 注入', /Guide persona/.test(guide));
}

console.log('\n[SE3] dry-run 不落盘');
{
  const target = path.join(ROOT, 'dry');
  write(path.join(target, 'profiles', 'guide', 'package.json'), '{"name":"g"}\n');
  write(path.join(target, 'profiles', 'reviewer', 'package.json'), '{"name":"r"}\n');
  const r = run(['--base', BASE, '--dsh-home', target, '--mmcas-home', MMCAS_HOME, '--expert-home', target, '--dry-run']);
  check('SE3 dry-run 成功', r.code === 0, r.out.slice(0, 300));
  check('SE3 未写 patch', !existsSync(path.join(target, 'profiles', 'guide', 'cordis.patch.yml')));
}

try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
