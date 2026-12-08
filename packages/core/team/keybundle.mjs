#!/usr/bin/env node
/**
 * v1.8.1: encrypted one-time role key bundle.
 *
 * The bundle carries deploy key / Tailscale auth key / API key / remote key /
 * A2A token for one role. It is encrypted with a one-time code (scrypt +
 * AES-256-GCM); the code is never stored in the bundle.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import {
  randomBytes, randomUUID, scryptSync, createCipheriv, createDecipheriv,
  createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify,
} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECRET_FILE_NAMES, applyWindowsAcl } from '../secrets/store.mjs';

export const KEY_BUNDLE_VERSION = 2;
export const LEGACY_KEY_BUNDLE_VERSION = 1;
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

function normalizedMeta(meta = {}) {
  return {
    repo: clean(meta.repo),
    tailscale: meta.tailscale === true,
    transportProfile: clean(meta.transportProfile) || 'github-only',
  };
}

/**
 * Authenticated associated data. The bundle's plaintext metadata (TTL, role,
 * repo/transport) must be covered by AES-GCM; otherwise an expired bundle can
 * be revived by editing `expiresAt`.
 */
function bundleAad(bundle = {}) {
  const meta = normalizedMeta(bundle.meta);
  return Buffer.from(JSON.stringify({
    version: bundle.version,
    id: String(bundle.id || ''),
    role: String(bundle.role || ''),
    createdAt: String(bundle.createdAt || ''),
    expiresAt: String(bundle.expiresAt || ''),
    meta,
  }), 'utf8');
}

function publicKeyFingerprint(publicKey) {
  return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('base64url');
}

function signaturePayload(bundle = {}) {
  const cipher = bundle.cipher || {};
  const kdf = bundle.kdf || {};
  return Buffer.from(JSON.stringify({
    version: bundle.version,
    id: String(bundle.id || ''),
    role: String(bundle.role || ''),
    createdAt: String(bundle.createdAt || ''),
    expiresAt: String(bundle.expiresAt || ''),
    meta: normalizedMeta(bundle.meta),
    kdf: { name: String(kdf.name || ''), salt: String(kdf.salt || '') },
    cipher: {
      name: String(cipher.name || ''),
      iv: String(cipher.iv || ''),
      tag: String(cipher.tag || ''),
      data: String(cipher.data || ''),
    },
  }), 'utf8');
}

