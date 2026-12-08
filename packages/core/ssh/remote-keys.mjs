#!/usr/bin/env node
/**
 * MMCAS remote-keys —— 每角色远程控制 SSH key
 *
 * 用法:
 *   node remote-keys.mjs init --local <dir> --role <modeler|coder|writer> [--ssh-keygen <path>]
 *   node remote-keys.mjs install --local <dir> --role <role> [--pubkeys <file>] [--authorized-keys <file>]
 *   node remote-keys.mjs show --local <dir>
 *
 * init 生成 <local>/remote-keys/<role>/mmcas-<role> 并更新 <local>/remote-pubkeys.json；
 * install 把公钥追加到 authorized_keys（去重、带 # mmcas-remote 标记）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { applyWindowsAcl } from '../secrets/store.mjs';

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : null;
}
const command = args[0];
const local = arg('local');
const role = String(arg('role') || '');
const sshKeygen = arg('ssh-keygen') || 'ssh-keygen';
const pubkeysFile = arg('pubkeys');
const authorizedKeys = arg('authorized-keys');

if (!command || !local) {
  console.error('用法: remote-keys.mjs init|install|show --local <dir> [--role <role>] [--ssh-keygen <path>] [--pubkeys <file>] [--authorized-keys <file>]');
  process.exit(2);
}
if (command !== 'show' && !['modeler', 'coder', 'writer'].includes(role)) {
  console.error(`非法 --role: ${role}`);
  process.exit(2);
}

const keysDir = role ? path.join(local, 'remote-keys', role) : path.join(local, 'remote-keys');
const keyFile = role ? path.join(keysDir, `mmcas-${role}`) : '';
const mapFile = path.join(local, 'remote-pubkeys.json');

function readMap() {
  try {
    const value = JSON.parse(readFileSync(mapFile, 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function writeMap(map) {
  mkdirSync(path.dirname(mapFile), { recursive: true });
  writeFileSync(mapFile, JSON.stringify(map, null, 2) + '\n');
}

if (command === 'init') {
  mkdirSync(keysDir, { recursive: true });
  if (!existsSync(keyFile)) {
    const result = spawnSync(sshKeygen, ['-t', 'ed25519', '-N', '', '-f', keyFile, '-C', `mmcas-${role}`], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (result.status !== 0) {
      console.error(`ssh-keygen 失败: ${String(result.stderr || result.stdout || result.error || '').trim().slice(0, 300)}`);
      process.exit(1);
    }
    console.log(`OK 已生成 ${keyFile}`);
  } else {
    console.log(`已存在 ${keyFile}`);
  }
  let pub = '';
  try { pub = readFileSync(keyFile + '.pub', 'utf8').trim(); } catch {}
  if (!pub) {
    console.error('缺少 .pub 公钥');
    process.exit(1);
  }
  const map = readMap();
  map[role] = pub;
  writeMap(map);
  const acl = applyWindowsAcl(keysDir, { recursive: true });
  if (!acl.ok && !acl.skipped) console.warn(`WARN: 密钥目录 ACL 收紧失败: ${acl.error || ''}`);
  console.log(`OK 已更新 ${mapFile}（role=${role}）`);
  process.exit(0);
}

if (command === 'install') {
  const map = (() => {
    if (!pubkeysFile) return readMap();
    try { return JSON.parse(readFileSync(pubkeysFile, 'utf8')); } catch { return {}; }
  })();
  const pubs = Object.entries(map).filter(([, value]) => typeof value === 'string' && value.trim());
  if (!pubs.length) {
    console.error('没有可安装的公钥');
    process.exit(1);
  }
  const target = authorizedKeys
    || (process.platform === 'win32'
      ? path.join(process.env.ProgramData || 'C:/ProgramData', 'ssh', 'administrators_authorized_keys')
      : path.join(process.env.HOME || process.env.USERPROFILE || '.', '.ssh', 'authorized_keys'));
  mkdirSync(path.dirname(target), { recursive: true });
  const existing = existsSync(target) ? readFileSync(target, 'utf8') : '';
  let added = 0;
  for (const [pubRole, pub] of pubs) {
    const keyBody = pub.split(/\s+/).slice(0, 2).join(' ');
    if (existing.includes(keyBody)) continue;
    appendFileSync(target, `# mmcas-remote ${pubRole}\n${pub}\n`);
    added++;
  }
  console.log(`OK authorized_keys=${target} 新增 ${added}/${pubs.length}`);
  process.exit(0);
}

if (command === 'show') {
  const map = readMap();
  console.log(`map: ${mapFile}`);
  for (const [name, pub] of Object.entries(map)) console.log(`  ${name}: ${pub.slice(0, 80)}…`);
  process.exit(0);
}

console.error('未知命令');
process.exit(2);
