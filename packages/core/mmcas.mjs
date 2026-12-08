#!/usr/bin/env node
/**
 * mmcas CLI wrapper (v2.0).
 *
 * Commands: setup | trial | doctor | repair | invite | update | version
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

function corePath(...parts) {
  const packaged = path.join(ROOT, 'pkg', 'core', ...parts);
  if (existsSync(packaged)) return packaged;
  return path.join(HERE, ...parts);
}

function defaultMmcasHome() {
  if (process.env.MMCAS_HOME) return path.resolve(process.env.MMCAS_HOME);
  const local = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
  return path.resolve(local || '.', 'mmcas');
}

function readPlan(base = ROOT) {
  try { return JSON.parse(readFileSync(path.join(base, 'config', 'install-plan.json'), 'utf8')); } catch { return null; }
}

/**
 * Bundled Node / PortableGit / uv / pnpm are intentionally not added to the
 * user's global PATH. The `mmcas` command entry only points at Node, so every
 * CLI command that needs git/pnpm/ssh-keygen must prepend the install-local
 * runtime here; otherwise doctor/setup/trial fail on a clean machine while the
 * MMCAS-*.bat launchers (which call env.bat) pass.
 */
export function runtimePathEntries(root = ROOT, mmcasHome = defaultMmcasHome()) {
  const entries = [];
  const add = (dir) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (existsSync(resolved) && !entries.some((item) => item.toLowerCase() === resolved.toLowerCase())) entries.push(resolved);
  };
  add(path.join(root, 'pkg', 'node'));
  try {
    const nodeDir = path.join(root, 'pkg', 'node');
    for (const entry of readdirSync(nodeDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('node-')) add(path.join(nodeDir, entry.name));
    }
  } catch {}
  add(path.join(root, 'pkg', 'git', 'cmd'));
  add(path.join(root, 'pkg', 'git', 'usr', 'bin'));
  add(path.join(root, 'pkg', 'uv'));
  add(path.join(mmcasHome, 'npm-global'));
  // env.bat's npm fallback uses %LOCALAPPDATA%\mmcas\npm-global even when a
  // custom MMCAS_HOME is used; include it as a second candidate.
  if (process.env.LOCALAPPDATA) add(path.join(process.env.LOCALAPPDATA, 'mmcas', 'npm-global'));
  return entries;
}

export function applyRuntimeEnv(base = ROOT) {
  const plan = readPlan(base);
  const mmcasHome = path.resolve(process.env.MMCAS_HOME || plan?.mmcasHome || defaultMmcasHome());
  const dshHome = path.resolve(process.env.MMCAS_DSH_HOME || plan?.dshHome || path.join(mmcasHome, 'dsh-home'));
  if (!process.env.MMCAS_HOME) process.env.MMCAS_HOME = mmcasHome;
  if (!process.env.MMCAS_DSH_HOME) process.env.MMCAS_DSH_HOME = dshHome;
  const entries = runtimePathEntries(ROOT, mmcasHome);
  if (entries.length) process.env.PATH = [...entries, process.env.PATH || ''].join(path.delimiter);
  return { plan, mmcasHome, dshHome };
}

function baseFromArgs(args) {
  const index = args.indexOf('--base');
  return index >= 0 && args[index + 1] ? path.resolve(args[index + 1]) : ROOT;
}

function withPlanHomes(args, base) {
  const plan = readPlan(base);
  const out = [...args];
  if (plan?.mmcasHome && !out.includes('--mmcas-home')) out.push('--mmcas-home', plan.mmcasHome);
  if (plan?.dshHome && !out.includes('--dsh-home')) out.push('--dsh-home', plan.dshHome);
  return out;
}

function version() {
  for (const candidate of [path.join(ROOT, 'VERSION'), path.join(ROOT, 'pkg', '..', 'VERSION')]) {
    try {
      const value = readFileSync(candidate, 'utf8').trim();
      if (value) return value;
    } catch {}
  }
  return '2.0.0';
}

