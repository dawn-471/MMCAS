#!/usr/bin/env node
/**
 * MMCAS role presets (v1.8)
 *
 * 在一个 dsh profile 内生成 modeler / coder / writer 三个 agent preset，
 * 供新会话选择；已有非空会话不原地切换。
 *
 * 用法:
 *   node write-role-presets.mjs --home <DSH_HOME> --roles-dir <dir>
 *        [--profiles web,desktop] [--default modeler]
 *        [--template <standard-preset.yml>] [--workspace <ws>] [--core <core>]
 *        [--dry-run]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readText, writeText, upsertEntry, removeEntry, indentLines } from './profile-patch.mjs';

export const PRESET_ROLES = ['modeler', 'coder', 'writer'];
export const DEFAULT_ROLE_NAMES = { modeler: 'Modeler', coder: 'Coder', writer: 'Writer' };
const HERE = path.dirname(fileURLToPath(import.meta.url));

function arg(args, name) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : null;
}
function hashText(text) {
  return createHash('sha256').update(String(text || '')).digest('hex');
}
function has(args, name) {
  return args.includes(`--${name}`);
}
const MARK_START = '# MMCAS role presets start';
const MARK_END = '# MMCAS role presets end';
function stripPresetBlock(text) {
  let out = String(text || '');
  const start = out.indexOf(MARK_START);
  const end = out.indexOf(MARK_END);
  if (start !== -1 && end > start) out = out.slice(0, start) + out.slice(end + MARK_END.length);
  for (const role of PRESET_ROLES) out = removeEntry(out, `preset-${role}`);
  return out;
}
function presetInsertBlock(presets) {
  const lines = [MARK_START, '- insert:'];
  for (const block of presets) {
    for (const line of block.split('\n')) lines.push('    ' + line);
  }
  lines.push(MARK_END);
  return lines.join('\n');
}

export function buildRolePresets({ rolesDir, template, defaultRole = 'modeler', workspace = '', core = '' } = {}) {
  const errors = [];
  if (!rolesDir || !existsSync(rolesDir)) errors.push(`roles-dir 不存在: ${rolesDir || '-'}`);
  if (!template || !existsSync(template)) errors.push(`preset 模板不存在: ${template || '-'}`);
  if (!PRESET_ROLES.includes(defaultRole)) errors.push(`非法 default role: ${defaultRole}`);
  if (errors.length) return { ok: false, errors };
  const tpl = readFileSync(template, 'utf8');
  const presets = [];
  const versions = {};
  for (let index = 0; index < PRESET_ROLES.length; index++) {
    const role = PRESET_ROLES[index];
    const file = path.join(rolesDir, role, 'role.md');
    if (!existsSync(file)) { errors.push(`缺少角色文档: ${file}`); continue; }
    const baseText = readFileSync(file, 'utf8').trim();
    const overrideFile = path.join(rolesDir, role, 'override.md');
    const overrideText = existsSync(overrideFile) ? readFileSync(overrideFile, 'utf8').trim() : '';
    const baseHash = hashText(baseText);
    const overrideHash = overrideText ? hashText(overrideText) : '';
    let roleText = baseText;
    if (overrideText) {
      roleText += `\n\n<!-- MMCAS role override · base ${baseHash.slice(0, 8)} -->\n${overrideText}`;
    }
    if (workspace) roleText = roleText.split('{WORKSPACE}').join(workspace.replace(/\\/g, '/'));
    if (core) roleText = roleText.split('{CORE}').join(core.replace(/\\/g, '/'));
    const plugins = tpl.trimEnd().split('__ROLE_LINES__').join(indentLines(roleText, 12));
    const description = `role.md @ ${baseHash.slice(0, 8)}${overrideHash ? ` + override @ ${overrideHash.slice(0, 8)}` : ''}`;
    presets.push([
      `- id: preset-${role}`,
      "  name: '@deepseek-ai/dsh-agent-preset'",
      '  config:',
      `    id: ${role}`,
      `    name: ${DEFAULT_ROLE_NAMES[role]}`,
      `    description: ${JSON.stringify(description)}`,
      `    order: ${index + 1}`,
      '    plugins:',
      plugins,
    ].join('\n'));
    versions[role] = { base: baseHash, override: overrideHash, combined: hashText(roleText), description, at: new Date().toISOString() };
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    presets,
    versions,
    registry: [
      '- id: agent-preset-registry',
      "  name: '@deepseek-ai/dsh-agent-preset-registry'",
      '  config:',
      `    default: ${defaultRole}`,
    ].join('\n'),
  };
}

export function applyRolePresets({ home, profiles = ['web'], rolesDir, template, defaultRole = 'modeler', workspace = '', core = '', dryRun = false } = {}) {
  if (!home) return { ok: false, errors: ['--home 必填'] };
  const built = buildRolePresets({ rolesDir, template, defaultRole, workspace, core });
  if (!built.ok) return built;
  const results = [];
  for (const profile of profiles) {
    const dir = path.join(home, 'profiles', profile);
    const file = path.join(dir, 'cordis.patch.yml');
    if (!existsSync(file)) {
      results.push({ profile, ok: false, error: `profile 不存在: ${file}` });
      continue;
    }
    let patch = readText(file, '# MMCAS profile patch\n[]\n');
    patch = patch.replace(/^\s*\[\]\s*$/m, '').trimEnd();
    patch = stripPresetBlock(patch);
    patch = upsertEntry(patch, 'preset-standard', '- id: preset-standard\n  disabled: true');
    patch = upsertEntry(patch, 'system-prompt', '- id: system-prompt\n  disabled: true');
    patch = upsertEntry(patch, 'ui-agent-preset', '- id: ui-agent-preset\n  disabled: false');
    patch = upsertEntry(patch, 'agent-preset-registry', built.registry);
    patch = patch.trimEnd() + '\n\n' + presetInsertBlock(built.presets) + '\n';
    if (!dryRun) writeText(file, patch);
    results.push({ profile, ok: true, file, patch });
  }
  const versionsFile = path.join(home, 'mmcas-role-versions.json');
  if (!dryRun) {
    writeFileSync(versionsFile, JSON.stringify({ version: 1, roles: built.versions, at: new Date().toISOString() }, null, 2) + '\n');
  }
  return { ok: results.every((item) => item.ok), profiles: results, defaultRole, versions: built.versions, versionsFile };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const home = arg(args, 'home');
  const rolesDir = arg(args, 'roles-dir');
  const template = arg(args, 'template') || path.join(HERE, 'standard-preset-021.yml');
  const profiles = (arg(args, 'profiles') || 'web').split(',').map((item) => item.trim()).filter(Boolean);
  const defaultRole = arg(args, 'default') || 'modeler';
  const result = applyRolePresets({
    home,
    profiles,
    rolesDir,
    template,
    defaultRole,
    workspace: arg(args, 'workspace') || '',
    core: arg(args, 'core') || '',
    dryRun: has(args, 'dry-run'),
  });
  if (!result.ok) {
    for (const item of result.errors || result.profiles.filter((p) => !p.ok).map((p) => p.error)) console.error('FAIL ' + item);
    process.exit(2);
  }
  for (const item of result.profiles) {
    console.log(`OK ${item.profile} -> ${item.file}`);
    if (has(args, 'dry-run')) console.log(item.patch);
  }
}
