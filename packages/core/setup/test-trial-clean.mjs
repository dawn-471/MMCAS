#!/usr/bin/env node
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..', '..');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-trial-clean-'));
const INSTALL = path.join(ROOT, 'install');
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

function copy(rel, dest = rel) {
  cpSync(path.join(REPO, rel), path.join(INSTALL, dest), { recursive: true });
}

const RELEASE_ZIP = process.env.MMCAS_TRIAL_ZIP ? path.resolve(process.env.MMCAS_TRIAL_ZIP) : '';
if (RELEASE_ZIP) {
  // Exercise the real release artifact, not a hand-built synthetic layout.
  const extract = spawnSync('powershell', ['-NoProfile', '-Command',
    `Expand-Archive -Force -LiteralPath '${RELEASE_ZIP.replace(/'/g, "''")}' -DestinationPath '${INSTALL.replace(/'/g, "''")}'`],
  { encoding: 'utf8' });
  if (extract.status !== 0) {
    console.error(`release zip 解压失败: ${extract.stderr || extract.stdout || extract.status}`);
    process.exit(1);
  }
} else {
  mkdirSync(path.join(INSTALL, 'pkg', 'core', 'setup'), { recursive: true });
  mkdirSync(path.join(INSTALL, 'pkg', 'core', 'secrets'), { recursive: true });
  mkdirSync(path.join(INSTALL, 'pkg', 'core', 'team'), { recursive: true });
  mkdirSync(path.join(INSTALL, 'pkg', 'core', 'demo'), { recursive: true });
  mkdirSync(path.join(INSTALL, 'pkg', 'plugins', 'dsh-panel-mmcas'), { recursive: true });
  mkdirSync(path.join(INSTALL, 'config'), { recursive: true });
  for (const file of ['wizard.mjs', 'doctor-lib.mjs', 'doctor.mjs', 'env.bat', 'setup.bat', 'plan-query.mjs', 'setup-apply.ps1', 'ssh-command.mjs']) {
    copy(`packages/core/setup/${file}`, `pkg/core/setup/${file}`);
  }
  for (const file of ['write-config.mjs', 'profile-patch.mjs', 'write-role-presets.mjs', 'switch-provider.mjs', 'standard-preset-021.yml', 'register-workspace.mjs', 'mmcas.mjs']) {
    copy(`packages/core/${file}`, `pkg/core/${file}`);
  }
  copy('packages/core/team/transport.mjs', 'pkg/core/team/transport.mjs');
  copy('packages/core/team/git-url.mjs', 'pkg/core/team/git-url.mjs');
  copy('packages/core/team/keybundle.mjs', 'pkg/core/team/keybundle.mjs');
  copy('packages/core/secrets/store.mjs', 'pkg/core/secrets/store.mjs');
  copy('packages/core/demo/trial-workspace', 'pkg/core/demo/trial-workspace');
  copy('packages/core/config/providers.example.yaml', 'config/providers.example.yaml');
  copy('packages/coder/role.md', 'pkg/core/role.md');
  copy('LICENSE', 'LICENSE');
  copy('VERSION', 'VERSION');
  for (const launcher of ['MMCAS-Trial.bat', 'MMCAS-doctor.bat', 'MMCAS-Agent.bat', 'MMCAS-Install.bat']) {
    copy(`packages/core/setup/${launcher}`, launcher);
    copy(`packages/core/setup/${launcher}`, `pkg/core/setup/${launcher}`);
  }
  writeFileSync(path.join(INSTALL, 'pkg', 'plugins', 'dsh-panel-mmcas', 'package.json'), JSON.stringify({
    name: '@mmcas/dsh-panel', version: '2.0.0', type: 'module', engines: { dsh: '>=0.2.1-rc.3 <0.3.0' },
  }, null, 2));

  try { linkSync(path.join(REPO, 'vendor', 'node.zip'), path.join(INSTALL, 'pkg', 'node.zip')); }
  catch { cpSync(path.join(REPO, 'vendor', 'node.zip'), path.join(INSTALL, 'pkg', 'node.zip')); }
  mkdirSync(path.join(INSTALL, 'pkg', 'git', 'cmd'), { recursive: true });
  writeFileSync(path.join(INSTALL, 'pkg', 'git', 'cmd', 'git.exe'), 'stub');
  mkdirSync(path.join(INSTALL, 'pkg', 'uv'), { recursive: true });
  writeFileSync(path.join(INSTALL, 'pkg', 'uv', 'uv.exe'), 'stub');
}

