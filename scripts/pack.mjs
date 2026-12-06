#!/usr/bin/env node
/**
 * MMCAS 打包脚本（仅维护者/构建机运行）
 * 用法: node scripts/pack.mjs [--role unified|coder|writer|modeler]
 * 默认 unified（推荐：一个安装包 + setup 首次选角色；三角色旧包仍兼容）。
 * 前置: bash scripts/download-vendor.sh（vendor/ 缓存就绪）
 * 凭证来源（仓外，本机 %LOCALAPPDATA%\mmcas\）:
 *   - tailscale-authkeys.json（auth key）
 *   - deploy-keys/mmcas-<role>（git deploy key 私钥）
 *   - apikeys/<role>.txt（可选预配 API key）
 */
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const i = process.argv.indexOf('--role');
const ROLE = i >= 0 ? process.argv[i + 1] : 'unified';
if (!['coder', 'writer', 'modeler', 'unified'].includes(ROLE)) {
  console.error('用法: node scripts/pack.mjs [--role unified|coder|writer|modeler]');
  process.exit(2);
}

const ROOT = process.cwd();
const LOCAL = path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
const BUILD = path.join(ROOT, 'build', `MMCAS-${ROLE}`);
const PKG = path.join(BUILD, 'pkg');

// 1. 清空重建目录
rmSync(BUILD, { recursive: true, force: true });
mkdirSync(path.join(PKG, 'secrets'), { recursive: true });
mkdirSync(path.join(BUILD, 'config'), { recursive: true });

// 2. vendor 检查
for (const f of ['node.zip', 'portablegit.exe', 'tailscale.msi', 'uv.zip', 'openssh.zip']) {
  if (!existsSync(path.join(ROOT, 'vendor', f))) {
    console.error(`缺少 vendor/${f}，先运行 bash scripts/download-vendor.sh`);
    process.exit(2);
  }
}

// 3. 拷贝离线组件与核心脚本
for (const f of ['node.zip', 'portablegit.exe', 'tailscale.msi', 'uv.zip', 'openssh.zip']) {
  cpSync(path.join(ROOT, 'vendor', f), path.join(PKG, f));
}

