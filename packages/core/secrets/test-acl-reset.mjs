#!/usr/bin/env node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyWindowsAcl } from './store.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-acl-reset-'));
const secret = path.join(ROOT, 'secret.txt');
writeFileSync(secret, 'secret\n');

if (process.platform !== 'win32') {
  console.log('  SKIP  Windows ACL only');
  rmSync(ROOT, { recursive: true, force: true });
  process.exit(0);
}

const first = applyWindowsAcl(ROOT, { recursive: true });
check('ACL1 初次收紧成功', first.ok === true, JSON.stringify(first));
const grant = spawnSync('icacls', [ROOT, '/grant', '*S-1-1-0:(OI)(CI)(R)'], { encoding: 'utf8', windowsHide: true });
check('ACL2 注入 Everyone 成功', grant.status === 0, String(grant.stderr || grant.stdout));
const second = applyWindowsAcl(ROOT, { recursive: true });
check('ACL3 再次收紧成功', second.ok === true, JSON.stringify(second));
const dirAcl = spawnSync('icacls', [ROOT], { encoding: 'utf8', windowsHide: true });
const fileAcl = spawnSync('icacls', [secret], { encoding: 'utf8', windowsHide: true });
const dirText = `${dirAcl.stdout || ''}${dirAcl.stderr || ''}`;
const fileText = `${fileAcl.stdout || ''}${fileAcl.stderr || ''}`;
check('ACL4 目录不再含 Everyone', !/Everyone|S-1-1-0/i.test(dirText) && /SYSTEM/i.test(dirText), dirText);
check('ACL5 文件不再含 Everyone', !/Everyone|S-1-1-0/i.test(fileText) && /SYSTEM/i.test(fileText), fileText);

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
