/**
 * Reusable MMCAS doctor checks (v2.0).
 *
 * doctor.mjs is a thin CLI around runChecks(); setup/wizard.mjs calls the same
 * library so preflight, apply, and manual diagnosis stay consistent.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findEntryRange, repairBrokenLinks } from '../profile-patch.mjs';
import { validateTransport } from '../team/transport.mjs';
import { validateGitUrl } from '../team/git-url.mjs';
import { applyWindowsAcl } from '../secrets/store.mjs';
import { isGitHubRemote } from './ssh-command.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_ROOT = path.resolve(HERE, '..', '..', '..');
export const MIN_NODE_VERSION = '24.9.0';

export function defaultInstallRoot() {
  return DEFAULT_ROOT;
}

/** The DSH range doctor accepts, as written in fail messages. */
export const SUPPORTED_DSH_RANGE = '>=0.2.1-rc.3 <0.4.0';

/** Split a version string into comparable parts; null when it is not semver. */
export function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(value || '').trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] || '' };
}

/**
 * Accept the DSH releases MMCAS supports: 0.2.1-rc.3 through 0.3.x, where
 * 0.3.0-rc.2 is the first 0.3 prerelease. Reject 0.1.x, 0.2.0, earlier 0.3
 * prereleases, and 0.4+.
 */
export function versionSupported(value) {
  const version = parseVersion(value);
  if (!version || version.major !== 0) return false;
  if (version.minor === 2) {
    if (version.patch > 1) return true;
    if (version.patch < 1) return false;
    if (!version.prerelease) return true;
    const rc2 = /^rc\.(\d+)/.exec(version.prerelease);
    return Boolean(rc2 && Number(rc2[1]) >= 3);
  }
  if (version.minor === 3) {
    if (version.patch > 0 || !version.prerelease) return true;
    const rc3 = /^rc\.(\d+)/.exec(version.prerelease);
    return Boolean(rc3 && Number(rc3[1]) >= 2);
  }
  return false;
}

export function compareVersions(a, b) {
  const left = String(a).split('.').map((part) => Number.parseInt(part, 10) || 0);
  const right = String(b).split('.').map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const l = left[i] || 0;
    const r = right[i] || 0;
    if (l !== r) return l > r ? 1 : -1;
  }
  return 0;
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function run(program, args, options = {}) {
  return spawnSync(program, args, { encoding: 'utf8', windowsHide: true, timeout: 15000, ...options });
}

function dshCliVersion(platform, env) {
  const result = platform === 'win32'
    ? run(env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'dsh --version'], { env })
    : run('dsh', ['--version'], { env });
  const text = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  if (result.error || result.status !== 0) return { found: false, detail: result.error?.message || text || `exit ${result.status}` };
  const version = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(text);
  return version ? { found: true, version: version[1], path: text.split(/\r?\n/).find((line) => /dsh/i.test(line)) || '' } : { found: false, detail: text };
}

const ACL_ALLOWED_SIDS = new Set(['S-1-5-18', 'S-1-5-32-544']);
function inspectAcl(dir, env) {
  if (process.platform !== 'win32') return { ok: false, skipped: true, error: 'not Windows' };
  // Parse `icacls <dir>` instead of Get-Acl: GitHub runners can have a
  // PSModulePath that makes Windows PowerShell 5.1 fail to autoload
  // Microsoft.PowerShell.Security ("module could not be loaded"), which broke
  // doctor on CI while passing locally.
  // Use System32\whoami.exe: in an MSYS/Git-Bash PATH a bare `whoami` resolves
  // to coreutils and returns only the bare user name, which never matches
  // icacls' "DOMAIN\\user" principal names.
  const systemRoot = env.SystemRoot || process.env.SystemRoot || 'C:\\Windows';
  let who = run(path.join(systemRoot, 'System32', 'whoami.exe'), [], { env });
  if (who.error || who.status !== 0) who = run('whoami', [], { env });
  const user = String(who.stdout || '').trim();
  const result = run('icacls', [dir], { env });
  if (result.error || result.status !== 0) {
    return { ok: false, skipped: false, error: result.error?.message || String(result.stderr || result.stdout || `exit ${result.status}`).trim() };
  }
  const entries = [];
  let inherited = 0;
  // icacls prints the directory on the same line as the first ACE
  // ("C:\path NT AUTHORITY\SYSTEM:(OI)(CI)(F)") and subsequent ACEs indented.
  // Match "principal:(flags)" anywhere; the colon before "(" excludes paths.
  const text = String(result.stdout || '');
  const aceRe = /(?:^|\s)((?:[A-Za-z0-9 ._$-]+\\)+[A-Za-z0-9 ._$-]+):((?:\([^()]*\))+)/g;
  let match;
  while ((match = aceRe.exec(text)) !== null) {
    if (/\(I\)/i.test(match[2])) { inherited++; continue; }
    entries.push(match[1].trim());
  }
  return { ok: true, user, ids: entries, entries, inherited };
}

