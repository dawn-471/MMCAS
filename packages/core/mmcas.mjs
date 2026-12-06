#!/usr/bin/env node
/**
 * mmcas CLI wrapper (v2.0).
 *
 * Commands: setup | trial | doctor | repair | invite | update | version
 */
import { existsSync, readFileSync } from 'node:fs';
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
    '  repair    doctor --fix + 重写配置（不碰 workspace）',
    '  invite    生成/查看邀请包（委托 keybundle.mjs）',
    '  update    打印升级步骤（v2.0 不自动下载）',
    '  version   显示版本',
  ].join('\n');
}

function repair(args) {
  const baseIndex = args.indexOf('--base');
  const base = baseIndex >= 0 ? path.resolve(args[baseIndex + 1]) : ROOT;
  const doctorStatus = runNode(corePath('setup', 'doctor.mjs'), ['--fix', '--base', base, ...args]);
  const planFile = path.join(base, 'config', 'install-plan.json');
  if (!existsSync(planFile)) return doctorStatus;
  let plan = null;
  try { plan = JSON.parse(readFileSync(planFile, 'utf8')); } catch {}
  if (!plan || !plan.role) return doctorStatus;
  if (plan.mode === 'solo') return doctorStatus;
  const mmcasHome = process.env.MMCAS_HOME || path.join(process.env.LOCALAPPDATA || '', 'mmcas');
  const dshHome = process.env.MMCAS_DSH_HOME || path.join(mmcasHome, 'dsh-home');
  const writeStatus = runNode(corePath('write-config.mjs'), [
    '--role', plan.role,
    '--base', base,
    '--dsh-home', dshHome,
    '--secrets-dir', plan.secretsDir || path.join(mmcasHome, 'secrets', plan.role),
    ...(plan.repo ? ['--repo', plan.repo] : []),
  ]);
  return doctorStatus === 0 ? writeStatus : doctorStatus;
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(usage());
    process.exit(command ? 0 : 2);
  }
  switch (command) {
    case 'version':
      console.log(version());
      process.exit(0);
      break;
    case 'setup':
      process.exit(runNode(corePath('setup', 'wizard.mjs'), args));
      break;
    case 'trial': {
      const hasMode = args.includes('--mode');
      process.exit(runNode(corePath('setup', 'wizard.mjs'), [...args, ...(hasMode ? [] : ['--mode', 'solo'])]));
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

main();