const BIN = path.join(ROOT, 'bin');
mkdirSync(BIN, { recursive: true });
writeFileSync(path.join(BIN, 'dsh.cmd'), '@echo off\r\necho 0.2.2-rc.5\r\n');
writeFileSync(path.join(BIN, 'pnpm.cmd'), '@echo off\r\nexit /b 0\r\n');

const LOCALAPPDATA = path.join(ROOT, 'localappdata');
const env = {
  ...process.env,
  PATH: [
    BIN,
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'),
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0'),
  ].join(path.delimiter),
  LOCALAPPDATA,
  MMCAS_NO_PATH: '1',
  MMCAS_NO_SHORTCUT: '1',
};

console.log('\n[TC1] 无系统 Node 的干净 PATH 运行 Trial');
const result = spawnSync('cmd.exe', ['/d', '/s', '/c', 'MMCAS-Trial.bat'], {
  cwd: INSTALL, encoding: 'utf8', env, timeout: 300000,
});
const output = (result.stdout || '') + (result.stderr || '');
check('TC1 exit0', result.status === 0, output.slice(-4000));
check('TC1 解压随包 Node', existsSync(path.join(INSTALL, 'pkg', 'node', 'node.exe'))
  || (existsSync(path.join(INSTALL, 'pkg', 'node')) && readdirSync(path.join(INSTALL, 'pkg', 'node')).some((name) => name.startsWith('node-'))), output.slice(-200));
const planFile = path.join(INSTALL, 'config', 'install-plan.json');
let plan = null;
try { plan = JSON.parse(readFileSync(planFile, 'utf8')); } catch {}
check('TC1 生成 solo 计划', plan && plan.mode === 'solo', JSON.stringify(plan));
check('TC1 示例工作区', existsSync(path.join(LOCALAPPDATA, 'mmcas', 'trial', 'workspace', 'tasks', 'T-DEMO001.md')));
check('TC1 不创建 secrets', !existsSync(path.join(LOCALAPPDATA, 'mmcas', 'secrets')));
if (RELEASE_ZIP) {
  check('TC1 使用真实 release zip', existsSync(path.join(INSTALL, 'MMCAS-Trial.bat'))
    && existsSync(path.join(INSTALL, 'build-manifest.json'))
    && existsSync(path.join(INSTALL, 'pkg', 'core', 'setup', 'wizard.mjs')));
  let nodeExe = path.join(INSTALL, 'pkg', 'node', 'node.exe');
  if (!existsSync(nodeExe)) {
    try {
      const dir = readdirSync(path.join(INSTALL, 'pkg', 'node')).find((name) => name.startsWith('node-'));
      if (dir) nodeExe = path.join(INSTALL, 'pkg', 'node', dir, 'node.exe');
    } catch {}
  }
  const doctor = spawnSync(nodeExe, [path.join(INSTALL, 'pkg', 'core', 'setup', 'doctor.mjs'), '--json', '--mode', 'solo'], {
    cwd: INSTALL,
    encoding: 'utf8',
    timeout: 120000,
    env: {
      ...env,
      PATH: [
        path.dirname(nodeExe),
        path.join(INSTALL, 'pkg', 'git', 'cmd'),
        path.join(INSTALL, 'pkg', 'git', 'usr', 'bin'),
        path.join(INSTALL, 'pkg', 'uv'),
        BIN,
        path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'),
      ].join(path.delimiter),
    },
  });
  let doctorJson = null;
  try { doctorJson = JSON.parse(doctor.stdout); } catch {}
  check('TC1 release zip doctor 0 FAIL', doctor.status === 0 && doctorJson && doctorJson.counts.fail === 0,
    (doctor.stderr || doctor.stdout || '').slice(-400));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
