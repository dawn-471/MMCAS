#!/usr/bin/env node
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { verifyPublicPackage } from '../../scripts/verify-public-package.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-public-package-'));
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

function cleanPackage(name) {
  const dir = path.join(ROOT, name);
  mkdirSync(path.join(dir, 'pkg', 'core', 'setup'), { recursive: true });
  mkdirSync(path.join(dir, 'config'), { recursive: true });
  writeFileSync(path.join(dir, 'VERSION'), '2.0.0\n');
  writeFileSync(path.join(dir, 'pkg', 'core', 'setup', 'wizard.mjs'), 'export const ok = true;\n');
  writeFileSync(path.join(dir, 'config', 'providers.example.yaml'), 'api_key: sk-your-key-here\n');
  return dir;
}

console.log('\n[PP1] 干净公开包');
{
  const dir = cleanPackage('clean');
  const result = verifyPublicPackage(dir);
  check('PP1 ok=true', result.ok === true, JSON.stringify(result.violations || []));
  check('PP1 violations 为空', Array.isArray(result.violations) && result.violations.length === 0);
}

console.log('\n[PP2] pkg/secrets 目录');
{
  const dir = cleanPackage('with-secrets');
  mkdirSync(path.join(dir, 'pkg', 'secrets', 'coder'), { recursive: true });
  writeFileSync(path.join(dir, 'pkg', 'secrets', 'coder', 'apikey.txt'), 'sk-test\n');
  const result = verifyPublicPackage(dir);
  check('PP2 ok=false', result.ok === false);
  check('PP2 命中 pkg/secrets', result.violations.some((item) => /pkg[\\/]secrets/.test(item.file || '') || /pkg[\\/]secrets/.test(item.rule || '')), JSON.stringify(result.violations));
}

console.log('\n[PP3] 敏感文件名');
{
  const cases = [
    ['id_ed25519', 'id_ed25519'],
    ['authkey.txt', 'authkey.txt'],
    ['apikey.txt', 'apikey.txt'],
    ['remote-key', 'remote-key'],
    ['a2a-token.txt', 'a2a-token.txt'],
    ['invite-bundle.json', 'invite-bundle.json'],
    ['mmcas-invite-coder.json', 'mmcas-invite-coder.json'],
    ['invite-code.txt', 'invite-code.txt'],
    ['devices.json', 'devices.json'],
    ['install-plan.json', 'install-plan.json'],
    ['workspace-backup.bundle', 'workspace-backup.bundle'],
    ['providers.yaml', 'providers.yaml'],
    ['deploy.key', 'deploy.key'],
  ];
  for (const [name, filename] of cases) {
    const dir = cleanPackage('file-' + name.replace(/[^a-z0-9]/gi, '-'));
    mkdirSync(path.join(dir, 'pkg', 'core'), { recursive: true });
    writeFileSync(path.join(dir, 'pkg', 'core', filename), 'placeholder\n');
    const result = verifyPublicPackage(dir);
    check('PP3 ' + name + ' 命中', result.ok === false && result.violations.some((item) => item.file && item.file.endsWith(filename)), JSON.stringify(result.violations));
  }
}

console.log('\n[PP4] 私钥内容');
{
  const dir = cleanPackage('with-private-key');
  mkdirSync(path.join(dir, 'pkg', 'core'), { recursive: true });
  writeFileSync(path.join(dir, 'pkg', 'core', 'notes.txt'), '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n');
  let result = verifyPublicPackage(dir);
  check('PP4 ok=false', result.ok === false);
  check('PP4 命中私钥内容', result.violations.some((item) => /private key/i.test(item.message || '')), JSON.stringify(result.violations));
  writeFileSync(path.join(dir, 'pkg', 'core', 'notes.txt'), '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n');
  result = verifyPublicPackage(dir);
  check('PP4 命中 PKCS#8 私钥内容', result.ok === false && result.violations.some((item) => /private key/i.test(item.message || '')), JSON.stringify(result.violations));
}

console.log('\n[PP4b] Tailscale auth key / 本机用户路径');
{
  const dir = cleanPackage('with-tskey');
  writeFileSync(path.join(dir, 'pkg', 'core', 'notes.txt'), 'auth: tskey-auth-k1234567890abcdefghijklmnop\n');
  let result = verifyPublicPackage(dir);
  check('PP4b 命中 tskey-auth-', result.ok === false && result.violations.some((item) => /Tailscale/i.test(item.message || '')), JSON.stringify(result.violations));

  const docs = cleanPackage('with-user-path');
  mkdirSync(path.join(docs, 'docs'), { recursive: true });
  writeFileSync(path.join(docs, 'docs', 'note.md'), 'path: C:/Users/realperson/AppData/Local/mmcas\n');
  result = verifyPublicPackage(docs);
  check('PP4b 命中真实用户路径', result.ok === false && result.violations.some((item) => item.rule === 'local-user-path'), JSON.stringify(result.violations));
  writeFileSync(path.join(docs, 'docs', 'note.md'), 'path: C:/Users/<user>/AppData/Local/mmcas\npath2: C:/Users/you/.mmcas\n');
  result = verifyPublicPackage(docs);
  check('PP4b 占位符不误报', result.ok === true, JSON.stringify(result.violations));
}

console.log('\n[PP5] 测试文件不随公开包发布');
{
  const dir = cleanPackage('with-tests');
  mkdirSync(path.join(dir, 'pkg', 'core', 'test'), { recursive: true });
  writeFileSync(path.join(dir, 'pkg', 'core', 'test', 'test-internal.mjs'), 'export {};\n');
  let result = verifyPublicPackage(dir);
  check('PP5 test 目录命中', result.ok === false && result.violations.some((item) => item.rule === 'test-artifact'), JSON.stringify(result.violations));
  rmSync(path.join(dir, 'pkg', 'core', 'test'), { recursive: true, force: true });
  writeFileSync(path.join(dir, 'pkg', 'core', 'test-standalone.mjs'), 'export {};\n');
  result = verifyPublicPackage(dir);
  check('PP5 test-*.mjs 命中', result.ok === false && result.violations.some((item) => item.rule === 'test-artifact'), JSON.stringify(result.violations));
  unlinkSync(path.join(dir, 'pkg', 'core', 'test-standalone.mjs'));
  writeFileSync(path.join(dir, 'pkg', 'core', 'test.mjs'), 'export {};\n');
  result = verifyPublicPackage(dir);
  check('PP5 test.mjs 命中', result.ok === false && result.violations.some((item) => item.rule === 'test-artifact'), JSON.stringify(result.violations));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
