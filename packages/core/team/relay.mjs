#!/usr/bin/env node
/**
 * MMCAS relay helpers
 *
 * relay 是 Tailscale 内的 bare git remote（不是消息总线）：
 * relay-hybrid = relay 优先 + GitHub 镜像；relay-only = 仅 relay + 强制导出。
 */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { normalizeTransport } from './transport.mjs';
import { validateGitRef, validateGitUrl } from './git-url.mjs';

export const RELAY_REMOTE = 'mmcas-relay';
export const GITHUB_REMOTE = 'origin';

export function readTeamFile(workspace) {
  const file = path.join(workspace, 'team.json');
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

export function relayConfig(team = {}) {
  const raw = team && team.transport && typeof team.transport === 'object' ? team.transport : {};
  const transport = normalizeTransport(raw);
  const overrides = transport.overrides || {};
  const profile = transport.profile || 'github-only';
  const relay = transport.relay && typeof transport.relay === 'object' ? transport.relay : {};
  const url = String(relay.url || relay.host || '').trim();
  const hybrid = profile === 'relay-hybrid';
  const only = profile === 'relay-only';
  const githubEnabled = overrides.github !== false;
  return {
    profile,
    url,
    enabled: transport.relay.enabled === true && !!url,
    hybrid,
    only,
    remote: RELAY_REMOTE,
    mirror: !only && githubEnabled ? GITHUB_REMOTE : '',
    githubEnabled,
    fallback: hybrid && githubEnabled,
    backupRequired: transport.backupExportRequired === true,
    overrides,
  };
}

export function relayRemotes(info, defaultRemote = GITHUB_REMOTE) {
  if (!info || !info.enabled) return [defaultRemote];
  if (info.only) return [info.remote];
  return [info.remote, info.mirror].filter((item, index, all) => item && all.indexOf(item) === index);
}

export function probeRelay({ gitBin = 'git', url = '', branch = 'main', timeoutMs = 8000 } = {}) {
  const target = String(url || '').trim();
  if (!target) return { ok: false, empty: false, error: '未配置 relay URL' };
  const checkedUrl = validateGitUrl(target);
  if (!checkedUrl.ok) return { ok: false, empty: false, url: '', error: checkedUrl.error };
  const checkedBranch = validateGitRef(branch);
  if (!checkedBranch.ok) return { ok: false, empty: false, url: checkedUrl.url, error: checkedBranch.error };
  const result = spawnSync(gitBin, ['ls-remote', '--', target, `refs/heads/${checkedBranch.ref}`], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: Math.max(1000, Number(timeoutMs) || 8000),
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (result.status !== 0) {
    return { ok: false, empty: false, url: checkedUrl.url, error: String(result.stderr || result.stdout || result.error || 'relay 不可达').trim().slice(0, 300) };
  }
  const head = String(result.stdout || '').trim().split(/\s+/)[0] || '';
  return { ok: true, empty: !head, head, url: checkedUrl.url, branch };
}

export function backupFile(outDir, now = new Date()) {  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return path.join(outDir, `mmcas-backup-${stamp}.bundle`);
}

export function createGitBundle({ workspace, outDir, gitBin = 'git', now = new Date() }) {
  if (!workspace || !existsSync(workspace)) return { ok: false, error: 'workspace 不存在' };
  mkdirSync(outDir, { recursive: true });
  const file = backupFile(outDir, now);
  const result = spawnSync(gitBin, ['bundle', 'create', file, '--all'], {
    cwd: workspace,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
  });
  if (result.status !== 0) {
    return { ok: false, error: String(result.stderr || result.stdout || result.error || 'git bundle 失败').trim().slice(0, 300) };
  }
  let bytes = 0;
  try { bytes = statSync(file).size; } catch {}
  return { ok: true, file, bytes };
}
