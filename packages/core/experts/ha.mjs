#!/usr/bin/env node
/**
 * Expert-host HA helpers.
 *
 * v1.8.1: a deterministic, lease-based active-host selection for the single
 * expert supervisor. It is intentionally small: no consensus service, no
 * port listening, just a shared lease file plus priority windows.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const EXPERT_HA_VERSION = 1;
export const DEFAULT_EXPERT_HA = {
  enabled: false,
  candidates: [],
  leaseSec: 180,
  heartbeatSec: 60,
  claimDelaySec: 30,
};

export const EXPERT_ROLES = ['modeler', 'coder', 'writer'];

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeExpertHa(raw, host = '') {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const candidates = Array.isArray(source.candidates)
    ? [...new Set(source.candidates.map(String).filter((role) => EXPERT_ROLES.includes(role)))]
    : [];
  const fallback = EXPERT_ROLES.includes(String(host || '')) ? [String(host)] : [];
  return {
    enabled: source.enabled === true,
    candidates: candidates.length ? candidates : fallback,
    leaseSec: clamp(source.leaseSec, 30, 3600, DEFAULT_EXPERT_HA.leaseSec),
    heartbeatSec: clamp(source.heartbeatSec, 10, 600, DEFAULT_EXPERT_HA.heartbeatSec),
    claimDelaySec: clamp(source.claimDelaySec, 5, 300, DEFAULT_EXPERT_HA.claimDelaySec),
  };
}

export function readHostLease(file) {
  if (!file || !existsSync(file)) return null;
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (!value || typeof value !== 'object') return null;
    return value;
  } catch {
    return null;
  }
}

export function writeHostLease(file, lease) {
  if (!file || !lease || typeof lease !== 'object') return null;
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: EXPERT_HA_VERSION, ...lease }, null, 2) + '\n');
  renameSync(tmp, file);
  return lease;
}

export function evaluateExpertHa({ role, host = '', ha, lease, now = Date.now(), device = '' } = {}) {
  const config = normalizeExpertHa(ha, host);
  const candidates = config.candidates;
  const priority = candidates.indexOf(role);
  const base = {
    enabled: config.enabled,
    config,
    candidates,
    priority,
    lease: lease && typeof lease === 'object' ? lease : null,
    host: String(lease?.host || (config.enabled ? '' : host) || ''),
    isHost: !config.enabled ? host === role : false,
    heartbeat: false,
    nextLease: null,
    claim: null,
  };
  if (!config.enabled) return base;
  if (!EXPERT_ROLES.includes(role) || priority < 0) return base;

  const current = base.lease;
  const until = current ? Date.parse(current.leaseUntil || '') : NaN;
  const valid = Number.isFinite(until) && until > now;
  if (valid) {
    if (current.host === role) {
      const hb = Date.parse(current.heartbeatAt || current.claimedAt || '') || 0;
      const next = now - hb >= config.heartbeatSec * 1000
        ? { ...current, heartbeatAt: new Date(now).toISOString(), leaseUntil: new Date(now + config.leaseSec * 1000).toISOString() }
        : null;
      return { ...base, isHost: true, host: role, heartbeat: !!next, nextLease: next };
    }
    return { ...base, isHost: false, host: String(current.host || '') };
  }

  const expiredAt = Number.isFinite(until) ? until : 0;
  const notBefore = expiredAt + Math.max(0, priority) * config.claimDelaySec * 1000;
  if (now < notBefore) {
    return { ...base, isHost: false, host: String(current?.host || ''), claimAt: new Date(notBefore).toISOString() };
  }
  const claimedAt = new Date(now).toISOString();
  const next = {
    version: EXPERT_HA_VERSION,
    host: role,
    device: String(device || ''),
    epoch: (Number(current?.epoch) || 0) + 1,
    claimedAt,
    heartbeatAt: claimedAt,
    leaseUntil: new Date(now + config.leaseSec * 1000).toISOString(),
    previousHost: String(current?.host || ''),
  };
  return {
    ...base,
    isHost: true,
    host: role,
    heartbeat: true,
    nextLease: next,
    claim: next,
  };
}
