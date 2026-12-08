#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { switchRole } from './switch-role.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-role-switch-closure-'));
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
function read(file) {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}
function skill(root, role, name) {
  write(path.join(root, role, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\n`);
}

const HOME = path.join(ROOT, 'dsh');
const SKILLS_ROOT = path.join(ROOT, 'roles');
const SYNC = path.join(ROOT, 'config', 'sync.config.json');
write(path.join(HOME, 'profiles', 'web', 'cordis.patch.yml'), [
  '- id: mmcas-panel',
  '  name: link',
  '  config:',
  '    role: modeler',
  '- id: agent-preset-registry',
  '  name: registry',
  '  config:',
  '    default: modeler',
  '- id: agent-default-model',
  '  name: model',
  '  config:',
  '    provider: deepseek-official',
  '    model: old-model',
  '',
].join('\n'));
write(path.join(HOME, 'skills', 'mmcas-old', 'SKILL.md'), '---\nname: mmcas-old\n---\n');
write(path.join(HOME, 'skills', 'user-custom', 'SKILL.md'), '---\nname: user-custom\n---\n');
write(path.join(HOME, 'mmcas-skills.json'), JSON.stringify({ version: 1, role: 'modeler', skills: ['mmcas-old'] }) + '\n');
skill(SKILLS_ROOT, 'writer', 'mm-new');
skill(SKILLS_ROOT, 'writer', 'mm-second');
skill(SKILLS_ROOT, 'modeler', 'mm-old');
skill(SKILLS_ROOT, 'coder', 'mm-coder');
write(SYNC, JSON.stringify({ repoDir: 'x', authorName: 'mmcas-modeler', authorEmail: 'modeler@mmcas.local' }, null, 2) + '\n');

console.log('\n[RS1] 角色切换闭环');
{
  const result = switchRole({
    home: HOME,
    role: 'writer',
    profiles: ['web'],
    skillsDir: SKILLS_ROOT,
    syncConfig: SYNC,
    roleModel: 'writer-model',
  });
  check('RS1 切换成功', result.ok === true, JSON.stringify(result).slice(0, 300));
  const patch = read(path.join(HOME, 'profiles', 'web', 'cordis.patch.yml'));
  check('RS1 panel role', /role: writer/.test(patch), patch.slice(0, 200));
  check('RS1 preset default', /default: writer/.test(patch), patch.slice(0, 300));
  check('RS1 角色模型', /model: writer-model/.test(patch), patch.slice(0, 300));
  check('RS1 旧技能移除', !existsSync(path.join(HOME, 'skills', 'mmcas-old')));
  check('RS1 用户技能保留', existsSync(path.join(HOME, 'skills', 'user-custom')));
  check('RS1 新技能复制', existsSync(path.join(HOME, 'skills', 'mm-new', 'SKILL.md')) && existsSync(path.join(HOME, 'skills', 'mm-second', 'SKILL.md')));
  const manifest = JSON.parse(read(path.join(HOME, 'mmcas-skills.json')));
  check('RS1 skills 清单', manifest.role === 'writer' && manifest.skills.join(',') === 'mm-new,mm-second', JSON.stringify(manifest));
  const sync = JSON.parse(read(SYNC));
  check('RS1 git author', sync.authorName === 'mmcas-writer' && sync.authorEmail === 'writer@mmcas.local', JSON.stringify(sync));
  const state = JSON.parse(read(path.join(HOME, 'mmcas-active-role.json')));
  check('RS1 active-role/skills', state.role === 'writer' && state.roleModel === 'writer-model' && state.skills.length === 2, JSON.stringify(state));
}

console.log('\n[RS2] dry-run 不落盘');
{
  const before = read(path.join(HOME, 'profiles', 'web', 'cordis.patch.yml'));
  const result = switchRole({
    home: HOME,
    role: 'modeler',
    profiles: ['web'],
    skillsDir: SKILLS_ROOT,
    syncConfig: SYNC,
    roleModel: 'modeler-model',
    dryRun: true,
  });
  check('RS2 dry-run 成功', result.ok === true, JSON.stringify(result).slice(0, 200));
  check('RS2 patch 未改', read(path.join(HOME, 'profiles', 'web', 'cordis.patch.yml')) === before);
  check('RS2 技能未改', existsSync(path.join(HOME, 'skills', 'mm-new', 'SKILL.md')));
}

console.log('\n[RS3] 无 skills 根时仍可切 profile');
{
  const other = path.join(ROOT, 'other');
  write(path.join(other, 'profiles', 'web', 'cordis.patch.yml'), '- id: mmcas-panel\n  name: link\n  config:\n    role: coder\n');
  const result = switchRole({ home: other, role: 'writer', profiles: ['web'], skillsDir: path.join(ROOT, 'missing'), syncConfig: '' });
  check('RS3 成功', result.ok === true && result.profiles[0].ok === true, JSON.stringify(result).slice(0, 300));
}

console.log('\n[RS4] 无 skills manifest 的旧安装按 profile 角色清理');
{
  const legacyHome = path.join(ROOT, 'legacy');
  write(path.join(legacyHome, 'profiles', 'web', 'cordis.patch.yml'), '- id: mmcas-panel\n  config:\n    role: coder\n');
  write(path.join(legacyHome, 'skills', 'mm-coder', 'SKILL.md'), '---\nname: mm-coder\n---\n');
  const result = switchRole({ home: legacyHome, role: 'writer', profiles: ['web'], skillsDir: SKILLS_ROOT });
  check('RS4 切换成功', result.ok === true, JSON.stringify(result).slice(0, 240));
  check('RS4 旧 coder 技能移除', !existsSync(path.join(legacyHome, 'skills', 'mm-coder')));
  check('RS4 新 writer 技能复制', existsSync(path.join(legacyHome, 'skills', 'mm-new', 'SKILL.md')));
  const manifest = JSON.parse(read(path.join(legacyHome, 'mmcas-skills.json')));
  check('RS4 写了 skills 清单', manifest.role === 'writer' && manifest.skills.includes('mm-new'), JSON.stringify(manifest));
}

try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
