#!/usr/bin/env node
/**
 * MMCAS v2.0 first-run wizard.
 *
 * Modes:
 *   team -> invite/manual onboarding, runtime secrets, sync/experts/A2A
 *   solo -> panel trial only (demo workspace, no credentials, no sync)
 *
 * Exit codes: 0 success, 1 needs user action (DSH/admin/key), 2 invalid args.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { runChecks } from './doctor-lib.mjs';
import { validateTransport } from '../team/transport.mjs';
import { validateGitUrl } from '../team/git-url.mjs';
import { KEY_BUNDLE_FILES, openKeyBundle, readKeyBundle, writeKeyBundleFiles } from '../team/keybundle.mjs';
import { applyWindowsAcl, ensureRoleSecretsDir, readSecret, writeSecret } from '../secrets/store.mjs';
import {
  ensureProfileLink, ensureProfileScaffold, getEntry, mergeProfileManifest,
  readText, setEntryConfigScalars, upsertEntry, writeText, yamlScalar,
} from '../profile-patch.mjs';
import { normalizeTransport } from '../team/transport.mjs';
import { buildSshCommand, isSshRemote } from './ssh-command.mjs';

export { buildSshCommand, isSshRemote } from './ssh-command.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const ROLES = ['modeler', 'coder', 'writer'];
export const MODES = ['team', 'solo'];
export const TRANSPORTS = ['github-only', 'tailscale-hybrid', 'relay-hybrid', 'relay-only'];

const VALUE_FLAGS = new Set([
  'base', 'mmcas-home', 'dsh-home', 'role', 'mode', 'transport', 'repo',
  'invite', 'invite-code', 'invite-code-file', 'api-key-file', 'invite-signer',
  'tailscale-authkey', 'trial-workspace', 'relay-url', 'relay-host',
]);
const BOOLEAN_FLAGS = new Set([
  'non-interactive', 'plan-only', 'apply', 'generate-deploy-key', 'json', 'yes', 'online', 'help', 'skip-api-key',
  'require-signed-invite', 'allow-unsigned-invite',
]);

function localDeviceId() {
  return String(process.env.MMCAS_DEVICE_ID || os.hostname()).trim();
}

function defaultMmcasHome() {
  if (process.env.MMCAS_HOME) return path.resolve(process.env.MMCAS_HOME);
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(local, 'mmcas');
}

export function parseArgs(argv = process.argv.slice(2)) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      if (!raw.positional) raw.positional = token;
      continue;
    }
    const name = token.slice(2);
    const camel = name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (BOOLEAN_FLAGS.has(name)) {
      raw[camel] = true;
      continue;
    }
    if (VALUE_FLAGS.has(name)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`--${name} 缺少参数值`);
      raw[camel] = value;
      i++;
      continue;
    }
    throw new Error(`未知参数: ${token}`);
  }
  const mmcasHome = path.resolve(raw.mmcasHome || defaultMmcasHome());
  const base = path.resolve(raw.base || path.resolve(HERE, '..', '..', '..'));
  return {
    base,
    mmcasHome,
    dshHome: path.resolve(raw.dshHome || path.join(mmcasHome, 'dsh-home')),
    role: raw.role || null,
    mode: raw.mode || 'team',
    modeExplicit: raw.mode !== undefined,
    transport: raw.transport || null,
    repo: raw.repo || null,
    invite: raw.invite ? path.resolve(raw.invite) : null,
    inviteCode: raw.inviteCode || null,
    inviteCodeFile: raw.inviteCodeFile ? path.resolve(raw.inviteCodeFile) : null,
    inviteSigner: raw.inviteSigner ? path.resolve(raw.inviteSigner) : null,
    requireSignedInvite: raw.allowUnsignedInvite === true ? false : true,
    allowUnsignedInvite: raw.allowUnsignedInvite === true,
    apiKeyFile: raw.apiKeyFile ? path.resolve(raw.apiKeyFile) : null,
    tailscaleAuthKey: raw.tailscaleAuthkey ? path.resolve(raw.tailscaleAuthkey) : null,
    trialWorkspace: raw.trialWorkspace ? path.resolve(raw.trialWorkspace) : path.join(mmcasHome, 'trial', 'workspace'),
    relayUrl: raw.relayUrl || process.env.MMCAS_RELAY_URL || '',
    relayHost: raw.relayHost || process.env.MMCAS_RELAY_HOST || '',
    generateDeployKey: raw.generateDeployKey === true,
    mmcasHomeExplicit: raw.mmcasHome !== undefined || Boolean(process.env.MMCAS_HOME),
    dshHomeExplicit: raw.dshHome !== undefined,
    nonInteractive: raw.nonInteractive === true,
    planOnly: raw.planOnly === true,
    apply: raw.apply === true,
    json: raw.json === true,
    yes: raw.yes === true,
    online: raw.online === true,
    skipApiKey: raw.skipApiKey === true,
    help: raw.help === true,
    positional: raw.positional || null,
  };
}

export function validateBasic(args) {
  if (!ROLES.includes(args.role)) throw new Error(`非法或不缺省的 --role（${ROLES.join('|')}）`);
  if (!MODES.includes(args.mode)) throw new Error(`非法 --mode（${MODES.join('|')}）`);
}

function printResults(results) {
  for (const item of results) {
    const tag = item.level === 'ok' ? 'OK  ' : item.level === 'warn' ? 'WARN' : 'FAIL';
    console.log(`[${tag}] ${item.id}: ${item.message}`);
    if (item.fix) console.log(`       fix: ${item.fix}`);
  }
}

let askRl = null;
function askInterface() {
  if (!askRl) askRl = createInterface({ input: process.stdin, output: process.stdout });
  return askRl;
}
function closeAsk() {
  if (askRl) {
    try { askRl.close(); } catch {}
    askRl = null;
  }
}
async function ask(question) {
  const answer = await askInterface().question(question);
  return String(answer ?? '').trim();
}

export async function resolveTransport(args) {
  if (args.mode === 'solo') {
    if (args.transport) throw new Error('solo 模式不接受 --transport（面板试用不启用任何协作传输）');
    return { transport: null, team: null };
  }
  let transport = args.transport;
  if (!transport) {
    if (args.nonInteractive) throw new Error(`team 模式必须指定 --transport（${TRANSPORTS.join('|')}）`);
    console.log(`传输方案：${TRANSPORTS.join(' / ')}`);
    transport = (await ask('选择传输方案 [github-only]: ')) || 'github-only';
  }
  if (!TRANSPORTS.includes(transport)) throw new Error(`非法 --transport（${TRANSPORTS.join('|')}）`);
  let relayUrl = args.relayUrl || '';
  let relayHost = args.relayHost || '';
  if (transport.startsWith('relay') && !relayUrl && !relayHost) {
    if (args.nonInteractive) throw new Error('relay 方案需要 --relay-url 或 --relay-host');
    relayUrl = await ask('Relay URL（ssh://host/path 或 https://host）: ');
    if (!relayUrl) throw new Error('relay 方案需要 relay URL 或 host');
  }
  // Every team transport still needs a workspace repository. relay-only uses
  // the relay bare repository here; relay-hybrid/tailscale-hybrid/github-only
  // use the GitHub (or other reachable) origin.
  if (!String(args.repo || '').trim()) {
    if (args.nonInteractive) throw new Error('team 模式需要 --repo（工作区 Git URL；relay-only 填 relay bare 仓地址）');
    args.repo = (await ask(transport === 'relay-only'
      ? 'Relay 工作区 Git URL（init-relay.ps1 输出的地址）: '
      : '工作区 Git URL（git@host:org/repo.git 或 https://...）: ')).trim();
  }
  if (!String(args.repo || '').trim()) throw new Error('工作区 Git URL 不能为空；请填写 --repo 或使用邀请包');
  const team = {
    repo: args.repo || '',
    tailscale: { enabled: transport !== 'github-only' },
    transport: { profile: transport, relay: { enabled: transport.includes('relay'), url: relayUrl, host: relayHost } },
  };
  const validation = validateTransport(team, { strict: false });
  if (!validation.ok) throw new Error(`传输方案依赖不完整：${validation.errors.join('；')}`);
  return { transport, team };
}

async function askHidden(question) {
  closeAsk();
  if (process.platform === 'win32') {
    const script = [
      `$s = Read-Host -AsSecureString '${question.replace(/'/g, "''")}'`,
      '$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)',
      'try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }',
    ].join('; ');
    const result = spawnSync('powershell', ['-NoProfile', '-Command', script], {
      encoding: 'utf8',
      stdio: ['inherit', 'pipe', 'inherit'],
      windowsHide: true,
      timeout: 120000,
    });
    if (result.error || result.status !== 0) throw new Error('读取隐藏输入失败');
    return String(result.stdout || '').trim();
  }
  return ask(question);
}

export function resolveApiKey(args) {
  if (args.mode === 'solo') return null;
  if (args.skipApiKey) return null;
  if (args.apiKeyFile) {
    if (!existsSync(args.apiKeyFile)) throw new Error(`--api-key-file 不存在：${args.apiKeyFile}`);
    const key = readFileSync(args.apiKeyFile, 'utf8').trim();
    if (!key) throw new Error(`--api-key-file 为空：${args.apiKeyFile}`);
    return { key, source: 'file' };
  }
  if (args.inviteApiKey) return { key: String(args.inviteApiKey).trim(), source: 'invite' };
  if (args.nonInteractive) {
    throw new Error('team 模式需要 --api-key-file（模型 API key 文件）');
  }
  return { key: null, source: 'interactive' };
}

export async function collectApiKey(args) {
  const resolved = resolveApiKey(args);
  if (!resolved) return null;
  if (resolved.key) return resolved;
  const key = await askHidden('模型 API key（输入不回显，留空稍后在 dsh 中配置）: ');
  // The model key is optional for team onboarding: the panel can configure it
  // later, and a missing key is reported by doctor as WARN rather than FAIL.
  return key ? { key, source: 'interactive' } : { key: null, source: 'interactive' };
}

export function writeApiKey(args, key) {
  if (!key) return null;
  const mmcasHome = args.mmcasHome || defaultMmcasHome();
  return writeSecret(mmcasHome, args.role, 'providerKey', String(key).trim() + '\n');
}

export async function validateApiKeyOnline(key, baseUrl, timeoutMs = 10000) {
  if (!key || !baseUrl) return { ok: false, skipped: true };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${String(baseUrl).replace(/\/$/, '')}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, error: error.name === 'AbortError' ? 'timeout' : String(error.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

function readVersion(base) {
  try {
    const value = readFileSync(path.join(base, 'VERSION'), 'utf8').trim();
    if (value) return value;
  } catch {}
  return '2.0.0';
}

export function buildPlan(args, context = {}) {
  const mode = args.mode;
  const role = args.role;
  const invite = context.invite || null;
  const transport = mode === 'solo' ? null : args.transport;
  const repo = mode === 'solo' ? null : (args.repo || (invite && invite.meta && invite.meta.repo) || null);
  if (mode === 'team' && !String(repo || '').trim()) {
    throw new Error('team 安装计划缺少工作区 Git URL；请提供 --repo 或邀请包 meta.repo');
  }
  if (mode === 'team') {
    const checkedRepo = validateGitUrl(repo);
    if (!checkedRepo.ok) throw new Error(`工作区 Git URL 非法：${checkedRepo.error}`);
  }
  const tailscale = mode === 'team' && transport !== 'github-only';
  const relay = mode === 'team' && Boolean(transport && transport.startsWith('relay'));
  const secretsDir = mode === 'team' ? path.join(args.mmcasHome, 'secrets', role) : null;
  const steps = mode === 'solo'
    ? {
      tailscale: { enabled: false },
      ssh: { enabled: false },
      a2a: { enabled: false },
      relay: { enabled: false, url: '' },
      sync: { enabled: false },
    }
    : {
      tailscale: { enabled: tailscale, ...(args.tailscaleAuthKey ? { authKeyFile: args.tailscaleAuthKey } : {}) },
      ssh: { enabled: tailscale },
      a2a: { enabled: tailscale },
      relay: { enabled: relay, url: relay ? (args.relayUrl || '') : '' },
      sync: { enabled: true },
    };
  return {
    schemaVersion: 1,
    mmcasVersion: readVersion(args.base),
    role,
    mode,
    transport,
    repo,
    mmcasHome: args.mmcasHome,
    dshHome: args.dshHome,
    secretsDir,
    a2aPort: Number(args.a2aPort || process.env.MMCAS_A2A_PORT || 19400),
    needsAdmin: tailscale,
    trial: mode === 'solo' ? { workspace: args.trialWorkspace } : null,
    steps,
    createdAt: new Date().toISOString(),
  };
}

export function writePlanAtomic(file, plan) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(temp, JSON.stringify(plan, null, 2) + '\n');
  renameSync(temp, file);
  return file;
}

export function readPlan(base) {
  const file = path.join(base, 'config', 'install-plan.json');
  if (!existsSync(file)) throw new Error(`缺少安装计划：${file}；请先运行 MMCAS-Install.bat`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function readInvite(args) {
  if (!args.invite) return null;
  const info = readKeyBundle(args.invite);
  if (!info.ok) throw new Error(`邀请包不可读：${info.error}`);
  const code = args.inviteCode || (args.inviteCodeFile && existsSync(args.inviteCodeFile)
    ? readFileSync(args.inviteCodeFile, 'utf8').trim()
    : '');
  if (!code) throw new Error('邀请包需要 --invite-code 或 --invite-code-file');
  const signer = args.inviteSigner
    ? (existsSync(args.inviteSigner) ? readFileSync(args.inviteSigner, 'utf8') : '')
    : '';
  if (args.inviteSigner && !signer) throw new Error(`--invite-signer 文件不存在：${args.inviteSigner}`);
  const requireSigned = args.requireSignedInvite !== false;
  if (requireSigned && !signer) {
    throw new Error('邀请包必须校验部署者签名：请提供 --invite-signer <公钥.pem>；如确需旧包，显式加 --allow-unsigned-invite');
  }
  const opened = openKeyBundle(info.bundle, code, Date.now(), {
    trustedSigner: signer,
    requireSigned,
  });
  if (!opened.ok) throw new Error(`${opened.error}；请向部署者重新生成邀请包`);
  if (args.role && opened.role !== args.role) {
    throw new Error(`邀请包角色 ${opened.role} 与 --role ${args.role} 不一致`);
  }
  return opened;
}

export function writeInviteSecrets(opened, secretsDir, options = {}) {
  mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  let payload = opened.payload || {};
  if (options.overwrite === false) {
    payload = Object.fromEntries(Object.entries(payload).filter(([key]) => {
      const target = KEY_BUNDLE_FILES[key];
      return !target || !existsSync(path.join(secretsDir, target));
    }));
  }
  const files = writeKeyBundleFiles(secretsDir, payload);
  applyWindowsAcl(secretsDir, { recursive: true });
  return files;
}

function writeSecretIfChanged(mmcasHome, role, name, value) {
  const current = readSecret(mmcasHome, role, name);
  if (current !== null && current.replace(/\r\n/g, '\n') === String(value).replace(/\r\n/g, '\n')) return false;
  writeSecret(mmcasHome, role, name, value);
  return true;
}

function writeTailscaleAuthKey(args, plan, mmcasHome, role) {
  const file = args.tailscaleAuthKey || plan?.steps?.tailscale?.authKeyFile || '';
  if (!file || !existsSync(file)) return false;
  const value = readFileSync(file, 'utf8').trim();
  if (!value) return false;
  writeSecretIfChanged(mmcasHome, role, 'authKey', value + '\n');
  return true;
}

export function sshKeygenExecutable(base = '') {
  const candidates = [
    path.join(base || '', 'pkg', 'git', 'usr', 'bin', 'ssh-keygen.exe'),
    path.join(base || '', 'pkg', 'git', 'usr', 'bin', 'ssh-keygen'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return 'ssh-keygen';
}

export function generateDeployKey(secretsDir, role = 'device', options = {}) {
  mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  const key = path.join(secretsDir, 'id_ed25519');
  if (existsSync(key)) {
    let publicKey = '';
    try { publicKey = readFileSync(`${key}.pub`, 'utf8').trim(); } catch {}
    return { key, publicKey, created: false };
  }
  const sshKeygen = options.sshKeygen || sshKeygenExecutable(options.base);
  const result = spawnSync(sshKeygen, ['-t', 'ed25519', '-f', key, '-N', '', '-C', `mmcas-${role}`], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`ssh-keygen 生成失败：${result.error?.message || result.stderr || `exit ${result.status}`}`);
  }
  applyWindowsAcl(secretsDir, { recursive: true });
  return { key, publicKey: readFileSync(`${key}.pub`, 'utf8').trim(), created: true };
}

/**
 * Materialize inbound SSH trust data under <MMCAS_HOME>\secrets:
 *   master.pub           deployer/master controller key
 *   remote-pubkeys.json  role -> public key map consumed by enable-ssh.ps1
 * The invitation bundle carries the public keys; the member's own remote-key.pub
 * is derived locally when older bundles only contain the private key.
 */
