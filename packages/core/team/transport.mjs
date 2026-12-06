#!/usr/bin/env node
/**
 * MMCAS transport profiles
 *
 * 方案 presets 定义事实源/快路径/依赖；高级覆盖仍写到 team.transport。
 * 本模块只做数据模型、推荐与体检，不发起网络请求。
 */
export const TRANSPORT_PROFILES = {
  'github-only': {
    id: 'github-only',
    label: '仅 GitHub',
    description: 'GitHub 仓库是唯一事实源，不依赖 Tailscale/A2A/relay；最慢但门槛最低。',
    factSource: 'github',
    fastPath: 'none',
    requires: { github: true, tailscale: false, relay: false },
    experimental: false,
    backupRequired: false,
  },
  'tailscale-hybrid': {
    id: 'tailscale-hybrid',
    label: 'Tailscale 混合（推荐）',
    description: 'GitHub 事实源 + A2A/notices 快路径 + sync-hint；需要同一 Tailscale 网络。',
    factSource: 'github',
    fastPath: 'a2a',
    requires: { github: true, tailscale: true, relay: false },
    experimental: false,
    backupRequired: false,
  },
  'relay-hybrid': {
    id: 'relay-hybrid',
    label: 'Relay 混合',
    description: 'GitHub 镜像 + relay 快路径；需要 relay 宿主，relay 故障时回落 GitHub/A2A。',
    factSource: 'github',
    fastPath: 'relay',
    requires: { github: true, tailscale: true, relay: true },
    experimental: false,
    backupRequired: false,
  },
  'relay-only': {
    id: 'relay-only',
    label: '仅 Relay（实验性）',
    description: '无 GitHub；relay 是唯一事实源。必须定期手动导出备份，冲突需人工处理。',
    factSource: 'relay',
    fastPath: 'relay',
    requires: { github: false, tailscale: true, relay: true },
    experimental: true,
    backupRequired: true,
  },
};

export const TRANSPORT_PROFILE_IDS = Object.keys(TRANSPORT_PROFILES);
export const DEFAULT_TRANSPORT_PROFILE = 'github-only';

export const DEFAULT_TRANSPORT = {
  version: 1,
  profile: DEFAULT_TRANSPORT_PROFILE,
  factSource: 'github',
  fastPath: 'none',
  relay: { enabled: false, url: '', host: '' },
  backupExportRequired: false,
  overrides: {},
};

function asBool(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback;
}

function asString(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

export const TRANSPORT_OVERRIDE_KEYS = ['github', 'tailscale', 'a2a', 'relay', 'syncHint', 'backupExportRequired', 'factSource', 'fastPath'];
export const TRANSPORT_FACT_SOURCES = ['github', 'relay'];
export const TRANSPORT_FAST_PATHS = ['none', 'a2a', 'relay'];

export function normalizeOverrides(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const key of ['github', 'tailscale', 'a2a', 'relay', 'syncHint', 'backupExportRequired']) {
    if (typeof input[key] === 'boolean') out[key] = input[key];
  }
  if (TRANSPORT_FACT_SOURCES.includes(input.factSource)) out.factSource = input.factSource;
  if (TRANSPORT_FAST_PATHS.includes(input.fastPath)) out.fastPath = input.fastPath;
  return out;
}

export function isTransportProfile(id) {
  return TRANSPORT_PROFILE_IDS.includes(id);
}

export function normalizeTransport(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const profile = isTransportProfile(input.profile) ? input.profile : DEFAULT_TRANSPORT_PROFILE;
  const preset = TRANSPORT_PROFILES[profile];
  const relay = input.relay && typeof input.relay === 'object' ? input.relay : {};
  const overrides = normalizeOverrides(input.overrides);
  const relayOverride = overrides.relay;
  const enabled = typeof relay.enabled === 'boolean' ? relay.enabled : (relayOverride !== undefined ? relayOverride : preset.requires.relay);
  return {
    version: 1,
    profile,
    factSource: overrides.factSource || asString(input.factSource, preset.factSource) || preset.factSource,
    fastPath: overrides.fastPath || asString(input.fastPath, preset.fastPath) || preset.fastPath,
    relay: {
      enabled: relayOverride === false ? false : (enabled && (preset.requires.relay || relay.enabled === true || relayOverride === true)),
      url: asString(relay.url),
      host: asString(relay.host),
    },
    backupExportRequired: overrides.backupExportRequired !== undefined
      ? overrides.backupExportRequired
      : asBool(input.backupExportRequired, preset.backupRequired),
    overrides,
  };
}

