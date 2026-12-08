#!/usr/bin/env node
/**
 * MMCAS team config v1 —— 工作区级团队配置与权限位
 *
 * 用法:
 *   node team.mjs init <workspace> [--mode equal|legacy] [--captain <role>]
 *        [--deputy <role>] [--repo <url>] [--tailscale on|off] [--host <role>] [--force]
 *   node team.mjs show <workspace> [--json]
 *   node team.mjs validate <workspace>
 *   node team.mjs setup <workspace> [--yes]
 *   node team.mjs transport <workspace> [profile] [--relay <url>] [--host <relayHost>]
 *
 * team.json 缺失 = legacy：captain=modeler、modeler-only 建卡/远程、专家关闭。
 * team.json 存在但非法 = 明确报错，不静默降级。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { DEFAULT_TRANSPORT, normalizeTransport, recommendTransport, validateTransport, TRANSPORT_PROFILE_IDS } from './transport.mjs';
import { validateGitUrl } from './git-url.mjs';
export { TRANSPORT_PROFILES, TRANSPORT_PROFILE_IDS, DEFAULT_TRANSPORT, normalizeTransport, recommendTransport, validateTransport, transportDoctor } from './transport.mjs';
export { readTeamFile, relayConfig, relayRemotes, probeRelay, createGitBundle } from './relay.mjs';

export const TEAM_FILE = 'team.json';
export const ROLES = ['modeler', 'coder', 'writer'];
export const EXPERT_ROLES = ['guide', 'reviewer'];
export const MODES = ['legacy', 'equal'];
export const PREFIX_BY_ROLE = { modeler: 'M', coder: 'C', writer: 'W' };
export const ROLE_BY_PREFIX = { M: 'modeler', C: 'coder', W: 'writer' };

export const DEFAULT_TEAM = {
  version: 1,
  repo: '',
  tailscale: { enabled: false },
  captain: 'modeler',
  deputy: '',
  permissions: { mode: 'legacy' },
  roleModels: {},
  sync: { hint: true },
  stage: { stallMin: 30 },
  transport: DEFAULT_TRANSPORT,
  experts: {
    host: '',
    mode: 'observe',
    ha: {
      enabled: false,
      candidates: [],
      leaseSec: 180,
      heartbeatSec: 60,
      claimDelaySec: 30,
    },
    guide: {
      enabled: false,
      triggers: ['card.created:P0', 'deps.changed', 'phase.changed', 'explicit'],
      dailyBudgetCny: 50,
    },
    reviewer: {
      enabled: false,
      triggers: ['card.done:model', 'card.done:code', 'card.rework', 'explicit'],
      dailyBudgetCny: 30,
    },
  },
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function merge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base;
  const out = Array.isArray(base) ? [] : { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value)
      && out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])) {
      out[key] = merge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function teamPath(workspace) {
  return path.join(workspace, TEAM_FILE);
}

export function teamPathForTasks(tasksDir) {
  return teamPath(path.dirname(path.resolve(tasksDir)));
}

export function normalizeTeam(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const team = merge(clone(DEFAULT_TEAM), source);
  const has = (object, key) => !!object && Object.prototype.hasOwnProperty.call(object, key);
  if (!MODES.includes(team.permissions?.mode) && !has(source.permissions, 'mode')) {
    team.permissions = { ...(team.permissions || {}), mode: 'legacy' };
  }
  if (!ROLES.includes(team.captain) && !has(source, 'captain')) team.captain = 'modeler';
  if (team.deputy && !ROLES.includes(team.deputy) && !has(source, 'deputy')) team.deputy = '';
  if (!team.roleModels || typeof team.roleModels !== 'object' || Array.isArray(team.roleModels)) team.roleModels = {};
  team.roleModels = Object.fromEntries(Object.entries(team.roleModels)
    .filter(([key, value]) => ROLES.includes(key) && typeof value === 'string' && value.trim())
    .map(([key, value]) => [key, value.trim()]));
  if (!team.sync || typeof team.sync !== 'object' || Array.isArray(team.sync)) team.sync = { hint: true };
  team.sync = { hint: team.sync.hint !== false };
  if (!team.stage || typeof team.stage !== 'object' || Array.isArray(team.stage)) team.stage = { stallMin: 30 };
  team.stage = { stallMin: Math.min(1440, Math.max(1, Number(team.stage.stallMin) || 30)) };
  if (!team.experts || typeof team.experts !== 'object') team.experts = clone(DEFAULT_TEAM.experts);
  team.transport = normalizeTransport(has(source, 'transport') ? source.transport : team.transport);
  if (team.experts.host && !ROLES.includes(team.experts.host) && !has(source.experts, 'host')) team.experts.host = '';
  if (!['off', 'observe', 'notify', 'auto'].includes(team.experts.mode) && !has(source.experts, 'mode')) {
    team.experts.mode = 'observe';
  }
  {
    const sourceHa = source.experts && source.experts.ha;
    const ha = team.experts.ha && typeof team.experts.ha === 'object' ? team.experts.ha : {};
    const candidates = Array.isArray(ha.candidates)
      ? [...new Set(ha.candidates.map(String).filter((role) => ROLES.includes(role)))]
      : [];
    const fallback = ROLES.includes(team.experts.host) ? [team.experts.host] : [];
    team.experts.ha = {
      enabled: ha.enabled === true || (sourceHa && sourceHa.enabled === true) || false,
      candidates: candidates.length ? candidates : fallback,
      leaseSec: Number(ha.leaseSec) >= 30 && Number(ha.leaseSec) <= 3600 ? Math.round(Number(ha.leaseSec)) : DEFAULT_TEAM.experts.ha.leaseSec,
      heartbeatSec: Number(ha.heartbeatSec) >= 10 && Number(ha.heartbeatSec) <= 600 ? Math.round(Number(ha.heartbeatSec)) : DEFAULT_TEAM.experts.ha.heartbeatSec,
      claimDelaySec: Number(ha.claimDelaySec) >= 5 && Number(ha.claimDelaySec) <= 300 ? Math.round(Number(ha.claimDelaySec)) : DEFAULT_TEAM.experts.ha.claimDelaySec,
    };
  }
  for (const mode of EXPERT_ROLES) {
    if (!team.experts[mode] || typeof team.experts[mode] !== 'object') team.experts[mode] = clone(DEFAULT_TEAM.experts[mode]);
    const item = source.experts && source.experts[mode];
    if (!Array.isArray(team.experts[mode].triggers) && !has(item, 'triggers')) {
      team.experts[mode].triggers = clone(DEFAULT_TEAM.experts[mode].triggers);
    }
    if (team.experts[mode].dailyBudgetCny === undefined) {
      team.experts[mode].dailyBudgetCny = DEFAULT_TEAM.experts[mode].dailyBudgetCny;
    }
  }
  return team;
}

export function readTeam(workspace) {
  const file = teamPath(workspace);
  if (!existsSync(file)) {
    return { team: clone(DEFAULT_TEAM), file, exists: false, error: null };
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const team = normalizeTeam(raw);
    const check = validateTeam(team);
    return { team, file, exists: true, error: check.ok ? null : check.errors.join('; ') };
  } catch (error) {
    return { team: clone(DEFAULT_TEAM), file, exists: true, error: String(error.message || error) };
  }
}

export function validateTeam(team) {
  const errors = [];
  if (!team || typeof team !== 'object') return { ok: false, errors: ['team 配置不是对象'] };
  if (team.version !== 1) errors.push('version 必须为 1');
  if (!ROLES.includes(team.captain)) errors.push(`captain 非法: ${team.captain}`);
  if (team.deputy && !ROLES.includes(team.deputy)) errors.push(`deputy 非法: ${team.deputy}`);
  if (!MODES.includes(team.permissions?.mode)) errors.push(`permissions.mode 非法: ${team.permissions?.mode}`);
  if (team.repo && typeof team.repo !== 'string') errors.push('repo 必须是字符串');
  else if (typeof team.repo === 'string' && team.repo.trim()) {
    const repoCheck = validateGitUrl(team.repo);
    if (!repoCheck.ok) errors.push(`repo 非法: ${repoCheck.error}`);
  }
  const relayUrl = team.transport && team.transport.relay ? String(team.transport.relay.url || '').trim() : '';
  if (relayUrl) {
    const relayCheck = validateGitUrl(relayUrl);
    if (!relayCheck.ok) errors.push(`relay URL 非法: ${relayCheck.error}`);
  }
  if (team.roleModels !== undefined) {
    if (!team.roleModels || typeof team.roleModels !== 'object' || Array.isArray(team.roleModels)) errors.push('roleModels 必须是对象');
    else for (const [key, value] of Object.entries(team.roleModels)) {
      if (!ROLES.includes(key)) errors.push(`roleModels 非法角色: ${key}`);
      if (typeof value !== 'string' || !value.trim()) errors.push(`roleModels.${key} 必须是非空字符串`);
    }
  }
  if (team.sync && typeof team.sync.hint !== 'boolean') errors.push('sync.hint 必须是布尔值');
  if (team.stage && !(Number(team.stage.stallMin) >= 1 && Number(team.stage.stallMin) <= 1440)) errors.push('stage.stallMin 必须在 1–1440 分钟');
  if (team.tailscale && typeof team.tailscale.enabled !== 'boolean') errors.push('tailscale.enabled 必须是布尔值');
  const transport = validateTransport(team);
  for (const error of transport.errors) errors.push(error);
  if (team.experts) {
    if (team.experts.host && !ROLES.includes(team.experts.host)) errors.push(`experts.host 非法: ${team.experts.host}`);
    if (!['off', 'observe', 'notify', 'auto'].includes(team.experts.mode)) errors.push(`experts.mode 非法: ${team.experts.mode}`);
    const ha = team.experts.ha;
    if (ha) {
      if (typeof ha.enabled !== 'boolean') errors.push('experts.ha.enabled 必须是布尔值');
      if (ha.candidates !== undefined && !Array.isArray(ha.candidates)) errors.push('experts.ha.candidates 必须是数组');
      if (Array.isArray(ha.candidates)) {
        for (const candidate of ha.candidates) {
          if (!ROLES.includes(candidate)) errors.push(`experts.ha.candidates 非法: ${candidate}`);
        }
        if (ha.enabled === true && !team.experts.host && ha.candidates.length === 0) {
          errors.push('experts.ha 启用时需要 host 或 candidates');
        }
      }
      if (!(Number(ha.leaseSec) >= 30 && Number(ha.leaseSec) <= 3600)) errors.push('experts.ha.leaseSec 必须在 30–3600 秒');
      if (!(Number(ha.heartbeatSec) >= 10 && Number(ha.heartbeatSec) <= 600)) errors.push('experts.ha.heartbeatSec 必须在 10–600 秒');
      if (!(Number(ha.claimDelaySec) >= 5 && Number(ha.claimDelaySec) <= 300)) errors.push('experts.ha.claimDelaySec 必须在 5–300 秒');
    }
    for (const mode of EXPERT_ROLES) {
      const item = team.experts[mode];
      if (!item) continue;
      if (item.triggers && !Array.isArray(item.triggers)) errors.push(`experts.${mode}.triggers 必须是数组`);
      if (item.dailyBudgetCny !== undefined && !(Number(item.dailyBudgetCny) >= 0)) errors.push(`experts.${mode}.dailyBudgetCny 非法`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function isEqual(team) {
  return team?.permissions?.mode === 'equal';
}

export function isCaptain(team, role) {
  return team?.captain === role;
}

export function capabilities(team, role) {
  const equal = isEqual(team);
  const captain = isCaptain(team, role);
  const modeler = role === 'modeler';
  return {
    mode: equal ? 'equal' : 'legacy',
    role,
    captain,
    deputy: team?.deputy === role,
    createCard: equal || modeler,
    backCard: equal || role === 'coder' || role === 'writer',
    changeAnyCard: captain || (!equal && modeler),
    changeOwnCard: true,
    deleteAnyCard: captain || (!equal && modeler),
    sendAnyPeer: equal || modeler,
    remoteControl: equal || modeler,
    terminal: equal || modeler,
    manageTokens: captain || (!equal && modeler),
    requestGuide: equal || modeler,
    manageExperts: captain || (!equal && modeler),
  };
}

export function can(team, role, capability) {
  return capabilities(team, role)[capability] === true;
}

export function cardIdPrefix(role) {
  return PREFIX_BY_ROLE[role] || '';
}

export function parseCardId(id) {
  const match = /^T-(?:([MCW]))?(\d{3,})$/i.exec(String(id || '').trim());
  if (!match) return null;
  const prefix = match[1] ? match[1].toUpperCase() : '';
  return {
    id: `T-${prefix}${match[2]}`,
    prefix,
    role: prefix ? ROLE_BY_PREFIX[prefix] : '',
    num: Number(match[2]),
    legacy: !prefix,
  };
}

export function nextCardId(cards, team, role) {
  const parsed = (cards || []).map((card) => parseCardId(card && card.id)).filter(Boolean);
  if (!isEqual(team)) {
    const max = parsed.reduce((acc, item) => Math.max(acc, item.num), 0);
    return `T-${String(max + 1).padStart(3, '0')}`;
  }
  const prefix = cardIdPrefix(role);
  if (!prefix) throw new Error(`非法创建者角色: ${role}`);
  const max = parsed.filter((item) => item.prefix === prefix).reduce((acc, item) => Math.max(acc, item.num), 0);
  return `T-${prefix}${String(max + 1).padStart(3, '0')}`;
}

export function sortCards(cards) {
  const priority = (card) => (card.priority === 'P0' ? 0 : card.priority === 'P2' ? 2 : 1);
  return [...cards].sort((a, b) => {
    const p = priority(a) - priority(b);
    if (p !== 0) return p;
    const ai = parseCardId(a.id);
    const bi = parseCardId(b.id);
    const an = ai ? ai.num : 0;
    const bn = bi ? bi.num : 0;
    if (an !== bn) return an - bn;
    return String(a.id).localeCompare(String(b.id));
  });
}

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : null;
}

function has(name) {
  return process.argv.includes(`--${name}`);
}

function writeTeamFile(file, team) {
  const check = validateTeam(team);
  if (!check.ok) throw new Error(check.errors.join('; '));
  writeFileSync(file, JSON.stringify(team, null, 2) + '\n');
}

async function setupCommand() {
  const workspace = process.argv[3];
  if (!workspace) {
    console.error('用法: team.mjs setup <workspace> [--yes]');
    process.exit(2);
  }
  const file = teamPath(workspace);
  const existing = existsSync(file) ? readTeam(workspace).team : null;
  if (existing && !process.argv.includes('--force') && !process.argv.includes('--yes')) {
    console.error(`已存在 ${file}（需要覆盖请加 --force）`);
    process.exit(1);
  }
  const defaults = normalizeTeam(existing || {
    version: 1,
    permissions: { mode: 'equal' },
    tailscale: { enabled: true },
  });
  const interactive = process.stdin.isTTY && !process.argv.includes('--yes');
  const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  try {
    const repo = interactive
      ? (await rl.question(`GitHub 私有仓地址 [${defaults.repo || '留空'}]: `)).trim() || defaults.repo
      : option('repo') || defaults.repo;
    const tailscale = interactive
      ? (await rl.question(`启用 Tailscale (A2A/远程控制/专家跨端通知)? [Y/n]: `)).trim().toLowerCase()
      : (option('tailscale') || 'on');
    const tailscaleEnabled = !['n', 'no', 'off', '0', 'false'].includes(tailscale);
    const mode = interactive
      ? (await rl.question(`权限模式 equal/legacy [${defaults.permissions.mode}]: `)).trim() || defaults.permissions.mode
      : option('mode') || defaults.permissions.mode;
    const captain = interactive
      ? (await rl.question(`队长 captain (modeler|coder|writer) [${defaults.captain}]: `)).trim() || defaults.captain
      : option('captain') || defaults.captain;
    const deputy = interactive
      ? (await rl.question(`副队长 deputy (留空=无) [${defaults.deputy || '无'}]: `)).trim() || defaults.deputy
      : option('deputy') ?? defaults.deputy;
    const host = interactive
      ? (await rl.question(`专家宿主 host (modeler|coder|writer，留空=不设) [${defaults.experts.host || '无'}]: `)).trim() || defaults.experts.host
      : option('host') ?? defaults.experts.host;
    const expertMode = interactive
      ? (await rl.question(`专家默认模式 off|observe|notify|auto [${defaults.experts.mode}]: `)).trim() || defaults.experts.mode
      : option('experts') || defaults.experts.mode;
    const transport = normalizeTransport({
    profile: recommendTransport({ repo, tailscale: tailscaleEnabled, relay: '' }),
  });
  const team = normalizeTeam({
      ...defaults,
      repo,
      tailscale: { enabled: tailscaleEnabled },
      captain,
      deputy,
      permissions: { mode },
      transport,
      experts: { ...defaults.experts, host, mode: expertMode },
    });
    writeTeamFile(file, team);
    console.log(`OK 已写入 ${file}`);
    console.log(`  mode=${team.permissions.mode} captain=${team.captain} deputy=${team.deputy || '-'} tailscale=${team.tailscale.enabled ? 'on' : 'off'}`);
    console.log(`  experts: host=${team.experts.host || '-'} mode=${team.experts.mode}`);
    if (!team.repo) console.log('  提示：repo 为空；请在各机 workspace-repo.txt 配置实际仓库地址。');
  } finally {
    if (rl) rl.close();
  }
}

function main() {
  const command = process.argv[2];
  const workspace = process.argv[3];
  if (!command || !workspace) {
    console.error('用法: team.mjs init|show|validate|setup <workspace> [options]');
    process.exit(2);
  }
  if (command === 'show') {
    const result = readTeam(workspace);
    if (has('json')) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`file: ${result.file}`);
      console.log(`exists: ${result.exists}`);
      console.log(`mode: ${result.team.permissions.mode}`);
      console.log(`captain: ${result.team.captain}`);
      console.log(`deputy: ${result.team.deputy || '-'}`);
      console.log(`repo: ${result.team.repo || '-'}`);
      console.log(`tailscale: ${result.team.tailscale.enabled ? 'on' : 'off'}`);
      console.log(`transport: ${result.team.transport.profile} (${result.team.transport.factSource} + ${result.team.transport.fastPath})`);
      console.log(`experts: host=${result.team.experts.host || '-'} mode=${result.team.experts.mode}`);
      if (result.error) console.log(`error: ${result.error}`);
    }
    process.exit(result.error ? 1 : 0);
  }
  if (command === 'validate') {
    const result = readTeam(workspace);
    if (result.error) { console.error('FAIL ' + result.error); process.exit(1); }
    console.log('OK team.json 校验通过');
    process.exit(0);
  }
  if (command === 'transport') {
    const result = readTeam(workspace);
    const profile = option('profile') || (process.argv[4] && !String(process.argv[4]).startsWith('--') ? process.argv[4] : '');
    if (!profile) {
      console.log(JSON.stringify(result.team.transport, null, 2));
      process.exit(0);
    }
    if (!TRANSPORT_PROFILE_IDS.includes(profile)) {
      console.error(`非法 transport profile: ${profile}（${TRANSPORT_PROFILE_IDS.join('|')}）`);
      process.exit(2);
    }
    const next = normalizeTeam({
      ...result.team,
      transport: normalizeTransport({
        ...result.team.transport,
        profile,
        relay: { ...result.team.transport.relay, url: option('relay') || result.team.transport.relay.url, host: option('host') || result.team.transport.relay.host },
      }),
    });
    const check = validateTeam(next);
    if (!check.ok) { console.error('FAIL ' + check.errors.join('; ')); process.exit(2); }
    writeFileSync(teamPath(workspace), JSON.stringify(next, null, 2) + '\n');
    console.log(`OK transport=${next.transport.profile}（${next.transport.factSource} + ${next.transport.fastPath}）`);
    process.exit(0);
  }
  if (command === 'init') {
    const file = teamPath(workspace);
    if (existsSync(file) && !has('force')) {
      console.error(`已存在 ${file}（需要覆盖请加 --force）`);
      process.exit(1);
    }
    const mode = option('mode') || 'equal';
    if (!MODES.includes(mode)) { console.error(`非法 --mode: ${mode}`); process.exit(2); }
    const captain = option('captain') || 'modeler';
    if (!ROLES.includes(captain)) { console.error(`非法 --captain: ${captain}`); process.exit(2); }
    const deputy = option('deputy') || '';
    if (deputy && !ROLES.includes(deputy)) { console.error(`非法 --deputy: ${deputy}`); process.exit(2); }
    const host = option('host') || '';
    if (host && !ROLES.includes(host)) { console.error(`非法 --host: ${host}`); process.exit(2); }
    const tailscale = option('tailscale');
    const repo = option('repo') || '';
    const transport = normalizeTransport({
      profile: recommendTransport({ repo, tailscale: tailscale ? tailscale === 'on' : true, relay: option('relay') || '' }),
      relay: { url: option('relay') || '' },
    });
    const team = normalizeTeam({
      version: 1,
      repo,
      tailscale: { enabled: tailscale ? tailscale === 'on' : true },
      captain,
      deputy,
      permissions: { mode },
      transport,
      experts: { host, mode: 'observe' },
    });
    const check = validateTeam(team);
    if (!check.ok) { console.error('FAIL ' + check.errors.join('; ')); process.exit(2); }
    writeFileSync(file, JSON.stringify(team, null, 2) + '\n');
    console.log(`OK 已写入 ${file}（mode=${mode}, captain=${captain}）`);
    process.exit(0);
  }
  console.error(`未知命令: ${command}`);
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'setup') setupCommand().catch((error) => { console.error('FAIL ' + String(error.message || error)); process.exit(1); });
  else main();
}