export function writeInboundSshKeys(opened, mmcasHome, role, options = {}) {
  const base = options.base || '';
  const secretsRoot = path.join(mmcasHome, 'secrets');
  const secretsDir = options.secretsDir || path.join(secretsRoot, role);
  const result = { masterPub: '', remotePubkeys: '', remotePubKey: '' };
  const payload = opened?.payload || {};
  const hasInvite = Boolean(opened && opened.role);
  // Only a signature-verified bundle (or a manually supplied key with no
  // bundle at all) may inject inbound SSH trust. --allow-unsigned-invite is
  // an explicit escape hatch for *installing* from an old bundle; its public
  // keys are still untrusted and must never reach master.pub/remote-pubkeys.
  const trustAllowed = opened?.verified === true || !hasInvite;
  if (hasInvite && !trustAllowed) {
    console.warn('[mmcas] 警告: 邀请包未通过签名校验，已跳过入站 SSH 公钥导入（不会修改 master.pub/remote-pubkeys.json）');
  }

  const map = {};
  try {
    const existing = JSON.parse(readFileSync(path.join(secretsRoot, 'remote-pubkeys.json'), 'utf8'));
    for (const [key, value] of Object.entries(existing || {})) {
      if (typeof value === 'string' && isValidOpenSshPublicKey(value)) map[key] = value.trim();
    }
  } catch {}
  if (trustAllowed && payload.remotePubkeys && typeof payload.remotePubkeys === 'object' && !Array.isArray(payload.remotePubkeys)) {
    for (const [key, value] of Object.entries(payload.remotePubkeys)) {
      if (typeof value === 'string' && isValidOpenSshPublicKey(value)) map[key] = value.trim();
    }
  }

  const remoteKey = path.join(secretsDir, 'remote-key');
  let remotePub = '';
  try { remotePub = readFileSync(`${remoteKey}.pub`, 'utf8').trim(); } catch {}
  if (remotePub && !isValidOpenSshPublicKey(remotePub)) remotePub = '';
  if (!remotePub && existsSync(remoteKey)) {
    const sshKeygen = sshKeygenExecutable(base);
    const derived = spawnSync(sshKeygen, ['-y', '-f', remoteKey], {
      encoding: 'utf8', windowsHide: true, timeout: 15000,
    });
    if (derived.status === 0) remotePub = String(derived.stdout || '').trim();
    else console.warn('[mmcas] 警告: 无法从 remote-key 推导公钥，入站 SSH 公钥可能不完整');
  }
  if (trustAllowed && remotePub && isValidOpenSshPublicKey(remotePub)) {
    map[role] = remotePub;
    const pubFile = `${remoteKey}.pub`;
    if (!existsSync(pubFile)) writeFileSync(pubFile, remotePub + '\n', { mode: 0o600 });
    result.remotePubKey = pubFile;
  }

  mkdirSync(secretsRoot, { recursive: true, mode: 0o700 });
  if (Object.keys(map).length) {
    const mapFile = path.join(secretsRoot, 'remote-pubkeys.json');
    writeFileSync(mapFile, JSON.stringify(map, null, 2) + '\n', { mode: 0o600 });
    result.remotePubkeys = mapFile;
  }
  const masterPub = trustAllowed && typeof payload.masterPub === 'string' ? payload.masterPub.trim() : '';
  if (masterPub && isValidOpenSshPublicKey(masterPub)) {
    const masterFile = path.join(secretsRoot, 'master.pub');
    writeFileSync(masterFile, masterPub + '\n', { mode: 0o600 });
    result.masterPub = masterFile;
  } else if (masterPub) {
    console.warn('[mmcas] 警告: 邀请包 masterPub 不是单个合法 OpenSSH 公钥，已忽略');
  }
  applyWindowsAcl(secretsRoot, { recursive: true });
  return result;
}

