#!/usr/bin/env node
/**
 * v1.8.1: encrypted one-time role key bundle.
 *
 * The bundle carries deploy key / Tailscale auth key / API key / remote key /
 * A2A token for one role. It is encrypted with a one-time code (scrypt +
 * AES-256-GCM); the code is never stored in the bundle.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes, randomUUID, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECRET_FILE_NAMES } from '../secrets/store.mjs';

export const KEY_BUNDLE_VERSION = 1;
export const KEY_BUNDLE_FILES = {
  deployKey: SECRET_FILE_NAMES.deployKey,
  authKey: SECRET_FILE_NAMES.authKey,
  apiKey: SECRET_FILE_NAMES.apiKey,
  remoteKey: SECRET_FILE_NAMES.remoteKey,
  a2aToken: SECRET_FILE_NAMES.a2aToken,
  masterPub: SECRET_FILE_NAMES.masterPublic,
  remotePubkeys: SECRET_FILE_NAMES.remotePubkeys,
};

const ROLES = ['modeler', 'coder', 'writer'];

function clean(value) {
  return String(value || '').trim();
}
function iso(ms) {
  return new Date(ms).toISOString();
}
function newCode() {
  return randomBytes(24).toString('base64url');
}
function newId() {
  return 'KB-' + randomUUID().slice(0, 8);
}
function deriveKey(code, salt) {
  return scryptSync(String(code), salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export function createKeyBundle({ role, payload = {}, code, ttlHours = 72, now = Date.now(), repo = '', tailscale = false, transportProfile = 'github-only' } = {}) {
  if (!ROLES.includes(role)) return { ok: false, error: `非法 role: ${role}` };
  const secret = code || newCode();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(secret, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload || {}), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const ttl = Math.min(24 * 7, Math.max(1, Number(ttlHours) || 72));
  const bundle = {
    version: KEY_BUNDLE_VERSION,
    id: newId(),
    role,
    createdAt: iso(now),
    expiresAt: iso(now + ttl * 3600 * 1000),
    kdf: { name: 'scrypt', salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: tag.toString('base64'), data: encrypted.toString('base64') },
    meta: { repo: clean(repo), tailscale: tailscale === true, transportProfile: clean(transportProfile) || 'github-only' },
  };
  return { ok: true, bundle, code: secret };
}

export function openKeyBundle(bundle, code, now = Date.now()) {
  if (!bundle || typeof bundle !== 'object') return { ok: false, error: 'bundle 不是对象' };
  if (bundle.version !== KEY_BUNDLE_VERSION) return { ok: false, error: `不支持的 bundle 版本: ${bundle.version}` };
  if (!ROLES.includes(bundle.role)) return { ok: false, error: `非法 role: ${bundle.role}` };
  if (!clean(code)) return { ok: false, error: '邀请码必填' };
  const expiresAt = Date.parse(bundle.expiresAt || '');
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return { ok: false, error: '邀请包已过期' };
  try {
    const salt = Buffer.from(bundle.kdf.salt, 'base64');
    const iv = Buffer.from(bundle.cipher.iv, 'base64');
    const tag = Buffer.from(bundle.cipher.tag, 'base64');
    const data = Buffer.from(bundle.cipher.data, 'base64');
    const key = deriveKey(code, salt);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(data), decipher.final()]);
    const payload = JSON.parse(plaintext.toString('utf8'));
    return { ok: true, role: bundle.role, payload, meta: bundle.meta || {}, id: bundle.id, expiresAt: bundle.expiresAt };
  } catch {
    return { ok: false, error: '邀请码错误或邀请包损坏' };
  }
}

export function readKeyBundle(file) {
  try {
    if (!existsSync(file)) return { ok: false, error: `文件不存在: ${file}` };
    return { ok: true, bundle: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    return { ok: false, error: String(error.message || error) };
  }
}

export function writeKeyBundle(file, bundle) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n');
  return file;
}

export function writeKeyBundleFiles(outDir, payload = {}) {
  mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const [key, name] of Object.entries(KEY_BUNDLE_FILES)) {
    const raw = payload[key];
    // Public-key maps are objects (role -> openssh pubkey); everything else is text.
    const value = raw && typeof raw === 'object'
      ? JSON.stringify(raw, null, 2)
      : clean(raw);
    if (!value || !String(value).trim()) continue;
    const text = String(value);
    const file = path.join(outDir, name);
    writeFileSync(file, text + (text.endsWith('\n') ? '' : '\n'));
    try { chmodSync(file, 0o600); } catch {}
    written.push(file);
  }
  return written;
}

function arg(args, name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
}
function has(args, name) {
  return args.includes(`--${name}`);
}
function readOptional(file) {
  try { return file && existsSync(file) ? readFileSync(file, 'utf8').trim() : ''; } catch { return ''; }
}
function readOptionalJson(file) {
  const text = readOptional(file);
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
function publicKeyFor(keyFile) {
  const direct = readOptional(`${keyFile}.pub`);
  if (direct) return direct;
  return '';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (cmd === 'create') {
    const role = arg(args, 'role');
    const remoteKeyFile = arg(args, 'remote-key');
    const remotePubkeys = {
      ...(readOptionalJson(arg(args, 'remote-pubkeys')) || {}),
    };
    // A deployer normally already has <remote-key>.pub next to the private key;
    // carry it so members can install inbound control keys without guessing.
    if (remoteKeyFile) {
      const pub = publicKeyFor(remoteKeyFile);
      if (pub) remotePubkeys[role] = pub;
    }
    const masterKeyFile = arg(args, 'master-key');
    const masterPub = readOptional(arg(args, 'master-pub'))
      || (masterKeyFile ? publicKeyFor(masterKeyFile) : '');
    const payload = {
      deployKey: readOptional(arg(args, 'deploy-key')),
      authKey: readOptional(arg(args, 'authkey')),
      apiKey: readOptional(arg(args, 'apikey')),
      remoteKey: readOptional(remoteKeyFile),
      a2aToken: readOptional(arg(args, 'a2a-token')),
      ...(masterPub ? { masterPub } : {}),
      ...(Object.keys(remotePubkeys).length ? { remotePubkeys } : {}),
      ...(arg(args, 'payload') && existsSync(arg(args, 'payload')) ? JSON.parse(readFileSync(arg(args, 'payload'), 'utf8')) : {}),
    };
    const result = createKeyBundle({
      role: arg(args, 'role'),
      payload,
      code: arg(args, 'code') || '',
      ttlHours: Number(arg(args, 'ttl-hours', '72')),
      repo: arg(args, 'repo'),
      tailscale: has(args, 'tailscale'),
      transportProfile: arg(args, 'transport', 'github-only'),
    });
    if (!result.ok) { console.error(result.error); process.exit(2); }
    const out = arg(args, 'out', path.join(process.cwd(), `mmcas-invite-${result.bundle.role}.json`));
    writeKeyBundle(out, result.bundle);
    console.log(JSON.stringify({ ok: true, file: out, role: result.bundle.role, expiresAt: result.bundle.expiresAt, code: result.code }, null, 2));
    process.exit(0);
  }
  if (cmd === 'open') {
    const info = readKeyBundle(arg(args, 'bundle'));
    if (!info.ok) { console.error(info.error); process.exit(2); }
    const opened = openKeyBundle(info.bundle, arg(args, 'code') || readOptional(arg(args, 'code-file')));
    if (!opened.ok) { console.error(opened.error); process.exit(2); }
    const outDir = arg(args, 'out', path.join(process.cwd(), 'pkg', 'secrets', opened.role));
    const files = writeKeyBundleFiles(outDir, opened.payload);
    console.log(JSON.stringify({ ok: true, role: opened.role, outDir, files, meta: opened.meta }, null, 2));
    process.exit(0);
  }
  if (cmd === 'inspect') {
    const info = readKeyBundle(arg(args, 'bundle'));
    if (!info.ok) { console.error(info.error); process.exit(2); }
    const b = info.bundle;
    console.log(JSON.stringify({ id: b.id, role: b.role, createdAt: b.createdAt, expiresAt: b.expiresAt, meta: b.meta || {} }, null, 2));
    process.exit(0);
  }
  console.error('用法: keybundle.mjs create|open|inspect ...（详见文件头注释）');
  process.exit(2);
}