function desktopCandidates(env) {
  const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return [
    path.join(local, 'Programs', 'DeepSeek Harness'),
    env.ProgramFiles ? path.join(env.ProgramFiles, 'DeepSeek Harness') : '',
    env['ProgramFiles(x86)'] ? path.join(env['ProgramFiles(x86)'], 'DeepSeek Harness') : '',
  ].filter(Boolean);
}

function desktopVersion(env) {
  for (const dir of desktopCandidates(env)) {
    const exe = path.join(dir, 'DeepSeek Harness.exe');
    if (!existsSync(exe)) continue;
    const runtime = readJson(path.join(dir, 'resources', 'runtime', 'primary-runtime', 'runtime.json'));
    return { found: true, dir, version: runtime?.desktopVersion || '' };
  }
  return { found: false };
}

function probePort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error) => resolve({ free: false, error: error.code || error.message }));
    server.once('listening', () => server.close(() => resolve({ free: true })));
    server.listen(port, host);
  });
}

function tailscaleBinary(env) {
  if (env.MMCAS_TAILSCALE_BIN) return env.MMCAS_TAILSCALE_BIN;
  const standard = 'C:\\Program Files\\Tailscale\\tailscale.exe';
  return existsSync(standard) ? standard : 'tailscale';
}

function tailscaleOnline(env) {
  const result = run(tailscaleBinary(env), ['ip', '-4'], { env, timeout: 6000 });
  const text = String(result.stdout || '').trim();
  return {
    ok: !result.error && result.status === 0 && /^(?:\d{1,3}\.){3}\d{1,3}$/m.test(text),
    detail: result.error?.message || text || result.stderr || `exit ${result.status}`,
  };
}

function sshdRunning(platform, env) {
  if (platform !== 'win32') return { ok: false, detail: 'not checked on this platform' };
  const result = run('powershell.exe', [
    '-NoProfile', '-Command',
    "$s = Get-Service sshd -ErrorAction SilentlyContinue; if ($s) { $s.Status } else { 'MISSING' }",
  ], { env, timeout: 8000 });
  const text = String(result.stdout || '').trim();
  return { ok: !result.error && result.status === 0 && /^running$/i.test(text), detail: text || result.stderr || 'MISSING' };
}

function relayProbe(url, env) {
  if (!url) return { ok: false, detail: 'relay URL 未配置' };
  // team.json is writable by every workspace member; validate before handing
  // the value to git (git would parse a leading "-" as an option).
  const checked = validateGitUrl(url);
  if (!checked.ok) return { ok: false, detail: checked.error };
  const result = run('git', ['ls-remote', '--', url], { env, timeout: 15000 });
  return {
    ok: !result.error && result.status === 0,
    detail: result.error?.message || result.stderr || result.stdout || `exit ${result.status}`,
  };
}

function packageDir(root) {
  const packed = path.join(root, 'pkg', 'plugins', 'dsh-panel-mmcas');
  if (existsSync(packed)) return packed;
  const source = path.join(root, 'packages', 'dsh-panel-mmcas');
  return existsSync(source) ? source : '';
}

function resolveMmcasHome(options, env) {
  if (options.mmcasHome) return path.resolve(options.mmcasHome);
  if (env.MMCAS_HOME) return path.resolve(env.MMCAS_HOME);
  const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(local, 'mmcas');
}

