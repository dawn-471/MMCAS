#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRuntimeEnv, runtimePathEntries } from './mmcas.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const CLI = path.join(HERE, 'mmcas.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-cli-'));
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

function run(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 60000,
  });
}

console.log('\n[CL1] version');
{
  const result = run(['version']);
  check('CL1 exit0', result.status === 0, String(result.status));
  check('CL1 输出 2.0.0', /2\.0\.0/.test((result.stdout || '').trim()), (result.stdout || '').trim());
}

console.log('\n[CL2] doctor 透传');
{
  const result = run(['doctor', '--dsh-only', '--json']);
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  check('CL2 doctor JSON', json && json.counts && Array.isArray(json.results), (result.stdout || result.stderr || '').slice(0, 200));
  check('CL2 doctor exit code', result.status === (json && json.counts.fail > 0 ? 1 : 0), String(result.status));
}

console.log('\n[CL3] 未知命令');
{
  const result = run(['frobnicate']);
  check('CL3 exit2', result.status === 2, String(result.status));
  check('CL3 打印用法', /setup|doctor|invite/i.test((result.stderr || '') + (result.stdout || '')), (result.stderr || '').slice(0, 160));
}

console.log('\n[CL4] update / invite 路由');
{
  const update = run(['update']);
  check('CL4 update exit0', update.status === 0 && /upgrade|升级/i.test((update.stdout || '') + (update.stderr || '')), (update.stdout || '').slice(0, 160));
  const invite = run(['invite', 'inspect', '--bundle', path.join(ROOT, 'missing.json')]);
  check('CL4 invite 委托 keybundle', invite.status === 2 && /不存在|not found/i.test((invite.stderr || '') + (invite.stdout || '')), (invite.stderr || invite.stdout || '').slice(0, 160));
}

console.log('\n[CL5] mmcas.bat 入口');
{
  const dir = path.join(ROOT, 'pkg', 'core');
  mkdirSync(dir, { recursive: true });
  copyFileSync(CLI, path.join(dir, 'mmcas.mjs'));
  copyFileSync(path.join(HERE, 'setup', 'mmcas.bat'), path.join(dir, 'mmcas.bat'));
  if (!existsSync(path.join(REPO, 'VERSION'))) writeFileSync(path.join(ROOT, 'VERSION'), '2.0.0\n');
  const result = spawnSync('cmd.exe', ['/d', '/s', '/c', path.join(dir, 'mmcas.bat'), 'version'], {
    encoding: 'utf8',
    env: { ...process.env, MMCAS_HOME: path.join(ROOT, 'home') },
    timeout: 60000,
  });
  check('CL5 bat version', result.status === 0 && /2\.0\.0/.test((result.stdout || '') + (result.stderr || '')), `${result.status} ${(result.stdout || '').slice(0, 120)}`);
}

console.log('\n[CL7] solo repair 不写 team 配置');
{
  const base = path.join(ROOT, 'solo-repair');
  mkdirSync(path.join(base, 'config'), { recursive: true });
  writeFileSync(path.join(base, 'config', 'install-plan.json'), JSON.stringify({ schemaVersion: 1, mode: 'solo', role: 'modeler' }, null, 2));
  const result = run(['repair', '--base', base, '--mode', 'solo'], { MMCAS_HOME: path.join(ROOT, 'solo-repair-home'), MMCAS_NO_PATH: '1' });
  check('CL7 不写 sync.config', !existsSync(path.join(base, 'config', 'sync.config.json')));
  check('CL7 不写 providers.yaml', !existsSync(path.join(base, 'config', 'providers.yaml')));
  check('CL7 返回 doctor 状态', result.status === 0 || result.status === 1, String(result.status));
}

