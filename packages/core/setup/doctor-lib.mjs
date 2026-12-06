/**
 * Reusable MMCAS doctor checks (v2.0).
 *
 * doctor.mjs is a thin CLI around runChecks(); setup/wizard.mjs calls the same
 * library so preflight, apply, and manual diagnosis stay consistent.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_ROOT = path.resolve(HERE, '..', '..', '..');
export const MIN_NODE_VERSION = '22.0.0';

export function defaultInstallRoot() {
  return DEFAULT_ROOT;
}

/** Accept 0.2.1-rc.3 through 0.2.x; reject 0.1.x, 0.2.0, and 0.3+. */
export function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(value || '').trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] || '' };
}

export function versionSupported(value) {
  const version = parseVersion(value);
  if (!version || version.major !== 0 || version.minor !== 2) return false;
  if (version.patch > 1) return true;
  if (version.patch < 1) return false;
  if (!version.prerelease) return true;
  const rc = /^rc\.(\d+)/.exec(version.prerelease);
  return Boolean(rc && Number(rc[1]) >= 3);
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
    else fail('dsh-cli-version', `dsh CLI ${cli.version} is outside the supported range >=0.2.1-rc.3 <0.3.0`, '安装 0.2.1-rc.3 至 0.2.x 的官方 DSH CLI');
  } else {
    warn('dsh-cli', `official dsh CLI not found on PATH (${cli.detail || 'not installed'})`, '从 https://github.com/deepseek-ai/deepseek-harness/releases 安装 DSH CLI');
  }
  if (desktop.found) {
    if (desktop.version && versionSupported(desktop.version)) ok('dsh-desktop', `official desktop ${desktop.version} (${desktop.dir})`);
    else if (!desktop.version) warn('dsh-desktop-version', `desktop found at ${desktop.dir}, but runtime.json has no desktopVersion`);
    else fail('dsh-desktop-version', `desktop ${desktop.version} is outside the supported range >=0.2.1-rc.3 <0.3.0`, '升级或降级到受支持的 DSH 桌面端');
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
  if (compareVersions(nodeVersion, MIN_NODE_VERSION) >= 0) ok('node', `Node.js ${nodeVersion}`);
  else fail('node', `Node.js ${nodeVersion}; DSH/MMCAS need >=${MIN_NODE_VERSION}`, '使用 MMCAS 自带 Node 24（setup.bat 自动解压）');

  const toolChecks = [
    ['pnpm', platform === 'win32' ? [env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'pnpm --version']] : ['pnpm', ['--version']]],
    ['git', ['git', ['--version']]],
    ['tailscale', [platform === 'win32' ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale', ['version']]],
  ];
  for (const [id, [command, args]] of toolChecks) {
    if (mode === 'solo' && id === 'tailscale') continue;
    const result = run(command, args, { env });
    if (result.error || result.status !== 0) warn(id, `${id} not available (${result.error?.message || `exit ${result.status}`})`);
    else ok(id, String(result.stdout || '').trim().split(/\r?\n/)[0] || 'available');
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

  // ---- A2A, workspace, credentials ----
  if (mode !== 'solo') {
    const a2aPort = Number(env.MMCAS_A2A_PORT || 19400);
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

export function countLevels(results) {
  const counts = { ok: 0, warn: 0, fail: 0 };
  for (const item of results) {
    if (item.level in counts) counts[item.level]++;
  }
  return counts;
}
