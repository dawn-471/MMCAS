#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, preflight, readInvite, writeInviteSecrets, writeInboundSshKeys, generateDeployKey, copyTrialWorkspace, writeTrialTeamJson } from './wizard.mjs';
import { createKeyBundle, writeKeyBundle, generateInviteSigningKey } from '../team/keybundle.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'wizard.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-wizard-'));
const SIGNING = generateInviteSigningKey(path.join(ROOT, 'invite-signing'));
if (!SIGNING.ok) throw new Error(SIGNING.error);
const SIGNING_KEY = readFileSync(SIGNING.privateFile, 'utf8');
const SIGNER_PUB = SIGNING.publicFile;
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

function run(args, env = {}, input = undefined) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    input,
    timeout: 30000,
  });
}

console.log('\n[WZ1] parseArgs');
{
  const parsed = parseArgs(['--role', 'coder', '--mode', 'solo', '--non-interactive']);
  check('WZ1 role', parsed.role === 'coder', parsed.role);
  check('WZ1 mode', parsed.mode === 'solo', parsed.mode);
  check('WZ1 nonInteractive', parsed.nonInteractive === true);
  const paths = parseArgs(['--base', ROOT, '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh')]);
  check('WZ1 base 解析', paths.base === path.resolve(ROOT), paths.base);
  check('WZ1 mmcasHome 解析', paths.mmcasHome === path.resolve(ROOT, 'home'), paths.mmcasHome);
  check('WZ1 dshHome 解析', paths.dshHome === path.resolve(ROOT, 'dsh'), paths.dshHome);
  check('WZ1 默认 mode team', parseArgs([]).mode === 'team');
  check('WZ1 boolean 标记', parseArgs(['--plan-only', '--json', '--yes']).planOnly === true
    && parseArgs(['--plan-only', '--json', '--yes']).json === true
    && parseArgs(['--plan-only', '--json', '--yes']).yes === true);
}

console.log('\n[WZ2] 非交互缺 role');
{
  const result = run(['--mode', 'solo', '--non-interactive', '--plan-only', '--base', ROOT, '--mmcas-home', path.join(ROOT, 'home')]);
  check('WZ2 exit2', result.status === 2, String(result.status));
  check('WZ2 提示 role', /role|角色/i.test((result.stderr || '') + (result.stdout || '')), (result.stderr || result.stdout || '').trim().slice(0, 160));
}

console.log('\n[WZ3] 非法 role / mode');
{
  const badRole = run(['--role', 'nobody', '--mode', 'solo', '--non-interactive', '--plan-only', '--base', ROOT, '--mmcas-home', path.join(ROOT, 'home')]);
  check('WZ3 非法 role exit2', badRole.status === 2, String(badRole.status));
  const badMode = run(['--role', 'coder', '--mode', 'nope', '--non-interactive', '--plan-only', '--base', ROOT, '--mmcas-home', path.join(ROOT, 'home')]);
  check('WZ3 非法 mode exit2', badMode.status === 2, String(badMode.status));
}

console.log('\n[WZ4] 预检：假 dsh 通过');
{
  const bin = path.join(ROOT, 'bin-ok');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'dsh.cmd'), '@echo off\r\necho 0.2.2-rc.5\r\n');
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    LOCALAPPDATA: path.join(ROOT, 'empty-local'),
    MMCAS_DSH_HOME: path.join(ROOT, 'dsh'),
  };
  const result = await preflight({
    base: ROOT,
    mmcasHome: path.join(ROOT, 'home'),
    dshHome: path.join(ROOT, 'dsh'),
    role: 'coder',
    mode: 'solo',
    nonInteractive: true,
  }, { env });
  check('WZ4 ok', result.ok === true, JSON.stringify(result.counts));
  check('WZ4 dsh-cli ok', result.results.some((item) => item.id === 'dsh-cli' && item.level === 'ok'), JSON.stringify(result.results));
  const cli = run(['--role', 'coder', '--mode', 'solo', '--non-interactive', '--json', '--plan-only', '--base', ROOT,
    '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh')], env);
  let json = null;
  try { json = JSON.parse(cli.stdout); } catch {}
  check('WZ4 CLI --json 预检', cli.status === 0 && json && json.stage === 'plan' && json.ok === true, (cli.stderr || cli.stdout || '').slice(0, 200));
}