export function recommendTransport({ repo = '', tailscale = false, relay = false } = {}) {
  const hasRepo = !!String(repo || '').trim();
  const hasRelay = !!String(relay || '').trim();
  const hasTailscale = tailscale === true;
  if (hasRelay) return hasRepo ? 'relay-hybrid' : 'relay-only';
  if (hasRepo && hasTailscale) return 'tailscale-hybrid';
  return 'github-only';
}

export function validateTransport(team = {}, options = {}) {
  const strict = options.strict === true;
  const transport = normalizeTransport(team.transport);
  const preset = TRANSPORT_PROFILES[transport.profile];
  const ov = transport.overrides || {};
  const githubEnabled = ov.github !== false;
  const tailscaleEnabled = ov.tailscale !== false && team.tailscale && team.tailscale.enabled === true;
  const a2aEnabled = ov.a2a !== false && tailscaleEnabled;
  const errors = [];
  const warnings = [];
  const issues = [];
  const addError = (code, field, message, fix) => {
    errors.push(message);
    issues.push({ code, field, message, fix, severity: 'error' });
  };
  const addWarning = (code, field, message, fix = '') => {
    warnings.push(message);
    issues.push({ code, field, message, fix, severity: 'warn' });
  };
  if (!isTransportProfile((team.transport || {}).profile)) {
    addWarning('unknown_profile', 'transport.profile', `未知 transport profile，已回退 ${DEFAULT_TRANSPORT_PROFILE}`, `可选：${TRANSPORT_PROFILE_IDS.join(', ')}`);
  }
  if (preset.requires.github && !String(team.repo || '').trim()) {
    if (strict) addError('repo_missing', 'repo', '缺少 GitHub 仓库地址', '填写 team.repo，或改用 relay-only 方案');
    else addWarning('repo_missing', 'repo', '未配置 Git 仓库；GitHub 事实源尚不可用。', '填写 team.repo，或改用 relay-only 方案');
  }
  if (preset.requires.tailscale && !(team.tailscale && team.tailscale.enabled === true)) {
    addError('tailscale_disabled', 'tailscale.enabled', `${preset.label} 需要启用 Tailscale。`, '勾选“使用 Tailscale”，或改用 github-only 方案');
  }
  if (preset.requires.relay && !transport.relay.url && !transport.relay.host) {
    addError('relay_missing', 'transport.relay.url', `${preset.label} 需要 relay URL 或 host。`, '填写 relay 地址，或改用 tailscale-hybrid 方案');
  }
  if (preset.requires.relay && !transport.relay.enabled) {
    addError('relay_disabled', 'transport.relay.enabled', `${preset.label} 需要启用 relay。`, '选择 relay 方案并启用 relay');
  }
  if (preset.requires.tailscale && ov.tailscale === false) {
    addError('tailscale_disabled_override', 'transport.overrides.tailscale', `${preset.label} 不能关闭 Tailscale。`, '关闭高级覆盖，或改用 github-only 方案');
  }
  if (transport.factSource === 'github' && !githubEnabled) {
    addError('github_disabled', 'transport.overrides.github', '事实源为 GitHub，但高级覆盖关闭了 GitHub。', '启用 GitHub，或把事实源改为 relay');
  }
  if (transport.factSource === 'relay' && !transport.relay.enabled) {
    addError('relay_fact_source_disabled', 'transport.overrides.relay', '事实源为 relay，但 relay 未启用。', '启用 relay，或把事实源改为 github');
  }
  if (transport.fastPath === 'a2a' && !a2aEnabled) {
    addError('a2a_fast_path_disabled', 'transport.overrides.a2a', '快路径为 A2A，但 A2A 或 Tailscale 被关闭。', '启用 A2A/Tailscale，或把快路径改为 none/relay');
  }
  if (transport.fastPath === 'relay' && !transport.relay.enabled) {
    addError('relay_fast_path_disabled', 'transport.overrides.relay', '快路径为 relay，但 relay 未启用。', '启用 relay，或把快路径改为 none');
  }
  if (transport.profile === 'relay-only' && ov.backupExportRequired === false) {
    addWarning('backup_override', 'transport.overrides.backupExportRequired', 'relay-only 的备份要求被高级覆盖关闭，风险自负。', '建议保持 backupExportRequired=true');
  }
  if (transport.factSource !== preset.factSource) {
    addWarning('fact_source_override', 'transport.factSource', `事实源被覆盖为 ${transport.factSource}（preset 默认 ${preset.factSource}）。`);
  }
  if (transport.fastPath !== preset.fastPath) {
    addWarning('fast_path_override', 'transport.fastPath', `快路径被覆盖为 ${transport.fastPath}（preset 默认 ${preset.fastPath}）。`);
  }
  if (preset.experimental) addWarning('experimental', 'transport.profile', '实验性方案：请定期导出备份，并准备人工处理冲突。', '先用 relay-hybrid；relay-only 需确认备份策略');
  if (transport.backupExportRequired) addWarning('backup_required', 'transport.backupExportRequired', '此方案要求强制备份/导出。', '在设置中心执行“导出备份”并记录时间');
  return { ok: errors.length === 0, errors, warnings, issues, transport, preset };
}