console.log('\n[CL8] team repair 刷新 GitHub SSH 命令');
{
  const base = path.join(ROOT, 'team-repair');
  const home = path.join(ROOT, 'team-repair-home');
  const secrets = path.join(home, 'secrets', 'coder');
  const wsGit = path.join(base, 'workspace', '.git');
  mkdirSync(wsGit, { recursive: true });
  mkdirSync(secrets, { recursive: true });
  mkdirSync(path.join(base, 'config'), { recursive: true });
  const keyFile = path.join(secrets, 'id_ed25519');
  writeFileSync(keyFile, 'test-key\n');
  writeFileSync(path.join(base, 'config', 'install-plan.json'), JSON.stringify({
    schemaVersion: 1, mode: 'team', role: 'coder',
    repo: 'git@github.com:org/ws.git', secretsDir: secrets,
  }, null, 2));
  writeFileSync(path.join(wsGit, 'config'), `[core]\n\trepositoryformatversion = 0\n\tsshCommand = ssh -i "${keyFile.replace(/\\/g, '/')}" -p 443 -o HostKeyAlias=github.com\n[remote "origin"]\n\turl = git@github.com:org/ws.git\n`);
  run(['repair', '--base', base, '--mode', 'team'], { MMCAS_HOME: home, MMCAS_NO_PATH: '1' });
  const config = readFileSync(path.join(wsGit, 'config'), 'utf8');
  check('CL8 刷新为 ssh.github.com', config.includes('HostName=ssh.github.com'), config);
  check('CL8 保留 runtime key 路径', config.replace(/\\/g, '/').includes(keyFile.replace(/\\/g, '/')), config);
}

console.log('\n[CL6] PATH 安装脚本静态检查');
{
  const ps1 = readFileSync(path.join(HERE, 'setup', 'setup-apply.ps1'), 'utf8');
  check('CL6 写 mmcas.bat', /mmcas\.bat/i.test(ps1) && /bin/i.test(ps1));
  check('CL6 使用随包 Node', /pkg\\node/i.test(ps1));
  check('CL6 加入用户 PATH', /SetEnvironmentVariable\('Path'|SetEnvironmentVariable\("Path"|EnvironmentVariableTarget\]::User/i.test(ps1), ps1.slice(0, 120));
}

console.log('\n[CL9] 安装目录运行时 PATH');
{
  const runtimeRoot = path.join(ROOT, 'runtime-root');
  const runtimeHome = path.join(ROOT, 'runtime-home');
  for (const dir of [
    path.join(runtimeRoot, 'pkg', 'node', 'node-v24.23.0-win-x64'),
    path.join(runtimeRoot, 'pkg', 'git', 'cmd'),
    path.join(runtimeRoot, 'pkg', 'git', 'usr', 'bin'),
    path.join(runtimeRoot, 'pkg', 'uv'),
    path.join(runtimeHome, 'npm-global'),
  ]) mkdirSync(dir, { recursive: true });
  const entries = runtimePathEntries(runtimeRoot, runtimeHome);
  check('CL9 包含 bundled node', entries.some((entry) => entry.includes(path.join('pkg', 'node', 'node-v24.23.0-win-x64'))), entries.join(';'));
  check('CL9 包含 PortableGit', entries.some((entry) => entry.includes(path.join('pkg', 'git', 'cmd'))), entries.join(';'));
  check('CL9 包含 ssh-keygen 目录', entries.some((entry) => entry.includes(path.join('pkg', 'git', 'usr', 'bin'))), entries.join(';'));
  check('CL9 包含 uv', entries.some((entry) => entry.includes(path.join('pkg', 'uv'))), entries.join(';'));
  check('CL9 包含 pnpm-global', entries.some((entry) => entry.includes('npm-global')), entries.join(';'));

  const base = path.join(ROOT, 'runtime-install');
  mkdirSync(path.join(base, 'config'), { recursive: true });
  writeFileSync(path.join(base, 'config', 'install-plan.json'), JSON.stringify({
    mode: 'team', role: 'coder',
    mmcasHome: path.join(ROOT, 'custom-home'),
    dshHome: path.join(ROOT, 'custom-dsh'),
  }, null, 2));
  const before = { MMCAS_HOME: process.env.MMCAS_HOME, MMCAS_DSH_HOME: process.env.MMCAS_DSH_HOME };
  const runtime = applyRuntimeEnv(base);
  check('CL9 applyRuntimeEnv 使用计划 home', runtime.mmcasHome === path.join(ROOT, 'custom-home') && runtime.dshHome === path.join(ROOT, 'custom-dsh'), JSON.stringify(runtime));
  check('CL9 写入子进程环境', process.env.MMCAS_HOME === path.join(ROOT, 'custom-home') && process.env.MMCAS_DSH_HOME === path.join(ROOT, 'custom-dsh'));
  if (before.MMCAS_HOME === undefined) delete process.env.MMCAS_HOME; else process.env.MMCAS_HOME = before.MMCAS_HOME;
  if (before.MMCAS_DSH_HOME === undefined) delete process.env.MMCAS_DSH_HOME; else process.env.MMCAS_DSH_HOME = before.MMCAS_DSH_HOME;
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