console.log('\n[WZ5] 预检：缺 dsh 需要用户操作');
{
  const emptyBin = path.join(ROOT, 'bin-empty');
  mkdirSync(emptyBin, { recursive: true });
  const env = {
    PATH: emptyBin,
    ComSpec: process.env.ComSpec,
    SYSTEMROOT: process.env.SYSTEMROOT,
    LOCALAPPDATA: path.join(ROOT, 'empty-local-2'),
    ProgramFiles: path.join(ROOT, 'empty-pf'),
    'ProgramFiles(x86)': path.join(ROOT, 'empty-pf86'),
    MMCAS_DSH_HOME: path.join(ROOT, 'dsh-missing'),
  };
  const result = await preflight({
    base: ROOT,
    mmcasHome: path.join(ROOT, 'home'),
    dshHome: path.join(ROOT, 'dsh-missing'),
    role: 'coder',
    mode: 'solo',
    nonInteractive: true,
  }, { env });
  check('WZ5 needsUserAction', result.ok === false && result.needsUserAction === true, JSON.stringify(result.counts));
  check('WZ5 给出 fix', result.results.some((item) => item.level === 'fail' && typeof item.fix === 'string' && item.fix.length > 0), JSON.stringify(result.results));
  const cli = run(['--role', 'coder', '--mode', 'solo', '--non-interactive', '--base', ROOT,
    '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh-missing')], env);
  check('WZ5 CLI exit1', cli.status === 1, String(cli.status));
  check('WZ5 CLI 打印 FAIL', /\[FAIL\]/.test((cli.stdout || '') + (cli.stderr || '')), (cli.stdout || cli.stderr || '').slice(0, 200));
}

console.log('\n[WZ6] 角色/模式/传输选择');
{
  const bin = path.join(ROOT, 'bin-ok');
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    LOCALAPPDATA: path.join(ROOT, 'empty-local'),
    MMCAS_DSH_HOME: path.join(ROOT, 'dsh'),
  };
  const keyFile = path.join(ROOT, 'wz6-key.txt');
  writeFileSync(keyFile, 'sk-test-wz6\n');
  const baseArgs = ['--role', 'coder', '--non-interactive', '--json', '--plan-only', '--api-key-file', keyFile, '--base', ROOT,
    '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh')];
  const solo = run(['--mode', 'solo', ...baseArgs], env);
  check('WZ6 solo 无 transport 通过', solo.status === 0, (solo.stderr || solo.stdout || '').slice(0, 160));
  const soloTransport = run(['--mode', 'solo', '--transport', 'github-only', ...baseArgs], env);
  check('WZ6 solo+transport exit2', soloTransport.status === 2, String(soloTransport.status));
  check('WZ6 solo+transport 提示', /solo.*transport|transport.*solo/i.test((soloTransport.stderr || '') + (soloTransport.stdout || '')), (soloTransport.stderr || '').slice(0, 160));
  const teamMissing = run(['--mode', 'team', ...baseArgs], env);
  check('WZ6 team 缺 transport exit2', teamMissing.status === 2, String(teamMissing.status));
  const relayMissing = run(['--mode', 'team', '--transport', 'relay-hybrid', ...baseArgs], env);
  check('WZ6 relay-hybrid 缺 URL exit2', relayMissing.status === 2, String(relayMissing.status));
  const relayOk = run(['--mode', 'team', '--transport', 'relay-hybrid', '--relay-url', 'ssh://relay.local', '--repo', 'git@example.com:team/ws.git', ...baseArgs], env);
  check('WZ6 relay-hybrid 带 URL/repo 通过', relayOk.status === 0, (relayOk.stderr || relayOk.stdout || '').slice(0, 160));
  const github = run(['--mode', 'team', '--transport', 'github-only', '--repo', 'git@example.com:team/ws.git', ...baseArgs], env);
  check('WZ6 github-only 通过', github.status === 0, (github.stderr || github.stdout || '').slice(0, 160));
  const noRepo = run(['--mode', 'team', '--transport', 'github-only', ...baseArgs], env);
  check('WZ6 team 缺 repo exit2', noRepo.status === 2, String(noRepo.status));
  check('WZ6 team 缺 repo 提示', /工作区|repo|Git URL/i.test((noRepo.stderr || '') + (noRepo.stdout || '')), (noRepo.stderr || noRepo.stdout || '').slice(0, 160));
}

