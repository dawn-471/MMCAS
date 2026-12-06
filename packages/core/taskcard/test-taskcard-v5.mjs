#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'taskcard.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-taskcard-v5-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function run(tasks, args, env) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MMCAS_WIP_LIMIT: undefined, MMCAS_ROLE: undefined, ...(env || {}) },
  });
  return { code: result.status, out: ((result.stdout || '') + (result.stderr || '')).trim() };
}
function cardText(tasks, id) {
  return readFileSync(path.join(tasks, `${id}.md`), 'utf8');
}
function makeWorkspace(name, mode, captain) {
  const ws = path.join(ROOT, name);
  const tasks = path.join(ws, 'tasks');
  mkdirSync(tasks, { recursive: true });
  writeFileSync(path.join(ws, 'team.json'), JSON.stringify({
    version: 1,
    repo: 'git@example/x.git',
    tailscale: { enabled: true },
    captain,
    deputy: '',
    permissions: { mode },
    experts: { host: '', mode: 'observe' },
  }, null, 2) + '\n');
  return { ws, tasks };
}

const { tasks } = makeWorkspace('equal', 'equal', 'coder');

console.log('\n[V1] equal 建卡与角色前缀');
{
  let result = run(tasks, ['create', tasks, 'coder 卡', '--owner', 'coder', '--priority', 'P0', '--as', 'coder']);
  check('V1 coder 建卡', result.code === 0 && /T-C001/.test(result.out), result.out);
  result = run(tasks, ['create', tasks, 'writer 卡', '--owner', 'writer', '--as', 'writer']);
  check('V1 writer 建卡', result.code === 0 && /T-W001/.test(result.out), result.out);
  result = run(tasks, ['create', tasks, 'modeler 卡', '--owner', 'modeler', '--as', 'modeler']);
  check('V1 modeler 建卡', result.code === 0 && /T-M001/.test(result.out), result.out);
  check('V1 createdBy 写入', /^createdBy: coder$/m.test(cardText(tasks, 'T-C001')));
  check('V1 writer 可指派任意 owner', /^owner: coder$/m.test(cardText(tasks, 'T-W001')) === false && /^owner: writer$/m.test(cardText(tasks, 'T-W001')));
}

console.log('\n[V2] equal 单写者与 captain 兜底');
{
  let result = run(tasks, ['update', tasks, 'T-C001', 'doing', '--as', 'modeler']);
  check('V2 非 owner/non-captain 改卡被拒', result.code !== 0 && /captain/.test(result.out), result.out.slice(0, 100));
  result = run(tasks, ['edit', tasks, 'T-C001', '--title', 'x', '--as', 'writer']);
  check('V2 非 owner 编辑被拒', result.code !== 0, result.out.slice(0, 100));
  result = run(tasks, ['update', tasks, 'T-C001', 'doing', '--as', 'coder']);
  check('V2 owner 认领 OK', result.code === 0, result.out);
  result = run(tasks, ['update', tasks, 'T-W001', 'doing', '--as', 'coder']);
  check('V2 captain 改他人卡 OK', result.code === 0, result.out);
  result = run(tasks, ['delete', tasks, 'T-W001', '--as', 'writer']);
  check('V2 owner 删除 OK', result.code === 0, result.out);
}

console.log('\n[V3] equal 回程卡');
{
  let result = run(tasks, ['create', tasks, '问题卡', '--from', 'writer', '--owner', 'modeler', '--as', 'writer']);
  check('V3 writer 回程卡 OK', result.code === 0 && /T-W00\d/.test(result.out), result.out);
  const id = (result.out.match(/T-W\d{3}/) || [''])[0];
  const text = cardText(tasks, id);
  check('V3 owner=modeler/origin=writer/createdBy=writer', /^owner: modeler$/m.test(text) && /^origin: writer$/m.test(text) && /^createdBy: writer$/m.test(text));
  result = run(tasks, ['create', tasks, 'x', '--from', 'writer', '--priority', 'P0', '--as', 'writer']);
  check('V3 回程卡拒绝 priority', result.code !== 0 && /priority/.test(result.out), result.out.slice(0, 80));
  result = run(tasks, ['create', tasks, 'modeler 问题卡', '--from', 'modeler', '--as', 'modeler']);
  check('V3 equal modeler 也可回程卡', result.code === 0, result.out);
}

console.log('\n[V4] legacy 兼容');
{
  const legacy = makeWorkspace('legacy', 'legacy', 'modeler');
  let result = run(legacy.tasks, ['create', legacy.tasks, 'coder 建卡', '--owner', 'coder', '--as', 'coder']);
  check('V4 legacy coder 建正式卡被拒', result.code !== 0, result.out.slice(0, 100));
  result = run(legacy.tasks, ['create', legacy.tasks, 'modeler 建卡', '--owner', 'coder', '--as', 'modeler']);
  check('V4 legacy modeler 建卡 T-001', result.code === 0 && /T-001/.test(result.out), result.out);
  result = run(legacy.tasks, ['create', legacy.tasks, '问题', '--from', 'coder', '--as', 'coder']);
  check('V4 legacy 回程卡', result.code === 0 && /T-002/.test(result.out), result.out);
  result = run(legacy.tasks, ['create', legacy.tasks, 'x', '--from', 'modeler', '--as', 'modeler']);
  check('V4 legacy modeler 回程卡被拒', result.code !== 0, result.out.slice(0, 80));
}

console.log('\n[V5] 混合卡号 validate');
{
  const mixed = makeWorkspace('mixed', 'equal', 'coder');
  run(mixed.tasks, ['create', mixed.tasks, '新卡', '--owner', 'coder', '--as', 'coder']);
  writeFileSync(path.join(mixed.tasks, 'T-001.md'), `---\nid: T-001\ntitle: 旧卡\nstatus: todo\nowner: coder\npriority: P1\ncreated: 2026-11-14\nupdated: 2026-11-14\ndeps: []\n---\n## 目标\n旧卡\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n`);
  const result = run(mixed.tasks, ['validate', mixed.tasks, '--as', 'coder']);
  check('V5 新旧卡号共存 validate OK', result.code === 0 && /OK/.test(result.out), result.out.slice(0, 120));
}

console.log('\n[V6] 非法角色与 env');
{
  let result = run(tasks, ['create', tasks, 'x', '--owner', 'writer', '--as', 'nobody']);
  check('V6 非法 --as 被拒', result.code !== 0 && /非法 --as/.test(result.out), result.out.slice(0, 80));
  result = run(tasks, ['create', tasks, 'env 卡', '--owner', 'writer'], { MMCAS_ROLE: 'writer' });
  check('V6 MMCAS_ROLE 生效', result.code === 0 && /T-W00\d/.test(result.out), result.out);
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
