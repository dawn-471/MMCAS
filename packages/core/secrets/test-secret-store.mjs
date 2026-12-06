#!/usr/bin/env node
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  secretsRoot, roleSecretsDir, ensureRoleSecretsDir, writeSecret,
  readSecret, hasSecret, applyWindowsAcl, redact,
} from './store.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-secret-store-'));
const HOME = path.join(ROOT, 'mmcas-home');
let pass = 0;
let fail = 0;

function check(name, condition, extra) {
  if (condition) {
    pass++;
    console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : ''));
  } else {
    fail++;
    console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : ''));
  }
}

console.log('\n[SS1] 路径');
{
  check('SS1 secretsRoot', secretsRoot(HOME) === path.join(HOME, 'secrets'), secretsRoot(HOME));
  check('SS1 roleSecretsDir', roleSecretsDir(HOME, 'coder') === path.join(HOME, 'secrets', 'coder'), roleSecretsDir(HOME, 'coder'));
  const dir = ensureRoleSecretsDir(HOME, 'coder');
  check('SS1 ensureRoleSecretsDir 创建目录', dir === path.join(HOME, 'secrets', 'coder') && existsSync(dir), dir);
}

console.log('\n[SS2] 读写与覆盖');
{
  writeSecret(HOME, 'coder', 'note.txt', 'first-value');
  check('SS2 读取一致', readSecret(HOME, 'coder', 'note.txt') === 'first-value', String(readSecret(HOME, 'coder', 'note.txt')));
  check('SS2 hasSecret', hasSecret(HOME, 'coder', 'note.txt') === true);
  writeSecret(HOME, 'coder', 'note.txt', 'second-value');
  check('SS2 覆盖', readSecret(HOME, 'coder', 'note.txt') === 'second-value', String(readSecret(HOME, 'coder', 'note.txt')));
  check('SS2 缺失返回 null', readSecret(HOME, 'coder', 'missing.txt') === null);
  check('SS2 hasSecret 缺失 false', hasSecret(HOME, 'coder', 'missing.txt') === false);
  check('SS2 无临时文件残留', !existsSync(path.join(roleSecretsDir(HOME, 'coder'), 'note.txt.tmp')), 'tmp');
}

console.log('\n[SS3] 权限');
{
  const dir = roleSecretsDir(HOME, 'coder');
  const file = path.join(dir, 'note.txt');
  if (process.platform === 'win32') {
    const acl = applyWindowsAcl(dir);
    check('SS3 applyWindowsAcl 成功', acl.ok === true, acl.error || String(acl.output || '').split(/\r?\n/)[0]);
    check('SS3 ACL 输出包含当前用户', acl.ok === true && new RegExp(process.env.USERNAME || '.', 'i').test(acl.output || ''), String(acl.output || '').slice(0, 200));
  } else {
    check('SS3 非 Windows 跳过 ACL', applyWindowsAcl(dir).skipped === true);
  }
  if (process.platform !== 'win32') {
    const mode = statSync(file).mode & 0o777;
    check('SS3 文件权限 0600', (mode & 0o077) === 0, mode.toString(8));
  } else {
    const attrs = spawnSync('attrib', [file], { encoding: 'utf8', windowsHide: true });
    check('SS3 Windows 文件可写（ACL 保护）', !/\bR\b/.test(String(attrs.stdout || '').trim().slice(0, 2)), String(attrs.stdout || '').trim());
  }
}

console.log('\n[SS5] 密钥文件命名兼容层');
{
  const mapping = {
    deployKey: 'id_ed25519',
    authKey: 'authkey.txt',
    apiKey: 'apikey.txt',
    remoteKey: 'remote-key',
    providerKey: 'provider.key',
    a2aToken: 'a2a-token.txt',
  };
  const roleDir = roleSecretsDir(HOME, 'writer');
  for (const [logical, filename] of Object.entries(mapping)) {
    writeSecret(HOME, 'writer', logical, `${logical}-value`);
    check(`SS5 ${logical} -> ${filename}`, existsSync(path.join(roleDir, filename)) && !existsSync(path.join(roleDir, logical)), filename);
    check(`SS5 ${logical} 可读`, readSecret(HOME, 'writer', logical) === `${logical}-value`);
    check(`SS5 ${logical} hasSecret`, hasSecret(HOME, 'writer', logical) === true);
  }
}

console.log('\n[SS4] 脱敏');
{
  const original = 'sk-abcdef0123456789abcdef0123456789';
  const masked = redact(original);
  check('SS4 不返回原值', masked !== original && !masked.includes('abcdef0123456789'), masked);
  check('SS4 空值安全', redact('') === '' && redact(null) === '');
  check('SS4 tskey 脱敏', !redact('tskey-auth-very-secret').includes('very-secret'), redact('tskey-auth-very-secret'));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