console.log('\n[WZ7] 邀请包导入');
{
  const secrets = path.join(ROOT, 'invite-secrets', 'coder');
  const payload = {
    deployKey: '-----BEGIN OPENSSH PRIVATE KEY-----\ntest-deploy\n-----END OPENSSH PRIVATE KEY-----',
    apiKey: 'sk-test-invite',
    authKey: 'tskey-test',
    remoteKey: 'test-remote',
    a2aToken: 'test-a2a-token',
  };
  const created = createKeyBundle({ role: 'coder', payload, code: 'invite-code-123', repo: 'git@example.com:team/ws.git', tailscale: true, transportProfile: 'tailscale-hybrid', signingKey: SIGNING_KEY });
  const bundleFile = path.join(ROOT, 'invite.json');
  writeKeyBundle(bundleFile, created.bundle);
  const opened = readInvite({ invite: bundleFile, inviteCode: 'invite-code-123', role: 'coder', inviteSigner: SIGNER_PUB });
  check('WZ7 解密成功', opened.ok !== false && opened.role === 'coder', JSON.stringify(opened.meta));
  check('WZ7 meta.repo', opened.meta.repo === 'git@example.com:team/ws.git', opened.meta.repo);
  const files = writeInviteSecrets(opened, secrets);
  check('WZ7 id_ed25519 落盘', existsSync(path.join(secrets, 'id_ed25519')), JSON.stringify(files));
  check('WZ7 apikey.txt 落盘', existsSync(path.join(secrets, 'apikey.txt')));
  check('WZ7 写入内容正确', readFileSync(path.join(secrets, 'id_ed25519'), 'utf8').includes('test-deploy'));
  let wrong = null;
  try { readInvite({ invite: bundleFile, inviteCode: 'wrong-code', role: 'coder', inviteSigner: SIGNER_PUB }); } catch (error) { wrong = error; }
  check('WZ7 错码拒绝', wrong !== null && !String(wrong.message).includes('wrong-code'), wrong && wrong.message);
  const expired = createKeyBundle({ role: 'coder', payload, code: 'expired-code', ttlHours: 1, now: Date.now() - 48 * 3600 * 1000, signingKey: SIGNING_KEY });
  const expiredFile = path.join(ROOT, 'invite-expired.json');
  writeKeyBundle(expiredFile, expired.bundle);
  let expiredError = null;
  try { readInvite({ invite: expiredFile, inviteCode: 'expired-code', role: 'coder', inviteSigner: SIGNER_PUB }); } catch (error) { expiredError = error; }
  check('WZ7 过期拒绝', expiredError !== null && /过期/.test(expiredError.message), expiredError && expiredError.message);
  let roleMismatch = null;
  try { readInvite({ invite: bundleFile, inviteCode: 'invite-code-123', role: 'writer', inviteSigner: SIGNER_PUB }); } catch (error) { roleMismatch = error; }
  check('WZ7 角色不一致拒绝', roleMismatch !== null, roleMismatch && roleMismatch.message);
}

console.log('\n[WZ8] 手动生成 deploy key');
{
  const secrets = path.join(ROOT, 'manual-secrets', 'writer');
  const result = generateDeployKey(secrets, 'writer');
  check('WZ8 私钥存在', existsSync(path.join(secrets, 'id_ed25519')));
  check('WZ8 公钥输出', typeof result.publicKey === 'string' && result.publicKey.startsWith('ssh-ed25519 '), String(result.publicKey).slice(0, 40));
  const again = generateDeployKey(secrets, 'writer');
  check('WZ8 已有 key 不覆盖', again.created === false && again.publicKey === result.publicKey);
}

