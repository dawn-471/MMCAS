#!/usr/bin/env node
/**
 * Public package post-mortem: fail a release build when credential material
 * or deployment-specific configuration leaks into the universal package.
 *
 * Usage:
 *   node scripts/verify-public-package.mjs [dir] [--json]
 *
 * The exported helper is reused by scripts/pack.mjs and tests.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PRIVATE_KEY_RE = /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/;
const SECRET_LITERAL_RES = [
  // tskey-auth-... contains hyphens; the old [A-Za-z0-9]+ form missed real
  // Tailscale auth keys.
  [/tskey-[A-Za-z0-9-]{20,}/, 'Tailscale auth key literal'],
  [/sk-[A-Za-z0-9]{32,}/, 'API key literal'],
  [/ghp_[A-Za-z0-9]{36}/, 'GitHub token literal'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'GitHub token literal'],
  [/AKIA[0-9A-Z]{16}/, 'AWS access key literal'],
];
// User-profile paths are not credentials, but leaking one identifies the
// deployer's Windows account. Check documentation/config templates only;
// tests and upstream vendor sources legitimately contain examples.
const LOCAL_USER_PATH_RES = [
  [/[A-Za-z]:[\\/]Users[\\/](?!<user>|you(?:[\\/]|$)|%USERPROFILE%|\.\.\.)[^\\/\s"'`]{2,}/i, 'local Windows user path'],
  [/(?<![A-Za-z0-9._-])\/(?:home|Users)\/(?!<user>|you(?:[\\/]|$)|%USERPROFILE%|\.\.\.)[A-Za-z0-9._-]{2,}/, 'local Unix user path'],
];
const PRIVATE_DIR_RE = /(^|\/)(?:remote-keys|master-key)(\/|$)/i;
const SECRETS_DIR_RE = /(^|\/)secrets(\/|$)/i;

const FILE_RULES = [
  [/^id_ed25519(?:\..*)?$/i, 'SSH deploy private key'],
  [/^authkey.*\.txt$/i, 'Tailscale auth key file'],
  [/^apikey.*\.txt$/i, 'API key file'],
  [/^remote-key(?:\.pub)?$/i, 'remote-control key file'],
  [/\.key$/i, 'private key file'],
  [/^providers\.yaml$/i, 'real providers.yaml (only providers.example.yaml is allowed)'],
  [/^a2a-tokens?\.(?:txt|json)$/i, 'A2A token file'],
  [/^packy-key\.txt$/i, 'PackyAPI key file'],
  [/^master\.pub$/i, 'deployment SSH public key'],
  [/^mmcas-invite-.*\.json$/i, 'invite bundle'],
  [/^invite-.*\.(?:json|txt)$/i, 'invite bundle/code'],
  [/^invite-code.*\.txt$/i, 'invite code file'],
  [/^workspace-repo\.txt$/i, 'deployment workspace repo (only workspace-repo.example.txt is allowed)'],
  [/^install-plan\.json$/i, 'install plan (contains local paths)'],
  [/^devices\.json$/i, 'device roster (hostnames/user names/IPs)'],
  [/\.bundle$/i, 'git backup bundle'],
];

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (entry.isFile()) out.push(file);
  }
  return out;
}

export function verifyPublicPackage(root) {
  const base = path.resolve(root);
  const violations = [];
  const add = (file, rule, message) => violations.push({ file, rule, message });
  if (!existsSync(base) || !statSync(base).isDirectory()) {
    return { ok: false, root: base, violations: [{ file: '', rule: 'missing-root', message: `package directory not found: ${base}` }] };
  }
  for (const absolute of walk(base)) {
    const relative = toPosix(path.relative(base, absolute));
    const name = path.basename(absolute);

    if (/(^|\/)pkg\/secrets(\/|$)/i.test(relative)) {
      add(relative, 'pkg-secrets', 'pkg/secrets must never ship in a public package');
      continue;
    }
    if (PRIVATE_DIR_RE.test(relative)) {
      add(relative, 'private-dir', 'remote-control/master key directories must never ship in a public package');
      continue;
    }
    if (SECRETS_DIR_RE.test(relative) && !/^pkg\/core\/secrets\//i.test(relative)) {
      add(relative, 'secrets-dir', 'runtime secrets directories must never ship in a public package');
      continue;
    }
    if (/(^|\/)(?:test|tests|__tests__)(\/|$)/i.test(relative)
      || /(^|\/)(?:test|spec)(?:[.-][^/]*)?\.(?:mjs|js|cjs|mts|ts)$/i.test(relative)) {
      add(relative, 'test-artifact', 'test files must never ship in a public package');
      continue;
    }
    for (const [re, rule] of FILE_RULES) {
      if (re.test(name)) {
        add(relative, 'sensitive-file', `${rule}: ${name}`);
        break;
      }
    }

    let text = '';
    try {
      if (statSync(absolute).size <= 2 * 1024 * 1024) text = readFileSync(absolute, 'utf8');
    } catch {
      continue;
    }
    if (PRIVATE_KEY_RE.test(text)) add(relative, 'private-key-content', 'private key material found in file content');
    for (const [re, rule] of SECRET_LITERAL_RES) {
      if (re.test(text)) add(relative, 'secret-literal', `${rule} found in file content`);
    }
    if (/^(?:docs\/|config\/|README)/i.test(relative)) {
      for (const [re, rule] of LOCAL_USER_PATH_RES) {
        if (re.test(text)) add(relative, 'local-user-path', `${rule} found in file content`);
      }
    }
  }
  return { ok: violations.length === 0, root: base, violations };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2).filter((value) => !value.startsWith('--'));
  const target = path.resolve(args[0] || process.cwd());
  const result = verifyPublicPackage(target);
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else if (result.ok) {
    console.log(`[verify-public-package] OK ${result.root}`);
  } else {
    console.error(`[verify-public-package] FAIL ${result.root}`);
    for (const item of result.violations) console.error(`  - ${item.file}: ${item.message}`);
  }
  process.exit(result.ok ? 0 : 1);
}