/** Reject options/multiple lines in public-key fields; allow one ssh-* key + comment. */
export function isValidOpenSshPublicKey(value) {
  const text = String(value || '').trim();
  if (!text || /[\r\n]/.test(text)) return false;
  return /^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+[A-Za-z0-9+/=]{32,}(?:\s+[^\r\n]*)?$/.test(text);
}

export function copyTrialWorkspace(src, dest) {
  if (existsSync(dest)) return { created: false, dest };
  cpSync(src, dest, { recursive: true });
  return { created: true, dest };
}

export function writeTrialTeamJson(dir, role) {
  const file = path.join(dir, 'team.json');
  if (existsSync(file)) return file;
  const team = {
    version: 1,
    repo: '',
    tailscale: { enabled: false },
    captain: role,
    deputy: '',
    permissions: { mode: 'legacy' },
    experts: { host: role, mode: 'off' },
    transport: null,
  };
  writeFileSync(file, JSON.stringify(team, null, 2) + '\n');
  return file;
}

export function writeA2AToken(mmcasHome, role, workspace) {
  mkdirSync(mmcasHome, { recursive: true });
  const file = path.join(mmcasHome, 'a2a-token.txt');
  let token = '';
  try { token = readFileSync(file, 'utf8').trim(); } catch {}
  if (!token || token.length < 32) {
    token = randomBytes(32).toString('base64url');
    writeFileSync(file, token + '\n', { mode: 0o600 });
    applyWindowsAcl(mmcasHome);
  }
  const membersFile = path.join(workspace || '', 'members.json');
  if (workspace && existsSync(membersFile)) {
    try {
      const data = JSON.parse(readFileSync(membersFile, 'utf8'));
      if (data && Array.isArray(data.members)) {
        const target = data.members.find((member) => member && member.device === localDeviceId());
        if (target) {
          target.a2aTokenHash = createHash('sha256').update(token).digest('hex');
          writeFileSync(membersFile, JSON.stringify(data, null, 2) + '\n');
        }
      }
    } catch {}
  }
  return token;
}