console.log('\n[WZ9] solo 演示工作区');
{
  const src = path.join(HERE, '..', 'demo', 'trial-workspace');
  const dest = path.join(ROOT, 'trial', 'workspace');
  check('WZ9 示例数据目录存在', existsSync(path.join(src, 'tasks')));
  const copied = copyTrialWorkspace(src, dest);
  check('WZ9 复制成功', copied.created === true && existsSync(path.join(dest, 'tasks', 'T-DEMO001.md')), JSON.stringify(copied));
  check('WZ9 示例记忆', existsSync(path.join(dest, 'memory')) && existsSync(path.join(dest, 'notices')));
  check('WZ9 不 git init', !existsSync(path.join(dest, '.git')));
  writeFileSync(path.join(dest, 'tasks', 'T-DEMO001.md'), '# user edit\n');
  const second = copyTrialWorkspace(src, dest);
  check('WZ9 二次不覆盖用户改动', second.created === false && readFileSync(path.join(dest, 'tasks', 'T-DEMO001.md'), 'utf8') === '# user edit\n');
  const teamFile = writeTrialTeamJson(dest, 'coder');
  const team = JSON.parse(readFileSync(teamFile, 'utf8'));
  check('WZ9 team legacy 无 repo', team.permissions.mode === 'legacy' && !team.repo && team.transport === null, JSON.stringify(team));
}

console.log('\n[WZ10] 仅邀请包的非交互安装');
{
  const bin = path.join(ROOT, 'bin-ok');
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    LOCALAPPDATA: path.join(ROOT, 'empty-local'),
    MMCAS_DSH_HOME: path.join(ROOT, 'dsh'),
    MMCAS_NO_PATH: '1',
  };
  const repo = path.join(ROOT, 'invite-only-repo.git');
  spawnSync('git', ['init', '--bare', repo], { encoding: 'utf8' });
  const created = createKeyBundle({
    role: 'coder',
    payload: { deployKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nfake\n-----END OPENSSH PRIVATE KEY-----', apiKey: 'sk-test-invite-only' },
    code: 'invite-only-code',
    repo,
    transportProfile: 'github-only',
    signingKey: SIGNING_KEY,
  });
  const bundleFile = path.join(ROOT, 'invite-only.json');
  writeKeyBundle(bundleFile, created.bundle);
  const base = path.join(ROOT, 'invite-only');
  const home = path.join(ROOT, 'invite-only-home');
  mkdirSync(path.join(base, 'config'), { recursive: true });
  writeFileSync(path.join(base, 'VERSION'), '2.0.0\n');
  const cli = run(['--base', base, '--mmcas-home', home, '--dsh-home', path.join(ROOT, 'dsh'),
    '--mode', 'team', '--invite', bundleFile, '--invite-code', 'invite-only-code', '--invite-signer', SIGNER_PUB,
    '--non-interactive', '--plan-only', '--json'], env);
  let json = null;
  try { json = JSON.parse(cli.stdout); } catch {}
  check('WZ10 exit0', cli.status === 0, (cli.stderr || cli.stdout || '').slice(0, 240));
  check('WZ10 从邀请包补 role', json && json.plan && json.plan.role === 'coder', JSON.stringify(json && json.plan && json.plan.role));
  check('WZ10 从邀请包补 transport', json && json.plan && json.plan.transport === 'github-only', JSON.stringify(json && json.plan && json.plan.transport));
  check('WZ10 从邀请包补 repo', json && json.plan && json.plan.repo === repo, JSON.stringify(json && json.plan && json.plan.repo));
  check('WZ10 写入 provider.key', existsSync(path.join(home, 'secrets', 'coder', 'provider.key')));
  check('WZ10 输出不含邀请码', !(cli.stdout || '').includes('invite-only-code'));
}

