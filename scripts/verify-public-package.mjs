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

const PRIVATE_KEY_RE = /-----BEGIN (?:OPENSSH|RSA|EC|DSA|PGP) PRIVATE KEY-----/;
const SECRET_LITERAL_RES = [
  [/tskey-[A-Za-z0-9]{20,}/, 'Tailscale auth key literal'],
  [/sk-[A-Za-z0-9]{32,}/, 'API key literal'],
  [/ghp_[A-Za-z0-9]{36}/, 'GitHub token literal'],
  [/github_pat_[A-Za-z0-9_]{20,}/, 'GitHub token literal'],
  [/AKIA[0-9A-Z]{16}/, 'AWS access key literal'],
];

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
  [/^invite-(?:bundle\.json|code\.txt)$/i, 'invite bundle/code'],
  [/^workspace-repo\.txt$/i, 'deployment workspace repo (only workspace-repo.example.txt is allowed)'],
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