function trialWorkspaceSource(base) {
  const packaged = path.join(base, 'pkg', 'core', 'demo', 'trial-workspace');
  if (existsSync(packaged)) return packaged;
  return path.resolve(HERE, '..', 'demo', 'trial-workspace');
}

function runPnpmInstall(profileDir, env) {
  const command = env.ComSpec || 'cmd.exe';
  const run = () => spawnSync(command, ['/d', '/s', '/c', 'pnpm install'], {
    cwd: profileDir,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 240000,
  });
  let result = run();
  if (result.error || result.status !== 0) result = run();
  if (result.error || result.status !== 0) {
    throw new Error(`pnpm install 失败（${profileDir}）：${result.error?.message || result.stderr || result.stdout || `exit ${result.status}`}`);
  }
}

function ensurePanelProfile(base, profileDir, panelPkg, env, onlyWeb = false) {
  ensureProfileScaffold(profileDir, { name: `dsh-profile-${path.basename(profileDir)}`, bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] });
  mergeProfileManifest(profileDir, {
    name: `dsh-profile-${path.basename(profileDir)}`,
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@mmcas/dsh-panel'],
    dependencies: { '@mmcas/dsh-panel': `link:${panelPkg.replace(/\\/g, '/')}` },
  });
  try { ensureProfileLink(profileDir, '@mmcas/dsh-panel', panelPkg); } catch {}
  runPnpmInstall(profileDir, env);
}

