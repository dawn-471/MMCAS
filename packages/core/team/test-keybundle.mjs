#!/usr/bin/env node
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createKeyBundle, openKeyBundle, writeKeyBundle, readKeyBundle, writeKeyBundleFiles, generateInviteSigningKey, verifyKeyBundleSignature } from './keybundle.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'keybundle.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-keybundle-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
const payload = {
  deployKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nsecret-deploy\n-----END OPENSSH PRIVATE KEY-----',
  authKey: 'tskey-secret',
  apiKey: 'sk-secret',
  remoteKey: 'remote-secret',
  a2aToken: 'a2a-secret',
};

console.log('\n[KB1] 加密/解密');
{
  const created = createKeyBundle({ role: 'coder', payload, code: 'one-time-code', repo: 'git@x/y.git', tailscale: true, transportProfile: 'tailscale-hybrid' });
  check('KB1 创建成功', created.ok === true && created.bundle.role === 'coder', JSON.stringify(created.bundle || {}));
  const text = JSON.stringify(created.bundle);
  check('KB1 不含明文', !text.includes('secret-deploy') && !text.includes('tskey-secret') && !text.includes('sk-secret'), text.slice(0, 120));
  check('KB1 元数据可见', created.bundle.meta.repo === 'git@x/y.git' && created.bundle.meta.transportProfile === 'tailscale-hybrid');
  const opened = openKeyBundle(created.bundle, 'one-time-code');
  check('KB1 正确邀请码解密', opened.ok === true && opened.payload.apiKey === 'sk-secret' && opened.payload.a2aToken === 'a2a-secret', JSON.stringify(opened).slice(0, 200));
  const wrong = openKeyBundle(created.bundle, 'wrong-code');
  check('KB1 错误邀请码拒绝', wrong.ok === false, JSON.stringify(wrong));
  const expired = openKeyBundle(created.bundle, 'one-time-code', Date.now() + 8 * 24 * 3600 * 1000);
  check('KB1 过期拒绝', expired.ok === false && /过期/.test(expired.error), JSON.stringify(expired));
}

console.log('\n[KB1b] 元数据认证（TTL/角色/meta 不可篡改）');
{
  const created = createKeyBundle({
    role: 'coder',
    payload,
    code: 'aad-code',
    repo: 'git@x/y.git',
    transportProfile: 'tailscale-hybrid',
    ttlHours: 1,
    now: Date.now() - 2 * 3600 * 1000,
  });
  check('KB1b 原始包已过期', openKeyBundle(created.bundle, 'aad-code').ok === false);
  const revived = JSON.parse(JSON.stringify(created.bundle));
  revived.expiresAt = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
  const revivedResult = openKeyBundle(revived, 'aad-code');
  check('KB1b 篡改 expiresAt 拒绝', revivedResult.ok === false && /损坏|错误/.test(revivedResult.error || ''), JSON.stringify(revivedResult));
  const fresh = createKeyBundle({
    role: 'coder',
    payload,
    code: 'aad-code',
    repo: 'git@x/y.git',
    transportProfile: 'tailscale-hybrid',
    ttlHours: 24,
  });
  const roleChanged = JSON.parse(JSON.stringify(fresh.bundle));
  roleChanged.role = 'modeler';
  const roleResult = openKeyBundle(roleChanged, 'aad-code');
  check('KB1b 篡改 role 拒绝', roleResult.ok === false && /损坏|错误/.test(roleResult.error || ''), JSON.stringify(roleResult));
  const metaChanged = JSON.parse(JSON.stringify(fresh.bundle));
  metaChanged.meta.repo = 'git@evil.example:org/ws.git';
  const metaResult = openKeyBundle(metaChanged, 'aad-code');
  check('KB1b 篡改 meta.repo 拒绝', metaResult.ok === false && /损坏|错误/.test(metaResult.error || ''), JSON.stringify(metaResult));
  const legacy = JSON.parse(JSON.stringify(created.bundle));
  legacy.version = 1;
  const legacyResult = openKeyBundle(legacy, 'aad-code');
  check('KB1b v1 旧包拒绝', legacyResult.ok === false && /旧版邀请包/.test(legacyResult.error || ''), JSON.stringify(legacyResult));
}

