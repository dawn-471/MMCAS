#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from './doctor-lib.mjs';
import { buildSshCommand } from './ssh-command.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-doctor-lib-'));
const BASE = path.join(ROOT, 'install');
const HOME = path.join(ROOT, 'mmcas-home');
const DSH_HOME = path.join(HOME, 'dsh-home');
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

// minimal install + profile fixtures
const plugin = path.join(BASE, 'pkg', 'plugins', 'dsh-panel-mmcas');
mkdirSync(plugin, { recursive: true });
writeFileSync(path.join(plugin, 'package.json'), JSON.stringify({ name: '@mmcas/dsh-panel', engines: { dsh: '>=0.2.1-rc.3 <0.3.0' } }, null, 2));
mkdirSync(path.join(BASE, 'workspace', '.git'), { recursive: true });
mkdirSync(path.join(HOME, 'secrets', 'coder'), { recursive: true });
writeFileSync(path.join(HOME, 'a2a-token.txt'), 'test-token\n');

const profile = path.join(DSH_HOME, 'profiles', 'web');
mkdirSync(profile, { recursive: true });
writeFileSync(path.join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-web',
  dependencies: { '@mmcas/dsh-panel': 'link:../../pkg/plugins/dsh-panel-mmcas' },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@mmcas/dsh-panel'] } },
}, null, 2));
writeFileSync(path.join(profile, 'cordis.patch.yml'), `- id: mmcas-panel
  config:
    workspaceDir: ${path.join(BASE, 'workspace').replace(/\\/g, '/')}
    role: coder
`);
mkdirSync(path.join(profile, 'node_modules', '@mmcas', 'dsh-panel'), { recursive: true });

console.log('\n[DOC1] runChecks 结构');
const result = await runChecks({ root: BASE, dshHome: DSH_HOME, mmcasHome: HOME, platform: process.platform, probe: false, mode: 'team' });
check('DOC1 返回 root', result.root === path.resolve(BASE), result.root);
check('DOC1 counts 三项数字', result.counts && ['ok', 'warn', 'fail'].every((key) => typeof result.counts[key] === 'number'), JSON.stringify(result.counts));
check('DOC1 results 非空数组', Array.isArray(result.results) && result.results.length > 0, String(result.results && result.results.length));
check('DOC1 每项有 id/level/message', result.results.every((item) => item.id && ['ok', 'warn', 'fail'].includes(item.level) && item.message), JSON.stringify(result.results.find((item) => !item.id || !item.message)));
check('DOC1 counts 与 results 一致', result.counts.ok === result.results.filter((item) => item.level === 'ok').length
  && result.counts.warn === result.results.filter((item) => item.level === 'warn').length
  && result.counts.fail === result.results.filter((item) => item.level === 'fail').length);
check('DOC1 包含 plugin-package', result.results.some((item) => item.id === 'plugin-package' && item.level === 'ok'));
check('DOC1 包含 profile-web', result.results.some((item) => item.id === 'profile-web' && item.level === 'ok'));
check('DOC1 包含 workspace', result.results.some((item) => item.id === 'workspace' && item.level === 'ok'));
check('DOC1 传入 mode 生效', result.mode === 'team', result.mode);

console.log('\n[DOC2] dshOnly 只跑 DSH 检查');
const dshOnly = await runChecks({ root: BASE, dshHome: DSH_HOME, mmcasHome: HOME, platform: process.platform, probe: false, dshOnly: true });
check('DOC2 返回结构完整', dshOnly.counts && Array.isArray(dshOnly.results));
check('DOC2 不包含插件检查', !dshOnly.results.some((item) => item.id === 'plugin-package'));
check('DOC2 只包含 dsh 前缀检查', dshOnly.results.every((item) => /^dsh[-]/.test(item.id)), JSON.stringify(dshOnly.results.map((item) => item.id)));