export function generateInviteSigningKey(outDir) {
  const dir = path.resolve(outDir || process.cwd());
  mkdirSync(dir, { recursive: true });
  const privateFile = path.join(dir, 'invite-signing-key.pem');
  const publicFile = path.join(dir, 'invite-signing-key.pub.pem');
  if (existsSync(privateFile)) return { ok: false, error: `签名私钥已存在: ${privateFile}` };
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  writeFileSync(privateFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(publicFile, publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
  try { chmodSync(privateFile, 0o600); } catch {}
  return { ok: true, privateFile, publicFile, fingerprint: publicKeyFingerprint(publicKey) };
}

export function signKeyBundle(bundle, privateKeyPem) {
  const key = createPrivateKey(String(privateKeyPem || ''));
  const publicKey = createPublicKey(key);
  const signature = sign(null, signaturePayload(bundle), key).toString('base64');
  return {
    alg: 'ed25519',
    key: publicKeyFingerprint(publicKey),
    sig: signature,
  };
}

export function verifyKeyBundleSignature(bundle, publicKeyPem) {
  try {
    if (!bundle || !bundle.signature || !bundle.signature.sig) return { ok: false, error: '邀请包没有签名' };
    if (bundle.signature.alg !== 'ed25519') return { ok: false, error: '不支持的邀请包签名算法' };
    const publicKey = createPublicKey(String(publicKeyPem || ''));
    const fingerprint = publicKeyFingerprint(publicKey);
    if (bundle.signature.key && bundle.signature.key !== fingerprint) {
      return { ok: false, error: '邀请包签名密钥不匹配', fingerprint };
    }
    const signature = Buffer.from(String(bundle.signature.sig), 'base64');
    const ok = verify(null, signaturePayload(bundle), publicKey, signature);
    return ok ? { ok: true, fingerprint } : { ok: false, error: '邀请包签名校验失败', fingerprint };
  } catch (error) {
    return { ok: false, error: `邀请包签名校验失败: ${error.message || error}` };
  }
}

export function createKeyBundle({ role, payload = {}, code, ttlHours = 72, now = Date.now(), repo = '', tailscale = false, transportProfile = 'github-only', signingKey = '' } = {}) {
  if (!ROLES.includes(role)) return { ok: false, error: `非法 role: ${role}` };
  const secret = code || newCode();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = deriveKey(secret, salt);
  const ttl = Math.min(24 * 7, Math.max(1, Number(ttlHours) || 72));
  const meta = normalizedMeta({ repo, tailscale, transportProfile });
  const bundle = {
    version: KEY_BUNDLE_VERSION,
    id: newId(),
    role,
    createdAt: iso(now),
    expiresAt: iso(now + ttl * 3600 * 1000),
    kdf: { name: 'scrypt', salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', iv: iv.toString('base64'), tag: '', data: '' },
    meta,
  };
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(bundleAad(bundle));
  const plaintext = Buffer.from(JSON.stringify(payload || {}), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  bundle.cipher.tag = cipher.getAuthTag().toString('base64');
  bundle.cipher.data = encrypted.toString('base64');
  if (signingKey) {
    try {
      bundle.signature = signKeyBundle(bundle, signingKey);
    } catch (error) {
      return { ok: false, error: `邀请包签名失败: ${error.message || error}` };
    }
  }
  return { ok: true, bundle, code: secret };
}

export function openKeyBundle(bundle, code, now = Date.now(), options = {}) {
  if (typeof now === 'object' && now !== null) { options = now; now = Date.now(); }
  if (!bundle || typeof bundle !== 'object') return { ok: false, error: 'bundle 不是对象' };
  if (bundle.version === LEGACY_KEY_BUNDLE_VERSION) {
    return { ok: false, error: '旧版邀请包不支持（缺少元数据认证）；请用当前版本重新生成邀请包' };
  }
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
    decipher.setAAD(bundleAad(bundle));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(data), decipher.final()]);
    const payload = JSON.parse(plaintext.toString('utf8'));
    let signatureInfo = { signed: false, verified: false, fingerprint: '' };
    if (bundle.signature) {
      signatureInfo.signed = true;
      signatureInfo.fingerprint = String(bundle.signature.key || '');
      if (options.trustedSigner) {
        const checked = verifyKeyBundleSignature(bundle, options.trustedSigner);
        if (!checked.ok) return { ok: false, error: `${checked.error}；请向部署者核对签名公钥` };
        signatureInfo.verified = true;
        signatureInfo.fingerprint = checked.fingerprint;
      } else if (options.requireSigned) {
        return { ok: false, error: '邀请包有签名，但未提供受信任的签名公钥（--invite-signer）' };
      }
    } else if (options.requireSigned) {
      return { ok: false, error: '邀请包未签名；请让部署者使用 --signing-key 重新生成（或显式 --allow-unsigned-invite）' };
    }
    return {
      ok: true, role: bundle.role, payload, meta: normalizedMeta(bundle.meta), id: bundle.id,
      expiresAt: bundle.expiresAt, ...signatureInfo,
    };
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
  writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n', { mode: 0o600 });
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
    const signingKeyFile = arg(args, 'signing-key');
    const signingKey = readOptional(signingKeyFile);
    if (signingKeyFile && !signingKey) { console.error(`--signing-key 文件不存在或为空: ${signingKeyFile}`); process.exit(2); }
    const result = createKeyBundle({
      role: arg(args, 'role'),
      payload,
      code: arg(args, 'code') || '',
      ttlHours: Number(arg(args, 'ttl-hours', '72')),
      repo: arg(args, 'repo'),
      tailscale: has(args, 'tailscale'),
      transportProfile: arg(args, 'transport', 'github-only'),
      signingKey,
    });
    if (!result.ok) { console.error(result.error); process.exit(2); }
    const out = arg(args, 'out', path.join(process.cwd(), `mmcas-invite-${result.bundle.role}.json`));
    writeKeyBundle(out, result.bundle);
    console.log(JSON.stringify({
      ok: true, file: out, role: result.bundle.role, expiresAt: result.bundle.expiresAt,
      code: result.code,
      ...(result.bundle.signature ? { signer: result.bundle.signature.key } : { signer: null }),
    }, null, 2));
    process.exit(0);
  }
  if (cmd === 'keygen') {
    const outDir = arg(args, 'out', path.join(process.cwd(), 'mmcas-invite-signing'));
    const result = generateInviteSigningKey(outDir);
    if (!result.ok) { console.error(result.error); process.exit(2); }
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  }
  if (cmd === 'open') {
    const info = readKeyBundle(arg(args, 'bundle'));
    if (!info.ok) { console.error(info.error); process.exit(2); }
    const signer = readOptional(arg(args, 'signer'));
    const opened = openKeyBundle(info.bundle, arg(args, 'code') || readOptional(arg(args, 'code-file')), Date.now(), {
      trustedSigner: signer,
      requireSigned: has(args, 'require-signed') || Boolean(signer),
    });
    if (!opened.ok) { console.error(opened.error); process.exit(2); }
    const mmcasHome = process.env.MMCAS_HOME || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'mmcas');
    const outDir = arg(args, 'out', path.join(mmcasHome, 'secrets', opened.role));
    const files = writeKeyBundleFiles(outDir, opened.payload);
    // The wizard applies the same ACL; keep the CLI path equally protected.
    applyWindowsAcl(outDir, { recursive: true });
    console.log(JSON.stringify({
      ok: true, role: opened.role, outDir, files, meta: opened.meta,
      signed: opened.signed, verified: opened.verified, signer: opened.fingerprint,
    }, null, 2));
    process.exit(0);
  }
  if (cmd === 'inspect') {
    const info = readKeyBundle(arg(args, 'bundle'));
    if (!info.ok) { console.error(info.error); process.exit(2); }
    const b = info.bundle;
    console.log(JSON.stringify({
      id: b.id, role: b.role, createdAt: b.createdAt, expiresAt: b.expiresAt, meta: b.meta || {},
      signature: b.signature ? { alg: b.signature.alg, key: b.signature.key } : null,
    }, null, 2));
    process.exit(0);
  }
  console.error('用法: keybundle.mjs create|keygen|open|inspect ...（详见文件头注释）');
  process.exit(2);
}