// 3b. 工作区仓地址（仓外配置，绝不硬编码在 setup.bat；满足 §11 配置外置）
const repoCfg = path.join(LOCAL, 'workspace-repo.txt');
if (!existsSync(repoCfg)) {
  console.error(`缺少 ${repoCfg}（内容 = 工作区仓 git 地址，如 git@github.com:<owner>/<repo>.git）`);
  process.exit(2);
}
writeFileSync(path.join(BUILD, 'config', 'workspace-repo.txt'), readFileSync(repoCfg, 'utf8').trim() + '\n');
mkdirSync(path.join(PKG, 'core', 'sync'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'panel'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'taskcard'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'team'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'memory'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'ssh'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'codex-bridge'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'sync', 'sync-daemon.mjs'), path.join(PKG, 'core', 'sync', 'sync-daemon.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'write-config.mjs'), path.join(PKG, 'core', 'write-config.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'write-role-presets.mjs'), path.join(PKG, 'core', 'write-role-presets.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'switch-role.mjs'), path.join(PKG, 'core', 'switch-role.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'test-role-presets.mjs'), path.join(PKG, 'core', 'test-role-presets.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'test-role-presets-dsh.mjs'), path.join(PKG, 'core', 'test-role-presets-dsh.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'test-switch-role.mjs'), path.join(PKG, 'core', 'test-switch-role.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'test-role-switch-closure.mjs'), path.join(PKG, 'core', 'test-role-switch-closure.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'profile-patch.mjs'), path.join(PKG, 'core', 'profile-patch.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'standard-preset-021.yml'), path.join(PKG, 'core', 'standard-preset-021.yml'));
cpSync(path.join(ROOT, 'packages', 'core', 'register-workspace.mjs'), path.join(PKG, 'core', 'register-workspace.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'switch-provider.mjs'), path.join(PKG, 'core', 'switch-provider.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'panel', 'panel.mjs'), path.join(PKG, 'core', 'panel', 'panel.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'taskcard', 'taskcard.mjs'), path.join(PKG, 'core', 'taskcard', 'taskcard.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'team.mjs'), path.join(PKG, 'core', 'team', 'team.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'transport.mjs'), path.join(PKG, 'core', 'team', 'transport.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'members.mjs'), path.join(PKG, 'core', 'team', 'members.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'invites.mjs'), path.join(PKG, 'core', 'team', 'invites.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'keybundle.mjs'), path.join(PKG, 'core', 'team', 'keybundle.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'relay.mjs'), path.join(PKG, 'core', 'team', 'relay.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'test-team.mjs'), path.join(PKG, 'core', 'team', 'test-team.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'test-transport.mjs'), path.join(PKG, 'core', 'team', 'test-transport.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'test-transport-overrides.mjs'), path.join(PKG, 'core', 'team', 'test-transport-overrides.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'test-members.mjs'), path.join(PKG, 'core', 'team', 'test-members.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'test-invites.mjs'), path.join(PKG, 'core', 'team', 'test-invites.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'test-keybundle.mjs'), path.join(PKG, 'core', 'team', 'test-keybundle.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'team', 'test-relay.mjs'), path.join(PKG, 'core', 'team', 'test-relay.mjs'));
mkdirSync(path.join(PKG, 'core', 'assignments'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'outbox'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'assignments', 'assignments.mjs'), path.join(PKG, 'core', 'assignments', 'assignments.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'assignments', 'test-assignments.mjs'), path.join(PKG, 'core', 'assignments', 'test-assignments.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'outbox', 'outbox.mjs'), path.join(PKG, 'core', 'outbox', 'outbox.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'outbox', 'test-outbox.mjs'), path.join(PKG, 'core', 'outbox', 'test-outbox.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'ssh', 'remote-keys.mjs'), path.join(PKG, 'core', 'ssh', 'remote-keys.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'ssh', 'test-remote-keys.mjs'), path.join(PKG, 'core', 'ssh', 'test-remote-keys.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'sync', 'test-sync-daemon-hint.mjs'), path.join(PKG, 'core', 'sync', 'test-sync-daemon-hint.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'sync', 'test-sync-daemon-relay.mjs'), path.join(PKG, 'core', 'sync', 'test-sync-daemon-relay.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'experts'), path.join(PKG, 'core', 'experts'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'taskcard', 'stage.mjs'), path.join(PKG, 'core', 'taskcard', 'stage.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'taskcard', 'test-stage.mjs'), path.join(PKG, 'core', 'taskcard', 'test-stage.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'taskcard', 'test-report.mjs'), path.join(PKG, 'core', 'taskcard', 'test-report.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'memory-log.mjs'), path.join(PKG, 'core', 'memory', 'memory-log.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'memory-index.mjs'), path.join(PKG, 'core', 'memory', 'memory-index.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'memory-search.mjs'), path.join(PKG, 'core', 'memory', 'memory-search.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'memory-embed.mjs'), path.join(PKG, 'core', 'memory', 'memory-embed.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'memory-vec-sqlite.mjs'), path.join(PKG, 'core', 'memory', 'memory-vec-sqlite.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'memory-embed.example.json'), path.join(PKG, 'core', 'memory', 'memory-embed.example.json'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'test-memory-search.mjs'), path.join(PKG, 'core', 'memory', 'test-memory-search.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'test-memory-semantic.mjs'), path.join(PKG, 'core', 'memory', 'test-memory-semantic.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'test-memory-sqlite.mjs'), path.join(PKG, 'core', 'memory', 'test-memory-sqlite.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'memory-archive.mjs'), path.join(PKG, 'core', 'memory', 'memory-archive.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'memory', 'test-memory-archive.mjs'), path.join(PKG, 'core', 'memory', 'test-memory-archive.mjs'));
const vecExt = path.join(ROOT, 'vendor', 'sqlite-vec', 'vec0.dll');
if (existsSync(vecExt)) cpSync(vecExt, path.join(PKG, 'core', 'memory', 'vec0.dll'));
else console.warn('提示: 未找到 vendor/sqlite-vec/vec0.dll，包内不含 sqlite-vec 加速（JSON 索引仍可用）');
const ptyDir = path.join(ROOT, 'vendor', 'node-pty', 'package');
if (existsSync(ptyDir)) {
  mkdirSync(path.join(PKG, 'core', 'terminal'), { recursive: true });
  cpSync(ptyDir, path.join(PKG, 'core', 'terminal', 'node-pty'), { recursive: true });
} else {
  console.warn('提示: 未找到 vendor/node-pty/package，包内终端使用 pipes 回退（PTY 不可用）');
}
mkdirSync(path.join(PKG, 'core', 'a2a'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'a2a'), path.join(PKG, 'core', 'a2a'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'enable-a2a.ps1'), path.join(PKG, 'core', 'enable-a2a.ps1'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'init-relay.ps1'), path.join(PKG, 'core', 'init-relay.ps1'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'start-sync.bat'), path.join(PKG, 'core', 'start-sync.bat'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'start-agent.bat'), path.join(PKG, 'core', 'start-agent.bat'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'start-desktop.bat'), path.join(PKG, 'core', 'start-desktop.bat'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'start-panel.bat'), path.join(PKG, 'core', 'start-panel.bat'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'start-bridge.bat'), path.join(PKG, 'core', 'start-bridge.bat'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'enable-ssh.ps1'), path.join(PKG, 'core', 'enable-ssh.ps1'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'doctor.mjs'), path.join(PKG, 'core', 'setup', 'doctor.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'doctor.bat'), path.join(BUILD, 'MMCAS-doctor.bat'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'update-ssh-command.mjs'), path.join(PKG, 'core', 'update-ssh-command.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'sshd_config.template'), path.join(PKG, 'core', 'sshd_config.template'));
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'fix-ssh.bat'), path.join(BUILD, 'fix-ssh.bat'));
cpSync(path.join(ROOT, 'packages', 'core', 'codex-bridge', 'codex-bridge.mjs'), path.join(PKG, 'core', 'codex-bridge', 'codex-bridge.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'codex-bridge', 'install-bridge.mjs'), path.join(PKG, 'core', 'codex-bridge', 'install-bridge.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'config', 'providers.example.yaml'), path.join(BUILD, 'config', 'providers.example.yaml'));
// 专家角色包（Guide / Reviewer：提示词、配置模板、角色说明）
cpSync(path.join(ROOT, 'packages', 'guide'), path.join(PKG, 'guide'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'reviewer'), path.join(PKG, 'reviewer'), { recursive: true });
// 角色人格文件（write-config 写入 dsh profile persona）
if (ROLE === 'unified') {
  const rolesRoot = path.join(PKG, 'core', 'roles');
  for (const role of ['modeler', 'coder', 'writer']) {
    const dir = path.join(rolesRoot, role);
    mkdirSync(dir, { recursive: true });
    cpSync(path.join(ROOT, 'packages', role, 'role.md'), path.join(dir, 'role.md'));
    if (existsSync(path.join(ROOT, 'packages', role, 'override.md'))) {
      cpSync(path.join(ROOT, 'packages', role, 'override.md'), path.join(dir, 'override.md'));
    }
    if (existsSync(path.join(ROOT, 'packages', role, 'skills'))) {
      cpSync(path.join(ROOT, 'packages', role, 'skills'), path.join(dir, 'skills'), { recursive: true });
    }
  }
  cpSync(path.join(ROOT, 'packages', 'modeler', 'role.md'), path.join(PKG, 'core', 'role.md'));
  cpSync(path.join(ROOT, 'packages', 'modeler', 'skills'), path.join(PKG, 'core', 'skills'), { recursive: true });
  if (existsSync(path.join(ROOT, 'packages', 'common', 'skills'))) {
    cpSync(path.join(ROOT, 'packages', 'common', 'skills'), path.join(PKG, 'core', 'common-skills'), { recursive: true });
  }
} else {
  cpSync(path.join(ROOT, 'packages', ROLE, 'role.md'), path.join(PKG, 'core', 'role.md'));
  // 角色 skills（write-config 拷入 <DSH_HOME>/skills/，dsh-skill-filesystem rank 400）
  if (existsSync(path.join(ROOT, 'packages', ROLE, 'skills'))) {
    cpSync(path.join(ROOT, 'packages', ROLE, 'skills'), path.join(PKG, 'core', 'skills'), { recursive: true });
  }
}
// 共享 skills（仅 modeler / unified；write-config 写入工作区仓 .dsh/skills/，git 同步三端）
if ((ROLE === 'modeler' || ROLE === 'unified') && existsSync(path.join(ROOT, 'packages', 'common', 'skills'))) {
  cpSync(path.join(ROOT, 'packages', 'common', 'skills'), path.join(PKG, 'core', 'common-skills'), { recursive: true });
}
// dsh 内嵌面板插件（整包拷贝，write-config 挂载进 web profile）
cpSync(path.join(ROOT, 'packages', 'dsh-panel-mmcas'), path.join(PKG, 'plugins', 'dsh-panel-mmcas'), { recursive: true });