console.log('\n[KB2] 文件落盘');
{
  const created = createKeyBundle({ role: 'writer', payload, code: 'code-2', ttlHours: 1 });
  const file = path.join(ROOT, 'invite.json');
  writeKeyBundle(file, created.bundle);
  const loaded = readKeyBundle(file);
  check('KB2 bundle 文件可读', loaded.ok === true && loaded.bundle.id === created.bundle.id);
  const out = path.join(ROOT, 'secrets', 'writer');
  const files = writeKeyBundleFiles(out, payload);
  check('KB2 密钥文件写入', files.length === 5 && existsSync(path.join(out, 'id_ed25519')) && readFileSync(path.join(out, 'apikey.txt'), 'utf8').trim() === 'sk-secret', JSON.stringify(files));
  const inspect = spawnSync(process.execPath, [CLI, 'inspect', '--bundle', file], { encoding: 'utf8', windowsHide: true });
  check('KB2 CLI inspect 不含密钥', inspect.status === 0 && !inspect.stdout.includes('sk-secret') && /writer/.test(inspect.stdout), inspect.stdout.slice(0, 160));
  const open = spawnSync(process.execPath, [CLI, 'open', '--bundle', file, '--code', 'code-2', '--out', path.join(ROOT, 'cli-out')], { encoding: 'utf8', windowsHide: true });
  check('KB2 CLI open 成功', open.status === 0 && existsSync(path.join(ROOT, 'cli-out', 'a2a-token.txt')), open.stderr || open.stdout.slice(0, 160));
  const bad = spawnSync(process.execPath, [CLI, 'open', '--bundle', file, '--code', 'bad', '--out', path.join(ROOT, 'cli-bad')], { encoding: 'utf8', windowsHide: true });
  check('KB2 CLI 错误码非零', bad.status !== 0 && /错误|损坏/.test(bad.stderr || ''), bad.stderr.slice(0, 120));
  const defaultHome = path.join(ROOT, 'default-home');
  const openedDefault = spawnSync(process.execPath, [CLI, 'open', '--bundle', file, '--code', 'code-2'], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, MMCAS_HOME: defaultHome },
  });
  check('KB2 CLI 默认输出到运行时 secrets', openedDefault.status === 0
    && existsSync(path.join(defaultHome, 'secrets', 'writer', 'apikey.txt')), openedDefault.stderr || openedDefault.stdout.slice(0, 160));
}

console.log('\n[KB3] CLI 创建');
{
  const deploy = path.join(ROOT, 'deploy.key');
  writeFileSync(deploy, 'deploy-key-value\n');
  const out = path.join(ROOT, 'cli-bundle.json');
  const created = spawnSync(process.execPath, [CLI, 'create', '--role', 'modeler', '--deploy-key', deploy, '--code', 'cli-code', '--out', out, '--ttl-hours', '2'], { encoding: 'utf8', windowsHide: true });
  let result = {};
  try { result = JSON.parse(created.stdout); } catch {}
  check('KB3 CLI create 成功', created.status === 0 && result.ok === true && result.code === 'cli-code', created.stderr || created.stdout.slice(0, 200));
  const opened = openKeyBundle(readKeyBundle(out).bundle, 'cli-code');
  check('KB3 CLI 包可解密', opened.ok === true && opened.payload.deployKey === 'deploy-key-value');
}

