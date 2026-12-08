#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSshCommand, generateDeployKey, isSshRemote, writeA2AToken } from './wizard.mjs';
import { createKeyBundle, writeKeyBundle, generateInviteSigningKey } from '../team/keybundle.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const CLI = path.join(HERE, 'wizard.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-wizard-apply-'));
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

const BIN = path.join(ROOT, 'bin');
mkdirSync(BIN, { recursive: true });
writeFileSync(path.join(BIN, 'dsh.cmd'), '@echo off\r\necho 0.2.2-rc.5\r\n');
writeFileSync(path.join(BIN, 'pnpm.cmd'), '@echo off\r\nexit /b 0\r\n');
const ENV = {
  ...process.env,
  PATH: BIN + path.delimiter + process.env.PATH,
  MMCAS_NO_SHORTCUT: '1',
  MMCAS_NO_PATH: '1',
};

function makeBase(name) {
  const base = path.join(ROOT, name);
  mkdirSync(path.join(base, 'pkg', 'core', 'setup'), { recursive: true });
  mkdirSync(path.join(base, 'pkg', 'plugins', 'dsh-panel-mmcas'), { recursive: true });
  mkdirSync(path.join(base, 'config'), { recursive: true });
  writeFileSync(path.join(base, 'VERSION'), '2.0.0\n');
  cpSync(path.join(REPO, 'packages', 'coder', 'role.md'), path.join(base, 'pkg', 'core', 'role.md'));
  cpSync(path.join(REPO, 'packages', 'core', 'standard-preset-021.yml'), path.join(base, 'pkg', 'core', 'standard-preset-021.yml'));
  cpSync(path.join(REPO, 'packages', 'core', 'config', 'providers.example.yaml'), path.join(base, 'config', 'providers.example.yaml'));
  cpSync(path.join(REPO, 'packages', 'dsh-panel-mmcas', 'package.json'), path.join(base, 'pkg', 'plugins', 'dsh-panel-mmcas', 'package.json'));
  cpSync(path.join(REPO, 'packages', 'core', 'demo', 'trial-workspace'), path.join(base, 'pkg', 'core', 'demo', 'trial-workspace'), { recursive: true });
  cpSync(path.join(REPO, 'packages', 'core', 'write-config.mjs'), path.join(base, 'pkg', 'core', 'write-config.mjs'));
  cpSync(path.join(REPO, 'packages', 'core', 'profile-patch.mjs'), path.join(base, 'pkg', 'core', 'profile-patch.mjs'));
  cpSync(path.join(REPO, 'packages', 'core', 'write-role-presets.mjs'), path.join(base, 'pkg', 'core', 'write-role-presets.mjs'));
  writeFileSync(path.join(base, 'pkg', 'core', 'register-workspace.mjs'), 'process.exit(0);\n');
  writeFileSync(path.join(base, 'pkg', 'core', 'switch-provider.mjs'), 'process.exit(0);\n');
  return base;
}

function writePlan(base, plan) {
  mkdirSync(path.join(base, 'config'), { recursive: true });
  writeFileSync(path.join(base, 'config', 'install-plan.json'), JSON.stringify(plan, null, 2) + '\n');
}

function runApply(base, plan, extraArgs = []) {
  writePlan(base, plan);
  return spawnSync(process.execPath, [CLI, '--apply', '--json', '--base', base,
    '--mmcas-home', path.join(base, '..', path.basename(base) + '-home'),
    '--dsh-home', path.join(base, '..', path.basename(base) + '-home', 'dsh-home'),
    ...extraArgs], { encoding: 'utf8', env: ENV, timeout: 120000 });
}

