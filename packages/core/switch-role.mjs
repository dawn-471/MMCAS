#!/usr/bin/env node
/**
 * MMCAS switch-role (v1.8.1)
 *
 * 本地角色切换：更新 profile 的 mmcas-panel.role 与默认 agent preset，
 * 切换角色 skills、git author 与可选默认模型，并记录 active-role；
 * 已有非空会话不会原地换 composition，必须新建会话。
 *
 * 用法:
 *   node switch-role.mjs --home <DSH_HOME> --role <modeler|coder|writer>
 *        [--profiles web,desktop] [--state <active-role.json>]
 *        [--skills-dir <roles-root>] [--sync-config <sync.config.json>]
 *        [--role-model <model>] [--dry-run]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, cpSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readText, writeText, getEntry, setEntryConfigScalars } from './profile-patch.mjs';
import { PRESET_ROLES } from './write-role-presets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function skillNames(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(path.join(dir, entry.name, 'SKILL.md')))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function resolveSkillsRoot(options = {}) {
  const bases = [
    options.skillsDir,
    process.env.MMCAS_ROLES_DIR,
    path.join(HERE, 'roles'),
    path.resolve(HERE, '..', '..', 'packages'),
    path.resolve(HERE, '..', '..', '..', 'packages'),
  ].filter(Boolean);
  return bases.find((dir) => {
    if (!existsSync(dir)) return false;
    return PRESET_ROLES.some((role) => existsSync(path.join(dir, role, 'skills')));
  }) || '';
}

function resolveSyncConfig(options = {}) {
  const candidates = [
    options.syncConfig,
    process.env.MMCAS_SYNC_CONFIG,
    path.resolve(HERE, '..', '..', 'config', 'sync.config.json'),
    path.resolve(HERE, '..', '..', '..', 'config', 'sync.config.json'),
    path.join(process.cwd(), 'config', 'sync.config.json'),
  ].filter(Boolean);
  return candidates.find((file) => existsSync(file)) || '';
}

function applySkills({ home, role, previousRole = '', skillsRoot, dryRun }) {
  const manifestFile = path.join(home, 'mmcas-skills.json');
  const manifest = readJson(manifestFile) || {};
  const prevRole = String(manifest.role || previousRole || '');
  const installed = Array.isArray(manifest.skills) ? manifest.skills : [];
  const skillsDir = path.join(home, 'skills');
  let remove = installed;
  if (!remove.length && prevRole && skillsRoot) remove = skillNames(path.join(skillsRoot, prevRole, 'skills'));
  if (!dryRun) {
    for (const name of remove) {
      if (!name || name.includes('..') || name.includes('/') || name.includes('\\')) continue;
      try { rmSync(path.join(skillsDir, name), { recursive: true, force: true }); } catch {}
    }
  }
  const source = skillsRoot ? path.join(skillsRoot, role, 'skills') : '';
  const next = source && existsSync(source) ? skillNames(source) : [];
  if (!dryRun && next.length) {
    mkdirSync(skillsDir, { recursive: true });
    for (const name of next) {
      const src = path.join(source, name);
      const dst = path.join(skillsDir, name);
      try {
        rmSync(dst, { recursive: true, force: true });
        cpSync(src, dst, { recursive: true });
      } catch {}
    }
  }
  if (!dryRun) {
    mkdirSync(home, { recursive: true });
    writeFileSync(manifestFile, JSON.stringify({ version: 1, role, skills: next, installedAt: new Date().toISOString() }, null, 2) + '\n');
  }
  return { file: manifestFile, source, removed: remove, installed: next };
}

function applySyncAuthor({ syncConfig, role, dryRun }) {
  if (!syncConfig) return null;
  const config = readJson(syncConfig);
  if (!config) return null;
  const next = { ...config, authorName: `mmcas-${role}`, authorEmail: `${role}@mmcas.local` };
  if (!dryRun) writeFileSync(syncConfig, JSON.stringify(next, null, 2) + '\n');
  return { file: syncConfig, authorName: next.authorName, authorEmail: next.authorEmail };
}

function arg(args, name) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : null;
}
function has(args, name) {
  return args.includes(`--${name}`);
}

export function switchRole({ home, role, profiles = ['web'], stateFile, skillsDir, syncConfig, roleModel = '', dryRun = false } = {}) {
  if (!home) return { ok: false, errors: ['--home 必填'] };
  if (!PRESET_ROLES.includes(role)) return { ok: false, errors: [`非法 role: ${role}`] };
  const results = [];
  const stateBefore = readJson(stateFile || path.join(home, 'mmcas-active-role.json'));
  let previousRole = String(stateBefore?.role || '');
  for (const profile of profiles) {
    const file = path.join(home, 'profiles', profile, 'cordis.patch.yml');
    if (!existsSync(file)) { results.push({ profile, ok: false, error: `profile 不存在: ${file}` }); continue; }
    let patch = readText(file, '# MMCAS profile patch\n[]\n');
    if (!getEntry(patch, 'mmcas-panel')) { results.push({ profile, ok: false, error: `缺少 mmcas-panel: ${file}` }); continue; }
    if (!previousRole) {
      const match = /^\s+role:\s*(modeler|coder|writer)\b/m.exec(getEntry(patch, 'mmcas-panel') || '');
      if (match) previousRole = match[1];
    }
    patch = setEntryConfigScalars(patch, 'mmcas-panel', { role });
    if (getEntry(patch, 'agent-preset-registry')) {
      patch = setEntryConfigScalars(patch, 'agent-preset-registry', { default: role });
    }
    if (roleModel && getEntry(patch, 'agent-default-model')) {
      patch = setEntryConfigScalars(patch, 'agent-default-model', { model: roleModel });
    }
    if (!dryRun) writeText(file, patch);
    results.push({ profile, ok: true, file });
  }
  const skillsRoot = resolveSkillsRoot({ skillsDir });
  const skills = applySkills({ home, role, previousRole, skillsRoot, dryRun });
  const sync = applySyncAuthor({ syncConfig: syncConfig || resolveSyncConfig(), role, dryRun });
  const state = stateFile || path.join(home, 'mmcas-active-role.json');
  if (!dryRun) {
    mkdirSync(path.dirname(state), { recursive: true });
    writeFileSync(state, JSON.stringify({ role, switchedAt: new Date().toISOString(), profiles, skills: skills.installed, roleModel: roleModel || null }, null, 2) + '\n');
  }
  return {
    ok: results.every((item) => item.ok),
    role,
    stateFile: state,
    profiles: results,
    skills,
    sync,
    roleModel: roleModel || null,
    note: `角色已切到 ${role}；skills 已切换到 ${skills.installed.length} 个，git author ${sync ? sync.authorName : '未找到 sync.config.json'}；已有非空会话不能原地切换，请新建会话并选择 preset ${role}，然后重启 dsh/MMCAS 使面板 role 生效。CLI 仅改本地 profile；members.json roster / A2A 设备 token 请通过面板“设置 → 角色切换”完成。`,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const result = switchRole({
    home: arg(args, 'home'),
    role: arg(args, 'role'),
    profiles: (arg(args, 'profiles') || 'web').split(',').map((item) => item.trim()).filter(Boolean),
    stateFile: arg(args, 'state') || '',
    skillsDir: arg(args, 'skills-dir') || '',
    syncConfig: arg(args, 'sync-config') || '',
    roleModel: arg(args, 'role-model') || '',
    dryRun: has(args, 'dry-run'),
  });
  if (!result.ok) {
    for (const item of result.errors || result.profiles.filter((p) => !p.ok).map((p) => p.error)) console.error('FAIL ' + item);
    process.exit(2);
  }
  for (const item of result.profiles) console.log(`OK ${item.profile} -> ${item.file}`);
  console.log(result.note);
}
