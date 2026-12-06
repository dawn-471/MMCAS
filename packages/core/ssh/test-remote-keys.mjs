#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'remote-keys.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-remote-keys-'));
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

const local = path.join(ROOT, 'local');
const auth = path.join(ROOT, 'authorized_keys');
let result = run(['init', '--local', local, '--role', 'coder']);
check('RK1 coder init', result.code === 0 && existsSync(path.join(local, 'remote-keys', 'coder', 'mmcas-coder')), result.out);
check('RK1 pub 存在', existsSync(path.join(local, 'remote-keys', 'coder', 'mmcas-coder.pub')));
result = run(['init', '--local', local, '--role', 'modeler']);
check('RK1 modeler init', result.code === 0, result.out);
const map = JSON.parse(readFileSync(path.join(local, 'remote-pubkeys.json'), 'utf8'));
check('RK1 map 两条', typeof map.coder === 'string' && typeof map.modeler === 'string', Object.keys(map).join(','));

result = run(['install', '--local', local, '--role', 'coder', '--authorized-keys', auth]);
check('RK1 install', result.code === 0 && existsSync(auth), result.out);
const text = readFileSync(auth, 'utf8');
check('RK1 两条公钥', /mmcas-remote coder/.test(text) && /mmcas-remote modeler/.test(text), text.slice(0, 80));
const before = text.split(/\n/).length;
result = run(['install', '--local', local, '--role', 'coder', '--authorized-keys', auth]);
const after = readFileSync(auth, 'utf8').split(/\n/).length;
check('RK1 幂等', result.code === 0 && after === before, `${before} -> ${after}`);

result = run(['show', '--local', local]);
check('RK1 show', result.code === 0 && /coder/.test(result.out) && /modeler/.test(result.out), result.out.slice(0, 120));
result = run(['init', '--local', local, '--role', 'nope']);
check('RK1 非法 role', result.code === 2, result.out.slice(0, 80));

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
