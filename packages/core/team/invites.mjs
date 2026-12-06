#!/usr/bin/env node
/**
 * MMCAS invites
 *
 * 一次性、短期、角色绑定的邀请码；默认 24h，token 只返回一次，文件只存哈希。
 * 邀请不替代 repo 权限/Tailscale ACL，只约束 roster 的角色认领。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ROLES, claimMember, normalizeMembers, validateMembers } from './members.mjs';

export const INVITES_FILE = 'invites.json';
export const DEFAULT_INVITE_TTL_HOURS = 24;
export const DEFAULT_INVITES = { version: 1, invites: [] };

function clean(value) {
  return String(value || '').trim();
}

function hashToken(token) {
  return createHash('sha256').update(clean(token)).digest('hex');
}

function iso(ms) {
  return new Date(ms).toISOString();
}

export function normalizeInvites(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const invites = Array.isArray(source.invites) ? source.invites : [];
  return {
    version: 1,
    invites: invites.map((item) => {
      const invite = item && typeof item === 'object' ? item : {};
      return {
        id: clean(invite.id),
        codeHash: clean(invite.codeHash),
        role: ROLES.includes(invite.role) ? invite.role : '',
        captain: invite.captain === true,
        createdBy: clean(invite.createdBy),
        person: clean(invite.person),
        createdAt: clean(invite.createdAt),
        expiresAt: clean(invite.expiresAt),
        usedAt: clean(invite.usedAt),
        usedBy: clean(invite.usedBy),
      };
    }).filter((invite) => invite.id && invite.codeHash && ROLES.includes(invite.role)),
  };
}

export function invitesPath(workspace) {
  return path.join(workspace, INVITES_FILE);
}

export function readInvites(workspace) {
  const file = invitesPath(workspace);
  if (!existsSync(file)) return { invites: { ...DEFAULT_INVITES }, file, exists: false, error: null };
  try {
    const invites = normalizeInvites(JSON.parse(readFileSync(file, 'utf8')));
    return { invites, file, exists: true, error: null };
  } catch (error) {
    return { invites: { ...DEFAULT_INVITES }, file, exists: true, error: String(error.message || error) };
  }
}

export function writeInvites(workspace, invites) {
  const normalized = normalizeInvites(invites);
  const file = invitesPath(workspace);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(normalized, null, 2) + '\n');
  return file;
}

export function createInvite(invitesInput, input = {}) {
  const invites = normalizeInvites(invitesInput);
  const role = clean(input.role);
  if (!ROLES.includes(role)) return { ok: false, error: `非法 role: ${role}` };
  const ttlHours = Math.min(Math.max(Number(input.ttlHours) || DEFAULT_INVITE_TTL_HOURS, 1), 24 * 7);
  const captain = input.captain === true;
  if (captain && input.allowCaptain !== true) return { ok: false, error: 'captain 邀请未启用' };
  const now = Number(input.now) || Date.now();
  const token = randomBytes(24).toString('base64url');
  const invite = {
    id: 'INV-' + randomUUID().slice(0, 8),
    codeHash: hashToken(token),
    role,
    captain,
    createdBy: clean(input.createdBy),
    person: clean(input.person),
    createdAt: iso(now),
    expiresAt: iso(now + ttlHours * 3600 * 1000),
    usedAt: '',
    usedBy: '',
  };
  const next = normalizeInvites({ version: 1, invites: invites.invites.concat([invite]).slice(-100) });
  return { ok: true, invites: next, invite, token, ttlHours };
}

export function claimInvite({ invites: invitesInput, roster: rosterInput, token, device, person, force = false, confirmCaptain = false, now = Date.now() } = {}) {
  const invites = normalizeInvites(invitesInput);
  const hash = hashToken(token);
  if (!hash || !clean(token)) return { ok: false, error: '邀请码必填' };
  const invite = invites.invites.find((item) => item.codeHash === hash);
  if (!invite) return { ok: false, error: '邀请码无效' };
  if (invite.usedAt) return { ok: false, error: `邀请码已使用（${invite.usedBy || '未知设备'}）` };
  if (Date.parse(invite.expiresAt) <= now) return { ok: false, error: '邀请码已过期' };
  if (invite.captain && !confirmCaptain) return { ok: false, error: 'captain 邀请需要显式确认（confirmCaptain=true）' };
  const memberResult = claimMember(normalizeMembers(rosterInput), {
    device,
    person: person || invite.person,
    role: invite.role,
    captain: invite.captain,
    confirmCaptain: invite.captain ? confirmCaptain : true,
    force: force === true,
  });
  if (!memberResult.ok) return memberResult;
  const usedAt = iso(now);
  const nextInvites = normalizeInvites({
    version: 1,
    invites: invites.invites.map((item) => item.id === invite.id
      ? { ...item, usedAt, usedBy: clean(device) }
      : item),
  });
  const check = validateMembers(memberResult.roster);
  if (!check.ok) return { ok: false, error: check.errors.join('; ') };
  return { ok: true, invites: nextInvites, invite: nextInvites.invites.find((item) => item.id === invite.id) || invite, roster: memberResult.roster, member: memberResult.member };
}

export function inviteBundle(invite, token, team = {}) {
  return {
    version: 1,
    token,
    inviteId: invite.id,
    role: invite.role,
    captain: invite.captain,
    expiresAt: invite.expiresAt,
    repo: String(team.repo || ''),
    tailscale: team.tailscale && team.tailscale.enabled === true,
    transportProfile: (team.transport && team.transport.profile) || 'github-only',
  };
}

export function invitesDoctor(invitesInput, now = Date.now()) {
  const invites = normalizeInvites(invitesInput);
  const active = invites.invites.filter((invite) => !invite.usedAt && Date.parse(invite.expiresAt) > now);
  const expired = invites.invites.filter((invite) => !invite.usedAt && Date.parse(invite.expiresAt) <= now);
  const used = invites.invites.filter((invite) => invite.usedAt);
  return { ok: true, total: invites.invites.length, active: active.length, expired: expired.length, used: used.length };
}
