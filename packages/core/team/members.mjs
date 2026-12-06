#!/usr/bin/env node
/**
 * MMCAS members roster
 *
 * 传输信任（同 repo + 同 tailnet）解决可达性；members.json 解决“谁是谁”：
 * device → person → role/captain。首人播种，其他人认领；captain 需显式确认。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

export function tokenHash(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
}

export const MEMBERS_FILE = 'members.json';
export const ROLES = ['modeler', 'coder', 'writer'];

export const DEFAULT_MEMBERS = { version: 1, members: [] };

function clean(value) {
  return String(value || '').trim();
}

function validDevice(value) {
  return !!clean(value);
}

export function normalizeMembers(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const members = Array.isArray(source.members) ? source.members : [];
  return {
    version: 1,
    members: members.map((item) => {
      const member = item && typeof item === 'object' ? item : {};
      return {
        device: clean(member.device),
        person: clean(member.person),
        role: ROLES.includes(member.role) ? member.role : '',
        captain: member.captain === true,
        status: member.status === 'unclaimed' ? 'unclaimed' : 'claimed',
        joinedAt: clean(member.joinedAt),
        lastSeenAt: clean(member.lastSeenAt),
        publicKey: clean(member.publicKey),
        a2aTokenHash: clean(member.a2aTokenHash),
      };
    }).filter((member) => member.device && ROLES.includes(member.role)),
  };
}

export function membersPath(workspace) {
  return path.join(workspace, MEMBERS_FILE);
}

export function readMembers(workspace) {
  const file = membersPath(workspace);
  if (!existsSync(file)) return { roster: { ...DEFAULT_MEMBERS }, file, exists: false, error: null };
  try {
    const roster = normalizeMembers(JSON.parse(readFileSync(file, 'utf8')));
    const check = validateMembers(roster);
    return { roster, file, exists: true, error: check.ok ? null : check.errors.join('; ') };
  } catch (error) {
    return { roster: { ...DEFAULT_MEMBERS }, file, exists: true, error: String(error.message || error) };
  }
}

export function writeMembers(workspace, roster) {
  const normalized = normalizeMembers(roster);
  const check = validateMembers(normalized);
  if (!check.ok) throw new Error(check.errors.join('; '));
  const file = membersPath(workspace);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(normalized, null, 2) + '\n');
  return file;
}

export function validateMembers(roster) {
  const errors = [];
  if (!roster || typeof roster !== 'object') return { ok: false, errors: ['members 配置不是对象'] };
  if (roster.version !== 1) errors.push('members.version 必须为 1');
  const devices = new Set();
  const roles = new Map();
  let captains = 0;
  for (const member of roster.members || []) {
    if (!validDevice(member.device)) errors.push('member.device 不能为空');
    if (devices.has(member.device)) errors.push(`device 重复: ${member.device}`);
    devices.add(member.device);
    if (!ROLES.includes(member.role)) errors.push(`member.role 非法: ${member.role}`);
    if (roles.has(member.role)) errors.push(`role 重复: ${member.role}`);
    roles.set(member.role, member.device);
    if (member.captain) captains++;
  }
  if (captains > 1) errors.push('captain 只能有一个');
  if (captains === 1) {
    const captain = (roster.members || []).find((member) => member.captain);
    if (captain && !ROLES.includes(captain.role)) errors.push('captain 的 role 非法');
  }
  return { ok: errors.length === 0, errors };
}

export function claimMember(roster, input = {}) {
  const device = clean(input.device);
  const person = clean(input.person);
  const role = clean(input.role);
  const captain = input.captain === true;
  const confirmCaptain = input.confirmCaptain === true;
  const force = input.force === true;
  if (!device) return { ok: false, error: 'device 必填' };
  if (!ROLES.includes(role)) return { ok: false, error: `非法 role: ${role}` };
  if (captain && !confirmCaptain) return { ok: false, error: '认领 captain 需要显式确认（confirmCaptain=true）' };
  const normalized = normalizeMembers(roster);
  const existing = normalized.members.find((member) => member.device === device);
  const roleOwner = normalized.members.find((member) => member.role === role && member.device !== device);
  if (roleOwner && !force) {
    return { ok: false, conflict: true, error: `角色 ${role} 已被 ${roleOwner.device} 认领（需要 force 覆盖）` };
  }
  const currentCaptain = normalized.members.find((member) => member.captain);
  if (captain && currentCaptain && currentCaptain.device !== device && !confirmCaptain) {
    return { ok: false, conflict: true, error: `captain 已被 ${currentCaptain.device} 认领（需要显式确认）` };
  }
  const members = normalized.members.filter((member) => member.device !== device && !(force && member.role === role));
  if (captain) for (const member of members) member.captain = false;
  const now = new Date().toISOString();
  const nextMember = {
    device,
    person,
    role,
    captain,
    status: 'claimed',
    joinedAt: existing?.joinedAt || now,
    lastSeenAt: now,
    publicKey: clean(input.publicKey) || existing?.publicKey || '',
    a2aTokenHash: clean(input.a2aTokenHash) || existing?.a2aTokenHash || '',
  };
  members.push(nextMember);
  const next = normalizeMembers({ version: 1, members });
  const check = validateMembers(next);
  if (!check.ok) return { ok: false, error: check.errors.join('; ') };
  return { ok: true, roster: next, member: nextMember, replaced: roleOwner?.device || '' };
}

export function setMemberToken(rosterInput, { device, token }) {
  const roster = normalizeMembers(rosterInput);
  const target = String(device || '').trim();
  if (!target) return { ok: false, error: 'device 必填' };
  const member = roster.members.find((item) => item.device === target);
  if (!member) return { ok: false, error: `设备未认领: ${target}` };
  member.a2aTokenHash = token ? tokenHash(token) : '';
  member.lastSeenAt = new Date().toISOString();
  return { ok: true, roster, member };
}

export function roleForTokenHash(rosterInput, hash) {
  const wanted = String(hash || '').trim();
  if (!wanted) return '';
  const roster = normalizeMembers(rosterInput);
  return roster.members.find((member) => member.a2aTokenHash === wanted)?.role || '';
}

export function tokenHashes(rosterInput) {
  const roster = normalizeMembers(rosterInput);
  const out = {};
  for (const member of roster.members) {
    if (member.a2aTokenHash && ROLES.includes(member.role)) out[member.a2aTokenHash] = member.role;
  }
  return out;
}

export function membersDoctor(team = {}, rosterInput = {}, options = {}) {
  const roster = normalizeMembers(rosterInput);
  const members = roster.members;
  const checks = [];
  const add = (id, status, detail) => checks.push({ id, status, detail });
  add('repo', String(team.repo || '').trim() ? 'ok' : 'warn', String(team.repo || '').trim() || '未配置 Git 仓库');
  add('tailscale', team.tailscale && team.tailscale.enabled ? 'ok' : 'warn', team.tailscale && team.tailscale.enabled ? '已启用' : '未启用');
  add('roster', members.length ? 'ok' : 'warn', members.length ? `${members.length} 个成员` : '尚未认领成员');
  const claimed = new Set(members.map((member) => member.role));
  const missing = ROLES.filter((role) => !claimed.has(role));
  if (missing.length) add('roles', 'warn', `未认领角色: ${missing.join(', ')}`);
  else add('roles', 'ok', '三角色已认领');
  const duplicates = [];
  const seenRoles = new Set();
  for (const member of roster.members) {
    if (seenRoles.has(member.role)) duplicates.push(member.role);
    seenRoles.add(member.role);
  }
  if (duplicates.length) add('duplicates', 'fail', `重复角色: ${[...new Set(duplicates)].join(', ')}`);
  const captain = members.find((member) => member.captain);
  if (!captain) add('captain', 'warn', '尚未认领 captain');
  else if (team.captain && captain.role !== team.captain) add('captain', 'fail', `captain 不一致：roster=${captain.role}, team=${team.captain}`);
  else add('captain', 'ok', `${captain.device} → ${captain.role}`);
  if (options.device) {
    const local = members.find((member) => member.device === options.device);
    add('local', local ? 'ok' : 'warn', local ? `${local.role}${local.captain ? ' / captain' : ''}` : `本机 ${options.device} 尚未认领`);
  }
  const statusRank = { ok: 0, warn: 1, fail: 2 };
  const worst = checks.reduce((acc, item) => Math.max(acc, statusRank[item.status] || 0), 0);
  return { ok: worst < 2, checks, claimed: [...claimed], missing, captain: captain?.role || '' };
}
