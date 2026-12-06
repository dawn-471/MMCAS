#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { switchRole } from './switch-role.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-switch-role-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
const home = path.join(ROOT, 'dsh');
const profile = path.join(home, 'profiles', 'web');
mkdirSync(profile, { recursive: true });
const file = path.join(profile, 'cordis.patch.yml');
writeFileSync(file, [
  '- id: mmcas-panel',
  '  config:',
  '    role: coder',
  '    a2aPort: 19400',
  '- id: agent-preset-registry',
  "  name: '@deepseek-ai/dsh-agent-preset-registry'",
  '  config:',
  '    default: coder',
  '',
].join('\n'));

console.log('\n[SR1] 正常切换');
{
  let result = switchRole({ home, role: 'writer', profiles: ['web'] });
  check('SR1 ok', result.ok === true, JSON.stringify(result.errors || []));
  check('SR1 note', /新建会话/.test(result.note || '') && /重启/.test(result.note || ''), result.note || '');
  check('SR1 state 落盘', existsSync(result.stateFile) && JSON.parse(readFileSync(result.stateFile, 'utf8')).role === 'writer');
  const patch = readFileSync(file, 'utf8');
  check('SR1 panel role', /- id: mmcas-panel[\s\S]*?role: writer/.test(patch), patch.slice(0, 140));
  check('SR1 registry default', /- id: agent-preset-registry[\s\S]*?default: writer/.test(patch), patch.slice(0, 240));
  check('SR1 其他键保留', /a2aPort: 19400/.test(patch));
}

console.log('\n[SR2] dry-run / 校验');
{
  const before = readFileSync(file, 'utf8');
  let result = switchRole({ home, role: 'modeler', profiles: ['web'], dryRun: true });
  check('SR2 dry-run 不写', result.ok === true && readFileSync(file, 'utf8') === before);
  result = switchRole({ home, role: 'nobody', profiles: ['web'] });
  check('SR2 非法角色', result.ok === false && result.errors.some((e) => /role/.test(e)));
  result = switchRole({ home, role: 'coder', profiles: ['nope'] });
  check('SR2 缺 profile', result.ok === false && result.profiles[0].ok === false, JSON.stringify(result.profiles));
}

console.log('\n[SR3] 缺 panel');
{
  const otherHome = path.join(ROOT, 'other');
  const dir = path.join(otherHome, 'profiles', 'web');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'cordis.patch.yml'), '- id: system-prompt\n  config:\n    personaPrefix: x\n');
  const result = switchRole({ home: otherHome, role: 'coder', profiles: ['web'] });
  check('SR3 缺 panel 拒绝', result.ok === false && /mmcas-panel/.test(result.profiles[0].error || ''), JSON.stringify(result.profiles));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