function runNode(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    stdio: 'inherit',
    cwd: ROOT,
    env: process.env,
  });
  return result.status === null ? 1 : result.status;
}

function usage() {
  return [
    '用法: mmcas <command> [options]',
    '',
    '命令:',
    '  setup     首次安装/重新配置（调用 wizard）',
    '  trial     面板试用（等价 setup --mode solo）',
    '  doctor    自检（--json / --fix / --mode team|solo）',
    '  repair    doctor --fix + 重写配置（不碰工作区文件，仅刷新 .git/config）',
    '  invite    生成/查看邀请包（委托 keybundle.mjs）',
    '  update    打印升级步骤（v2.0 不自动下载）',
    '  version   显示版本',
  ].join('\n');
}

function repair(args) {
  const base = baseFromArgs(args);
  // main() already called applyRuntimeEnv(base); only read the plan/homes here.
  const plan = readPlan(base);
  const mmcasHome = path.resolve(process.env.MMCAS_HOME || plan?.mmcasHome || defaultMmcasHome());
  const dshHome = path.resolve(process.env.MMCAS_DSH_HOME || plan?.dshHome || path.join(mmcasHome, 'dsh-home'));
  const secretsDir = plan?.secretsDir || path.join(mmcasHome, 'secrets', plan?.role || '');
  let sshStatus = 0;
  if (plan && plan.mode !== 'solo' && /^(?:git@|ssh:\/\/)/i.test(String(plan.repo || '')) && secretsDir) {
    const workspace = path.join(base, 'workspace');
    const keyFile = path.join(secretsDir, 'id_ed25519');
    if (existsSync(path.join(workspace, '.git')) && existsSync(keyFile)) {
      sshStatus = runNode(corePath('setup', 'update-ssh-command.mjs'), [workspace, keyFile]);
      if (sshStatus !== 0) console.warn('[mmcas] warning: failed to refresh workspace core.sshCommand');
    }
  }
  const doctorArgs = ['--fix', '--base', base, ...args];
  const doctorStatus = runNode(corePath('setup', 'doctor.mjs'), doctorArgs);
  if (!plan || !plan.role) return doctorStatus || sshStatus;
  if (plan.mode === 'solo') return doctorStatus || sshStatus;
  const writeStatus = runNode(corePath('write-config.mjs'), [
    '--role', plan.role,
    '--base', base,
    '--dsh-home', dshHome,
    '--secrets-dir', secretsDir,
    ...(plan.repo ? ['--repo', plan.repo] : []),
  ]);
  return doctorStatus || sshStatus || writeStatus;
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(usage());
    process.exit(command ? 0 : 2);
  }
  const base = baseFromArgs(args);
  applyRuntimeEnv(base);
  switch (command) {
    case 'version':
      console.log(version());
      process.exit(0);
      break;
    case 'setup':
      process.exit(runNode(corePath('setup', 'wizard.mjs'), withPlanHomes(args, base)));
      break;
    case 'trial': {
      const hasMode = args.includes('--mode');
      process.exit(runNode(corePath('setup', 'wizard.mjs'), withPlanHomes([...args, ...(hasMode ? [] : ['--mode', 'solo'])], base)));
      break;
    }
    case 'doctor':
      process.exit(runNode(corePath('setup', 'doctor.mjs'), args));
      break;
    case 'repair':
      process.exit(repair(args));
      break;
    case 'invite':
      process.exit(runNode(corePath('team', 'keybundle.mjs'), args));
      break;
    case 'update':
      console.log('MMCAS v2.0 升级步骤:');
      console.log('  1. 备份 workspace 与 %LOCALAPPDATA%\\mmcas\\secrets');
      console.log('  2. 下载新的 MMCAS-<version>-universal.zip 并解压到新目录');
      console.log('  3. 运行 MMCAS-Install.bat；workspace 与 secrets 不会被覆盖');
      console.log('  4. 运行 MMCAS-doctor.bat 验证');
      process.exit(0);
      break;
    default:
      console.error(`未知命令: ${command}`);
      console.error(usage());
      process.exit(2);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