console.log('\n[KB4] 入站公钥负载');
{
  const masterPub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITESTMASTER mmcas-master';
  const remotePubkeys = { modeler: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITESTMODELER mmcas-modeler' };
  const created = createKeyBundle({
    role: 'coder',
    payload: { ...payload, masterPub, remotePubkeys },
    code: 'pub-code',
  });
  const opened = openKeyBundle(created.bundle, 'pub-code');
  check('KB4 公钥负载可解密', opened.ok === true && opened.payload.masterPub === masterPub
    && opened.payload.remotePubkeys.modeler === remotePubkeys.modeler, JSON.stringify(opened).slice(0, 240));
  const out = path.join(ROOT, 'pub-secrets', 'coder');
  writeKeyBundleFiles(out, opened.payload);
  check('KB4 master.pub 落盘', readFileSync(path.join(out, 'master.pub'), 'utf8').trim() === masterPub);
  const map = JSON.parse(readFileSync(path.join(out, 'remote-pubkeys.json'), 'utf8'));
  check('KB4 remote-pubkeys.json 落盘', map.modeler === remotePubkeys.modeler, JSON.stringify(map));

  const remoteKey = path.join(ROOT, 'remote-key');
  writeFileSync(remoteKey, 'remote-private\n');
  writeFileSync(remoteKey + '.pub', remotePubkeys.modeler + '\n');
  const out2 = path.join(ROOT, 'cli-pub-bundle.json');
  const cli = spawnSync(process.execPath, [CLI, 'create', '--role', 'modeler', '--remote-key', remoteKey,
    '--master-pub', path.join(out, 'master.pub'), '--code', 'pub-code', '--out', out2], { encoding: 'utf8', windowsHide: true });
  check('KB4 CLI 公钥参数成功', cli.status === 0, cli.stderr || cli.stdout.slice(0, 200));
  const cliOpened = openKeyBundle(readKeyBundle(out2).bundle, 'pub-code');
  check('KB4 CLI 自动带上 remote-key.pub', cliOpened.ok === true
    && cliOpened.payload.remotePubkeys.modeler === remotePubkeys.modeler, JSON.stringify(cliOpened.payload || {}).slice(0, 240));
  check('KB4 CLI 带上 master.pub', cliOpened.ok === true && cliOpened.payload.masterPub === masterPub);
}

console.log('\n[KB5] 邀请包 Ed25519 签名');
{
  const signing = generateInviteSigningKey(path.join(ROOT, 'signing'));
  check('KB5 keygen 成功', signing.ok === true && !!signing.fingerprint, JSON.stringify(signing));
  const privatePem = readFileSync(signing.privateFile, 'utf8');
  const created = createKeyBundle({ role: 'writer', payload: { apiKey: 'sk-signed' }, code: 'signed-code', signingKey: privatePem });
  check('KB5 签名已写入', created.ok === true && created.bundle.signature && created.bundle.signature.alg === 'ed25519', JSON.stringify(created.bundle && created.bundle.signature));
  const opened = openKeyBundle(created.bundle, 'signed-code', Date.now(), { trustedSigner: readFileSync(signing.publicFile, 'utf8'), requireSigned: true });
  check('KB5 可信签名校验通过', opened.ok === true && opened.signed === true && opened.verified === true, JSON.stringify(opened));
  const noSigner = openKeyBundle(created.bundle, 'signed-code', Date.now(), { requireSigned: true });
  check('KB5 无 signer 时 requireSigned 拒绝', noSigner.ok === false && /签名公钥/.test(noSigner.error), noSigner.error);
  const tampered = JSON.parse(JSON.stringify(created.bundle));
  tampered.cipher.data = Buffer.from('tampered').toString('base64');
  const tamperedResult = verifyKeyBundleSignature(tampered, readFileSync(signing.publicFile, 'utf8'));
  check('KB5 篡改密文签名失败', tamperedResult.ok === false, JSON.stringify(tamperedResult));
  const unsigned = createKeyBundle({ role: 'writer', payload: {}, code: 'unsigned-code' });
  const unsignedResult = openKeyBundle(unsigned.bundle, 'unsigned-code', Date.now(), { requireSigned: true });
  check('KB5 未签名包默认拒绝', unsignedResult.ok === false && /未签名/.test(unsignedResult.error), unsignedResult.error);
}

rmSync(ROOT, { recursive: true, force: true });
console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