// ---- v2.0 checks ----
const wsConfig = path.join(BASE, 'workspace', '.git', 'config');
const teamFile = path.join(BASE, 'workspace', 'team.json');
const providerKey = path.join(HOME, 'secrets', 'coder', 'provider.key');
function writeValidWorkspace() {
  writeFileSync(wsConfig, '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = git@example.com:team/ws.git\n');
  writeFileSync(teamFile, JSON.stringify({
    version: 1,
    repo: 'git@example.com:team/ws.git',
    tailscale: { enabled: false },
    captain: 'coder',
    permissions: { mode: 'equal' },
    transport: { profile: 'github-only' },
  }, null, 2));
}
writeValidWorkspace();
writeFileSync(providerKey, 'sk-test-runtime\n');

const teamOpts = { root: BASE, dshHome: DSH_HOME, mmcasHome: HOME, platform: process.platform, probe: false, mode: 'team', role: 'coder' };
const newIds = ['node-version', 'install-layout', 'secrets-dir', 'workspace-remote', 'transport', 'provider-key'];

console.log('\n[DOC3] v2.0 team 检查全绿');
{
  const team = await runChecks(teamOpts);
  for (const id of newIds) {
    check(`DOC3 ${id} ok`, team.results.some((item) => item.id === id && item.level === 'ok'), JSON.stringify(team.results.filter((item) => item.id === id)));
  }
}

console.log('\n[DOC4] install-layout：pkg/secrets 必须 fail');
{
  mkdirSync(path.join(BASE, 'pkg', 'secrets', 'coder'), { recursive: true });
  const result = await runChecks(teamOpts);
  const item = result.results.find((entry) => entry.id === 'install-layout');
  check('DOC4 install-layout fail', item && item.level === 'fail', JSON.stringify(item));
  check('DOC4 install-layout 有 fix', item && typeof item.fix === 'string' && item.fix.length > 0);
  rmSync(path.join(BASE, 'pkg', 'secrets'), { recursive: true, force: true });
}

console.log('\n[DOC5] provider-key / secrets-dir 缺失 warn');
{
  rmSync(providerKey, { force: true });
  const result = await runChecks(teamOpts);
  for (const id of ['secrets-dir', 'provider-key']) {
    const item = result.results.find((entry) => entry.id === id);
    check(`DOC5 ${id} warn`, item && item.level === 'warn', JSON.stringify(item));
    check(`DOC5 ${id} 有 fix`, item && typeof item.fix === 'string' && item.fix.length > 0);
  }
  writeFileSync(providerKey, 'sk-test-runtime\n');
}

console.log('\n[DOC6] workspace-remote 缺失 fail');
{
  writeFileSync(wsConfig, '[core]\n\trepositoryformatversion = 0\n');
  const result = await runChecks(teamOpts);
  const item = result.results.find((entry) => entry.id === 'workspace-remote');
  check('DOC6 workspace-remote fail', item && item.level === 'fail', JSON.stringify(item));
  check('DOC6 workspace-remote 有 fix', item && typeof item.fix === 'string' && item.fix.length > 0);
  writeValidWorkspace();
}

console.log('\n[DOC7] transport 非法 fail');
{
  writeFileSync(teamFile, JSON.stringify({ version: 1, repo: '', transport: { profile: 'relay-only', relay: { enabled: false } } }, null, 2));
  const result = await runChecks(teamOpts);
  const item = result.results.find((entry) => entry.id === 'transport');
  check('DOC7 transport fail', item && item.level === 'fail', JSON.stringify(item));
  check('DOC7 transport 有 fix', item && typeof item.fix === 'string' && item.fix.length > 0, item && item.fix);
  writeValidWorkspace();
}

