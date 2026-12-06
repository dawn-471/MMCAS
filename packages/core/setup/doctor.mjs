#!/usr/bin/env node
/**
 * MMCAS doctor: verify the official DeepSeek Harness install and the MMCAS
 * plugin wiring without installing, upgrading, or launching anything.
 *
 * Usage:
 *   node pkg/core/setup/doctor.mjs [--json] [--quiet] [--dsh-only] [package-root]
 *
 * Exit codes: 0 = all required checks pass (warnings allowed), 1 = a required
 * check failed. --dsh-only checks only the official DSH installation/version and
 * is used by setup.bat before it configures MMCAS.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(HERE, '..', '..', '..')
const argv = process.argv.slice(2)
const flags = new Set(argv.filter((value) => value.startsWith('--')))
const positional = argv.filter((value) => !value.startsWith('--'))
const ROOT = path.resolve(positional[0] || DEFAULT_ROOT)
const QUIET = flags.has('--quiet')
const JSON_OUT = flags.has('--json')
const DSH_ONLY = flags.has('--dsh-only')
const results = []

function add(level, id, message) {
  results.push({ level, id, message })
  if (!QUIET) {
    const tag = level === 'ok' ? 'OK  ' : level === 'warn' ? 'WARN' : 'FAIL'
    process.stdout.write(`[${tag}] ${id}: ${message}\n`)
  }
}
function ok(id, message) { add('ok', id, message) }
function warn(id, message) { add('warn', id, message) }
function fail(id, message) { add('fail', id, message) }
function summarize() {
  const counts = { ok: 0, warn: 0, fail: 0 }
  for (const item of results) counts[item.level]++
  if (JSON_OUT) {
    process.stdout.write(JSON.stringify({ root: ROOT, counts, results }, null, 2) + '\n')
  } else if (!QUIET) {
    process.stdout.write(`\nSummary: ${counts.ok} ok, ${counts.warn} warn, ${counts.fail} failed\n`)
  }
  return counts.fail > 0 ? 1 : 0
}

/** Accept 0.2.1-rc.3 through 0.2.x; reject 0.1.x, 0.2.0, and 0.3+. */
function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(String(value || '').trim())
  if (!match) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] || '' }
}
function versionSupported(value) {
  const version = parseVersion(value)
  if (!version || version.major !== 0 || version.minor !== 2) return false
  if (version.patch > 1) return true
  if (version.patch < 1) return false
  if (!version.prerelease) return true
  const rc = /^rc\.(\d+)/.exec(version.prerelease)
  return Boolean(rc && Number(rc[1]) >= 3)
}
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}
function run(program, args, options = {}) {
  return spawnSync(program, args, { encoding: 'utf8', windowsHide: true, timeout: 15000, ...options })
}
function dshCliVersion() {
  const result = process.platform === 'win32'
    ? run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'dsh --version'])
    : run('dsh', ['--version'])
  const text = `${result.stdout || ''}\n${result.stderr || ''}`.trim()
  if (result.error || result.status !== 0) return { found: false, detail: result.error?.message || text || `exit ${result.status}` }
  const version = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(text)
  return version ? { found: true, version: version[1], path: text.split(/\r?\n/).find((line) => /dsh/i.test(line)) || '' } : { found: false, detail: text }
}
function desktopCandidates() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  return [
    path.join(local, 'Programs', 'DeepSeek Harness'),
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'DeepSeek Harness') : '',
    process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'DeepSeek Harness') : '',
  ].filter(Boolean)
}
function desktopVersion() {
  for (const dir of desktopCandidates()) {
    const exe = path.join(dir, 'DeepSeek Harness.exe')
    if (!existsSync(exe)) continue
    const runtime = readJson(path.join(dir, 'resources', 'runtime', 'primary-runtime', 'runtime.json'))
    return { found: true, dir, version: runtime?.desktopVersion || '' }
  }
  return { found: false }
}
function probePort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', (error) => resolve({ free: false, error: error.code || error.message }))
    server.once('listening', () => server.close(() => resolve({ free: true })))
    server.listen(port, host)
  })
}
function packageDir() {
  const packed = path.join(ROOT, 'pkg', 'plugins', 'dsh-panel-mmcas')
  if (existsSync(packed)) return packed
  const source = path.join(ROOT, 'packages', 'dsh-panel-mmcas')
  return existsSync(source) ? source : ''
}
function mmcasHome() {
  return process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas')
}
function dshHome() {
  if (process.env.MMCAS_DSH_HOME) return process.env.MMCAS_DSH_HOME
  const owned = path.join(mmcasHome(), 'dsh-home')
  if (existsSync(owned)) return owned
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  return path.join(os.homedir(), '.dsh')
}

const cli = dshCliVersion()
const desktop = desktopVersion()

// ---- official DSH installation ----
if (cli.found) {
  if (versionSupported(cli.version)) ok('dsh-cli', `official CLI ${cli.version}${cli.path ? ` (${cli.path})` : ''}`)
  else fail('dsh-cli-version', `dsh CLI ${cli.version} is outside the supported range >=0.2.1-rc.3 <0.3.0`)
} else {
  warn('dsh-cli', `official dsh CLI not found on PATH (${cli.detail || 'not installed'})`)
}
if (desktop.found) {
  if (desktop.version && versionSupported(desktop.version)) ok('dsh-desktop', `official desktop ${desktop.version} (${desktop.dir})`)
  else if (!desktop.version) warn('dsh-desktop-version', `desktop found at ${desktop.dir}, but runtime.json has no desktopVersion`)
  else fail('dsh-desktop-version', `desktop ${desktop.version} is outside the supported range >=0.2.1-rc.3 <0.3.0`)
} else {
  warn('dsh-desktop', 'official DeepSeek Harness desktop not found')
}
if (!cli.found && !desktop.found) {
  fail('dsh-install', 'install official DeepSeek Harness first: https://github.com/deepseek-ai/deepseek-harness/releases or https://download.deepseek.com/dsh-desk/')
}
if (DSH_ONLY) process.exit(summarize())