console.log('\n[WZ11] 入站 SSH 公钥生产');
{
  const home = path.join(ROOT, 'inbound-home');
  const secrets = path.join(home, 'secrets', 'coder');
  const generated = generateDeployKey(secrets, 'coder');
  // Reuse the generated keypair as the invitation's remote-control key.
  const remoteKey = path.join(secrets, 'remote-key');
  writeFileSync(remoteKey, readFileSync(generated.key, 'utf8'));
  writeFileSync(remoteKey + '.pub', generated.publicKey + '\n');
  const masterPub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITESTMASTER mmcas-master';
  const modelerPub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITESTMODELER mmcas-modeler';
  const written = writeInboundSshKeys({
    payload: { masterPub, remotePubkeys: { modeler: modelerPub } },
  }, home, 'coder', { secretsDir: secrets });
  check('WZ11 master.pub 写入', readFileSync(path.join(home, 'secrets', 'master.pub'), 'utf8').trim() === masterPub, written.masterPub);
  const map = JSON.parse(readFileSync(path.join(home, 'secrets', 'remote-pubkeys.json'), 'utf8'));
  check('WZ11 邀请包公钥合并', map.modeler === modelerPub, JSON.stringify(map));
  check('WZ11 本机 remote key 公钥合并', map.coder === generated.publicKey, JSON.stringify(map.coder));
  check('WZ11 remote-key.pub 存在', existsSync(remoteKey + '.pub'), written.remotePubKey);

  // Older bundles only carry remoteKey: derive the public half locally.
  const oldSecrets = path.join(home, 'secrets', 'writer');
  mkdirSync(oldSecrets, { recursive: true });
  const oldKey = path.join(oldSecrets, 'remote-key');
  const oldGenerated = generateDeployKey(oldSecrets, 'writer');
  writeFileSync(oldKey, readFileSync(oldGenerated.key, 'utf8'));
  rmSync(oldKey + '.pub', { force: true });
  const derived = writeInboundSshKeys({ payload: {} }, home, 'writer', { secretsDir: oldSecrets });
  const map2 = JSON.parse(readFileSync(path.join(home, 'secrets', 'remote-pubkeys.json'), 'utf8'));
  check('WZ11 旧邀请包可推导公钥', map2.writer === oldGenerated.publicKey, derived.remotePubKey);
}

console.log('\n[WZ12] apply 复用计划中的自定义 home');
{
  const planHome = path.join(ROOT, 'custom-home');
  const planDsh = path.join(ROOT, 'custom-dsh');
  const planFile = path.join(ROOT, 'plan-home.json');
  writeFileSync(planFile, JSON.stringify({ schemaVersion: 1, role: 'coder', mode: 'team', transport: 'github-only', repo: null,
    mmcasHome: planHome, dshHome: planDsh, secretsDir: path.join(planHome, 'secrets', 'coder'),
    steps: { tailscale: { enabled: false }, ssh: { enabled: false }, a2a: { enabled: false }, relay: { enabled: false }, sync: { enabled: true } } }, null, 2));
  const parsed = parseArgs(['--apply', '--base', ROOT]);
  check('WZ12 默认 home 非自定义', parsed.mmcasHome !== path.resolve(planHome), parsed.mmcasHome);
  check('WZ12 显式标记', parsed.mmcasHomeExplicit === false && parsed.dshHomeExplicit === false);
}

console.log('\n[WZ13] 未签名邀请包不导入入站公钥');
{
  // --allow-unsigned-invite permits installing from an old bundle, but its
  // masterPub/remotePubkeys are attacker-modifiable and must not be trusted.
  const home = path.join(ROOT, 'unsigned-home');
  const unsigned = {
    role: 'coder',
    verified: false,
    payload: {
      masterPub: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEVILMASTER mmcas-evil',
      remotePubkeys: { modeler: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEVILMODELER mmcas-evil' },
    },
  };
  const written = writeInboundSshKeys(unsigned, home, 'coder', { allowUnsigned: true });
  check('WZ13 未签名不写 master.pub', !existsSync(path.join(home, 'secrets', 'master.pub')), written.masterPub);
  const mapFile = path.join(home, 'secrets', 'remote-pubkeys.json');
  const map = existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, 'utf8')) : {};
  check('WZ13 未签名不导入 remotePubkeys', !map.modeler, JSON.stringify(map));
  check('WZ13 签名校验通过才导入', (() => {
    const okHome = path.join(ROOT, 'signed-home');
    writeInboundSshKeys({ role: 'coder', verified: true, payload: unsigned.payload }, okHome, 'coder', {});
    return existsSync(path.join(okHome, 'secrets', 'master.pub'));
  })());
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