// v1.2：独立审计 / notices / 回归测试套件（随包，供审计室调用与队友侧自检）
mkdirSync(path.join(PKG, 'core', 'audit'), { recursive: true });
mkdirSync(path.join(PKG, 'core', 'notices'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'audit'), path.join(PKG, 'core', 'audit'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'notices'), path.join(PKG, 'core', 'notices'), { recursive: true });
cpSync(path.join(ROOT, 'packages', 'core', 'sync', 'test-sync-daemon-detector.mjs'), path.join(PKG, 'core', 'sync', 'test-sync-daemon-detector.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'sync', 'test-sync-daemon-guard.ps1'), path.join(PKG, 'core', 'sync', 'test-sync-daemon-guard.ps1'));
cpSync(path.join(ROOT, 'packages', 'core', 'taskcard', 'test-taskcard.mjs'), path.join(PKG, 'core', 'taskcard', 'test-taskcard.mjs'));
cpSync(path.join(ROOT, 'packages', 'core', 'taskcard', 'test-taskcard-v5.mjs'), path.join(PKG, 'core', 'taskcard', 'test-taskcard-v5.mjs'));
// v1.2：包内容复查脚本（收包后自检；配合 T6.4 装包演练）
cpSync(path.join(ROOT, 'scripts', 'audit-recheck.sh'), path.join(BUILD, 'MMCAS-audit-recheck.sh'));

// 4. setup.bat 注入角色 + 诊断脚本随包（诊断队友环境用；GBK 转换在归一化阶段统一处理）
let setup = readFileSync(path.join(ROOT, 'packages', 'core', 'setup', 'setup.bat'), 'utf8');
setup = `set ROLE=${ROLE}\r\n` + setup;
writeFileSync(path.join(BUILD, 'setup.bat'), setup);
cpSync(path.join(ROOT, 'packages', 'core', 'setup', 'diagnose.bat'), path.join(BUILD, 'MMCAS-diagnose.bat'));

// 5. 凭证注入（本地读取，绝不落开发仓）
const A2A_ROLES = ['modeler', 'coder', 'writer', 'guide', 'reviewer'];
const a2aTokensFile = path.join(LOCAL, 'a2a-tokens.json');
let a2aTokens = {};
try {
  if (existsSync(a2aTokensFile)) {
    const raw = JSON.parse(readFileSync(a2aTokensFile, 'utf8'));
    for (const role of A2A_ROLES) {
      if (raw && typeof raw[role] === 'string' && raw[role].trim()) a2aTokens[role] = raw[role].trim();
    }
  }
} catch {}
for (const role of A2A_ROLES) {
  if (!a2aTokens[role]) a2aTokens[role] = randomBytes(32).toString('base64url');
}
mkdirSync(LOCAL, { recursive: true });
writeFileSync(a2aTokensFile, JSON.stringify(a2aTokens, null, 2) + '\n');
// v1.8.1：非 unified 包只带本角色 token；unified 包不内置任何角色 token。
// 跨端认证改由 members.json 的 per-device token 哈希完成（旧 a2a-tokens.json 仍兼容）。
const packageTokens = ROLE === 'unified' ? {} : { [ROLE]: a2aTokens[ROLE] };
writeFileSync(path.join(PKG, 'secrets', 'a2a-tokens.json'), JSON.stringify(packageTokens, null, 2) + '\n');
if (ROLE !== 'unified') writeFileSync(path.join(PKG, 'secrets', 'a2a-token.txt'), a2aTokens[ROLE] + '\n');
console.log('[mmcas] 已生成/更新每角色 A2A token:', a2aTokensFile);
if (ROLE !== 'modeler' && ROLE !== 'unified') {
  const keys = JSON.parse(readFileSync(path.join(LOCAL, 'tailscale-authkeys.json'), 'utf8'));
  const k = keys[`mmcas-${ROLE}`];
  if (!k) {
    console.error(`未找到 ${ROLE} 的 auth key（%LOCALAPPDATA%\\mmcas\\tailscale-authkeys.json）`);
    process.exit(2);
  }
  writeFileSync(path.join(PKG, 'secrets', 'authkey.txt'), k.key);
  const sk = path.join(LOCAL, 'deploy-keys', `mmcas-${ROLE}`);
  if (!existsSync(sk)) {
    console.error(`缺少 deploy key: ${sk}`);
    process.exit(2);
  }
  cpSync(sk, path.join(PKG, 'secrets', 'id_ed25519'));
  const ak = path.join(LOCAL, 'apikeys', `${ROLE}.txt`);
  if (existsSync(ak)) cpSync(ak, path.join(PKG, 'secrets', 'apikey.txt'));
  // PackyAPI Codex 通道（可选）：packy.txt 为共享临时 key，所有角色同一把
  const pk = path.join(LOCAL, 'apikeys', 'packy.txt');
  if (existsSync(pk)) cpSync(pk, path.join(PKG, 'secrets', 'packy-key.txt'));
  else console.warn('提示: 未找到 PackyAPI key（%LOCALAPPDATA%\\mmcas\\apikeys\\packy.txt），包内不含 PackyAPI 通道');
  // 可选代理（队友网络需代理才能访问 PackyAPI 时提供）
  const px = path.join(LOCAL, 'proxy.txt');
  if (existsSync(px)) cpSync(px, path.join(BUILD, 'config', 'proxy.txt'));
  // Master SSH 公钥（供 Slave 接受控制；公钥无敏感）
  const masterPub = path.join(LOCAL, 'master-key', 'mmcas-master.pub');
  if (existsSync(masterPub)) {
    cpSync(masterPub, path.join(PKG, 'secrets', 'master.pub'));
  } else {
    console.warn('警告: 缺少 Master SSH 公钥（%LOCALAPPDATA%\\mmcas\\master-key\\mmcas-master.pub），Slave 将无法被 SSH 控制');
  }
}

// 5b. 每角色远程控制 key（私钥随角色包；公钥映射随包供 enable-ssh 注入）
const remoteKey = path.join(LOCAL, 'remote-keys', ROLE, `mmcas-${ROLE}`);
if (ROLE !== 'unified' && existsSync(remoteKey)) {
  cpSync(remoteKey, path.join(PKG, 'secrets', 'remote-key'));
  if (existsSync(remoteKey + '.pub')) cpSync(remoteKey + '.pub', path.join(PKG, 'secrets', 'remote-key.pub'));
} else if (ROLE !== 'unified') {
  console.warn(`警告: 缺少 ${ROLE} 远程控制私钥（%LOCALAPPDATA%\\mmcas\\remote-keys\\${ROLE}\\mmcas-${ROLE}）；队友将无法被远程控制`);
} else {
  console.log('[mmcas] unified 包不内置角色私钥；安装时选择角色后由用户/邀请包提供');
}
const remotePubs = path.join(LOCAL, 'remote-pubkeys.json');
if (existsSync(remotePubs)) cpSync(remotePubs, path.join(PKG, 'secrets', 'remote-pubkeys.json'));

// 6. 行尾与编码归一化（cmds 历史教训 2026-09-09：cmd 解析 UTF-8 中文 bat 会行缓冲错位 → 队友安装闪退）
//    *.bat/*.cmd: CRLF + GBK(936)（cmd 原生代码页，中文输出可靠）
//    *.ps1: CRLF + GBK(936)（Windows PowerShell 5.1 无 BOM 时按 ANSI 读，GBK 与中文系统默认代码页一致）
const CRLF_EXT = ['.bat', '.cmd', '.ps1'];
const GBK_EXT = ['.bat', '.cmd', '.ps1'];
function normalizeText(dir) {
  let n = 0, gbk = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = normalizeText(p); n += r.n; gbk += r.gbk; continue; }
    const ext = path.extname(entry.name).toLowerCase();
    if (!CRLF_EXT.includes(ext)) continue;
    const raw = readFileSync(p);
    const str = raw.toString('utf8').replace(/\r?\n/g, '\r\n');
    if (str !== raw.toString('utf8')) { writeFileSync(p, str, 'utf8'); n++; }
    if (GBK_EXT.includes(ext)) {
      const ps = `$p='${p.replace(/'/g, "''")}'; [IO.File]::WriteAllText($p, [IO.File]::ReadAllText($p,[Text.Encoding]::UTF8), [Text.Encoding]::GetEncoding(936))`;
      const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
      if (r.status !== 0) { console.error('GBK 转码失败:', p, r.stderr); process.exit(1); }
      gbk++;
    }
  }
  return { n, gbk };
}
const norm = normalizeText(BUILD);
console.log(`归一化: ${norm.n} 个文件行尾, ${norm.gbk} 个 bat/cmd 转 GBK`);

