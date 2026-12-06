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
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { runChecks } from './doctor-lib.mjs';
import { validateTransport } from '../team/transport.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const ROLES = ['modeler', 'coder', 'writer'];
export const MODES = ['team', 'solo'];
export const TRANSPORTS = ['github-only', 'tailscale-hybrid', 'relay-hybrid', 'relay-only'];

const VALUE_FLAGS = new Set([
  'base', 'mmcas-home', 'dsh-home', 'role', 'mode', 'transport', 'repo',
  'invite', 'invite-code', 'invite-code-file', 'api-key-file',
  'tailscale-authkey', 'trial-workspace', 'relay-url', 'relay-host',
]);
const BOOLEAN_FLAGS = new Set([
  'non-interactive', 'plan-only', 'apply', 'generate-deploy-key', 'json', 'yes', 'online', 'help',
]);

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
    transport: raw.transport || null,
    repo: raw.repo || null,
    invite: raw.invite ? path.resolve(raw.invite) : null,
    inviteCode: raw.inviteCode || null,
    inviteCodeFile: raw.inviteCodeFile ? path.resolve(raw.inviteCodeFile) : null,
    apiKeyFile: raw.apiKeyFile ? path.resolve(raw.apiKeyFile) : null,
    tailscaleAuthKey: raw.tailscaleAuthkey ? path.resolve(raw.tailscaleAuthkey) : null,
    trialWorkspace: raw.trialWorkspace ? path.resolve(raw.trialWorkspace) : path.join(mmcasHome, 'trial', 'workspace'),
    relayUrl: raw.relayUrl || process.env.MMCAS_RELAY_URL || '',
    relayHost: raw.relayHost || process.env.MMCAS_RELAY_HOST || '',
    generateDeployKey: raw.generateDeployKey === true,
    nonInteractive: raw.nonInteractive === true,
    planOnly: raw.planOnly === true,
    apply: raw.apply === true,
    json: raw.json === true,
    yes: raw.yes === true,
    online: raw.online === true,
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

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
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
  }
  const team = {
    repo: args.repo || '',
    tailscale: { enabled: transport !== 'github-only' },
    transport: { profile: transport, relay: { enabled: transport.includes('relay'), url: relayUrl, host: relayHost } },
  };
  const validation = validateTransport(team, { strict: false });
  if (!validation.ok) throw new Error(`传输方案依赖不完整：${validation.errors.join('；')}`);
  return { transport, team };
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
    '  --api-key-file <file>  --tailscale-authkey <file>  --generate-deploy-key',
    '  --trial-workspace <dir>  --non-interactive  --plan-only  --apply  --json  --yes',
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
  if (!args.role && !args.nonInteractive) {
    console.log(`本机角色：${ROLES.join(' / ')}`);
    args.role = await ask('选择本机角色: ');
  }
  let transportInfo;
  try {
    validateBasic(args);
    transportInfo = await resolveTransport(args);
  } catch (error) {
    console.error(`[mmcas] ${error.message}`);
    process.exit(2);
  }
  args.transport = transportInfo.transport;
  args.transportTeam = transportInfo.team;

  const checked = await preflight(args);
  if (args.json) {
    process.stdout.write(JSON.stringify({
      ok: checked.ok,
      stage: 'preflight',
      transport: args.transport,
      counts: checked.counts,
      results: checked.results,
    }, null, 2) + '\n');
  } else {
    printResults(checked.results);
  }
  if (!checked.ok) {
    if (!args.json) console.error('\n预检未通过：请按上面的 fix 处理后重试。');
    process.exit(1);
  }
  // Later phases extend this pipeline: onboarding -> plan -> apply.
  if (!args.json) console.log('\n预检通过。');
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