// ---- local prerequisites ----
const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor >= 22) ok('node', `Node.js ${process.versions.node}`)
else fail('node', `Node.js ${process.versions.node}; DSH/MMCAS need >=22`)
const toolChecks = [
  ['pnpm', process.platform === 'win32' ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'pnpm --version']] : ['pnpm', ['--version']]],
  ['git', ['git', ['--version']]],
  ['tailscale', [process.platform === 'win32' ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale', ['version']]],
]
for (const [id, [command, args]] of toolChecks) {
  const result = run(command, args)
  if (result.error || result.status !== 0) warn(id, `${id} not available (${result.error?.message || `exit ${result.status}`})`)
  else ok(id, String(result.stdout || '').trim().split(/\r?\n/)[0] || 'available')
}

// ---- plugin package and profiles ----
const pluginDir = packageDir()
if (pluginDir) {
  const manifest = readJson(path.join(pluginDir, 'package.json')) || {}
  const dshRange = manifest.engines?.dsh
  if (typeof dshRange === 'string' && dshRange) ok('plugin-engines', `plugin declares engines.dsh ${dshRange}`)
  else warn('plugin-engines', 'plugin package.json has no engines.dsh; DSH cannot gate incompatible installs')
  ok('plugin-package', pluginDir)
} else fail('plugin-package', 'pkg/plugins/dsh-panel-mmcas or packages/dsh-panel-mmcas not found')
const home = dshHome()
if (existsSync(home)) ok('dsh-home', home)
else warn('dsh-home', `${home} does not exist yet; run setup first`)
const profilesDir = path.join(home, 'profiles')
let profileNames = []
try { profileNames = readdirSync(profilesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) } catch {}
let configuredProfiles = 0
for (const profile of profileNames.sort()) {
  const dir = path.join(profilesDir, profile)
  const manifest = readJson(path.join(dir, 'package.json'))
  if (!manifest) continue
  const deps = manifest.dependencies || {}
  const bundles = manifest.dsh?.profile?.bundles || []
  const declared = Boolean(deps['@mmcas/dsh-panel'] || bundles.includes('@mmcas/dsh-panel'))
  if (!declared) {
    if (profile === 'web' || profile === 'desktop') warn(`profile-${profile}`, `${profile} exists but does not declare MMCAS`)
    continue
  }
  configuredProfiles++
  ok(`profile-${profile}`, 'MMCAS plugin declared')
  const linked = path.join(dir, 'node_modules', '@mmcas', 'dsh-panel')
  if (existsSync(linked)) ok(`profile-${profile}-link`, linked)
  else warn(`profile-${profile}-link`, `plugin link missing at ${linked}; run pnpm install in the profile`)
  const patchFile = path.join(dir, 'cordis.patch.yml')
  let patch = ''
  try { patch = readFileSync(patchFile, 'utf8') } catch {}
  if (/^\s*-?\s*id:\s*mmcas-panel\b/m.test(patch)) ok(`profile-${profile}-patch`, 'mmcas-panel entry present')
  else fail(`profile-${profile}-patch`, `mmcas-panel entry missing from ${patchFile}`)
  if (/^\s{4}port:\s*\d+/m.test(patch)) warn(`profile-${profile}-port`, 'stale mmcas-panel.port exists; it is ignored now and can be removed')
  if (!/^\s{4}workspaceDir:\s*\S+/m.test(patch)) warn(`profile-${profile}-workspace`, 'mmcas-panel.workspaceDir is empty')
}
if (configuredProfiles === 0) fail('profiles', 'no DSH profile declares @mmcas/dsh-panel; run setup or write-config')
for (const expected of ['web', 'desktop']) {
  if (!profileNames.includes(expected)) warn(`profile-${expected}`, `${expected} profile not initialized at ${path.join(profilesDir, expected)}`)
}

// ---- A2A and credentials ----
const a2aPort = Number(process.env.MMCAS_A2A_PORT || 19400)
const portState = await probePort(a2aPort)
if (portState.free) ok('a2a-port', `127.0.0.1:${a2aPort} is free`)
else warn('a2a-port', `127.0.0.1:${a2aPort} is busy (${portState.error}); this is normal while MMCAS is running, otherwise choose MMCAS_A2A_PORT`)
const tokenFiles = [path.join(mmcasHome(), 'a2a-tokens.json'), path.join(mmcasHome(), 'a2a-token.txt')]
if (tokenFiles.some((file) => existsSync(file))) ok('a2a-token', 'A2A token material present')
else warn('a2a-token', 'no A2A token configured; A2A stays off, notices fallback still works')
const workspace = path.join(ROOT, 'workspace')
if (existsSync(path.join(workspace, '.git'))) ok('workspace', workspace)
else warn('workspace', `${workspace} is not a git clone`)
if (existsSync(path.join(home, '.credentials.yaml')) || process.env.DEEPSEEK_API_KEY) ok('credentials', 'DeepSeek credentials present')
else warn('credentials', 'no DeepSeek API key/credentials found; the UI will ask for one')

process.exit(summarize())