console.log('\n[AP1] solo 面板试用 apply');
{
  const base = makeBase('solo');
  const home = path.join(base, '..', 'solo-home');
  const trial = path.join(home, 'trial', 'workspace');
  const plan = {
    schemaVersion: 1,
    mmcasVersion: '2.0.0',
    role: 'modeler',
    mode: 'solo',
    transport: null,
    repo: null,
    secretsDir: null,
    needsAdmin: false,
    trial: { workspace: trial },
    steps: {
      tailscale: { enabled: false }, ssh: { enabled: false }, a2a: { enabled: false },
      relay: { enabled: false, url: '' }, sync: { enabled: false },
    },
    createdAt: new Date().toISOString(),
  };
  const result = runApply(base, plan);
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  check('AP1 exit0', result.status === 0, (result.stderr || result.stdout || '').slice(0, 240));
  check('AP1 JSON stage apply', json && json.stage === 'apply', JSON.stringify(json && json.stage));
  check('AP1 trial 工作区复制', existsSync(path.join(trial, 'tasks', 'T-DEMO001.md')));
  const team = JSON.parse(readFileSync(path.join(trial, 'team.json'), 'utf8'));
  check('AP1 trial team legacy', team.permissions.mode === 'legacy' && !team.repo);
  const patch = readFileSync(path.join(home, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml'), 'utf8');
  check('AP1 profile 含 mmcas-panel', /- id: mmcas-panel/.test(patch) && /workspaceDir:/.test(patch) && /autoSync: false/.test(patch) && /a2a: false/.test(patch), patch.slice(0, 300));
  check('AP1 profile 声明插件', /@mmcas\/dsh-panel/.test(readFileSync(path.join(home, 'dsh-home', 'profiles', 'web', 'package.json'), 'utf8')));
  check('AP1 不写 sync.config', !existsSync(path.join(base, 'config', 'sync.config.json')));
  check('AP1 不写 providers.yaml', !existsSync(path.join(base, 'config', 'providers.yaml')));
  check('AP1 不创建 secrets', !existsSync(path.join(home, 'secrets')));
  check('AP1 不创建 A2A token', !existsSync(path.join(home, 'a2a-token.txt')));
  check('AP1 生成 Trial 启动器', existsSync(path.join(base, 'MMCAS-Trial.bat')));
  const trialBat = readFileSync(path.join(base, 'MMCAS-Trial.bat'), 'utf8');
  check('AP1 Trial 统一 env.bat', /env\.bat/.test(trialBat) && /MMCAS_NODE/.test(trialBat));
  check('AP1 Trial 校验 solo mode', /p\.mode==='solo'/.test(trialBat));
  check('AP1 生成 doctor 启动器', existsSync(path.join(base, 'MMCAS-doctor.bat')));
  check('AP1 doctor 统一 env.bat', /env\.bat/.test(readFileSync(path.join(base, 'MMCAS-doctor.bat'), 'utf8')));
  check('AP1 安装 mmcas 命令入口', existsSync(path.join(home, 'bin', 'mmcas.bat')));
  check('AP1 不生成 Agent 启动器', !existsSync(path.join(base, 'MMCAS-Agent.bat')));
  const applied = JSON.parse(readFileSync(path.join(base, 'config', 'install-plan.json'), 'utf8'));
  check('AP1 写 appliedAt', typeof applied.appliedAt === 'string' && !Number.isNaN(Date.parse(applied.appliedAt)), applied.appliedAt);
}

console.log('\n[AP2] team apply（本地 bare repo）');
{
  const base = makeBase('team');
  const home = path.join(base, '..', 'team-home');
  const repo = path.join(ROOT, 'workspace.git');
  spawnSync('git', ['init', '--bare', repo], { encoding: 'utf8' });
  const apiKeyFile = path.join(ROOT, 'api-key.txt');
  writeFileSync(apiKeyFile, 'sk-test-team\n');
  const tsKeyFile = path.join(ROOT, 'tailscale-authkey.txt');
  writeFileSync(tsKeyFile, 'tskey-test-audit\n');
  const plan = {
    schemaVersion: 1,
    mmcasVersion: '2.0.0',
    role: 'coder',
    mode: 'team',
    transport: 'tailscale-hybrid',
    repo,
    secretsDir: path.join(home, 'secrets', 'coder'),
    needsAdmin: true,
    trial: null,
    steps: {
      tailscale: { enabled: true }, ssh: { enabled: true }, a2a: { enabled: true },
      relay: { enabled: false, url: '' }, sync: { enabled: true },
    },
    createdAt: new Date().toISOString(),
  };
  const result = runApply(base, plan, ['--generate-deploy-key', '--api-key-file', apiKeyFile, '--tailscale-authkey', tsKeyFile]);
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  check('AP2 exit0', result.status === 0, (result.stderr || result.stdout || '').slice(0, 400));
  check('AP2 JSON stage apply', json && json.stage === 'apply', JSON.stringify(json && json.stage));
  check('AP2 deploy key 生成', existsSync(path.join(home, 'secrets', 'coder', 'id_ed25519')));
  check('AP2 provider.key 写入', existsSync(path.join(home, 'secrets', 'coder', 'provider.key'))
    && readFileSync(path.join(home, 'secrets', 'coder', 'provider.key'), 'utf8').trim() === 'sk-test-team');
  check('AP2 tailscale authkey 写入运行时 secrets', existsSync(path.join(home, 'secrets', 'coder', 'authkey.txt'))
    && readFileSync(path.join(home, 'secrets', 'coder', 'authkey.txt'), 'utf8').trim() === 'tskey-test-audit');
  check('AP2 workspace-repo.txt', readFileSync(path.join(base, 'config', 'workspace-repo.txt'), 'utf8').trim() === repo);
  check('AP2 workspace 克隆', existsSync(path.join(base, 'workspace', '.git')));
  check('AP2 team.json 写入', existsSync(path.join(base, 'workspace', 'team.json')));
  const team = JSON.parse(readFileSync(path.join(base, 'workspace', 'team.json'), 'utf8'));
  check('AP2 team transport', team.transport && team.transport.profile === 'tailscale-hybrid', JSON.stringify(team.transport));
  const profilePatch = path.join(home, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml');
  check('AP2 web profile patch', existsSync(profilePatch) && /mmcas-panel/.test(readFileSync(profilePatch, 'utf8')));
  check('AP2 生成 Agent 启动器', existsSync(path.join(base, 'MMCAS-Agent.bat')));
  check('AP2 生成 doctor 启动器', existsSync(path.join(base, 'MMCAS-doctor.bat')));
  check('AP2 不生成 Trial 启动器', !existsSync(path.join(base, 'MMCAS-Trial.bat')));
  check('AP2 安装目录无 pkg/secrets', !existsSync(path.join(base, 'pkg', 'secrets')));
  check('AP2 doctor 0 fail', json && json.doctor && json.doctor.counts && json.doctor.counts.fail === 0, JSON.stringify(json && json.doctor && json.doctor.counts));
  const applied = JSON.parse(readFileSync(path.join(base, 'config', 'install-plan.json'), 'utf8'));
  check('AP2 写 appliedAt', typeof applied.appliedAt === 'string');
}

console.log('\n[AP3] per-device A2A token');
{
  const base = path.join(ROOT, 'team');
  const home = path.join(base, '..', 'team-home');
  const tokenFile = path.join(home, 'a2a-token.txt');
  check('AP3 token 落盘', existsSync(tokenFile));
  const token1 = readFileSync(tokenFile, 'utf8').trim();
  check('AP3 token 长度 >=32', token1.length >= 32, `${token1.length}`);
  const plan = JSON.parse(readFileSync(path.join(base, 'config', 'install-plan.json'), 'utf8'));
  const again = runApply(base, plan, ['--generate-deploy-key']);
  check('AP3 二次 apply 成功', again.status === 0, (again.stderr || again.stdout || '').slice(0, 200));
  const token2 = readFileSync(tokenFile, 'utf8').trim();
  check('AP3 二次不换 token', token2 === token1);

  const membersFile = path.join(base, 'workspace', 'members.json');
  writeFileSync(membersFile, JSON.stringify({ version: 1, members: [{ device: hostname(), person: 'T', role: 'coder', status: 'claimed' }] }, null, 2));
  const withMembers = runApply(base, plan, ['--generate-deploy-key']);
  check('AP3 带 members 二次 apply', withMembers.status === 0, (withMembers.stderr || withMembers.stdout || '').slice(0, 200));
  const members = JSON.parse(readFileSync(membersFile, 'utf8'));
  check('AP3 members.a2aTokenHash 更新', members.members[0].a2aTokenHash === createHash('sha256').update(token1).digest('hex'), members.members[0].a2aTokenHash);

  const tokenA = writeA2AToken(path.join(ROOT, 'token-home-a'), 'coder', path.join(ROOT, 'token-ws-a'));
  const tokenB = writeA2AToken(path.join(ROOT, 'token-home-b'), 'writer', path.join(ROOT, 'token-ws-b'));
  check('AP3 不同 role 不同 token', tokenA !== tokenB && tokenA.length >= 32 && tokenB.length >= 32);
  check('AP3 不写安装目录', !existsSync(path.join(base, 'pkg', 'a2a-token.txt')));
}

console.log('\n[AP4] 断点续跑与幂等');
{
  const soloBase = path.join(ROOT, 'solo');
  const soloHome = path.join(ROOT, 'solo-home');
  const soloPlan = JSON.parse(readFileSync(path.join(soloBase, 'config', 'install-plan.json'), 'utf8'));
  const patchFile = path.join(soloHome, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml');
  const beforePatch = readFileSync(patchFile, 'utf8');
  const trialFile = path.join(soloHome, 'trial', 'workspace', 'tasks', 'T-DEMO001.md');
  writeFileSync(trialFile, '# keep my edit\n');
  const trialTeam = path.join(soloHome, 'trial', 'workspace', 'team.json');
  writeFileSync(trialTeam, '{"custom":true}\n');
  const soloAgain = runApply(soloBase, soloPlan);
  check('AP4 solo 二次 apply', soloAgain.status === 0, (soloAgain.stderr || soloAgain.stdout || '').slice(0, 200));
  check('AP4 solo patch 不重复', readFileSync(patchFile, 'utf8') === beforePatch && (beforePatch.match(/- id: mmcas-panel/g) || []).length === 1);
  check('AP4 solo 用户改动保留', readFileSync(trialFile, 'utf8') === '# keep my edit\n');
  check('AP4 solo team.json 用户改动保留', readFileSync(trialTeam, 'utf8') === '{"custom":true}\n');

  const teamBase = path.join(ROOT, 'team');
  const teamHome = path.join(ROOT, 'team-home');
  const teamPlan = JSON.parse(readFileSync(path.join(teamBase, 'config', 'install-plan.json'), 'utf8'));
  const deployKey = path.join(teamHome, 'secrets', 'coder', 'id_ed25519');
  const providerKey = path.join(teamHome, 'secrets', 'coder', 'provider.key');
  const pubBefore = readFileSync(`${deployKey}.pub`, 'utf8').trim();
  const providerBefore = readFileSync(providerKey, 'utf8');
  const providerMtime = statSync(providerKey).mtimeMs;
  const marker = path.join(teamBase, 'workspace', 'user-marker.txt');
  writeFileSync(marker, 'keep\n');
  const fetchMarker = path.join(teamBase, 'workspace', '.git', 'KEEP');
  writeFileSync(fetchMarker, 'keep\n');
  const teamPatch = path.join(teamHome, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml');
  const teamPatchBefore = readFileSync(teamPatch, 'utf8');
  await new Promise((resolve) => setTimeout(resolve, 60));
  const teamAgain = runApply(teamBase, teamPlan, ['--generate-deploy-key']);
  check('AP4 team 二次 apply', teamAgain.status === 0, (teamAgain.stderr || teamAgain.stdout || '').slice(0, 240));
  check('AP4 deploy key 不重生成', readFileSync(`${deployKey}.pub`, 'utf8').trim() === pubBefore);
  check('AP4 provider.key 不重写', readFileSync(providerKey, 'utf8') === providerBefore && statSync(providerKey).mtimeMs === providerMtime);
  check('AP4 workspace 用户文件保留', existsSync(marker));
  check('AP4 不重复克隆（.git 内容保留）', existsSync(fetchMarker));
  check('AP4 team patch 不重复', readFileSync(teamPatch, 'utf8') === teamPatchBefore && (teamPatchBefore.match(/- id: mmcas-panel/g) || []).length === 1);
}

console.log('\n[AP5] SSH deploy key 命令');
{
  check('AP5 git@ 识别', isSshRemote('git@github.com:org/ws.git') === true);
  check('AP5 ssh:// 识别', isSshRemote('ssh://git@example.com/ws.git') === true);
  check('AP5 https 不识别', isSshRemote('https://github.com/org/ws.git') === false);
  check('AP5 本地路径不识别', isSshRemote('C:/tmp/ws.git') === false);
  const github = buildSshCommand('git@github.com:org/ws.git', 'C:\\secret dir\\id_ed25519');
  check('AP5 GitHub 走 ssh.github.com:443', github.includes('-p 443') && github.includes('HostName=ssh.github.com') && github.includes('HostKeyAlias=github.com'), github);
  check('AP5 GitHub 不把 github.com 打到 443', !/github\.com:443/.test(github), github);
  check('AP5 key 路径归一化', github.includes('C:/secret dir/id_ed25519') && github.includes('IdentitiesOnly=yes'), github);
  const githubExplicit443 = buildSshCommand('ssh://git@github.com:443/org/ws.git', 'C:/keys/id');
  check('AP5 GitHub ssh://:443 仍走 ssh.github.com', githubExplicit443.includes('-p 443') && githubExplicit443.includes('HostName=ssh.github.com'), githubExplicit443);
  const githubExplicit22 = buildSshCommand('ssh://git@github.com:22/org/ws.git', 'C:/keys/id');
  check('AP5 GitHub 显式 22 不强制 443', !githubExplicit22.includes('-p 443') && !githubExplicit22.includes('HostName=ssh.github.com'), githubExplicit22);
  const generic = buildSshCommand('ssh://git@example.com/ws.git', 'C:/keys/id');
  check('AP5 非 GitHub 不加 443', !generic.includes('-p 443') && !generic.includes('HostName=ssh.github.com'), generic);
  const lookalike = buildSshCommand('git@notgithub.com:org/ws.git', 'C:/keys/id');
  check('AP5 非 github.com 主机不误判', !lookalike.includes('-p 443'), lookalike);
}

console.log('\n[AP6] 仅邀请包 + 完整 apply');
{
  const base = makeBase('invite-apply');
  const home = path.join(base, '..', 'invite-apply-home');
  const repo = path.join(ROOT, 'invite-workspace.git');
  spawnSync('git', ['init', '--bare', repo], { encoding: 'utf8' });
  const keyDir = path.join(ROOT, 'invite-key');
  const remote = generateDeployKey(keyDir, 'coder');
  const signing = generateInviteSigningKey(path.join(ROOT, 'invite-signing'));
  const signingKey = readFileSync(signing.privateFile, 'utf8');
  const masterPub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITESTMASTER mmcas-master';
  const modelerPub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITESTMODELER mmcas-modeler';
  const bundle = createKeyBundle({
    role: 'coder',
    payload: {
      deployKey: readFileSync(remote.key, 'utf8'),
      apiKey: 'sk-test-invite-apply',
      remoteKey: readFileSync(remote.key, 'utf8'),
      masterPub,
      remotePubkeys: { modeler: modelerPub },
    },
    code: 'invite-apply-code',
    repo,
    transportProfile: 'github-only',
    signingKey,
  });
  const bundleFile = path.join(ROOT, 'invite-apply.json');
  writeKeyBundle(bundleFile, bundle.bundle);
  const planOnly = spawnSync(process.execPath, [CLI, '--base', base, '--mmcas-home', home,
    '--dsh-home', path.join(home, 'dsh-home'), '--mode', 'team', '--invite', bundleFile,
    '--invite-code', 'invite-apply-code', '--invite-signer', signing.publicFile,
    '--non-interactive', '--plan-only', '--json'],
  { encoding: 'utf8', env: ENV, timeout: 120000 });
  check('AP6 plan-only exit0', planOnly.status === 0, (planOnly.stderr || planOnly.stdout || '').slice(0, 300));

  const apply = spawnSync(process.execPath, [CLI, '--apply', '--json', '--base', base,
    '--mmcas-home', home, '--dsh-home', path.join(home, 'dsh-home')],
  { encoding: 'utf8', env: ENV, timeout: 120000 });
  let json = null;
  try { json = JSON.parse(apply.stdout); } catch {}
  check('AP6 apply exit0', apply.status === 0, (apply.stderr || apply.stdout || '').slice(0, 400));
  check('AP6 doctor 0 fail', json && json.doctor && json.doctor.counts && json.doctor.counts.fail === 0, JSON.stringify(json && json.doctor && json.doctor.counts));
  check('AP6 workspace 克隆', existsSync(path.join(base, 'workspace', '.git')));
  check('AP6 邀请包 deploy key 落盘', existsSync(path.join(home, 'secrets', 'coder', 'id_ed25519')));
  check('AP6 邀请包 remote-key 落盘', existsSync(path.join(home, 'secrets', 'coder', 'remote-key')));
  check('AP6 运行时 master.pub', readFileSync(path.join(home, 'secrets', 'master.pub'), 'utf8').trim() === masterPub);
  const map = JSON.parse(readFileSync(path.join(home, 'secrets', 'remote-pubkeys.json'), 'utf8'));
  check('AP6 运行时 remote-pubkeys.json', map.modeler === modelerPub && map.coder === remote.publicKey, JSON.stringify(map));
  check('AP6 remote-key.pub', existsSync(path.join(home, 'secrets', 'coder', 'remote-key.pub')));
}

console.log('\n[AP7] 提权 apply 复用计划中的自定义 home');
{
  const base = makeBase('plan-home');
  const home = path.join(base, '..', 'plan-home-custom');
  const dsh = path.join(base, '..', 'plan-home-dsh');
  const repo = path.join(ROOT, 'plan-home.git');
  spawnSync('git', ['init', '--bare', repo], { encoding: 'utf8' });
  const plan = {
    schemaVersion: 1,
    mmcasVersion: '2.0.0',
    role: 'coder',
    mode: 'team',
    transport: 'github-only',
    repo,
    mmcasHome: home,
    dshHome: dsh,
    secretsDir: path.join(home, 'secrets', 'coder'),
    needsAdmin: false,
    trial: null,
    steps: {
      tailscale: { enabled: false }, ssh: { enabled: false }, a2a: { enabled: false },
      relay: { enabled: false, url: '' }, sync: { enabled: true },
    },
    createdAt: new Date().toISOString(),
  };
  writePlan(base, plan);
  const result = spawnSync(process.execPath, [CLI, '--apply', '--json', '--base', base],
    { encoding: 'utf8', env: ENV, timeout: 120000 });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  check('AP7 exit0', result.status === 0, (result.stderr || result.stdout || '').slice(0, 300));
  check('AP7 写入计划自定义 mmcasHome', existsSync(path.join(home, 'secrets', 'coder')));
  check('AP7 写入计划自定义 dshHome', existsSync(path.join(dsh, 'profiles', 'web', 'package.json')));
  check('AP7 doctor 0 fail', json && json.doctor && json.doctor.counts && json.doctor.counts.fail === 0, JSON.stringify(json && json.doctor && json.doctor.counts));
}

console.log('ROOT=' + ROOT);
if (!process.env.MMCAS_KEEP_TEMP) rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
