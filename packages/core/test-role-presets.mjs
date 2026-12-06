#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRolePresets, applyRolePresets, PRESET_ROLES } from './write-role-presets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-role-presets-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
const rolesDir = path.join(ROOT, 'roles');
for (const role of PRESET_ROLES) {
  mkdirSync(path.join(rolesDir, role), { recursive: true });
  writeFileSync(path.join(rolesDir, role, 'role.md'), `# ${role}\n\nYou are ${role}. Workspace {WORKSPACE}\n`);
}
const template = path.join(HERE, 'standard-preset-021.yml');
const home = path.join(ROOT, 'dsh');
const profile = path.join(home, 'profiles', 'web');
mkdirSync(profile, { recursive: true });
writeFileSync(path.join(profile, 'cordis.patch.yml'), [
  '- id: system-prompt',
  '  config:',
  '    personaPrefix: old role',
  '- id: preset-standard',
  "  name: '@deepseek-ai/dsh-agent-preset'",
  '  config:',
  '    id: standard',
  '    plugins: []',
  '- id: mmcas-panel',
  '  config:',
  '    role: coder',
  '',
].join('\n'));

console.log('\n[RP1] 构建三个 preset');
{
  const built = buildRolePresets({ rolesDir, template, defaultRole: 'coder', workspace: 'C:/ws', core: 'C:/core' });
  check('RP1 ok', built.ok === true, JSON.stringify(built.errors || []));
  check('RP1 三个 preset', built.presets.length === 3 && built.presets.every((b, i) => b.includes(`id: ${PRESET_ROLES[i]}`)), JSON.stringify(built.presets.map((b) => b.split('\n')[0])));
  check('RP1 registry default', built.registry.includes('default: coder'));
  check('RP1 persona 替换', built.presets[0].includes('You are modeler') && built.presets[0].includes('C:/ws'));
  const bad = buildRolePresets({ rolesDir, template, defaultRole: 'nobody' });
  check('RP1 非法 default', bad.ok === false && bad.errors.some((e) => /default/.test(e)), JSON.stringify(bad.errors));
  const missing = buildRolePresets({ rolesDir: path.join(ROOT, 'missing'), template });
  check('RP1 缺 roles-dir', missing.ok === false, JSON.stringify(missing.errors));
}

console.log('\n[RP1b] 版本/override');
{
  writeFileSync(path.join(rolesDir, 'modeler', 'override.md'), 'Always cite the model card.\n');
  const built = buildRolePresets({ rolesDir, template, defaultRole: 'modeler' });
  check('RP1b override 合并', built.ok === true && built.presets[0].includes('Always cite the model card'));
  check('RP1b 版本记录', built.versions.modeler.base.length === 64 && built.versions.modeler.override.length === 64 && built.versions.modeler.combined.length === 64, JSON.stringify(built.versions.modeler));
  check('RP1b description', built.presets[0].includes('role.md @') && built.presets[0].includes('override @'), built.presets[0].split('\n').slice(0, 8).join(' | '));
}

console.log('\n[RP2] 写入 profile');
{
  let result = applyRolePresets({ home, profiles: ['web'], rolesDir, template, defaultRole: 'modeler', workspace: 'C:/ws', core: 'C:/core' });
  check('RP2 写入成功', result.ok === true, JSON.stringify(result.profiles?.map((p) => p.error || p.profile)));
  const patch = readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8');
  check('RP2 三 preset 落盘', PRESET_ROLES.every((role) => patch.includes(`- id: preset-${role}`)), patch.slice(0, 200));
  check('RP2 registry', patch.includes('agent-preset-registry') && patch.includes('default: modeler'));
  check('RP2 preset-standard 禁用', /- id: preset-standard\s*\n\s*disabled: true/.test(patch));
  check('RP2 system-prompt 禁用', /- id: system-prompt\s*\n\s*disabled: true/.test(patch));
  check('RP2 ui-agent-preset 启用', /- id: ui-agent-preset\s*\n\s*disabled: false/.test(patch));
  check('RP2 panel 保留', patch.includes('mmcas-panel') && patch.includes('role: coder'));
  check('RP2 版本清单', existsSync(path.join(home, 'mmcas-role-versions.json')) && JSON.parse(readFileSync(path.join(home, 'mmcas-role-versions.json'), 'utf8')).roles.coder.base.length === 64);
  const before = patch;
  result = applyRolePresets({ home, profiles: ['web'], rolesDir, template, defaultRole: 'modeler', workspace: 'C:/ws', core: 'C:/core' });
  const after = readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8');
  check('RP2 幂等', after === before, `${before.length} -> ${after.length}`);
  check('RP2 单次出现', (after.match(/id: preset-coder/g) || []).length === 1);
}

console.log('\n[RP3] dry-run / 缺 profile');
{
  const before = readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8');
  let result = applyRolePresets({ home, profiles: ['web'], rolesDir, template, dryRun: true });
  check('RP3 dry-run 不写', result.ok === true && readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8') === before);
  result = applyRolePresets({ home, profiles: ['nope'], rolesDir, template });
  check('RP3 缺 profile', result.ok === false && result.profiles?.[0]?.ok === false, JSON.stringify(result.profiles?.[0] || {}));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