function resolveDshHome(options, env, mmcasHome) {
  if (options.dshHome) return path.resolve(options.dshHome);
  if (env.MMCAS_DSH_HOME) return path.resolve(env.MMCAS_DSH_HOME);
  const owned = path.join(mmcasHome, 'dsh-home');
  if (existsSync(owned)) return owned;
  if (env.DSH_HOME) return path.resolve(env.DSH_HOME);
  return path.join(os.homedir(), '.dsh');
}

function readPlanMode(root) {
  const plan = readJson(path.join(root, 'config', 'install-plan.json'));
  return plan && (plan.mode === 'team' || plan.mode === 'solo') ? plan.mode : '';
}

/**
 * @param {object} options
 * @param {string} [options.root] install root
 * @param {string} [options.dshHome]
 * @param {string} [options.mmcasHome]
 * @param {string} [options.platform]
 * @param {object} [options.env]
 * @param {boolean} [options.dshOnly]
 * @param {'team'|'solo'} [options.mode]
 * @param {boolean} [options.probe] set false to skip the port probe
 * @param {boolean} [options.online]
 */
export async function runChecks(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const root = path.resolve(options.root || DEFAULT_ROOT);
  const mmcasHome = resolveMmcasHome(options, env);
  const dshHome = resolveDshHome(options, env, mmcasHome);
  const mode = options.mode === 'solo' || options.mode === 'team' ? options.mode : (readPlanMode(root) || 'team');
  const plan = readJson(path.join(root, 'config', 'install-plan.json')) || {};
  const role = options.role || plan.role || '';
  const results = [];
  const add = (level, id, message, fix = null) => results.push({ id, level, message, ...(fix ? { fix } : {}) });
  const ok = (id, message) => add('ok', id, message);
  const warn = (id, message, fix = null) => add('warn', id, message, fix);
  const fail = (id, message, fix = null) => add('fail', id, message, fix);

  const cli = dshCliVersion(platform, env);
  const desktop = desktopVersion(env);

  // ---- official DSH installation ----
  if (cli.found) {
    if (versionSupported(cli.version)) ok('dsh-cli', `official CLI ${cli.version}${cli.path ? ` (${cli.path})` : ''}`);
    else fail('dsh-cli-version', `dsh CLI ${cli.version} is outside the supported range ${SUPPORTED_DSH_RANGE}`, '安装 0.2.1-rc.3 至 0.3.x 的官方 DSH CLI');
  } else {
    warn('dsh-cli', `official dsh CLI not found on PATH (${cli.detail || 'not installed'})`, '从 https://github.com/deepseek-ai/deepseek-harness/releases 安装 DSH CLI');
  }
  if (desktop.found) {
    if (desktop.version && versionSupported(desktop.version)) ok('dsh-desktop', `official desktop ${desktop.version} (${desktop.dir})`);
    else if (!desktop.version) warn('dsh-desktop-version', `desktop found at ${desktop.dir}, but runtime.json has no desktopVersion`);
    else fail('dsh-desktop-version', `desktop ${desktop.version} is outside the supported range ${SUPPORTED_DSH_RANGE}`, '升级或降级到受支持的 DSH 桌面端');
  } else {
    warn('dsh-desktop', 'official DeepSeek Harness desktop not found');
  }
  if (!cli.found && !desktop.found) {
    fail('dsh-install', 'install official DeepSeek Harness first: https://github.com/deepseek-ai/deepseek-harness/releases or https://download.deepseek.com/dsh-desk/', '安装官方 DeepSeek Harness 后重新运行 MMCAS-Install.bat');
  }

  if (options.dshOnly) {
    const counts = countLevels(results);
    return { root, dshHome, mmcasHome, mode, counts, results };
  }

  // ---- local prerequisites ----
  const nodeVersion = process.versions.node;
  if (compareVersions(nodeVersion, MIN_NODE_VERSION) >= 0) ok('node-version', `Node.js ${nodeVersion} (>= ${MIN_NODE_VERSION})`);
  else fail('node-version', `Node.js ${nodeVersion} is below ${MIN_NODE_VERSION}; DSH CLI requires >=24.9.0`, '使用 MMCAS 自带 Node 24（setup.bat 自动解压）');

  const legacySecrets = path.join(root, 'pkg', 'secrets');
  if (existsSync(legacySecrets)) {
    fail('install-layout', `legacy pkg/secrets exists in the install directory: ${legacySecrets}`, '删除旧角色包并改用 MMCAS-<version>-universal.zip 重新安装');
  } else {
    ok('install-layout', 'no pkg/secrets in install directory');
  }

  const toolChecks = [
    ['pnpm', platform === 'win32' ? [env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'pnpm --version']] : ['pnpm', ['--version']]],
    ['git', ['git', ['--version']]],
    ['tailscale', [platform === 'win32' ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale', ['version']]],
  ];
  for (const [id, [command, args]] of toolChecks) {
    if (mode === 'solo' && id === 'tailscale') continue;
    const result = run(command, args, { env });
    if (result.error || result.status !== 0) {
      const message = `${id} not available (${result.error?.message || `exit ${result.status}`})`;
      const fix = id === 'pnpm'
        ? '运行 MMCAS-Install.bat（会通过 corepack/npm 准备 pnpm）或手动安装 pnpm'
        : id === 'git' ? '运行 MMCAS-Install.bat（会解压随包 PortableGit）或安装 Git' : null;
      const required = id === 'pnpm' || (id === 'git' && mode !== 'solo');
      if (required) fail(id, message, fix);
      else warn(id, message, fix);
    } else {
      ok(id, String(result.stdout || '').trim().split(/\r?\n/)[0] || 'available');
    }
  }

  // ---- plugin package and profiles ----
  const pluginDir = packageDir(root);
  if (pluginDir) {
    const manifest = readJson(path.join(pluginDir, 'package.json')) || {};
    const dshRange = manifest.engines?.dsh;
    if (typeof dshRange === 'string' && dshRange) ok('plugin-engines', `plugin declares engines.dsh ${dshRange}`);
    else warn('plugin-engines', 'plugin package.json has no engines.dsh; DSH cannot gate incompatible installs');
    ok('plugin-package', pluginDir);
  } else {
    fail('plugin-package', 'pkg/plugins/dsh-panel-mmcas or packages/dsh-panel-mmcas not found', '重新解压 MMCAS universal 包');
  }

  if (existsSync(dshHome)) ok('dsh-home', dshHome);
  else warn('dsh-home', `${dshHome} does not exist yet; run setup first`, '运行 MMCAS-Install.bat 完成首次配置');
  const profilesDir = path.join(dshHome, 'profiles');
  let profileNames = [];
  try { profileNames = readdirSync(profilesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch {}
  let configuredProfiles = 0;
  for (const profile of profileNames.sort()) {
    const dir = path.join(profilesDir, profile);
    const manifest = readJson(path.join(dir, 'package.json'));
    if (!manifest) continue;
    const deps = manifest.dependencies || {};
    const bundles = manifest.dsh?.profile?.bundles || [];
    const declared = Boolean(deps['@mmcas/dsh-panel'] || bundles.includes('@mmcas/dsh-panel'));
    if (!declared) {
      if (profile === 'web' || profile === 'desktop') warn(`profile-${profile}`, `${profile} exists but does not declare MMCAS`, `运行 MMCAS-Install.bat 重新写入 ${profile} profile`);
      continue;
    }
    configuredProfiles++;
    ok(`profile-${profile}`, 'MMCAS plugin declared');
    const linked = path.join(dir, 'node_modules', '@mmcas', 'dsh-panel');
    if (existsSync(linked)) ok(`profile-${profile}-link`, linked);
    else warn(`profile-${profile}-link`, `plugin link missing at ${linked}; run pnpm install in the profile`, `cd "${dir}" && pnpm install`);
    const patchFile = path.join(dir, 'cordis.patch.yml');
    let patch = '';
    try { patch = readFileSync(patchFile, 'utf8'); } catch {}
    if (/^\s*-?\s*id:\s*mmcas-panel\b/m.test(patch)) ok(`profile-${profile}-patch`, 'mmcas-panel entry present');
    else fail(`profile-${profile}-patch`, `mmcas-panel entry missing from ${patchFile}`, '运行 MMCAS-Install.bat 重新执行向导');
    if (/^\s{4}port:\s*\d+/m.test(patch)) warn(`profile-${profile}-port`, 'stale mmcas-panel.port exists; it is ignored now and can be removed', '运行 mmcas doctor --fix 清理 port');
    if (!/^\s{4}workspaceDir:\s*\S+/m.test(patch)) warn(`profile-${profile}-workspace`, 'mmcas-panel.workspaceDir is empty', '运行 MMCAS-Install.bat 重新执行向导');
  }
  if (configuredProfiles === 0) fail('profiles', 'no DSH profile declares @mmcas/dsh-panel; run setup or write-config', '运行 MMCAS-Install.bat 重新执行向导');
  for (const expected of ['web', 'desktop']) {
    if (mode === 'solo' && expected === 'desktop') continue;
    if (!profileNames.includes(expected)) warn(`profile-${expected}`, `${expected} profile not initialized at ${path.join(profilesDir, expected)}`, '运行 MMCAS-Install.bat 重新执行向导');
  }

  // ---- v2.0 team-only checks ----
  if (mode !== 'solo') {
    const secretsBase = path.join(mmcasHome, 'secrets');
    let secretsDir = role ? path.join(secretsBase, role) : '';
    let secretsPresent = false;
    if (secretsDir) {
      try { secretsPresent = existsSync(secretsDir) && readdirSync(secretsDir).length > 0; } catch {}
    } else {
      try {
        const candidates = readdirSync(secretsBase, { withFileTypes: true }).filter((entry) => entry.isDirectory());
        for (const entry of candidates) {
          const dir = path.join(secretsBase, entry.name);
          if (readdirSync(dir).length > 0) { secretsDir = dir; secretsPresent = true; break; }
        }
      } catch {}
    }
    if (secretsPresent) ok('secrets-dir', secretsDir);
    else warn('secrets-dir', `runtime secrets directory is missing or empty: ${secretsDir || secretsBase}`, '运行 MMCAS-Install.bat 重新执行向导并导入邀请包/写入 API key');
    if (platform === 'win32' && secretsPresent) {
      const acl = inspectAcl(secretsDir, env);
      if (!acl.ok) {
        fail('secrets-acl', `secrets ACL could not be read: ${acl.error || 'unknown'}`, `icacls "${secretsDir}" /reset /T /C 后重新运行安装/repair`);
      } else {
        const principals = acl.entries || acl.ids || [];
        const isSystem = (name) => /\\(?:system|administrators)$/i.test(name) || /^(?:nt authority\\system|builtin\\administrators)$/i.test(name);
        const shortName = (value) => String(value || '').split('\\').pop().trim().toLowerCase();
        const isUser = (name) => shortName(acl.user) !== '' && shortName(name) === shortName(acl.user);
        const bad = principals.filter((name) => !isUser(name) && !isSystem(name));
        const hasSystem = principals.some(isSystem);
        const hasUser = principals.some(isUser);
        if (!bad.length && hasSystem && hasUser) {
          ok('secrets-acl', acl.inherited ? 'current user + SYSTEM (inherited allowed SIDs only)' : 'current user + SYSTEM only');
        } else {
          fail('secrets-acl', `secrets ACL has non-whitelisted entries: ${[...new Set(bad)].join(', ') || 'missing SYSTEM/user'}`, `icacls "${secretsDir}" /reset /T /C 后重新运行安装/repair`);
        }
      }
    }

    const workspaceGit = path.join(root, 'workspace', '.git');
    let remoteUrl = '';
    let workspaceConfig = '';
    try {
      workspaceConfig = readFileSync(path.join(workspaceGit, 'config'), 'utf8');
      const match = /\[remote "origin"\]([\s\S]*?)(?=\n\[|$)/.exec(workspaceConfig);
      const url = match ? /\burl\s*=\s*(\S+)/.exec(match[1]) : null;
      if (url) remoteUrl = url[1];
    } catch {}
    if (existsSync(workspaceGit) && remoteUrl) ok('workspace-remote', `origin ${remoteUrl}`);
    else fail('workspace-remote', `${path.join(root, 'workspace')} is not a git clone with remote.origin.url`, '运行 MMCAS-Install.bat 重新克隆工作区，或手动 git remote add origin <url>');

    if (remoteUrl && /^(?:git@|ssh:\/\/)/i.test(remoteUrl)) {
      const keyFile = path.join(secretsDir || path.join(mmcasHome, 'secrets', role || 'coder'), 'id_ed25519');
      const sshLine = /sshCommand\s*=\s*(.+)/.exec(workspaceConfig);
      const sshCommand = sshLine ? sshLine[1].trim() : '';
      const normalizedKey = keyFile.replace(/\\/g, '/');
      const uses443 = /(?:^|\s)-p\s+443(?:\s|$)/.test(sshCommand);
      const routesToSshGithub = /(?:^|\s)-o\s+HostName=ssh\.github\.com(?:\s|$)/i.test(sshCommand);
      if (!existsSync(keyFile)) {
        warn('workspace-ssh-command', `SSH workspace has no runtime deploy key at ${keyFile}`, '导入邀请包或运行 MMCAS-Install.bat --generate-deploy-key');
      } else if (!sshLine || !sshCommand.replace(/\\/g, '/').includes(normalizedKey)) {
        fail('workspace-ssh-command', 'workspace core.sshCommand does not point at the runtime deploy key', '运行 mmcas repair 或 MMCAS-Install.bat 重新写入 core.sshCommand');
      } else if (isGitHubRemote(remoteUrl) && uses443 && !routesToSshGithub) {
        fail('workspace-ssh-command', 'core.sshCommand sends github.com to HTTPS port 443; GitHub SSH-over-443 requires HostName=ssh.github.com', '运行 mmcas repair 或 MMCAS-Install.bat 重新写入 core.sshCommand（或去掉 -p 443 走 22）');
      } else {
        ok('workspace-ssh-command', `core.sshCommand points at the runtime deploy key${isGitHubRemote(remoteUrl) ? ' and routes GitHub SSH correctly' : ''}`);
      }
    }

    const teamCandidates = [path.join(root, 'workspace', 'team.json'), path.join(root, 'team.json')];
    const teamFile = teamCandidates.find((file) => existsSync(file)) || '';
    const team = teamFile ? readJson(teamFile) : null;
    let transportValidation = null;
    if (!team) {
      fail('transport', `team.json not found (${teamCandidates.join(' or ')})`, '运行 MMCAS-Install.bat 重新执行向导生成 team.json');
    } else {
      try {
        const validation = validateTransport(team, { strict: true });
        transportValidation = validation;
        if (validation.ok) {
          ok('transport', `profile ${validation.transport.profile}`);
        } else {
          const firstFix = (validation.issues || []).find((issue) => issue.fix)?.fix;
          fail('transport', `transport validation failed: ${validation.errors.join('; ')}`, firstFix || '运行 MMCAS-Install.bat 重新选择传输方案');
        }
      } catch (error) {
        fail('transport', `transport validation error: ${error.message || error}`, '运行 MMCAS-Install.bat 重新选择传输方案');
      }
    }

    // Manual doctor (probe !== false) must verify the services the selected
    // transport actually needs. Wizard apply keeps probe=false so a freshly
    // installed service can settle before the user runs MMCAS-doctor.bat.
    if (team && transportValidation && options.probe !== false) {
      const preset = transportValidation.preset;
      if (preset?.requires?.tailscale) {
        const status = tailscaleOnline(env);
        if (status.ok) ok('transport-tailscale', 'Tailscale online');
        else fail('transport-tailscale', `Transport ${transportValidation.transport.profile} requires Tailscale online: ${status.detail}`, '运行 tailscale up（或重新安装并导入有效 auth key）');
      }
      if (plan.steps?.ssh?.enabled === true) {
        const sshd = sshdRunning(platform, env);
        if (sshd.ok) ok('transport-sshd', 'sshd is running');
        else fail('transport-sshd', `SSH transport requires the sshd service: ${sshd.detail}`, '运行 MMCAS-Install.bat 的提权阶段，或手动启动 sshd');
      }
      if (preset?.requires?.relay) {
        const relayUrl = transportValidation.transport?.relay?.url || transportValidation.transport?.relay?.host || '';
        const probe = relayProbe(relayUrl, env);
        if (probe.ok) ok('transport-relay', `relay reachable (${relayUrl})`);
        else fail('transport-relay', `relay is not reachable: ${probe.detail}`, '检查 relay 宿主/Tailscale/SSH key 与 team.transport.relay');
      }
    }

    let providerValue = '';
    if (secretsDir) {
      try {
        const file = path.join(secretsDir, 'provider.key');
        if (existsSync(file)) providerValue = readFileSync(file, 'utf8').trim();
      } catch {}
    }
    if (!providerValue) {
      try {
        const creds = readFileSync(path.join(dshHome, '.credentials.yaml'), 'utf8');
        const match = /MMCAS_PROVIDER_KEY:\s*(\S+)/.exec(creds);
        if (match) providerValue = match[1].replace(/^['"]|['"]$/g, '');
      } catch {}
    }
    const placeholder = !providerValue || /^(?:\*+|sk-your-key-here|sk-未填写|<.*>)$/i.test(providerValue);
    if (!placeholder) ok('provider-key', 'runtime provider key present');
    else warn('provider-key', 'no provider.key or MMCAS_PROVIDER_KEY credentials found', '运行 MMCAS-Install.bat 填写模型 API key，或把 provider.key 放入 secrets/<role>/');
  }

  // ---- A2A, workspace, credentials ----
  if (mode !== 'solo') {
    const a2aPort = Number(env.MMCAS_A2A_PORT || plan.a2aPort || 19400);
    if (options.probe !== false) {
      const portState = await probePort(a2aPort);
      if (portState.free) ok('a2a-port', `127.0.0.1:${a2aPort} is free`);
      else warn('a2a-port', `127.0.0.1:${a2aPort} is busy (${portState.error}); this is normal while MMCAS is running, otherwise choose MMCAS_A2A_PORT`);
    }
    const tokenFiles = [path.join(mmcasHome, 'a2a-tokens.json'), path.join(mmcasHome, 'a2a-token.txt')];
    if (tokenFiles.some((file) => existsSync(file))) ok('a2a-token', 'A2A token material present');
    else warn('a2a-token', 'no A2A token configured; A2A stays off, notices fallback still works', '运行 MMCAS-Install.bat 重新执行向导');
  }

  const workspace = path.join(root, 'workspace');
  if (existsSync(path.join(workspace, '.git'))) ok('workspace', workspace);
  else warn('workspace', `${workspace} is not a git clone`, '运行 MMCAS-Install.bat 重新克隆工作区');

  if (mode !== 'solo') {
    if (existsSync(path.join(dshHome, '.credentials.yaml')) || env.DEEPSEEK_API_KEY) ok('credentials', 'DeepSeek credentials present');
    else warn('credentials', 'no DeepSeek API key/credentials found; the UI will ask for one', '运行 MMCAS-Install.bat 或在面板中填写 API key');
  }

  const counts = countLevels(results);
  return { root, dshHome, mmcasHome, mode, counts, results };
}

function fillMissing(target, defaults) {
  let changed = false;
  for (const [key, value] of Object.entries(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(target, key)) {
      target[key] = value;
      changed = true;
      continue;
    }
    if (value && typeof value === 'object' && !Array.isArray(value)
      && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
      if (fillMissing(target[key], value)) changed = true;
    }
  }
  return changed;
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + '\n');
    renameSync(temp, file);
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch {}
    throw error;
  }
}

/**
 * Safe, idempotent repairs for `doctor --fix`.
 *
 * Whitelist only: create missing runtime directories, remove broken profile
 * package links, drop a stale mmcas-panel port, copy providers.example.yaml
 * when providers.yaml is absent, and fill missing install-plan fields.
 * Never deletes workspace content, changes git remotes, overwrites user
 * configuration, or revokes credentials.
 */
export function applySafeFixes(options = {}) {
  const env = options.env || process.env;
  const root = path.resolve(options.root || DEFAULT_ROOT);
  const mmcasHome = resolveMmcasHome(options, env);
  const dshHome = resolveDshHome(options, env, mmcasHome);
  const planFile = path.join(root, 'config', 'install-plan.json');
  const plan = readJson(planFile) || {};
  const mode = options.mode === 'solo' || options.mode === 'team' ? options.mode : (plan.mode || readPlanMode(root) || 'team');
  const role = options.role || plan.role || '';
  const fixes = [];

  const ensureDir = (dir, action = 'create-dir') => {
    if (existsSync(dir)) return;
    mkdirSync(dir, { recursive: true });
    fixes.push({ action, target: dir });
  };

  ensureDir(path.join(mmcasHome, 'logs'));
  if (mode !== 'solo') {
    if (role) {
      const roleSecrets = path.join(mmcasHome, 'secrets', role);
      const existed = existsSync(roleSecrets);
      ensureDir(roleSecrets);
      if (process.platform === 'win32' && existsSync(roleSecrets)) {
        const acl = applyWindowsAcl(roleSecrets, { recursive: true });
        if (acl.ok && !existed) fixes.push({ action: 'tighten-secrets-acl', target: roleSecrets });
      }
    }
    ensureDir(path.join(mmcasHome, 'experts'));
  }

  const profilesDir = path.join(dshHome, 'profiles');
  let profiles = [];
  try { profiles = readdirSync(profilesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch {}
  for (const profile of profiles) {
    const profileDir = path.join(profilesDir, profile);
    let removed = [];
    try { removed = repairBrokenLinks(profileDir); } catch {}
    for (const file of removed) fixes.push({ action: 'remove-broken-link', target: file });

    const patchFile = path.join(profileDir, 'cordis.patch.yml');
    if (!existsSync(patchFile)) continue;
    const text = readFileSync(patchFile, 'utf8');
    const lines = text.split('\n');
    const range = findEntryRange(lines, 'mmcas-panel');
    let cleaned = text;
    if (range) {
      const block = lines.slice(range.start, range.end).filter((line) => !/^\s{4}port:\s*\d+\s*$/.test(line));
      cleaned = [...lines.slice(0, range.start), ...block, ...lines.slice(range.end)].join('\n');
    }
    if (cleaned !== text) {
      writeFileSync(patchFile, cleaned);
      fixes.push({ action: 'remove-stale-port', target: patchFile });
    }
  }

  if (mode !== 'solo') {
    const providers = path.join(root, 'config', 'providers.yaml');
    const example = path.join(root, 'config', 'providers.example.yaml');
    if (!existsSync(providers) && existsSync(example)) {
      copyFileSync(example, providers);
      fixes.push({ action: 'copy-providers-example', target: providers });
    }
  }

  if (existsSync(planFile)) {
    let version = '2.0.0';
    try { version = readFileSync(path.join(root, 'VERSION'), 'utf8').trim() || version; } catch {}
    const safeRole = role || 'coder';
    const defaults = {
      schemaVersion: 1,
      mmcasVersion: version,
      role: safeRole,
      mode,
      transport: mode === 'solo' ? null : 'github-only',
      repo: null,
      secretsDir: mode === 'solo' ? null : path.join(mmcasHome, 'secrets', safeRole),
      needsAdmin: false,
      trial: mode === 'solo' ? { workspace: path.join(mmcasHome, 'trial', 'workspace') } : null,
      steps: {
        tailscale: { enabled: false },
        ssh: { enabled: false },
        a2a: { enabled: mode !== 'solo' },
        relay: { enabled: false, url: '' },
        sync: { enabled: mode !== 'solo' },
      },
      createdAt: new Date().toISOString(),
    };
    const next = JSON.parse(JSON.stringify(plan));
    if (fillMissing(next, defaults)) {
      writeJsonAtomic(planFile, next);
      fixes.push({ action: 'fill-install-plan', target: planFile });
    }
  }

  return { ok: true, root, mmcasHome, dshHome, mode, role, fixes };
}

export function countLevels(results) {
  const counts = { ok: 0, warn: 0, fail: 0 };
  for (const item of results) {
    if (item.level in counts) counts[item.level]++;
  }
  return counts;
}