export function transportDoctor(team = {}, options = {}) {
  const result = validateTransport(team, { strict: options.strict === true });
  const transport = result.transport;
  const preset = result.preset;
  const checks = [];
  const add = (id, status, detail, code = id) => checks.push({ id, code, status, detail });
  add('profile', isTransportProfile((team.transport || {}).profile) ? 'ok' : 'warn', transport.profile);
  add('factSource', 'ok', transport.factSource);
  add('fastPath', 'ok', transport.fastPath);
  const ov = transport.overrides || {};
  const githubEnabled = ov.github !== false;
  const tailscaleEnabled = ov.tailscale !== false && team.tailscale && team.tailscale.enabled === true;
  const a2aEffective = ov.a2a !== false && tailscaleEnabled;
  add('repo', String(team.repo || '').trim() ? 'ok' : (preset.requires.github ? (options.strict === true ? 'fail' : 'warn') : 'ok'), String(team.repo || '').trim() || '未配置');
  add('github', githubEnabled || transport.factSource !== 'github' ? 'ok' : 'fail', githubEnabled ? '已启用' : '已关闭（高级覆盖）');
  add('tailscale', tailscaleEnabled ? 'ok' : (preset.requires.tailscale ? 'fail' : 'warn'), tailscaleEnabled ? '已启用' : (ov.tailscale === false ? '已关闭（高级覆盖）' : '未启用'));
  add('relay', (transport.relay.url || transport.relay.host) ? 'ok' : (preset.requires.relay ? 'fail' : 'ok'), transport.relay.url || transport.relay.host || '未配置');
  if (preset.requires.relay) add('relayEnabled', transport.relay.enabled ? 'ok' : 'fail', transport.relay.enabled ? '已启用' : '未启用');
  if (options.a2a !== undefined) {
    const active = options.a2a === true && a2aEffective;
    add('a2a', active ? 'ok' : (ov.a2a === false && transport.fastPath === 'a2a' ? 'fail' : 'warn'), active ? '已启用' : (ov.a2a === false ? '已关闭（高级覆盖）' : '未启用'));
  }
  if (Object.keys(ov).length) add('overrides', 'ok', JSON.stringify(ov));
  if (options.relayProbe) {
    const probe = options.relayProbe;
    add('relayReachable', probe.ok ? 'ok' : 'fail', probe.ok
      ? (probe.empty ? '可达（空仓库，可初始化）' : `可达 ${String(probe.head || '').slice(0, 8)}`)
      : String(probe.error || 'relay 不可达').slice(0, 160));
  }
  if (transport.backupExportRequired) {
    const last = String(options.lastExportAt || '');
    add('backup', last ? 'ok' : 'warn', last ? `上次导出 ${last}` : '尚未记录导出时间');
  }
  for (const error of result.errors) add('validation', 'fail', error, 'validation.' + error.slice(0, 24));
  for (const warning of result.warnings) add('validation', 'warn', warning, 'validation.' + warning.slice(0, 24));
  const statusRank = { ok: 0, warn: 1, fail: 2 };
  const worst = checks.reduce((acc, item) => Math.max(acc, statusRank[item.status] || 0), 0);
  return {
    ok: worst < 2,
    profile: transport.profile,
    recommended: recommendTransport({ repo: team.repo, tailscale: team.tailscale && team.tailscale.enabled, relay: transport.relay.url || transport.relay.host }),
    transport,
    checks,
    errors: result.errors,
    warnings: result.warnings,
  };
}