// 7. 打 zip（PowerShell Compress-Archive）
const zip = path.join(ROOT, 'build', `MMCAS-${ROLE}.zip`);
rmSync(zip, { force: true });
const r = spawnSync('powershell', ['-NoProfile', '-Command',
  `Compress-Archive -Force -Path '${BUILD}\\*' -DestinationPath '${zip}'`], { encoding: 'utf8' });
if (r.status !== 0) {
  console.error('打包失败:', r.stderr);
  process.exit(1);
}
if (!existsSync(zip)) {
  // PowerShell Compress-Archive 偶尔在杀软扫描时返回 0 但文件尚未落地；重试一次。
  const retry = spawnSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Force -Path '${BUILD}\\*' -DestinationPath '${zip}'`], { encoding: 'utf8' });
  if (retry.status !== 0 || !existsSync(zip)) {
    console.error('打包失败：zip 未生成', retry.stderr || '');
    process.exit(1);
  }
}
console.log('打包完成:', zip);

// v1.2：SHA-256 清单（三端发布对账）
const sha = createHash('sha256').update(readFileSync(zip)).digest('hex');
const shaFile = zip.replace(/\.zip$/, '.sha256');
writeFileSync(shaFile, sha + '  MMCAS-' + ROLE + '.zip\n');
console.log('SHA-256:', sha);
console.log('清单:', shaFile);