function writeLaunchers(base, mode, role) {
  const names = ['MMCAS-doctor.bat', mode === 'solo' ? 'MMCAS-Trial.bat' : 'MMCAS-Agent.bat'];
  for (const name of names) {
    cpSync(path.join(HERE, name), path.join(base, name));
  }
  // Keep the static launcher's first-run role configurable without rewriting it.
  if (mode === 'solo') {
    const trialFile = path.join(base, 'MMCAS-Trial.bat');
    const text = readFileSync(trialFile, 'utf8').replace('set "MMCAS_ROLE=modeler"', `set "MMCAS_ROLE=${role}"`);
    writeFileSync(trialFile, text);
  }
}

function gitExecutable(base) {
  const bundled = path.join(base, 'pkg', 'git', 'cmd', 'git.exe');
  return existsSync(bundled) ? bundled : 'git';
}

function workspaceSshConfigured(base, workspace, repo, keyPath, env) {
  if (!isSshRemote(repo) || !keyPath || !existsSync(keyPath)) return false;
  const command = buildSshCommand(repo, keyPath);
  const result = spawnSync(gitExecutable(base), ['-C', workspace, 'config', 'core.sshCommand', command], {
    encoding: 'utf8', windowsHide: true, timeout: 30000, env,
  });
  return result.status === 0;
}