console.log('\n[DOC9] SSH workspace core.sshCommand');
{
  const keyFile = path.join(HOME, 'secrets', 'coder', 'id_ed25519');
  const remote = 'git@github.com:team/ws.git';
  const writeConfig = (sshCommand = '') => writeFileSync(path.join(BASE, 'workspace', '.git', 'config'),
    `[core]\n\trepositoryformatversion = 0\n${sshCommand ? `\tsshCommand = ${sshCommand}\n` : ''}[remote "origin"]\n\turl = ${remote}\n`);
  writeFileSync(keyFile, 'test-key\n');
  writeConfig();
  let result = await runChecks(teamOpts);
  let item = result.results.find((entry) => entry.id === 'workspace-ssh-command');
  check('DOC9 缺 sshCommand fail', item && item.level === 'fail', JSON.stringify(item));
  writeConfig('ssh -i "' + keyFile.replace(/\\/g, '/') + '" -p 443 -o HostKeyAlias=github.com');
  result = await runChecks(teamOpts);
  item = result.results.find((entry) => entry.id === 'workspace-ssh-command');
  check('DOC9 旧 github.com:443 写法 fail', item && item.level === 'fail' && /HostName=ssh\.github\.com/.test(item.message || ''), JSON.stringify(item));
  writeConfig(buildSshCommand(remote, keyFile));
  result = await runChecks(teamOpts);
  item = result.results.find((entry) => entry.id === 'workspace-ssh-command');
  check('DOC9 正确 sshCommand ok', item && item.level === 'ok', JSON.stringify(item));
  rmSync(keyFile, { force: true });
  writeValidWorkspace();
}

console.log('\n[DOC10] secrets ACL 收紧后可 OK');
if (process.platform === 'win32') {
  const { applyWindowsAcl } = await import('../secrets/store.mjs');
  const acl = applyWindowsAcl(path.join(HOME, 'secrets', 'coder'));
  check('DOC10 icacls 收紧成功', acl.ok === true, JSON.stringify(acl));
  const result = await runChecks(teamOpts);
  const item = result.results.find((entry) => entry.id === 'secrets-acl');
  check('DOC10 secrets-acl ok', item && item.level === 'ok', JSON.stringify(item));
} else {
  console.log('  SKIP  DOC10 非 Windows');
}

console.log('\n[DOC11] 手工 doctor 校验 transport 服务就绪');
{
  const planFile = path.join(BASE, 'config', 'install-plan.json');
  mkdirSync(path.dirname(planFile), { recursive: true });
  writeFileSync(planFile, JSON.stringify({
    schemaVersion: 1, mode: 'team', role: 'coder', repo: 'git@example.com:team/ws.git',
    a2aPort: 47199,
    steps: { tailscale: { enabled: true }, ssh: { enabled: false }, a2a: { enabled: true }, relay: { enabled: false }, sync: { enabled: true } },
  }, null, 2));
  writeFileSync(teamFile, JSON.stringify({
    version: 1,
    repo: 'git@example.com:team/ws.git',
    tailscale: { enabled: true },
    captain: 'coder',
    permissions: { mode: 'equal' },
    transport: { profile: 'tailscale-hybrid' },
  }, null, 2));
  const fakeEnv = { ...process.env, MMCAS_TAILSCALE_BIN: path.join(ROOT, 'missing-tailscale.exe'), MMCAS_A2A_PORT: '47199' };
  const result = await runChecks({ ...teamOpts, probe: true, env: fakeEnv });
  const item = result.results.find((entry) => entry.id === 'transport-tailscale');
  check('DOC11 缺 Tailscale 在线时 fail', item && item.level === 'fail', JSON.stringify(item));
  rmSync(planFile, { force: true });
  writeValidWorkspace();
}

console.log('\n[DOC8] solo 跳过 team 专属检查');
{
  const solo = await runChecks({ ...teamOpts, mode: 'solo' });
  const skipped = ['secrets-dir', 'workspace-remote', 'transport', 'provider-key', 'a2a-token', 'credentials'];
  check('DOC8 无 team 专属检查', !solo.results.some((item) => skipped.includes(item.id)), JSON.stringify(solo.results.map((item) => item.id)));
  check('DOC8 node-version 仍检查', solo.results.some((item) => item.id === 'node-version' && item.level === 'ok'));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
