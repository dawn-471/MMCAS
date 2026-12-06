#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-roles-panel-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

const WS = path.join(ROOT, 'ws');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  repo: 'git@example/roles.git',
  tailscale: { enabled: true },
  captain: 'coder',
  deputy: 'writer',
  permissions: { mode: 'equal' },
  experts: { host: '', mode: 'observe' },
  transport: { profile: 'tailscale-hybrid' },
}, null, 2) + '\n');
const home = path.join(ROOT, 'dsh');
const profile = path.join(home, 'profiles', 'web');
mkdirSync(profile, { recursive: true });
writeFileSync(path.join(profile, 'cordis.patch.yml'), [
  '- id: mmcas-panel',
  '  config:',
  '    role: coder',
  '- id: agent-preset-registry',
  "  name: '@deepseek-ai/dsh-agent-preset-registry'",
  '  config:',
  '    default: coder',
  '- id: preset-modeler',
  "  name: '@deepseek-ai/dsh-agent-preset'",
  '  config:',
  '    id: modeler',
  '- id: preset-coder',
  "  name: '@deepseek-ai/dsh-agent-preset'",
  '  config:',
  '    id: coder',
  '- id: preset-writer',
  "  name: '@deepseek-ai/dsh-agent-preset'",
  '  config:',
  '    id: writer',
  '',
].join('\n'));
process.env.DSH_HOME = home;
writeFileSync(path.join(home, 'mmcas-role-versions.json'), JSON.stringify({ version: 1, roles: {
  modeler: { description: 'role.md @ aaaaaaaa' },
  coder: { description: 'role.md @ bbbbbbbb' },
  writer: { description: 'role.md @ cccccccc' },
} }, null, 2) + '\n');

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59179, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59179);
async function get(p) { const response = await fetch(`http://127.0.0.1:59179${p}`); return response.json(); }
async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59179${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}

console.log('\n[RP1] 预设读取/切换');
{
  let roles = await get('/api/roles');
  check('RP1 读取角色', roles.ok === true && roles.currentRole === 'coder' && roles.canSwitch === true, JSON.stringify(roles));
  check('RP1 三 preset', roles.presets.length === 3 && roles.presets.includes('writer'), JSON.stringify(roles.presets));
  check('RP1 版本', roles.versions?.coder?.description === 'role.md @ bbbbbbbb', JSON.stringify(roles.versions));
  let result = await post('/api/roles/switch', { role: 'writer' });
  check('RP1 切换成功', result.ok === true && /新建会话|新会话/.test(result.note || ''), JSON.stringify(result).slice(0, 220));
  const patch = readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8');
  check('RP1 panel role 更新', /- id: mmcas-panel[\s\S]*?role: writer/.test(patch));
  check('RP1 registry 更新', /- id: agent-preset-registry[\s\S]*?default: writer/.test(patch));
  check('RP1 active-role', existsSync(path.join(home, 'mmcas-active-role.json')));
  roles = await get('/api/roles');
  check('RP1 activeRole', roles.activeRole === 'writer', JSON.stringify(roles));
}

console.log('\n[RP2] roster 冲突');
{
  writeFileSync(path.join(WS, 'members.json'), JSON.stringify({ version: 1, members: [
    { device: 'other-device', role: 'writer', captain: false },
  ] }, null, 2) + '\n');
  let result = await post('/api/roles/switch', { role: 'writer' });
  check('RP2 他人角色拒绝', result.ok === false && result.conflict === true, JSON.stringify(result));
  result = await post('/api/roles/switch', { role: 'writer', force: true });
  check('RP2 force 成功', result.ok === true, JSON.stringify(result).slice(0, 180));
  const members = JSON.parse(readFileSync(path.join(WS, 'members.json'), 'utf8'));
  check('RP2 roster 更新', members.members.some((m) => m.role === 'writer' && m.device !== 'other-device'), JSON.stringify(members));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
