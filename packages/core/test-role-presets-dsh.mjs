#!/usr/bin/env node
/**
 * 可选集成测试：用本机 dsh 验证一个 profile 内多个 agent preset 能被 dump-config 识别。
 * 没有 dsh 时跳过（不阻塞 CI/队友机）。
 */
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRolePresets } from './write-role-presets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(path.dirname(HERE));
const DSH = process.platform === 'win32' ? 'dsh.cmd' : 'dsh';
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function run(args, env) {
  return spawnSync(DSH, args, { encoding: 'utf8', windowsHide: true, shell: true, env: { ...process.env, ...env }, timeout: 120000 });
}

const version = run(['--version']);
if (version.status !== 0 || !/\d+\.\d+/.test(version.stdout || '')) {
  console.log('SKIP 未找到可用的 dsh');
  process.exit(0);
}

const home = mkdtempSync(path.join(tmpdir(), 'mmcas-role-presets-dsh-'));
try {
  const init = run(['mmcasweb', '--from-default-profile', 'web', '--help'], { DSH_HOME: home });
  check('DSH1 创建临时 profile', init.status === 0 && existsSync(path.join(home, 'profiles', 'mmcasweb', 'cordis.patch.yml')), (init.stderr || init.stdout || '').slice(0, 200));
  const applied = applyRolePresets({
    home,
    profiles: ['mmcasweb'],
    rolesDir: path.join(ROOT, 'packages'),
    template: path.join(HERE, 'standard-preset-021.yml'),
    defaultRole: 'modeler',
    workspace: 'C:/ws',
    core: 'C:/core',
  });
  check('DSH1 写入三 preset', applied.ok === true, JSON.stringify(applied.profiles?.map((p) => p.error || p.profile)));
  const dump = run(['--profile', 'mmcasweb', '--dump-config'], { DSH_HOME: home });
  const text = String(dump.stdout || '') + String(dump.stderr || '');
  check('DSH1 dump 成功', dump.status === 0, text.slice(0, 260));
  check('DSH1 三 preset 可见', ['modeler', 'coder', 'writer'].every((role) => text.includes(`- id: preset-${role}`)), text.match(/preset-\w+/g)?.join(',') || '');
  check('DSH1 无 patch 错误', !/not found/.test(text), text.slice(0, 260));
} catch (error) {
  fail++;
  console.log('  FAIL  DSH 集成异常: ' + String(error.message || error));
} finally {
  try { rmSync(home, { recursive: true, force: true }); } catch {}
}
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
