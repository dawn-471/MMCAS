/**
 * Runtime secret store (v2.0).
 *
 * Credentials never live inside the install directory. They are written under
 * <MMCAS_HOME>\secrets\<role>\ and protected with a restrictive Windows ACL
 * (current user + SYSTEM only). Writes are atomic so an interrupted setup does
 * not leave a half-written key behind.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const ROLE_RE = /^[a-z][a-z0-9_-]{0,31}$/i;
const NAME_RE = /^[^\\/:*?"<>|]+$/;

/** Logical secret names -> on-disk names used by legacy tooling. */
export const SECRET_FILE_NAMES = {
  deployKey: 'id_ed25519',
  deployPublic: 'id_ed25519.pub',
  authKey: 'authkey.txt',
  apiKey: 'apikey.txt',
  remoteKey: 'remote-key',
  remotePublic: 'remote-key.pub',
  remotePubkeys: 'remote-pubkeys.json',
  masterPublic: 'master.pub',
  providerKey: 'provider.key',
  a2aToken: 'a2a-token.txt',
};

function fileNameFor(name) {
  return SECRET_FILE_NAMES[name] || name;
}

export function defaultMmcasHome() {
  if (process.env.MMCAS_HOME) return path.resolve(process.env.MMCAS_HOME);
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(local, 'mmcas');
  }
  return path.join(os.homedir(), '.mmcas');
}

export function secretsRoot(mmcasHome = defaultMmcasHome()) {
  return path.join(path.resolve(mmcasHome), 'secrets');
}

export function roleSecretsDir(mmcasHome, role) {
  if (!ROLE_RE.test(String(role || ''))) throw new Error(`非法 role: ${role}`);
  return path.join(secretsRoot(mmcasHome), role);
}

function assertName(name) {
  const text = String(name || '');
  if (!text || text === '.' || text === '..' || !NAME_RE.test(text)) {
    throw new Error(`非法密钥文件名: ${name}`);
  }
}

function run(command, args) {
  return spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

/**
 * Remove inherited ACEs and grant full control to the current user + SYSTEM.
 * Non-Windows platforms are a no-op (callers still get mode 0600 files).
 * Failure is reported, never thrown: setup continues and logs a warning.
 */
export function applyWindowsAcl(dir, options = {}) {
  if (process.platform !== 'win32') return { ok: true, skipped: true, output: '' };
  const target = path.resolve(dir);
  if (!existsSync(target)) return { ok: false, skipped: false, error: `目录不存在: ${target}`, output: '' };
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  let who = run(path.join(systemRoot, 'System32', 'whoami.exe'), []);
  if (who.error || who.status !== 0) who = run('whoami', []);
  const user = String(who.stdout || '').trim() || process.env.USERNAME || os.userInfo().username;
  if (!user) return { ok: false, skipped: false, error: '无法识别当前用户', output: '' };
  const recursive = options.recursive === true;
  // /reset first: /grant:r only replaces the grants for the listed principals,
  // so an explicit Everyone/Users ACE otherwise survives both tightening and
  // the doctor's check. Reset children too, but only add inheritable grants to
  // the directory: passing (OI)(CI) with /T would leave regular files with an
  // empty DACL on Win32-OpenSSH/Windows.
  //
  // /reset can return non-zero when a child file is locked (second apply on an
  // existing secrets dir). It only clears old ACEs; it must never block the
  // grant below, or the directory would stay on the reset (empty/inherited)
  // ACL while callers believe it was tightened.
  const reset = run('icacls', [target, '/reset', ...(recursive ? ['/T', '/C'] : [])]);
  const resetOutput = `${reset.stdout || ''}${reset.stderr || ''}`.trim();
  const resetOk = !reset.error && reset.status === 0;
  // Grant on every directory, without /T: /grant with (OI)(CI) plus /T applies
  // the inheritable flags to regular files too and leaves them with an empty
  // DACL. Children inherit from their nearest directory, so granting each
  // directory explicitly tightens the whole tree while files keep inherited ACL.
  const dirs = [target];
  if (recursive) {
    const walk = (dir) => {
      let entries = [];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const child = path.join(dir, entry.name);
        dirs.push(child);
        walk(child);
      }
    };
    walk(target);
  }
  const failedDirs = [];
  const outputs = [];
  for (const dir of dirs) {
    const result = run('icacls', [
      dir,
      '/inheritance:r',
      '/grant:r', `${user}:(OI)(CI)F`,
      '/grant:r', '*S-1-5-18:(OI)(CI)F',
    ]);
    outputs.push(`${result.stdout || ''}${result.stderr || ''}`.trim());
    if (result.error || result.status !== 0) failedDirs.push(`${dir}: ${result.error?.message || `exit ${result.status}`}`);
  }
  const output = `${resetOutput}${outputs.join('\n')}`.trim();
  if (failedDirs.length) {
    return { ok: false, skipped: false, user, error: failedDirs.join('; '), output, resetOk };
  }
  return { ok: true, skipped: false, user, output, resetOk };
}

export function ensureRoleSecretsDir(mmcasHome, role) {
  const dir = roleSecretsDir(mmcasHome, role);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const acl = applyWindowsAcl(dir, { recursive: true });
  if (!acl.ok) console.warn(`[mmcas] 警告: 密钥目录 ACL 收紧失败（${dir}）: ${acl.error || ''}`);
  return dir;
}

export function writeSecret(mmcasHome, role, name, value) {
  assertName(name);
  const dir = ensureRoleSecretsDir(mmcasHome, role);
  const file = path.join(dir, fileNameFor(name));
  const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(temp, String(value ?? ''), { mode: 0o600 });
    try { chmodSync(temp, 0o600); } catch {}
    renameSync(temp, file);
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch {}
    throw error;
  }
  try { chmodSync(file, 0o600); } catch {}
  return file;
}

export function readSecret(mmcasHome, role, name) {
  assertName(name);
  const file = path.join(roleSecretsDir(mmcasHome, role), fileNameFor(name));
  try {
    if (!existsSync(file) || !statSync(file).isFile()) return null;
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function hasSecret(mmcasHome, role, name) {
  return readSecret(mmcasHome, role, name) !== null;
}

export function redact(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (!text) return '';
  if (text.length <= 6) return '***';
  const visible = 3;
  const tail = 2;
  return text.slice(0, visible) + '*'.repeat(Math.max(3, text.length - visible - tail)) + text.slice(-tail);
}