function bundledNode(base) {
  const flat = path.join(base, 'pkg', 'node', 'node.exe');
  if (existsSync(flat)) return flat;
  try {
    const dirs = readdirSync(path.join(base, 'pkg', 'node'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('node-'));
    if (dirs.length) {
      const candidate = path.join(base, 'pkg', 'node', dirs[0].name, 'node.exe');
      if (existsSync(candidate)) return candidate;
    }
  } catch {}
  return 'node';
}

function installCliEntry(base, mmcasHome, env) {
  const binDir = path.join(mmcasHome, 'bin');
  mkdirSync(binDir, { recursive: true });
  const cliJs = path.join(base, 'pkg', 'core', 'mmcas.mjs');
  const nodeExe = bundledNode(base);
  writeFileSync(path.join(binDir, 'mmcas.bat'), `@echo off\r\n"${nodeExe}" "${cliJs}" %*\r\n`);
  if (process.platform !== 'win32' || env.MMCAS_NO_PATH === '1') return;
  const script = [
    `$binDir = '${binDir.replace(/'/g, "''")}'`,
    "$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')",
    "if (-not $userPath) { $userPath = '' }",
    "$parts = @($userPath -split ';' | Where-Object { $_ -ne '' })",
    '$exists = $false',
    'foreach ($part in $parts) { if ($part.TrimEnd(\'\\\') -ieq $binDir.TrimEnd(\'\\\')) { $exists = $true } }',
    'if (-not $exists) { [Environment]::SetEnvironmentVariable(\'Path\', ((@($parts) + $binDir) -join \';\'), \'User\') }',
  ].join('; ');
  spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

function createDesktopShortcut(base, mode, env) {
  if (env.MMCAS_NO_SHORTCUT === '1' || process.platform !== 'win32') return;
  const target = path.join(base, mode === 'solo' ? 'MMCAS-Trial.bat' : 'MMCAS-Agent.bat');
  const name = mode === 'solo' ? 'MMCAS-Trial.lnk' : 'MMCAS-Agent.lnk';
  const script = [
    "$ws = New-Object -ComObject WScript.Shell",
    `$s = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\${name}')`,
    `$s.TargetPath = '${target.replace(/'/g, "''")}'`,
    `$s.WorkingDirectory = '${base.replace(/'/g, "''")}'`,
    '$s.Save()',
  ].join('; ');
  spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

export async function applyPlan(plan, args, options = {}) {
  const env = options.env || process.env;
  const base = path.resolve(args.base || plan.base || process.cwd());
  const mmcasHome = path.resolve(args.mmcasHome);
  const dshHome = path.resolve(args.dshHome);
  const role = plan.role;
  const panelPkg = path.join(base, 'pkg', 'plugins', 'dsh-panel-mmcas');
  const coreDir = path.join(base, 'pkg', 'core');
  const created = { trial: null, workspace: false, secrets: false, deployPublicKey: null };

  if (plan.mode === 'solo') {
    const trialDir = path.resolve(plan.trial?.workspace || path.join(mmcasHome, 'trial', 'workspace'));
    const copy = copyTrialWorkspace(trialWorkspaceSource(base), trialDir);
    created.trial = copy;
    writeTrialTeamJson(trialDir, role);

    const profileDir = path.join(dshHome, 'profiles', 'web');
    ensureProfileScaffold(profileDir, { name: 'dsh-profile-web', bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] });
    mergeProfileManifest(profileDir, {
      name: 'dsh-profile-web',
      bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@mmcas/dsh-panel'],
      dependencies: { '@mmcas/dsh-panel': `link:${panelPkg.replace(/\\/g, '/')}` },
      patchReload: 'startup',
    });
    try { ensureProfileLink(profileDir, '@mmcas/dsh-panel', panelPkg); } catch {}
    let patch = readText(path.join(profileDir, 'cordis.patch.yml'), '# MMCAS profile patch\n[]\n');
    const values = {
      workspaceDir: trialDir.replace(/\\/g, '/'),
      role,
      coreDir: coreDir.replace(/\\/g, '/'),
      autoSync: false,
      a2a: false,
    };
    if (getEntry(patch, 'mmcas-panel')) patch = setEntryConfigScalars(patch, 'mmcas-panel', values);
    else {
      patch = upsertEntry(patch, 'mmcas-panel', [
        '- id: mmcas-panel',
        '  config:',
        `    workspaceDir: ${yamlScalar(values.workspaceDir)}`,
        `    role: ${yamlScalar(role)}`,
        `    coreDir: ${yamlScalar(values.coreDir)}`,
        '    autoSync: false',
        '    a2a: false',
      ].join('\n'));
    }
    writeText(path.join(profileDir, 'cordis.patch.yml'), patch);
    runPnpmInstall(profileDir, env);
  } else {
    if (!String(plan.repo || '').trim()) {
      throw new Error('安装计划缺少工作区 Git URL；请重新运行 MMCAS-Install.bat 并填写工作区仓库（relay-only 填 relay bare 仓地址）');
    }
    const secretsDir = path.resolve(plan.secretsDir || path.join(mmcasHome, 'secrets', role));
    mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
    applyWindowsAcl(secretsDir, { recursive: true });
    created.secrets = true;

    if (options.invite) {
      writeInviteSecrets(options.invite, secretsDir, { overwrite: false });
    } else if (args.generateDeployKey && !existsSync(path.join(secretsDir, 'id_ed25519'))) {
      const generated = generateDeployKey(secretsDir, role, { base });
      created.deployPublicKey = generated.publicKey;
    }
    // Always materialize inbound SSH trust files, including when only a
    // pre-existing remote-key is present (resume/idempotent apply).
    created.inboundSsh = writeInboundSshKeys(options.invite || { payload: {} }, mmcasHome, role, {
      base, secretsDir, allowUnsigned: args.allowUnsignedInvite === true,
    });
    // The manual --tailscale-authkey path must land in the runtime secret
    // store, because setup-apply.ps1 reads secrets/<role>/authkey.txt during
    // the elevated stage (when the original CLI arguments are gone).
    writeTailscaleAuthKey(args, plan, mmcasHome, role);

    let apiKey = args.apiKey || '';
    if (!apiKey && args.apiKeyFile && existsSync(args.apiKeyFile)) apiKey = readFileSync(args.apiKeyFile, 'utf8').trim();
    if (!apiKey && options.invite?.payload?.apiKey) apiKey = String(options.invite.payload.apiKey).trim();
    for (const name of ['provider.key', 'apikey.txt']) {
      if (apiKey) break;
      try { apiKey = readFileSync(path.join(secretsDir, name), 'utf8').trim(); } catch {}
    }
    if (apiKey) {
      writeSecretIfChanged(mmcasHome, role, 'providerKey', apiKey + (apiKey.endsWith('\n') ? '' : '\n'));
      if (args.online) {
        let baseUrl = '';
        for (const candidate of [path.join(base, 'config', 'providers.yaml'), path.join(base, 'config', 'providers.example.yaml')]) {
          try {
            const match = /base_url:\s*(\S+)/.exec(readFileSync(candidate, 'utf8'));
            if (match) { baseUrl = match[1]; break; }
          } catch {}
        }
        const online = await validateApiKeyOnline(apiKey, baseUrl);
        if (!online.ok && !online.skipped) {
          console.warn(`[mmcas] 警告: API key 在线校验失败（${online.error || online.status}），继续安装`);
        }
      }
    }

    if (plan.repo) {
      const repoFile = path.join(base, 'config', 'workspace-repo.txt');
      const value = String(plan.repo).trim() + '\n';
      let current = '';
      try { current = readFileSync(repoFile, 'utf8'); } catch {}
      if (current !== value) writeFileSync(repoFile, value);
    }

    const workspace = path.join(base, 'workspace');
    const deployKey = path.join(secretsDir, 'id_ed25519');
    const checkedRepo = plan.repo ? validateGitUrl(plan.repo) : { ok: true, url: '' };
    if (!checkedRepo.ok) throw new Error(`工作区 Git URL 非法：${checkedRepo.error}`);
    const sshCommand = isSshRemote(plan.repo) && existsSync(deployKey) ? buildSshCommand(plan.repo, deployKey) : '';
    const gitEnv = sshCommand ? { ...env, GIT_SSH_COMMAND: sshCommand } : env;
    const git = gitExecutable(base);
    if (plan.repo && !existsSync(path.join(workspace, '.git'))) {
      const workspaceExisted = existsSync(workspace);
      let existingEntries = [];
      if (workspaceExisted) {
        try { existingEntries = readdirSync(workspace); } catch {}
        if (existingEntries.length) {
          throw new Error(`工作区目录 ${workspace} 已存在但不是 git 克隆；请先移走或删除该目录，再重新运行安装`);
        }
      }
      const clone = spawnSync(git, ['clone', '--', plan.repo, workspace], { encoding: 'utf8', windowsHide: true, timeout: 300000, env: gitEnv });
      if (clone.error || clone.status !== 0) {
        if (!workspaceExisted) {
          try { rmSync(workspace, { recursive: true, force: true }); } catch {}
        }
        throw new Error(`工作区克隆失败：${clone.error?.message || clone.stderr || clone.stdout || `exit ${clone.status}`}`);
      }
      created.workspace = true;
    } else if (existsSync(path.join(workspace, '.git'))) {
      spawnSync(git, ['-C', workspace, 'fetch', '--all'], { encoding: 'utf8', windowsHide: true, timeout: 120000, env: gitEnv });
    }
    if (existsSync(path.join(workspace, '.git'))) {
      if (workspaceSshConfigured(base, workspace, plan.repo, deployKey, env)) {
        console.log('[mmcas] workspace core.sshCommand 已指向 runtime deploy key');
      } else if (isSshRemote(plan.repo) && !existsSync(deployKey)) {
        console.warn('[mmcas] 警告: SSH 工作区缺少 deploy key，clone/fetch 将依赖系统 SSH 配置');
      }
    }

    const teamFile = path.join(workspace, 'team.json');
    if (!existsSync(teamFile)) {
      const transport = normalizeTransport({
        profile: plan.transport || 'github-only',
        relay: { enabled: plan.steps?.relay?.enabled === true, url: plan.steps?.relay?.url || '' },
      });
      const team = {
        version: 1,
        repo: plan.repo || '',
        tailscale: { enabled: plan.steps?.tailscale?.enabled === true },
        captain: role,
        deputy: '',
        permissions: { mode: 'equal' },
        experts: { host: role, mode: 'off' },
        transport,
      };
      mkdirSync(workspace, { recursive: true });
      writeFileSync(teamFile, JSON.stringify(team, null, 2) + '\n');
    }

    const writeConfig = spawnSync(process.execPath, [
      path.join(coreDir, 'write-config.mjs'),
      '--role', role,
      '--base', base,
      '--dsh-home', dshHome,
      '--secrets-dir', secretsDir,
      '--transport', plan.transport || 'github-only',
      '--a2a-enabled', plan.steps?.a2a?.enabled === true ? 'true' : 'false',
      ...(plan.repo ? ['--repo', plan.repo] : []),
    ], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 300000,
      env: { ...env, MMCAS_HOME: mmcasHome, MMCAS_A2A_PORT: String(plan.a2aPort || 19400), MMCAS_MULTI_PRESET: '1' },
    });
    if (writeConfig.error || writeConfig.status !== 0) {
      throw new Error(`write-config 失败：${writeConfig.error?.message || writeConfig.stderr || writeConfig.stdout || `exit ${writeConfig.status}`}`);
    }

    for (const profile of ['web', 'desktop']) {
      const profileDir = path.join(dshHome, 'profiles', profile);
      if (!existsSync(path.join(profileDir, 'package.json'))) continue;
      ensurePanelProfile(base, profileDir, panelPkg, env);
    }

    if (apiKey) {
      const provider = spawnSync(process.execPath, [
        path.join(coreDir, 'switch-provider.mjs'), 'switch', 'deepseek',
        '--config', path.join(base, 'config', 'providers.yaml'),
        '--dsh-home', dshHome,
        '--profiles', 'web,desktop',
        '--credentials', path.join(dshHome, '.credentials.yaml'),
        '--role', role,
        '--api-key-file', path.join(secretsDir, 'provider.key'),
      ], { encoding: 'utf8', windowsHide: true, timeout: 30000, env });
      if (provider.error || provider.status !== 0) {
        throw new Error(`switch-provider 失败：${provider.error?.message || provider.stderr || provider.stdout || `exit ${provider.status}`}`);
      }
    }

    if (plan.steps?.a2a?.enabled) writeA2AToken(mmcasHome, role, workspace);
  }

  writeLaunchers(base, plan.mode, role);
  installCliEntry(base, mmcasHome, env);
  createDesktopShortcut(base, plan.mode, env);

  const checked = await runChecks({
    root: base,
    dshHome,
    mmcasHome,
    mode: plan.mode,
    role,
    env,
    probe: false,
  });
  if (checked.counts.fail > 0) {
    const failures = checked.results.filter((item) => item.level === 'fail').map((item) => `${item.id}: ${item.message}`).join('; ');
    throw new Error(`doctor 未通过：${failures}`);
  }

  plan.appliedAt = new Date().toISOString();
  writePlanAtomic(path.join(base, 'config', 'install-plan.json'), plan);
  return { ok: true, appliedAt: plan.appliedAt, doctor: { counts: checked.counts }, created };
}

export async function preflight(args, options = {}) {
  const env = options.env || process.env;
  const result = await runChecks({
    root: args.base,
    dshHome: args.dshHome,
    mmcasHome: args.mmcasHome,
    dshOnly: true,
    platform: options.platform || process.platform,
    env,
  });
  return {
    ok: result.counts.fail === 0,
    needsUserAction: result.counts.fail > 0,
    counts: result.counts,
    results: result.results,
  };
}

function usage() {
  return [
    '用法: node wizard.mjs --base <install-root> --role modeler|coder|writer --mode team|solo [options]',
    '',
    '选项:',
    '  --transport github-only|tailscale-hybrid|relay-hybrid|relay-only',
    '  --repo <url>  --invite <file>  --invite-code <code>  --invite-code-file <file>',
    '  --invite-signer <公钥.pem>  部署者签名公钥（默认要求已签名邀请包）',
    '  --allow-unsigned-invite     显式允许旧版未签名邀请包（不推荐）',
    '  --api-key-file <file>  --skip-api-key  --tailscale-authkey <file>  --generate-deploy-key',
    '  --trial-workspace <dir>  --non-interactive  --plan-only  --apply  --json  --yes',
    '  双击运行时会交互询问 team/solo、邀请包/邀请码或工作区 Git URL、角色、传输方案与 API key。',
  ].join('\n');
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[mmcas] ${error.message}`);
    console.error(usage());
    process.exit(2);
  }
  if (args.help) {
    console.log(usage());
    process.exit(0);
  }
  if (!args.apply && !args.nonInteractive && !args.modeExplicit) {
    const chosen = (await ask('安装模式 team（协作）或 solo（面板试用）[team]: ')).trim().toLowerCase();
    if (chosen === 'solo') args.mode = 'solo';
    else if (chosen === 'team') args.mode = 'team';
    else if (chosen) {
      console.error('[mmcas] 安装模式只能是 team 或 solo');
      process.exit(2);
    }
  }
  // Double-click onboarding must be able to use the documented invite flow.
  // Ask before role/transport so the bundle can supply role/repo/transport/API key.
  if (args.mode === 'team' && !args.apply && !args.nonInteractive && !args.invite && !args.repo) {
    const wantsInvite = (await ask('是否使用邀请包? [Y/n]: ')).trim().toLowerCase();
    if (!['n', 'no', '否'].includes(wantsInvite)) {
      const file = (await ask('邀请包路径（留空改为手动填写工作区 Git URL）: ')).trim();
      if (file) args.invite = path.resolve(file);
    }
  }
  if (args.invite && args.mode === 'team' && !args.inviteCode && !args.inviteCodeFile && !args.nonInteractive) {
    args.inviteCode = (await askHidden('邀请码（输入不回显）: ')).trim();
  }
  if (args.invite && args.mode === 'team' && args.requireSignedInvite !== false && !args.inviteSigner && !args.nonInteractive) {
    const signerFile = (await ask('部署者签名公钥（PEM 路径，留空则拒绝未签名邀请包）: ')).trim();
    if (signerFile) args.inviteSigner = path.resolve(signerFile);
  }
  // Read the invite before transport/API-key validation: the bundle is the
  // default onboarding path and carries role/repo/transport/API key metadata.
  let invite = null;
  if (args.invite && args.mode === 'team') {
    try { invite = readInvite(args); } catch (error) {
      console.error(`[mmcas] ${error.message}`);
      process.exit(2);
    }
    if (!args.role) args.role = invite.role;
    if (!args.transport) args.transport = invite.meta?.transportProfile || null;
    if (!args.repo) args.repo = invite.meta?.repo || null;
    if (!args.apiKeyFile && invite.payload?.apiKey) args.inviteApiKey = String(invite.payload.apiKey).trim();
  }

  let existingPlan = null;
  if (args.apply) {
    try { existingPlan = readPlan(args.base); } catch (error) {
      console.error(`[mmcas] ${error.message}`);
      process.exit(2);
    }
    if (!args.role) args.role = existingPlan.role;
    args.mode = existingPlan.mode;
    args.transport = existingPlan.transport;
    if (!args.repo) args.repo = existingPlan.repo;
    // setup.bat elevates with only --elevated/--apply; keep custom install homes
    // from the plan instead of silently falling back to %LOCALAPPDATA%.
    if (existingPlan.mmcasHome && !args.mmcasHomeExplicit) args.mmcasHome = path.resolve(existingPlan.mmcasHome);
    if (existingPlan.dshHome && !args.dshHomeExplicit) args.dshHome = path.resolve(existingPlan.dshHome);
    if (existingPlan.trial && existingPlan.trial.workspace) args.trialWorkspace = existingPlan.trial.workspace;
  }
  if (!args.role && !args.nonInteractive) {
    console.log(`本机角色：${ROLES.join(' / ')}`);
    args.role = await ask('选择本机角色: ');
  }
  let transportInfo;
  try {
    validateBasic(args);
    transportInfo = args.apply
      ? { transport: args.transport, team: null }
      : await resolveTransport(args);
  } catch (error) {
    console.error(`[mmcas] ${error.message}`);
    process.exit(2);
  }
  args.transport = transportInfo.transport;
  args.transportTeam = transportInfo.team;

  let apiKeyInfo = null;
  if (!args.apply) {
    try {
      apiKeyInfo = await collectApiKey(args);
    } catch (error) {
      console.error(`[mmcas] ${error.message}`);
      process.exit(2);
    }
    args.apiKey = apiKeyInfo ? apiKeyInfo.key : null;
  }

  const checked = await preflight(args);
  // A normal run applies the plan, so --json must emit exactly one document.
  const deferJson = args.json;
  if (args.json && !deferJson) {
    process.stdout.write(JSON.stringify({
      ok: checked.ok,
      stage: 'preflight',
      transport: args.transport,
      hasApiKey: Boolean(args.apiKey),
      counts: checked.counts,
      results: checked.results,
    }, null, 2) + '\n');
  } else if (!args.json) {
    printResults(checked.results);
  }
  if (!checked.ok) {
    if (args.json) {
      process.stdout.write(JSON.stringify({ ok: false, stage: 'preflight', counts: checked.counts, results: checked.results }, null, 2) + '\n');
    } else {
      console.error('\n预检未通过：请按上面的 fix 处理后重试。');
    }
    process.exit(1);
  }
  const planFile = path.join(args.base, 'config', 'install-plan.json');

  if (args.apply) {
    try {
      const result = await applyPlan(existingPlan, args, { invite });
      if (args.json) {
        process.stdout.write(JSON.stringify({
          ok: true, stage: 'apply', appliedAt: result.appliedAt,
          doctor: result.doctor,
          ...(result.created?.deployPublicKey ? { deployPublicKey: result.created.deployPublicKey } : {}),
        }, null, 2) + '\n');
      } else {
        console.log(`\n安装完成：${result.appliedAt}`);
        if (result.created?.deployPublicKey) console.log(`deploy public key:\n${result.created.deployPublicKey}`);
      }
      process.exit(0);
    } catch (error) {
      console.error(`[mmcas] ${error.message}`);
      process.exit(1);
    }
  }

  const plan = buildPlan(args, { invite });
  if (args.planOnly) {
    writePlanAtomic(planFile, plan);
    // setup.bat may elevate after plan-only; persist user-level credentials now
    // so the elevated --apply pass never needs the invite code on its command line.
    if (plan.mode === 'team') {
      if (invite) writeInviteSecrets(invite, plan.secretsDir, { overwrite: false });
      writeInboundSshKeys(invite || { payload: {} }, args.mmcasHome, plan.role, {
        base: args.base, secretsDir: plan.secretsDir, allowUnsigned: args.allowUnsignedInvite === true,
      });
      writeTailscaleAuthKey(args, plan, args.mmcasHome, plan.role);
      if (args.apiKey) writeSecretIfChanged(args.mmcasHome, plan.role, 'providerKey', String(args.apiKey).trim() + '\n');
    }
    if (args.json) {
      process.stdout.write(JSON.stringify({ ok: true, stage: 'plan', planPath: planFile, plan }, null, 2) + '\n');
    } else {
      console.log(`\n安装计划已写入：${planFile}`);
    }
    process.exit(0);
  }

  writePlanAtomic(planFile, plan);
  try {
    const result = await applyPlan(plan, args, { invite });
    if (args.json) {
      process.stdout.write(JSON.stringify({
        ok: true, stage: 'apply', appliedAt: result.appliedAt,
        doctor: result.doctor,
        ...(result.created?.deployPublicKey ? { deployPublicKey: result.created.deployPublicKey } : {}),
      }, null, 2) + '\n');
    } else {
      console.log(`\n安装完成：${result.appliedAt}`);
      if (result.created?.deployPublicKey) console.log(`deploy public key:\n${result.created.deployPublicKey}`);
    }
    process.exit(0);
  } catch (error) {
    console.error(`[mmcas] ${error.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
