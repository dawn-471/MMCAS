/**
 * @mmcas/dsh-panel —— host 侧 v2
 * 管理 API 挂载在 DSH Web Server 的同源 /mmcas 前缀下（web 与 dsh-app:// 桌面端一致）；
 * 无独立 UI 端口、无 location.port 推导、无 19398 特例。仅测试/无 webServer 时回退 config.port。
 *   GET  /api/state   面板状态（任务卡/设备/记忆/git/同步水位）
 *   GET  /api/tasks   任务卡列表
 *   POST /api/tasks   新建任务 {title, owner, desc}
 *   PUT  /api/tasks   更新 {id, status?, title?, desc?}（三状态机校验）
 *   DELETE /api/tasks 删除 {id}
 *   POST /api/exec    远程执行 {role, cmd}（ssh；legacy 下仅 modeler，equal 下全员）
 *   GET  /api/refresh 看板刷新：按需 git 同步后返回 {cards, git, sync}（?force=1 强制同步）
 *   POST /api/sync    立即 git 同步，返回 {ok, sync, cards, git}
 *
 * 看板刷新与三方同步（2026-09-10 修）:
 *   本插件此前只读本地文件，git 水位靠 `git status` 与已过期的 origin/main 比对，
 *   因此在 coder/writer 端已 push 的情况下仍报"已同步"、看板长期停在旧状态
 *   （实测：本端落后 origin/main 10 个提交，T-016 本地 doing / 远端 done）。
 *   现每 30 秒（config.syncIntervalSec，默认 30）对工作区仓执行：fetch → 落后则
 *   merge（快进优先）→ 领先则 push；coder/writer 的任务卡变更即由此进入本端看板。
 *   默认不 add/commit（commit 归 sync-daemon，避免双进程争抢 .git/index.lock）；
 *   无 daemon 的机器可置 config.autoCommit=true 由本插件代提交。
 *   同步全程单飞（定时器与 HTTP 请求共用一次），冲突/失败显式上报给看板，绝不静默。
 *
 * v1.2（2026-09-15 实战修订）：合并两种实战分支（自动接取 v2 × 看板 30s git 同步），并新增：
 *   poller 单例锁（同角色双实例防重复派发）、派发前二次读卡（防过期快照）、
 *   目标会话排除已处理该卡的会话、WIP 改可配软约束（config.wipLimit，0=不限制）、
 *   config.localDir 可配（测试/演示隔离）。
 */
import { createServer } from 'node:http';
import { readdirSync, readFileSync, writeFileSync, appendFileSync, unlinkSync, existsSync, statSync, mkdirSync, rmSync, renameSync, watch } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { isIP } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleMemorySearch } from './memory-api.mjs';
import { loadA2ACore } from './a2a-core.mjs';
import { createExpertStore } from './expert-state.mjs';

const PANEL_HERE = path.dirname(fileURLToPath(import.meta.url));
const requireFromPanel = createRequire(import.meta.url);

export const name = 'mmcas-dsh-panel';
export const inject = ['clientModules', 'sessions', 'agents', 'sessionController', 'tokenMeter'];

const VALID_STATUS = ['todo', 'doing', 'done'];
const VALID_ROLES = ['modeler', 'coder', 'writer'];
const A2A_ROLES = ['modeler', 'coder', 'writer', 'guide', 'reviewer'];
const TRANSITIONS = { todo: ['doing'], doing: ['done', 'todo'], done: ['todo'] };
// Card ids are used as file names. Keep the legacy demo ids (T-DEMO001) while
// rejecting path separators, dots, whitespace and everything else that could
// escape tasks/ via path.join.
const SAFE_CARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SAFE_SYNC_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function apply(ctx, config = {}) {
  const instanceId = randomUUID();
  const ws = (config.workspaceDir || process.env.MMCAS_WORKSPACE || '').replace(/\\/g, '/');
  const role = config.role || 'modeler'; // legacy: modeler 全功能；equal: 能力位见 team.json
  const local = String(config.localDir || path.join(os.homedir(), 'AppData', 'Local', 'mmcas')).replace(/\\/g, '/');
  // Device ids are written to the shared members.json; allow a neutral label
  // instead of the Windows hostname (which may contain the owner's name).
  function localDeviceId() {
    return String(process.env.MMCAS_DEVICE_ID || os.hostname()).trim();
  }
  const a2aCfg = config.a2a === false ? { enabled: false } : (config.a2a && typeof config.a2a === 'object' ? config.a2a : {});
  const a2aState = {
    enabled: false, running: false, error: null, role,
    bind: '', port: Number(a2aCfg.port || config.a2aPort || 19400),
    peers: {}, peersOnline: 0, peersTotal: 0, source: null,
    sent: 0, fallback: 0, lastSentAt: null,
  };
  let a2aModules = null;
  let a2aServer = null;
  let a2aTimer = null;
  let a2aSuppressPublish = false;
  const a2aRevokedFile = path.join(local, 'a2a-revoked.json');
  try { if (existsSync(a2aRevokedFile)) a2aSuppressPublish = true; } catch {}
  const terminal = {
    proc: null, pty: null, ptyModule: null, ptyTried: false, kind: 'pipe',
    seq: 0, chunks: [], running: false, startedAt: null, shell: '', cwd: ws, lastError: null,
  };
  const expertStore = createExpertStore(path.join(local, 'experts-state.json'));
  expertStore.recoverInterrupted();
  // workspace/experts/jobs.jsonl and notices are committed and pushed to the
  // team repository. Never write absolute host paths there: they expose the
  // member's install path (often containing the Windows user name).
  function sharedPath(value) {
    if (!value) return value || null;
    const text = String(value);
    if (!ws) return path.basename(text);
    const relative = path.relative(ws, text);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      return relative.replace(/\\/g, '/');
    }
    return path.basename(text);
  }
  function scrubSharedText(value) {
    return String(value || '')
      .replace(/[A-Za-z]:[\\/][^\s"'`]+/g, '<path>')
      .replace(/\/(?:home|Users)\/[^\s"'`]+/g, '<path>');
  }
  function mirrorExpertJob(job, extra = {}) {
    try {
      const current = expertStore.get(job.id) || job;
      const shared = { ...current, host: role, at: new Date().toISOString(), ...extra };
      shared.reportPath = sharedPath(shared.reportPath);
      shared.sandbox = sharedPath(shared.sandbox);
      if (shared.error) shared.error = scrubSharedText(shared.error);
      mkdirSync(path.join(ws, 'experts'), { recursive: true });
      appendFileSync(path.join(ws, 'experts', 'jobs.jsonl'), JSON.stringify(shared) + '\n');
    } catch {}
  }

  const TEAM_FILE = path.join(ws, 'team.json');
  let teamCore = null;
  let membersCore = null;
  let invitesCore = null;
  let roleSwitchCore = null;
  let teamView = fallbackTeamView();

  function fallbackCaps(team, actor) {
    const equal = team?.permissions?.mode === 'equal';
    const captain = team?.captain === actor;
    const modeler = actor === 'modeler';
    return {
      mode: equal ? 'equal' : 'legacy', role: actor, captain, deputy: team?.deputy === actor,
      createCard: equal || modeler,
      backCard: equal || actor === 'coder' || actor === 'writer',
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

  function fallbackTeamView() {
    const team = {
      version: 1, repo: '', tailscale: { enabled: false }, captain: 'modeler', deputy: '',
      permissions: { mode: 'legacy' }, experts: { host: '', mode: 'observe' },
      transport: { version: 1, profile: 'github-only', factSource: 'github', fastPath: 'none', relay: { enabled: false, url: '', host: '' }, backupExportRequired: false, overrides: {} },
    };
    return { team, caps: fallbackCaps(team, role), error: null, file: TEAM_FILE, exists: false, valid: true };
  }

  function fallbackParseCardId(id) {
    const match = /^T-(?:([MCW]))?(\d{3,})$/i.exec(String(id || '').trim());
    if (!match) return null;
    const prefix = match[1] ? match[1].toUpperCase() : '';
    return { prefix, num: Number(match[2]), legacy: !prefix };
  }

  function fallbackNextCardId(cards, team, actor) {
    const parsed = (cards || []).map((card) => fallbackParseCardId(card && card.id)).filter(Boolean);
    if (team?.permissions?.mode !== 'equal') {
      const max = parsed.reduce((acc, item) => Math.max(acc, item.num), 0);
      return `T-${String(max + 1).padStart(3, '0')}`;
    }
    const prefix = { modeler: 'M', coder: 'C', writer: 'W' }[actor];
    if (!prefix) throw new Error(`非法创建者角色: ${actor}`);
    const max = parsed.filter((item) => item.prefix === prefix).reduce((acc, item) => Math.max(acc, item.num), 0);
    return `T-${prefix}${String(max + 1).padStart(3, '0')}`;
  }

  function fallbackReadTeam() {
    try {
      if (!existsSync(TEAM_FILE)) return { team: fallbackTeamView().team, exists: false, error: null };
      const raw = JSON.parse(readFileSync(TEAM_FILE, 'utf8'));
      const team = {
        ...fallbackTeamView().team,
        ...raw,
        permissions: { mode: raw.permissions?.mode === 'equal' ? 'equal' : 'legacy' },
        experts: { ...fallbackTeamView().team.experts, ...(raw.experts || {}) },
      };
      if (!['modeler', 'coder', 'writer'].includes(team.captain)) team.captain = 'modeler';
      return { team, exists: true, error: null };
    } catch (error) {
      return { team: fallbackTeamView().team, exists: true, error: String(error.message || error) };
    }
  }

  async function ensureTeamCore() {
    if (teamCore) return teamCore;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'team', 'team.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'team', 'team.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'team', 'team.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'team', 'team.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      teamCore = await import(pathToFileURL(file).href);
      return teamCore;
    }
    return null;
  }

  async function ensureMembersCore() {
    if (membersCore) return membersCore;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'team', 'members.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'team', 'members.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'team', 'members.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'team', 'members.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      membersCore = await import(pathToFileURL(file).href);
      return membersCore;
    }
    return null;
  }

  async function ensureInvitesCore() {
    if (invitesCore) return invitesCore;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'team', 'invites.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'team', 'invites.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'team', 'invites.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'team', 'invites.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      invitesCore = await import(pathToFileURL(file).href);
      return invitesCore;
    }
    return null;
  }

  async function ensureRoleSwitchCore() {
    if (roleSwitchCore) return roleSwitchCore;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'switch-role.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'switch-role.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'switch-role.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'switch-role.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      roleSwitchCore = await import(pathToFileURL(file).href);
      return roleSwitchCore;
    }
    return null;
  }

  async function refreshTeamView() {    const core = await ensureTeamCore();
    if (core) {
      const info = core.readTeam(ws);
      teamView = { ...info, valid: !info.error, caps: info.error ? fallbackCaps(fallbackTeamView().team, role) : core.capabilities(info.team, role) };
      return teamView;
    }
    const info = fallbackReadTeam();
    teamView = { ...info, file: TEAM_FILE, valid: !info.error, caps: fallbackCaps(info.team, role) };
    return teamView;
  }
  refreshTeamView().catch(() => {});

  function nextId(cards, actor) {
    if (teamCore && typeof teamCore.nextCardId === 'function') return teamCore.nextCardId(cards, teamView.team, actor);
    return fallbackNextCardId(cards, teamView.team, actor);
  }

  function isCardId(value) {
    if (teamCore && typeof teamCore.parseCardId === 'function') return !!teamCore.parseCardId(value);
    return !!fallbackParseCardId(value);
  }

  let stageCore = null;
  async function ensureStageCore() {
    if (stageCore) return stageCore;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'taskcard', 'stage.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'taskcard', 'stage.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'taskcard', 'stage.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'taskcard', 'stage.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      stageCore = await import(pathToFileURL(file).href);
      return stageCore;
    }
    return null;
  }

  let assignCore = null;
  let assignments = null;
  async function ensureAssignments() {
    if (assignments) return assignments;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'assignments', 'assignments.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'assignments', 'assignments.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'assignments', 'assignments.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'assignments', 'assignments.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      assignCore = await import(pathToFileURL(file).href);
      break;
    }
    if (!assignCore) return null;
    assignments = assignCore.createAssignments(path.join(local, role, 'assignments.json'));
    assignments.recoverInterrupted();
    assignments.migrateFromPoller(poller);
    return assignments;
  }

  function reconcileAssignments(cards) {
    if (!assignments) return;
    for (const item of assignments.list()) {
      if (item.state === 'ended') continue;
      const card = cards.find((entry) => entry.id === item.cardId);
      if (!card) { assignments.ended(item.id, 'released', 'card deleted'); continue; }
      if (card.status === 'done') assignments.ended(item.id, 'done');
      else if (card.status === 'todo' && item.state === 'running') assignments.ended(item.id, 'rework');
    }
  }

  function ensureAssignment(cardId, sessionId) {
    if (!assignments) return null;
    let item = assignments.activeForCard(cardId);
    if (!item) item = assignments.create({ cardId, sessionId });
    else if (sessionId && item.sessionId !== sessionId) assignments.setSession(item.id, sessionId);
    return item;
  }

  let outboxCore = null;
  let outbox = null;
  let outboxInFlight = null;
  let outboxTimer = null;

  async function ensureOutbox() {
    if (outbox) return outbox;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'outbox', 'outbox.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'outbox', 'outbox.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'outbox', 'outbox.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'outbox', 'outbox.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      outboxCore = await import(pathToFileURL(file).href);
      break;
    }
    if (!outboxCore) return null;
    outbox = outboxCore.createOutbox(path.join(local, role, 'outbox.json'));
    for (const item of outbox.list({ kind: 'expert', state: 'running' })) {
      outbox.fail(item.id, 'host restarted', { maxAttempts: 1 });
    }
    outbox.recover();
    if (!outboxTimer) {
      outboxTimer = setInterval(() => { drainOutbox().catch(() => {}); }, 10000);
      if (outboxTimer.unref) outboxTimer.unref();
    }
    return outbox;
  }

  function outboxSummary() {
    if (!outbox) return { available: false, failed: 0, waiting: 0, running: 0, pending: 0 };
    const items = outbox.list();
    return {
      available: true,
      failed: items.filter((item) => item.state === 'failed').length,
      waiting: items.filter((item) => item.state === 'waiting').length,
      running: items.filter((item) => item.state === 'running').length,
      pending: items.filter((item) => item.state === 'pending').length,
    };
  }

  async function handleInject(item) {
    const payload = item.payload || {};
    if (!payload.cardId) {
      const ok = await injectToSession(payload.sessionId, payload.text, payload.mode || 'queue');
      if (ok) outbox.succeed(item.id, { sessionId: payload.sessionId });
      else outbox.fail(item.id, 'inject failed', {});
      return;
    }
    const cards = loadCards();
    const card = cards.find((entry) => entry.id === payload.cardId);
    if (!card) { outbox.drop(item.id, 'card missing'); return; }
    if (card.status === 'done') { outbox.drop(item.id, 'card done'); return; }
    let claimedNow = false;
    if (payload.claim && card.status === 'todo') {
      const check = checkTransition(card, 'doing');
      if (!check.ok) { outbox.wait(item.id, check.reason, Date.now() + 60000); return; }
      setCardStatus(card, 'doing');
      card.status = 'doing';
      claimedNow = true;
      poller.claims = poller.claims.concat([{ id: card.id, by: 'outbox', sessionId: payload.sessionId, at: new Date().toISOString() }]).slice(-50);
    }
    let assignment = payload.assignmentId ? assignments?.get(payload.assignmentId) : null;
    if (!assignment || assignment.state === 'ended') assignment = ensureAssignment(card.id, payload.sessionId);
    if (assignment) assignments.setOutbox(assignment.id, item.id);
    const ok = await injectToSession(payload.sessionId, payload.text, payload.mode || 'queue');
    if (ok) {
      if (assignment) assignments.started(assignment.id);
      poller.sessions[card.id] = payload.sessionId;
      if (payload.notifyCard) notified.add(card.id);
      outbox.succeed(item.id, { sessionId: payload.sessionId, claimed: claimedNow, cardId: card.id });
      return;
    }
    if (claimedNow) {
      try { setCardStatus(card, 'todo'); } catch {}
      poller.claims = poller.claims.filter((entry) => entry.id !== card.id);
    }
    const after = outbox.fail(item.id, 'inject failed', {});
    if (after?.state === 'failed' && assignment) assignments.ended(assignment.id, 'failed', 'inject failed');
  }

  async function handleNoticeDeliver(item) {
    const payload = item.payload || {};
    const ok = await injectToSession(payload.sessionId, payload.text, payload.mode || 'queue');
    if (ok) {
      if (payload.file) writeNoticeStatus(payload.file, 'delivered', { deliveredAt: new Date().toISOString() });
      outbox.succeed(item.id, { noticeId: payload.noticeId, sessionId: payload.sessionId });
      return;
    }
    outbox.fail(item.id, 'notice inject failed', {});
  }

  function a2aFallback(payload, reason) {
    const expertTarget = ['guide', 'reviewer'].includes(payload.to);
    const fallbackTo = expertTarget
      ? (teamView.team?.experts?.host ? payload.to : (teamView.team?.captain || 'modeler'))
      : payload.to;
    const rec = createNotice({
      to: fallbackTo,
      kind: a2aNoticeKind(payload.kind),
      urgency: payload.urgency,
      scope: payload.scope,
      body: '（A2A ' + (reason || '不可达') + (expertTarget ? `；目标专家 ${payload.to}` : '') + '，已回落文件通道）\n' + payload.body,
    });
    a2aState.fallback++;
    return { ok: true, mode: 'notice', id: rec.id, error: reason || null };
  }

  async function sendA2ADirect(payload) {
    try {
      const result = await a2aModules.client.sendMessage(payload, a2aClientCtx());
      if (result.ok) {
        a2aState.sent++;
        a2aState.lastSentAt = new Date().toISOString();
        return { ok: true, mode: result.mode || 'a2a', id: result.id, peer: result.peer, results: result.results };
      }
      return a2aFallback(payload, result.error || 'A2A 发送失败');
    } catch (error) {
      return a2aFallback(payload, error.message);
    }
  }

  async function handleA2ASend(item) {
    const payload = item.payload || {};
    if (!a2aState.running || !a2aModules) {
      outbox.succeed(item.id, a2aFallback(payload, a2aState.error || '未运行'));
      return;
    }
    try {
      const result = await a2aModules.client.sendMessage(payload, a2aClientCtx());
      if (result.ok) {
        a2aState.sent++;
        a2aState.lastSentAt = new Date().toISOString();
        outbox.succeed(item.id, { ok: true, mode: result.mode || 'a2a', id: result.id, peer: result.peer, results: result.results });
        return;
      }
      const error = result.error || 'A2A 发送失败';
      if (/离线|未知 peer|缺少|token|fetch failed|ECONNREFUSED|ENOTFOUND|network/i.test(error)) {
        outbox.succeed(item.id, a2aFallback(payload, error));
        return;
      }
      const after = outbox.fail(item.id, error, {});
      if (after?.state === 'failed') outbox.succeed(item.id, a2aFallback(payload, error));
    } catch (error) {
      const after = outbox.fail(item.id, error, {});
      if (after?.state === 'failed') outbox.succeed(item.id, a2aFallback(payload, error.message));
    }
  }

  async function handleExpertJob(item) {
    const payload = item.payload || {};
    if (expertStore.list(payload.mode).some((job) => job.status === 'running')) {
      outbox.wait(item.id, 'expert busy', Date.now() + 60000);
      return;
    }
    try {
      const result = await runExpertJob({
        mode: payload.mode,
        dimension: payload.dimension,
        cardId: payload.cardId || '',
        note: payload.note || '',
        trigger: payload.trigger || 'a2a',
        confirm: false,
        requester: payload.requester || 'auto',
      });
      if (result.ok) {
        outbox.succeed(item.id, result);
        return;
      }
      if (result.needsConfirm) {
        try {
          createNotice({
            to: teamView.team.captain,
            kind: 'info',
            urgency: 'normal',
            scope: payload.cardId || '',
            body: `专家请求 ${payload.mode} 需预算确认：预估 ¥${result.estimate}，今日 ¥${result.spent}/¥${result.budget}`,
          });
        } catch {}
      }
      outbox.fail(item.id, result.error || (result.needsConfirm ? 'budget confirmation required' : 'expert failed'), { maxAttempts: 1 });
    } catch (error) {
      outbox.fail(item.id, error, { maxAttempts: 1 });
    }
  }

  async function drainOutbox() {
    if (outboxInFlight) return outboxInFlight;
    outboxInFlight = (async () => {
      await ensureOutbox().catch(() => null);
      if (!outbox) return { skipped: 'outbox unavailable' };
      outbox.recover();
      const due = outbox.due(Date.now(), { limit: 4 });
      const processed = [];
      for (const item of due) {
        const leaseMs = item.kind === 'expert' ? 70 * 60 * 1000 : 120000;
        const claimed = outbox.claim(item.id, { owner: `${role}:${process.pid}`, leaseMs });
        if (!claimed) continue;
        try {
          if (claimed.kind === 'inject') await handleInject(claimed);
          else if (claimed.kind === 'notice-deliver') await handleNoticeDeliver(claimed);
          else if (claimed.kind === 'a2a-send') await handleA2ASend(claimed);
          else if (claimed.kind === 'expert') handleExpertJob(claimed).catch(() => {});
          else outbox.fail(claimed.id, 'unsupported kind', {});
        } catch (error) {
          outbox.fail(claimed.id, error, {});
        }
        processed.push(outbox.get(claimed.id));
      }
      return { processed: processed.length, items: processed };
    })().finally(() => { outboxInFlight = null; });
    return outboxInFlight;
  }

  async function deliverInject(payload) {
    const store = await ensureOutbox().catch(() => null);
    if (!store) {
      const ok = await injectToSession(payload.sessionId, payload.text, payload.mode || 'queue');
      return { ok, entry: null, pending: false };
    }
    const key = payload.key || `inject|${payload.cardId || payload.sessionId}|${payload.sessionId}`;
    const entry = store.enqueue({
      kind: 'inject',
      stream: payload.stream || (payload.cardId ? 'card:' + payload.cardId : 'inject'),
      key,
      payload,
      now: Date.now(),
    });
    if (payload.notifyCard && payload.cardId) notified.add(payload.cardId);
    await drainOutbox();
    const after = store.get(entry.id);
    return { ok: after?.state === 'done', entry: after, pending: ['pending', 'waiting', 'running'].includes(after?.state) };
  }

  async function deliverNotice(payload) {
    const store = await ensureOutbox().catch(() => null);
    if (!store) {
      const ok = await injectToSession(payload.sessionId, payload.text, payload.mode || 'queue');
      if (ok && payload.file) writeNoticeStatus(payload.file, 'delivered', { deliveredAt: new Date().toISOString() });
      return { ok, entry: null, pending: false };
    }
    const key = `notice|${payload.noticeId}|${payload.sessionId}`;
    const entry = store.enqueue({
      kind: 'notice-deliver',
      stream: 'notice:' + payload.noticeId,
      key,
      payload,
      now: Date.now(),
    });
    await drainOutbox();
    const after = store.get(entry.id);
    return { ok: after?.state === 'done', entry: after, pending: ['pending', 'waiting', 'running'].includes(after?.state) };
  }

  let expertCore = null;
  let expertWatch = null;
  let expertHaCore = null;
  let expertSupervisor = null;
  let expertTimer = null;
  let lastExpertHostState = null;

  function readSupervisor() {
    const file = path.join(local, role, 'experts-supervisor.json');
    try {
      if (!existsSync(file)) return { version: 1, lastScanAt: null, lastTriggers: [], notified: {}, history: [], spentCny: 0, spentDate: null };
      const value = JSON.parse(readFileSync(file, 'utf8'));
      return {
        version: 1,
        lastScanAt: value.lastScanAt || null,
        lastTriggers: Array.isArray(value.lastTriggers) ? value.lastTriggers : [],
        notified: value.notified && typeof value.notified === 'object' ? value.notified : {},
        history: Array.isArray(value.history) ? value.history : [],
        spentCny: Number(value.spentCny) || 0,
        spentDate: value.spentDate || null,
      };
    } catch {
      return { version: 1, lastScanAt: null, lastTriggers: [], notified: {}, history: [], spentCny: 0, spentDate: null };
    }
  }

  function writeSupervisor() {
    const file = path.join(local, role, 'experts-supervisor.json');
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      const data = {
        version: 1,
        lastScanAt: expertSupervisor.lastScanAt,
        lastTriggers: expertSupervisor.lastTriggers.slice(-50),
        notified: Object.fromEntries(Object.entries(expertSupervisor.notified).slice(-200)),
        history: expertSupervisor.history.slice(-100),
        spentCny: expertSupervisor.spentCny || 0,
        spentDate: expertSupervisor.spentDate || null,
      };
      writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    } catch {}
  }

  async function ensureExperts() {
    if (expertWatch) return expertWatch;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'experts', 'watch.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'experts', 'watch.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'experts', 'watch.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'experts', 'watch.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      expertCore = await import(pathToFileURL(file).href);
      break;
    }
    if (!expertCore || typeof expertCore.createExpertWatch !== 'function') return null;
    expertWatch = expertCore.createExpertWatch(path.join(local, role, 'experts-watch.json'));
    expertSupervisor = readSupervisor();
    await ensureExpertHaCore().catch(() => null);
    if (!expertTimer) {
      expertTimer = setInterval(() => { scanExperts().catch(() => {}); }, 30000);
      if (expertTimer.unref) expertTimer.unref();
    }
    return expertWatch;
  }

  async function ensureExpertHaCore() {
    if (expertHaCore) return expertHaCore;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'experts', 'ha.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'experts', 'ha.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'experts', 'ha.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'experts', 'ha.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      expertHaCore = await import(pathToFileURL(file).href);
      break;
    }
    return expertHaCore;
  }

  function expertLeaseFile() {
    return path.join(ws, 'experts', 'host-lease.json');
  }

  function readExpertLease() {
    if (expertHaCore && typeof expertHaCore.readHostLease === 'function') return expertHaCore.readHostLease(expertLeaseFile());
    try {
      if (!existsSync(expertLeaseFile())) return null;
      return JSON.parse(readFileSync(expertLeaseFile(), 'utf8'));
    } catch {
      return null;
    }
  }

  function writeExpertLease(lease) {
    if (!lease) return null;
    try {
      if (expertHaCore && typeof expertHaCore.writeHostLease === 'function') return expertHaCore.writeHostLease(expertLeaseFile(), lease);
      mkdirSync(path.dirname(expertLeaseFile()), { recursive: true });
      const tmp = expertLeaseFile() + '.tmp';
      writeFileSync(tmp, JSON.stringify(lease, null, 2) + '\n');
      renameSync(tmp, expertLeaseFile());
      return lease;
    } catch {
      return null;
    }
  }

  function appendExpertHaEvent(event) {
    try {
      mkdirSync(path.join(ws, 'experts'), { recursive: true });
      appendFileSync(path.join(ws, 'experts', 'jobs.jsonl'), JSON.stringify({ type: 'expert-host', ...event, at: new Date().toISOString() }) + '\n');
    } catch {}
  }

  function refreshExpertHostState({ persist = true } = {}) {
    const experts = teamView.team?.experts || {};
    const ha = experts.ha || {};
    const currentLease = readExpertLease();
    let state;
    if (expertHaCore && typeof expertHaCore.evaluateExpertHa === 'function') {
      state = expertHaCore.evaluateExpertHa({
        role,
        host: experts.host || '',
        ha,
        lease: currentLease,
        now: Date.now(),
        device: localDeviceId(),
      });
    } else {
      const isHost = (experts.host || '') === role;
      state = { enabled: false, isHost, host: experts.host || '', lease: currentLease, candidates: experts.host ? [experts.host] : [] };
    }
    if (persist && state.nextLease) {
      writeExpertLease(state.nextLease);
      if (state.claim) {
        appendExpertHaEvent({ action: 'claim', host: role, previousHost: state.claim.previousHost || '', epoch: state.claim.epoch });
        log('info', `专家宿主租约：${state.claim.previousHost ? state.claim.previousHost + ' → ' : ''}${role} (epoch ${state.claim.epoch})`);
      }
    }
    lastExpertHostState = state;
    return state;
  }

  function expertHostState() {
    return lastExpertHostState || refreshExpertHostState();
  }

  function isExpertHost() {
    return refreshExpertHostState().isHost;
  }

  const REMOTE_REQUESTS = 'remote-requests.json';
  const REMOTE_LEASES = 'remote-leases.json';

  function readRemoteList(fileName) {
    try {
      const file = path.join(local, role, fileName);
      if (!existsSync(file)) return [];
      const value = JSON.parse(readFileSync(file, 'utf8'));
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function writeRemoteList(fileName, list) {
    const file = path.join(local, role, fileName);
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(list, null, 2) + '\n');
    } catch {}
  }

  function activeRemoteLease(target) {
    const now = Date.now();
    return readRemoteList(REMOTE_LEASES).find((lease) => lease.direction === 'out'
      && lease.target === target && Date.parse(lease.expiresAt) > now) || null;
  }

  function remoteSummary() {
    const requests = readRemoteList(REMOTE_REQUESTS);
    const leases = readRemoteList(REMOTE_LEASES);
    const now = Date.now();
    const safe = (item) => {
      const { token, ...rest } = item || {};
      return rest;
    };
    return {
      pendingIn: requests.filter((item) => item.direction === 'in' && item.status === 'pending').map(safe),
      pendingOut: requests.filter((item) => item.direction === 'out' && item.status === 'pending').map(safe),
      recent: requests.slice(-10).map(safe),
      leases: leases.filter((item) => item.direction === 'out' && Date.parse(item.expiresAt) > now).map(safe),
    };
  }

  const ATTENTION_DELIVERED = 'attention-delivered.json';
  let attentionTimer = null;

  function readAttentionDelivered() {
    try {
      const file = path.join(local, role, ATTENTION_DELIVERED);
      if (!existsSync(file)) return { version: 1, delivered: {} };
      const value = JSON.parse(readFileSync(file, 'utf8'));
      return { version: 1, delivered: value && typeof value.delivered === 'object' ? value.delivered : {} };
    } catch {
      return { version: 1, delivered: {} };
    }
  }

  function writeAttentionDelivered(state) {
    try {
      const file = path.join(local, role, ATTENTION_DELIVERED);
      mkdirSync(path.dirname(file), { recursive: true });
      const entries = Object.entries(state.delivered).slice(-200);
      writeFileSync(file, JSON.stringify({ version: 1, delivered: Object.fromEntries(entries) }, null, 2) + '\n');
    } catch {}
  }

  function attentionSignature(cardId, line) {
    return createHash('sha1').update(`${cardId}|${line}`).digest('hex');
  }

  async function scanAttention() {
    await ensureAssignments().catch(() => null);
    await ensureOutbox().catch(() => null);
    await ensureStageCore().catch(() => null);
    if (!stageCore || !outbox) return { skipped: 'attention dependencies unavailable' };
    const cards = loadCards();
    const store = readAttentionDelivered();
    const results = [];
    for (const card of cards) {
      if (card.owner !== role) continue;
      const reports = stageCore.parseReports(card.body || '');
      const answer = [...reports].reverse().find((item) => item.state === 'answer');
      if (!answer) continue;
      const signature = attentionSignature(card.id, answer.line);
      if (store.delivered[signature]) continue;
      const active = assignments?.activeForCard(card.id) || null;
      const latest = assignments?.latestForCard(card.id) || null;
      const sessionId = active?.sessionId || latest?.sessionId || poller.sessions?.[card.id] || '';
      if (!sessionId) {
        results.push({ cardId: card.id, skipped: 'no session' });
        continue;
      }
      const entry = outbox.enqueue({
        kind: 'inject',
        stream: 'card:' + card.id,
        key: 'answer|' + signature,
        payload: {
          cardId: card.id,
          sessionId,
          text: `【MMCAS 回答 ${card.id}】${answer.text}`,
          mode: 'queue',
          claim: false,
          notifyCard: false,
          assignmentId: active?.id || '',
        },
        now: Date.now(),
      });
      store.delivered[signature] = new Date().toISOString();
      results.push({ cardId: card.id, sessionId, queued: entry.id });
    }
    writeAttentionDelivered(store);
    if (results.some((item) => item.queued)) drainOutbox().catch(() => {});
    return { ok: true, delivered: results };
  }

  function startAttentionTimer() {
    if (attentionTimer) return;
    attentionTimer = setInterval(() => { scanAttention().catch(() => {}); }, 10000);
    if (attentionTimer.unref) attentionTimer.unref();
  }

  async function scanExperts() {
    await ensureExperts().catch(() => null);
    if (!expertWatch) return { skipped: 'experts unavailable' };
    await refreshTeamView().catch(() => {});
    const team = teamView.team || {};
    const experts = team.experts || {};
    const hostState = refreshExpertHostState();
    if (!hostState.isHost) return { skipped: 'not expert host', host: hostState.host || experts.host || '', ha: hostState };
    const mode = experts.mode || 'off';
    if (mode === 'off') return { skipped: 'experts off' };
    const config = {
      phase: team.phase || experts.phase || '',
      reviewer: { ...(experts.reviewer || {}), triggers: experts.reviewer?.enabled ? experts.reviewer.triggers : [] },
      guide: { ...(experts.guide || {}), triggers: experts.guide?.enabled ? experts.guide.triggers : [] },
    };
    const cards = loadCards();
    const triggers = expertWatch.scan(cards, config, Date.now());
    const at = new Date().toISOString();
    const actions = [];
    for (const trigger of triggers) {
      const key = `${trigger.mode}|${trigger.rule}|${trigger.cardId}|${trigger.revision}`;
      if (mode === 'observe') {
        actions.push({ ...trigger, action: 'would' });
        continue;
      }
      if (expertSupervisor.notified[key]) {
        actions.push({ ...trigger, action: mode === 'auto' ? 'queued-before' : 'notified-before' });
        continue;
      }
      if (mode === 'auto') {
        const store = await ensureOutbox().catch(() => null);
        if (!store) {
          actions.push({ ...trigger, action: 'auto-unavailable' });
          continue;
        }
        const card = cards.find((entry) => entry.id === trigger.cardId);
        const dimension = trigger.mode === 'guide' ? 'direction' : (card?.owner === 'coder' ? 'code' : 'model');
        const entry = store.enqueue({
          kind: 'expert',
          stream: 'expert:' + trigger.mode,
          key: 'expert|auto|' + key,
          payload: {
            mode: trigger.mode,
            dimension,
            cardId: trigger.cardId,
            note: trigger.reason,
            requester: 'auto',
            trigger: 'auto',
          },
          now: Date.now(),
        });
        expertSupervisor.notified[key] = at;
        drainOutbox().catch(() => {});
        actions.push({ ...trigger, action: 'auto-queued', dimension, outboxId: entry.id });
        continue;
      }
      const label = trigger.mode === 'reviewer' ? '复审' : '指导';
      const rec = createNotice({
        to: team.captain,
        kind: 'info',
        urgency: 'normal',
        scope: trigger.cardId || '',
        body: `专家建议：${label} ${trigger.cardId || ''}（${trigger.reason}）（notify 模式：批准后再运行）`,
      });
      expertSupervisor.notified[key] = at;
      actions.push({ ...trigger, action: 'notified', noticeId: rec.id });
    }
    expertSupervisor.lastScanAt = at;
    expertSupervisor.lastTriggers = actions;
    expertSupervisor.history = expertSupervisor.history.concat(actions.map((item) => ({ ...item, at }))).slice(-100);
    writeSupervisor();
    return { ok: true, host: role, mode, triggers: actions };
  }

  function expertSummary() {
    const experts = teamView.team?.experts || {};
    const ha = experts.ha || {};
    const lease = readExpertLease();
    const leaseValid = lease && Date.parse(lease.leaseUntil || '') > Date.now();
    const effectiveHost = ha.enabled === true ? (leaseValid ? String(lease.host || '') : '') : String(experts.host || '');
    return {
      host: effectiveHost,
      staticHost: experts.host || '',
      mode: experts.mode || 'off',
      isHost: ha.enabled === true ? (leaseValid && lease.host === role) : experts.host === role,
      ha: {
        enabled: ha.enabled === true,
        candidates: Array.isArray(ha.candidates) ? ha.candidates : [],
        leaseSec: Number(ha.leaseSec) || 180,
        heartbeatSec: Number(ha.heartbeatSec) || 60,
        lease: lease || null,
        leaseValid: !!leaseValid,
      },
      lastScanAt: expertSupervisor?.lastScanAt || null,
      pending: expertSupervisor?.lastTriggers?.length || 0,
      recent: expertSupervisor?.lastTriggers?.slice(-5) || [],
      spentCny: expertSupervisor?.spentCny || 0,
      jobs: {
        guide: expertStore.list('guide', 5),
        reviewer: expertStore.list('reviewer', 5),
      },
    };
  }

  let expertRunCore = null;
  let expertSandboxCore = null;

  async function ensureExpertRuntime() {
    if (expertRunCore && expertSandboxCore) return { runner: expertRunCore, sandbox: expertSandboxCore };
    const roots = [
      config.coreDir && path.join(config.coreDir, 'experts'),
      path.join(PANEL_HERE, '..', '..', 'core', 'experts'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'experts'),
      path.join(process.cwd(), 'packages', 'core', 'experts'),
    ].filter(Boolean);
    for (const root of roots) {
      const runnerFile = path.join(root, 'runner.mjs');
      const sandboxFile = path.join(root, 'sandbox.mjs');
      if (!existsSync(runnerFile) || !existsSync(sandboxFile)) continue;
      expertRunCore = await import(pathToFileURL(runnerFile).href);
      expertSandboxCore = await import(pathToFileURL(sandboxFile).href);
      break;
    }
    return expertRunCore && expertSandboxCore ? { runner: expertRunCore, sandbox: expertSandboxCore } : null;
  }

  function ensureSpentDay() {
    const today = new Date().toISOString().slice(0, 10);
    if (expertSupervisor.spentDate !== today) {
      expertSupervisor.spentDate = today;
      expertSupervisor.spentCny = 0;
    }
  }

  function todaySpent() {
    ensureSpentDay();
    return Number(expertSupervisor.spentCny) || 0;
  }

  function addSpent(amount) {
    ensureSpentDay();
    expertSupervisor.spentCny = Number((todaySpent() + Math.max(0, Number(amount) || 0)).toFixed(4));
  }

  async function runExpertJob({ mode, dimension, cardId = '', note = '', trigger = '', confirm = false, allowOverBudget = false, readOnly = false, requester = role } = {}) {
    await ensureExperts().catch(() => null);
    await ensureExpertRuntime().catch(() => null);
    await refreshTeamView().catch(() => {});
    if (!expertSupervisor) return { ok: false, error: '专家 supervisor 未初始化' };
    const team = teamView.team || {};
    const experts = team.experts || {};
    const hostState = refreshExpertHostState();
    if (!hostState.isHost) return { ok: false, error: `本机不是专家宿主（host=${hostState.host || experts.host || '-'}）` };
    if (!['guide', 'reviewer'].includes(mode)) return { ok: false, error: `非法 mode: ${mode}` };
    const dims = mode === 'reviewer' ? ['model', 'code'] : ['direction', 'model', 'code'];
    if (!dims.includes(dimension)) return { ok: false, error: `非法 dimension: ${dimension}（${dims.join('|')}）` };
    if (!expertRunCore || !expertSandboxCore) return { ok: false, error: '专家 runner/sandbox 未找到' };
    const dshBin = experts.dshBin || config.expertDshBin || process.env.MMCAS_DSH_BIN || '';
    if (!dshBin) return { ok: false, error: '未配置专家 dshBin（config.expertDshBin 或 MMCAS_DSH_BIN）' };
    const resolvedDshBin = path.resolve(String(dshBin));
    const workspaceRoot = path.resolve(ws);
    const compareBin = process.platform === 'win32' ? resolvedDshBin.toLowerCase() : resolvedDshBin;
    const compareRoot = process.platform === 'win32' ? workspaceRoot.toLowerCase() : workspaceRoot;
    if (/^[\\/]{2}/.test(String(dshBin)) || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(String(dshBin))) {
      return { ok: false, error: 'team.json 的 experts.dshBin 不能是 UNC/网络 URL' };
    }
    const relativeToWorkspace = path.relative(compareRoot, compareBin);
    if (!relativeToWorkspace || (!relativeToWorkspace.startsWith('..') && !path.isAbsolute(relativeToWorkspace))) {
      return { ok: false, error: 'team.json 的 experts.dshBin 不能指向共享 workspace 内的脚本（可能被执行）' };
    }
    const include = dimension === 'code'
      ? ['tasks', 'memory', 'workspace/code']
      : dimension === 'direction'
        ? ['tasks', 'memory', 'workspace/modeling', 'workspace/paper']
        : ['tasks', 'memory', 'workspace/modeling'];
    const sandboxId = 'pre-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5);
    const sandbox = expertSandboxCore.prepareSandbox(ws, path.join(local, role, 'experts', 'sandbox'), sandboxId, { include });
    const estimate = Math.round(sandbox.chars * 0.00007 * 100) / 100;
    const cfg = experts[mode] || {};
    const permissionMode = readOnly || cfg.permissionMode === 'read-only' ? 'read-only' : 'workspace-write';
    const budget = Number(cfg.dailyBudgetCny || 0);
    const spent = todaySpent();
    if (budget > 0 && spent + estimate > budget && !confirm) {
      return { ok: false, needsConfirm: true, needsCaptainApproval: !allowOverBudget, estimate, spent, budget, chars: sandbox.chars, files: sandbox.files };
    }
    if (budget > 0 && spent + estimate > budget && confirm && !allowOverBudget) {
      return { ok: false, needsCaptainApproval: true, estimate, spent, budget, chars: sandbox.chars, files: sandbox.files };
    }
    const model = cfg.model || '';
    const job = expertStore.start({ mode, dimension, requester: requester || role, model, cardId, trigger, permissionMode });
    const task = [
      `You are MMCAS ${mode === 'reviewer' ? 'Reviewer' : 'Guide'}.`,
      `Mode: ${mode}; dimension: ${dimension}; permission: ${permissionMode}; card: ${cardId || '-'}.`,
      note ? `Requester note: ${note}` : '',
      'You are in a sandbox copy of the team workspace. Do not modify source files.',
      'Read tasks/, memory/ and the selected workspace materials; be concrete and cite evidence.',
      mode === 'reviewer'
        ? 'Audit the mathematical model or code only. Rank findings A/B/C and include evidence. Do not review writing or layout.'
        : 'Judge direction, critical path, and 2-3 attack routes with trade-offs. Do not write code or paper.',
      expertPromptOverride(mode, dimension) ? `Team prompt override:\n${expertPromptOverride(mode, dimension)}` : '',
      permissionMode === 'read-only'
        ? 'Return your final report as the final answer text; do not write files.'
        : 'Write your final report to report.md in the current directory, then stop.',
    ].filter(Boolean).join('\n');
    const expertHome = config.expertHome || path.join(local, role, 'experts', 'dsh-home');
    const timeoutMs = Math.min(Math.max(Number(cfg.timeoutMs) || 15 * 60 * 1000, 5000), 60 * 60 * 1000);
    let result;
    try {
      result = await expertRunCore.runExpert({
        dshBin,
        profile: mode,
        task,
        cwd: sandbox.dir,
        expertHome,
        permissionMode,
        env: config.expertEnv && typeof config.expertEnv === 'object' ? config.expertEnv : {},
        timeoutMs,
      });
    } catch (error) {
      expertStore.finish(job.id, { ok: false, error: String(error.message || error), sandbox: sandbox.dir });
      mirrorExpertJob(job, { ok: false });
      return { ok: false, error: String(error.message || error), job, sandbox: sandbox.dir };
    }
    const elapsedS = Math.max(1, Math.round((Number(result.durationMs) || 0) / 1000));
    const text = permissionMode === 'read-only' ? result.finalText : (expertSandboxCore.readReport(sandbox.dir) || result.finalText);
    if (result.ok && text) {
      const reportPath = expertSandboxCore.writeExpertReport(ws, mode, dimension, job.id, text, {
        cardId,
        model,
        sessionId: result.sessionId,
      });
      const reportRel = path.relative(ws, reportPath).replace(/\\/g, '/');
      try {
        const today = new Date().toISOString().slice(0, 10);
        const stamp = new Date().toISOString().slice(11, 16);
        const memoryDir = path.join(ws, 'memory', role);
        mkdirSync(memoryDir, { recursive: true });
        const summary = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        appendFileSync(path.join(memoryDir, `${today}.md`), `\n## ${stamp} expert ${mode}\n- card: ${cardId || '-'}\n- dimension: ${dimension}\n- report: ${reportRel}\n- summary: ${summary}\n`);
      } catch {}
      expertStore.finish(job.id, {
        ok: true,
        reportPath,
        elapsedS,
        estFee: estimate,
        usage: result.usage,
        sessionId: result.sessionId,
        permissionMode,
        sandbox: sandbox.dir,
      });
      mirrorExpertJob(job, { ok: true, reportPath });
      addSpent(estimate);
      try {
        const card = cardId ? loadCards().find((item) => item.id === cardId) : null;
        const targets = [...new Set([
          team.captain,
          card?.owner,
          ['modeler', 'coder', 'writer'].includes(requester) ? requester : '',
        ].filter((item) => ['modeler', 'coder', 'writer'].includes(item)))];
        for (const target of targets) {
          createNotice({
            to: target,
            kind: 'info',
            urgency: 'normal',
            scope: cardId || '',
            body: `${mode === 'reviewer' ? 'Reviewer' : 'Guide'} 报告已生成：${reportRel}（≈¥${estimate.toFixed(2)}，${elapsedS}s）`,
          });
        }
      } catch {}
      expertSupervisor.history = expertSupervisor.history.concat([{
        mode, dimension, cardId, action: 'ran', reportPath, estimate, at: new Date().toISOString(),
      }]).slice(-100);
      writeSupervisor();
      return { ok: true, job: expertStore.get(job.id), reportPath, estimate, usage: result.usage, elapsedS, sandbox: sandbox.dir };
    }
    const error = result.timedOut ? 'timeout' : (result.error || 'expert failed');
    expertStore.finish(job.id, { ok: false, error, elapsedS, estFee: estimate, usage: result.usage, sessionId: result.sessionId, permissionMode, sandbox: sandbox.dir });
    mirrorExpertJob(job, { ok: false, error });
    expertSupervisor.history = expertSupervisor.history.concat([{
      mode, dimension, cardId, action: 'failed', error, at: new Date().toISOString(),
    }]).slice(-100);
    writeSupervisor();
    return { ok: false, error, job: expertStore.get(job.id), sandbox: sandbox.dir };
  }

  async function cardsWithStage(cards = loadCards()) {
    await ensureAssignments().catch(() => null);
    const core = await ensureStageCore();
    if (!core) return cards;
    reconcileAssignments(cards);
    return cards.map((card) => {
      const active = assignments?.activeForCard(card.id) || null;
      const latest = assignments?.latestForCard(card.id) || null;
      const deliveryFailed = !active && latest?.outcome === 'failed';
      const assignment = active
        ? { id: active.id, state: active.state, outcome: active.outcome, sessionId: active.sessionId, startedAt: active.startedAt, endedAt: active.endedAt }
        : (latest ? { id: latest.id, state: latest.state, outcome: latest.outcome, sessionId: latest.sessionId, startedAt: latest.startedAt, endedAt: latest.endedAt } : null);
      const derived = core.deriveStage(card, {
        depsPending: depsPending(card, cards),
        now: Date.now(),
        stallMin: Number(teamView.team?.stage?.stallMin) || 30,
        assignment,
        deliveryFailed,
      });
      return {
        ...card,
        stage: derived.stage,
        stageLabel: derived.label,
        attention: derived.attention,
        stageAgeMin: derived.ageMin,
        needsPerson: derived.needsPerson,
        assignment,
      };
    });
  }

  // ---------- git 同步（看板刷新的数据来源：coder/writer 端的卡变更经远端仓进来） ----------
  const syncCfg = {
    gitBin: config.gitBin || 'git',
    remote: config.remote || 'origin',
    branch: config.branch || 'main',
    intervalSec: Math.min(Math.max(Number(config.syncIntervalSec ?? 30) || 30, 10), 600),
    auto: config.autoSync !== false,
    autoCommit: config.autoCommit === true,
    timeoutMs: Math.min(Math.max(Number(config.gitTimeoutMs) || 20000, 5000), 60000),
  };
  const syncState = {
    ok: null, note: '尚未同步', lastRunAt: null, lastRunMs: 0,
    ahead: 0, behind: 0, conflict: false, reason: '', durationMs: 0, conflictSince: null,
    phases: { lsRemoteMs: 0, commitMs: 0, fetchMs: 0, mergeMs: 0, pushMs: 0 },
    hint: { sent: 0, received: 0, lastAt: null, lastHead: null },
    remoteHead: '',
  };
  let syncInFlight = null;
  let syncTimer = null;
  let fsWatcher = null;
  let fsWatchTimer = null;

  function log(level, msg) {
    try { if (ctx && ctx.logger && typeof ctx.logger[level] === 'function') ctx.logger[level](`[mmcas-panel] ${msg}`); } catch {}
  }

  function runGit(args) {
    const r = spawnSync(syncCfg.gitBin, args, {
      cwd: ws, encoding: 'utf8', windowsHide: true, timeout: syncCfg.timeoutMs,
      // 无凭据时必须快速失败：绝不让 git 挂在交互式用户名/密码提示上阻塞事件循环
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return {
      code: r.status,
      out: r.stdout || '',
      err: r.stderr || '',
      timedOut: !!(r.error && (r.error.code === 'ETIMEDOUT' || r.signal)),
    };
  }
  // 网络型 git 命令走异步：fetch 一次约 4~5 秒，spawnSync 会把整个 host（含 /api/tasks、
  // 轮询器）钉死同样久，且让"单飞"失效（先到的请求跑完，后到的又各起一次）
  function runGitAsync(args) {
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(syncCfg.gitBin, args, {
          cwd: ws, windowsHide: true,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        });
      } catch (e) {
        resolve({ code: -1, out: '', err: String(e), timedOut: false });
        return;
      }
      let out = '', err = '', settled = false, timedOut = false;
      const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch {} }, syncCfg.timeoutMs);
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', (e) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        resolve({ code: -1, out, err: err + String(e), timedOut });
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        resolve({ code, out, err, timedOut });
      });
    });
  }
  const shortErr = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 180);

  function aheadBehind(ref) {
    const r = runGit(['rev-list', '--left-right', '--count', `${ref}...HEAD`]);
    if (r.code !== 0) return null;
    const [b, a] = r.out.trim().split(/\s+/).map(Number);
    return { behind: b || 0, ahead: a || 0 };
  }
  async function aheadBehindAsync(ref) {
    const r = await runGitAsync(['rev-list', '--left-right', '--count', `${ref}...HEAD`]);
    if (r.code !== 0) return null;
    const [b, a] = r.out.trim().split(/\s+/).map(Number);
    return { behind: b || 0, ahead: a || 0 };
  }

  // 单飞：定时器与 HTTP 刷新共用同一次同步，避免并发 git 进程互抢 .git/index.lock
  let relayCore = null;
  async function ensureRelayCore() {
    if (relayCore) return relayCore;
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'team', 'relay.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'team', 'relay.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'team', 'relay.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'team', 'relay.mjs'),
    ].filter(Boolean);
    for (const file of candidates) {
      if (!existsSync(file)) continue;
      relayCore = await import(pathToFileURL(file).href);
      return relayCore;
    }
    return null;
  }
  async function relaySyncInfo() {
    const core = await ensureRelayCore().catch(() => null);
    if (!core) return { enabled: false };
    return core.relayConfig(teamView.team || {});
  }
  async function ensureRelayRemote(info) {
    if (!info.enabled) return;
    const list = await runGitAsync(['remote']);
    const has = list.code === 0 && list.out.split(/\r?\n/).map((line) => line.trim()).includes(info.remote);
    const r = has
      ? await runGitAsync(['remote', 'set-url', info.remote, info.url])
      : await runGitAsync(['remote', 'add', info.remote, info.url]);
    if (r.code !== 0) log('warn', `relay remote 配置失败: ${shortErr(r.err)}`);
  }

  function gitSync(reason) {
    if (syncInFlight) return syncInFlight;
    syncInFlight = (async () => {
      const t0 = Date.now();
      const phases = { lsRemoteMs: 0, commitMs: 0, fetchMs: 0, mergeMs: 0, pushMs: 0 };
      const finish = (patch) => {
        const next = {
          ahead: 0, behind: 0, backupRequired: false, backupAt: null, ...patch, phases: { ...phases },
          lastRunAt: new Date().toISOString(), lastRunMs: Date.now(),
          durationMs: Date.now() - t0, reason,
        };
        if (next.conflict) next.conflictSince = syncState.conflictSince || new Date().toISOString();
        else if (next.ok) next.conflictSince = null;
        Object.assign(syncState, next);
        return { ...syncState };
      };
      try {
        // 0. 遗留冲突：自动合并只会放大事故，显式停手等人工介入
        const unmerged = await runGitAsync(['ls-files', '-u']);
        if (unmerged.code === 0 && unmerged.out.trim()) {
          return finish({ ok: false, conflict: true, note: '工作区存在未解决的合并冲突，已停止自动同步（请人工处理）' });
        }
        // 1.（可选）代 sync-daemon 提交本地变更；默认关闭
        if (syncCfg.autoCommit) {
          const commitStart = Date.now();
          const st = await runGitAsync(['status', '--porcelain']);
          if (st.code === 0 && st.out.trim()) {
            await runGitAsync(['add', '-A']);
            await runGitAsync(['commit', '-m', `mmcas-panel: auto commit (${new Date().toISOString().slice(0, 19).replace('T', ' ')})`]);
          }
          phases.commitMs = Date.now() - commitStart;
        }
        // 2. 选择同步源：relay 优先，hybrid 失败回落 GitHub
        await refreshTeamView().catch(() => {});
        const relayInfo = await relaySyncInfo();
        if (relayInfo.backupRequired) {
          const maxAgeHours = Math.max(1, Number(teamView.team?.transport?.backupMaxAgeHours) || 24);
          let backup = null;
          try { backup = JSON.parse(readFileSync(path.join(local, role, 'relay-backup.json'), 'utf8')); } catch {}
          const at = backup && backup.at ? Date.parse(backup.at) : NaN;
          const fresh = Number.isFinite(at) && Date.now() - at <= maxAgeHours * 3600 * 1000;
          if (!fresh) {
            return finish({
              ok: false,
              backupRequired: true,
              backupAt: backup?.at || null,
              note: `relay-only 需先导出备份（最近 ${maxAgeHours}h 内）；当前${backup?.at ? '备份已过期：' + backup.at : '尚无备份'}`,
            });
          }
        }
        await ensureRelayRemote(relayInfo);
        let remote = syncCfg.remote;
        let relayFallback = false;
        if (relayInfo.enabled) {
          const probe = await runGitAsync(['ls-remote', relayInfo.remote, `refs/heads/${syncCfg.branch}`]);
          if (probe.code === 0) remote = relayInfo.remote;
          else if (relayInfo.hybrid) relayFallback = true;
          else return finish({ ok: false, relay: true, note: `relay 不可达: ${shortErr(probe.err)}` });
        }
        const ref = `${remote}/${syncCfg.branch}`;
        let remoteHead = '';
        let skipFetch = false;
        let emptyRemote = false;
        const lsStart = Date.now();
        const ls = await runGitAsync(['ls-remote', remote, `refs/heads/${syncCfg.branch}`]);
        phases.lsRemoteMs = Date.now() - lsStart;
        if (ls.code === 0) {
          remoteHead = (ls.out || '').trim().split(/\s+/)[0] || '';
          if (!remoteHead) emptyRemote = true;
          const tracking = await runGitAsync(['rev-parse', ref]);
          if (remoteHead && tracking.code === 0 && tracking.out.trim() === remoteHead) skipFetch = true;
        }
        let f = { code: 0, out: '', err: '' };
        if (!skipFetch && !emptyRemote) {
          const fetchStart = Date.now();
          f = await runGitAsync(['fetch', remote, syncCfg.branch]);
          phases.fetchMs = Date.now() - fetchStart;
        }
        if (f.code !== 0) {
          return finish({
            ok: false,
            note: f.timedOut ? 'fetch 超时（网络不通或凭据未就绪）' : `fetch 失败: ${shortErr(f.err)}`,
            remote,
          });
        }
        let ab = emptyRemote ? { ahead: 1, behind: 0 } : ((await aheadBehindAsync(ref)) || { ahead: 0, behind: 0 });
        let merged = 0;
        // 3. 落后 → 合并（纯快进时不产生合并提交）
        if (!emptyRemote && ab.behind > 0) {
          merged = ab.behind;
          const mergeStart = Date.now();
          const m = await runGitAsync(['merge', '--no-edit', skipFetch ? ref : 'FETCH_HEAD']);
          phases.mergeMs = Date.now() - mergeStart;
          if (m.code !== 0) {
            const c = await runGitAsync(['ls-files', '-u']);
            const conflict = c.code === 0 && c.out.trim().length > 0;
            return finish({
              ok: false, conflict, ahead: ab.ahead, behind: ab.behind, remote,
              note: conflict
                ? `合并冲突（落后 ${ab.behind} 个提交），已停止自动同步，请人工处理`
                : `合并失败: ${shortErr(m.err || m.out)}`,
            });
          }
          ab = (await aheadBehindAsync(ref)) || { ahead: 0, behind: 0 };
        }
        // 4. 领先 → 推送；relay 失败时回落 GitHub，成功时异步镜像 GitHub
        let pushed = false;
        let pushedRemote = remote;
        let mirrorNote = '';
        if (ab.ahead > 0) {
          const pushStart = Date.now();
          let p = await runGitAsync(['push', remote, syncCfg.branch]);
          if (p.code !== 0 && relayInfo.hybrid && remote !== syncCfg.remote) {
            p = await runGitAsync(['push', syncCfg.remote, syncCfg.branch]);
            if (p.code === 0) { pushedRemote = syncCfg.remote; relayFallback = true; }
          }
          phases.pushMs = Date.now() - pushStart;
          if (p.code !== 0) {
            return finish({ ok: false, ahead: ab.ahead, note: `拉取成功，推送失败: ${shortErr(p.err)}`, remote: pushedRemote });
          }
          pushed = true;
        }
        if (relayInfo.hybrid && pushedRemote === relayInfo.remote) {
          const mirror = await runGitAsync(['push', syncCfg.remote, syncCfg.branch]);
          mirrorNote = mirror.code === 0 ? '镜像已更新' : `镜像失败: ${shortErr(mirror.err)}`;
        }
        if (pushed && reason !== 'hint') {
          const head = (await runGitAsync(['rev-parse', 'HEAD'])).out.trim();
          sendSyncHint(head);
        }
        let note = merged > 0 ? `已同步：并入远端 ${merged} 个提交` : pushed ? '已同步：本端提交已推送' : '已是最新';
        if (relayFallback) note += '（relay 回落 GitHub）';
        if (mirrorNote) note += ' · ' + mirrorNote;
        return finish({ ok: true, conflict: false, note, remoteHead, remote: pushedRemote, relay: relayInfo.enabled, relayFallback, mirror: mirrorNote });
      } catch (e) {
        return finish({ ok: false, note: `同步异常: ${String((e && e.message) || e).slice(0, 160)}` });
      }
    })().finally(() => { syncInFlight = null; });
    return syncInFlight;
  }

  function applySyncTimer() {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
    if (!syncCfg.auto) return;
    syncTimer = setInterval(() => {
      gitSync('timer').then((s) => { if (!s.ok) log('warn', `定时同步未成功: ${s.note}`); }).catch(() => {});
    }, syncCfg.intervalSec * 1000);
    if (typeof syncTimer.unref === 'function') syncTimer.unref();
    // 启动后补一次：dsh 重启后不必干等满一个周期才看到队友的卡
    const kick = setTimeout(() => { gitSync('startup').catch(() => {}); }, 3000);
    if (typeof kick.unref === 'function') kick.unref();
  }
  function sendSyncHint(head) {
    const overrides = teamView.team?.transport?.overrides || {};
    if (overrides.syncHint === false || teamView.team?.sync?.hint === false) return;
    if (!head || !a2aState.running || !a2aModules) return;
    const peers = Object.entries(a2aState.peers || {}).filter(([peerRole, peer]) => peerRole !== role && peer && peer.online !== false);
    if (!peers.length) return;
    const body = JSON.stringify({ type: 'sync-hint', head, at: new Date().toISOString() });
    for (const [peerRole] of peers) {
      try {
        a2aModules.client.sendMessage(
          { to: peerRole, kind: 'info', urgency: 'normal', scope: 'sync', body },
          { ...a2aClientCtx(), retries: 0, timeoutMs: Math.min(Number(a2aCfg.timeoutMs || 3000), 1500) },
        ).catch(() => {});
      } catch {}
    }
    syncState.hint.sent++;
    syncState.hint.lastAt = new Date().toISOString();
    syncState.hint.lastHead = head;
  }

  let daemonHintTimer = null;
  let lastDaemonHintAt = '';
  function pollDaemonHint() {
    try {
      if (teamView.team?.sync?.hint === false) return;
      const mmcasHome = process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
      const file = path.join(mmcasHome, 'logs', 'sync-hint.json');
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (!value || !value.head || !value.at || value.at === lastDaemonHintAt) return;
      lastDaemonHintAt = value.at;
      sendSyncHint(value.head);
    } catch {}
  }
  function startDaemonHintPoll() {
    if (daemonHintTimer) return;
    daemonHintTimer = setInterval(pollDaemonHint, 5000);
    if (daemonHintTimer.unref) daemonHintTimer.unref();
  }

  function startSyncWatch() {
    if (!syncCfg.auto || fsWatcher) return;
    try {
      fsWatcher = watch(ws, { recursive: true }, (event, filename) => {
        const name = String(filename || '');
        if (!name || name.startsWith('.git')) return;
        if (fsWatchTimer) clearTimeout(fsWatchTimer);
        fsWatchTimer = setTimeout(() => { gitSync('event').catch(() => {}); }, 2000);
        if (fsWatchTimer.unref) fsWatchTimer.unref();
      });
      if (fsWatcher.unref) fsWatcher.unref();
    } catch {}
  }
  applySyncTimer();
  startSyncWatch();
  startDaemonHintPoll();

  // ---------- 数据采集 ----------
  function parseCard(file) {
    try {
      const text = readFileSync(file, 'utf8');
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) return null;
      const fm = {};
      for (const line of m[1].split('\n')) {
        const kv = line.split(':');
        if (kv.length >= 2) fm[kv[0].trim()] = kv.slice(1).join(':').trim();
      }
      const id = String(fm.id || path.basename(file, '.md')).trim();
      if (!SAFE_CARD_ID_RE.test(id)) return null;
      const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').trim();
      return { ...fm, id, body };
    } catch { return null; }
  }
  function loadCards() {
    const dir = path.join(ws, 'tasks');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md')
      .map((f) => parseCard(path.join(dir, f))).filter(Boolean);
  }
  function gitInfo() {
    const r = runGit(['log', '--pretty=format:%h|%an|%s', '-n', '8']);
    const log = r.code === 0 ? r.out.trim().split('\n').filter(Boolean) : [];
    const b = runGit(['status', '-sb', '--porcelain']);
    // 水位对比对象用已 fetch 的远端跟踪分支：刷新时刚同步过，读数才是真的
    const beh = runGit(['rev-list', '--left-right', '--count', `${syncCfg.remote}/${syncCfg.branch}...HEAD`]);
    let ahead = 0, behind = 0;
    if (beh.code === 0) { const [bh, ah] = beh.out.trim().split(/\s+/).map(Number); behind = bh || 0; ahead = ah || 0; }
    return { log, branch: b.code === 0 ? (b.out.split('\n')[0] || '') : '', ahead, behind };
  }
  function devices() {
    const r = spawnSync('C:/Program Files/Tailscale/tailscale.exe', ['status', '--json'], { encoding: 'utf8', windowsHide: true });
    // 本机按自身角色登记：writer 机上再写"建模手 · 本机"会把队友端与本机混为一谈
    const LOCAL_LABEL = { modeler: '建模手', coder: '编程手', writer: '论文手' };
    const out = { [role]: { name: `${LOCAL_LABEL[role] || role} · 本机`, online: true } };
    if (r.status !== 0) return out;
    try {
      const j = JSON.parse(r.stdout);
      out[role].ip = j.Self?.TailscaleIPs?.[0] || '';
      for (const peer of Object.values(j.Peer || {})) {
        const n = (peer.HostName || '').toLowerCase();
        if (n.startsWith('mmcas-')) out[n.replace('mmcas-', '')] = { name: n.replace('mmcas-', ''), online: peer.Online, ip: peer.TailscaleIPs?.[0] || '' };
      }
    } catch {}
    // 合并 devices.json 的用户名
    try {
      const dj = JSON.parse(readFileSync(path.join(local, 'devices.json'), 'utf8'));
      for (const r2 of ['coder', 'writer']) if (dj[r2]) out[r2] = { ...(out[r2] || {}), ...dj[r2] };
    } catch {}
    return out;
  }
  function memoryEntries() {
    const root = path.join(ws, 'memory');
    const out = [];
    if (!existsSync(root)) return out;
    for (const role of ['modeler', 'coder', 'writer']) {
      const dir = path.join(root, role);
      if (!existsSync(dir)) continue;
      const files = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort().reverse();
      for (const f of files.slice(0, 2)) {
        const text = readFileSync(path.join(dir, f), 'utf8');
        for (const e of text.split(/\n## /).slice(1)) {
          const [stamp, ...body] = e.split('\n');
          out.push({ role, date: f.replace('.md', ''), time: stamp.trim(), body: body.join(' ').trim().slice(0, 160) });
        }
      }
    }
    return out.slice(-14).reverse();
  }
  // v1.2 T5.3：同步守护心跳（读 daemon 的 sync.state.json；新鲜度 ≤180s 视为存活）
  function syncHeartbeat() {
    try {
      const mmcasHome = process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
      const sp = path.join(mmcasHome, 'logs', 'sync.state.json');
      const st = statSync(sp);
      const j = JSON.parse(readFileSync(sp, 'utf8'));
      const hb = j.lastHeartbeat ? Date.parse(j.lastHeartbeat) : st.mtimeMs;
      const age = Math.max(0, Math.round((Date.now() - hb) / 1000));
      return { alive: age <= 180, ageSec: age, mode: j.mode || null, at: j.lastHeartbeat || new Date(st.mtimeMs).toISOString(), lastEvent: j.lastEvent || null, phases: j.phases || null, durationMs: j.durationMs || null };
    } catch {
      return { alive: false, ageSec: null, mode: null, at: null };
    }
  }

  async function collectState() {
    const cards = await cardsWithStage();
    const attention = cards.filter((card) => card.needsPerson).map((card) => ({
      id: card.id,
      title: card.title || '',
      owner: card.owner || '',
      stage: card.stage,
      stageLabel: card.stageLabel,
      ageMin: card.stageAgeMin ?? null,
      question: card.attention?.question || '',
    }));
    return {
      role, cards, attention, git: gitInfo(), devices: devices(), memory: memoryEntries(),
      team: teamView.team, capabilities: teamView.caps, teamError: teamView.error || null, teamValid: teamView.valid !== false, teamExists: teamView.exists === true,
      outbox: outboxSummary(),
      remote: remoteSummary(),
      experts: expertSummary(),
      a2a: a2aSnapshot(),
      sync: { ...syncState, heartbeat: syncHeartbeat() }, syncIntervalSec: syncCfg.intervalSec,
      wipLimit: WIP_LIMIT,                                        // v1.2：面板徽标（0=不限制）
      poller: { enabled: poller.enabled, mode: poller.mode, intervalSec: poller.intervalSec, autoClaim: poller.autoClaim,
        claimStaleMin: poller.claimStaleMin, targetSessionId: poller.targetSessionId || '',
        lastRun: poller.lastRun, lastFound: poller.lastFound, lastBlocked: poller.lastBlocked,
        lastTargetSessionId: poller.lastTargetSessionId || '', claims: poller.claims.slice(-5),
        notified: [...notified], lock: { ...pollerLock },         // v1.2：单例锁状态显性上报
        sessionsCount: Object.keys(poller.sessions || {}).length },
      tokens: tokenWatermarks(),                                  // v1.2：上下文水位（T2.4）
      ts: new Date().toISOString(),
    };
  }

  // ---------- 任务 CRUD ----------
  function tasksDir() { return path.join(ws, 'tasks'); }
  function cardFile(id) {
    const value = String(id || '').trim();
    if (!SAFE_CARD_ID_RE.test(value)) throw new Error(`非法任务卡 id: ${id}`);
    return path.join(tasksDir(), `${value}.md`);
  }
  function taskcardCli() {
    const candidates = [
      config.coreDir && path.join(config.coreDir, 'taskcard', 'taskcard.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'taskcard', 'taskcard.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'taskcard', 'taskcard.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'taskcard', 'taskcard.mjs'),
    ].filter(Boolean);
    return candidates.find((file) => existsSync(file)) || '';
  }
  function parseDepsOf(card) {
    return (card.deps || '').replace(/[\[\]']/g, '').split(',').map((s) => s.trim()).filter((x) => x);
  }
  // v1.2：WIP 为可配软约束——config.wipLimit，0/缺省 = 不限制（并行以依赖门控为准）
  const WIP_LIMIT = Math.max(Number(config.wipLimit ?? 0) || 0, 0);
  const wipAllowed = (doingCount) => WIP_LIMIT === 0 || doingCount < WIP_LIMIT;
  const VALID_PRIORITY = ['P0', 'P1', 'P2'];
  function checkTransition(card, to, opts) {
    if (!VALID_STATUS.includes(to)) return { ok: false, reason: `目标状态非法: ${to}` };
    const allowed = TRANSITIONS[card.status] || [];
    if (!allowed.includes(to)) return { ok: false, reason: `非法迁移: ${card.status} -> ${to}` };
    if (to === 'doing' && card.status === 'todo') {
      const all = loadCards();
      const pending = parseDepsOf(card).filter((d) => {
        const dep = all.find((c) => c.id === d);
        return !dep || dep.status !== 'done';
      });
      if (pending.length) return { ok: false, reason: `依赖未完成，等待: ${pending.join(', ')}` };
      const doingCount = all.filter((c) => c.status === 'doing' && c.owner === card.owner).length;
      if (!wipAllowed(doingCount)) return { ok: false, reason: `WIP 超限：${card.owner} 已有 ${doingCount} 个进行中任务（上限 ${WIP_LIMIT}；wipLimit=0 表示不限制）` };
    }
    // v1.2：打回（done→todo）必须带原因；附带下游影响提示（不阻塞）
    if (to === 'todo' && card.status === 'done') {
      const reason = String((opts && opts.reason) || '').trim();
      if (!reason) return { ok: false, reason: '打回必须填写原因（reason 字段 / --reason 参数）' };
      const dependents = loadCards().filter((c) => c.id !== card.id && parseDepsOf(c).includes(card.id) && c.status !== 'todo');
      return { ok: true, reason: '', warning: dependents.length ? `打回影响已开始的下游卡：${dependents.map((c) => c.id).join(', ')}（请评估是否连带重做）` : '' };
    }
    return { ok: true, reason: '' };
  }

  // v1.2：打回辅助——原因写入批注区；rework 计数（无则置 1）
  function appendReworkNote(text, reason) {
    const line = `- ${new Date().toISOString().slice(0, 10)} 打回：${reason}`;
    if (/## 批注\s*\n/.test(text)) return text.replace(/(## 批注\s*\n)/, `$1${line}\n`);
    return text.trimEnd() + `\n\n## 批注\n${line}\n`;
  }
  function bumpRework(text) {
    if (/^rework: \d+$/m.test(text)) return text.replace(/^rework: (\d+)$/m, (m0, n) => `rework: ${Number(n) + 1}`);
    if (/^deps: .*$/m.test(text)) return text.replace(/^(deps: .*)$/m, `$1\nrework: 1`);
    return text.replace(/^(updated: .*)$/m, `$1\nrework: 1`);
  }
  function appendHandoffLine(text, actor, to, reason) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const line = `- ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())} [${actor}|handoff] 转交给 ${to}${reason ? `：${reason}` : ''}`;
    if (/## 进度记录\s*\n/.test(text)) return text.replace(/(## 进度记录\s*\n)/, `$1${line}\n`);
    return text.trimEnd() + `\n\n## 进度记录\n${line}\n`;
  }

  // ---------- 任务轮询器（**自动接取 + 派发**） ----------
  //
  // 设计目标（2026-09-11 维护者要求）：面板上"开启自动接取派发"之后，**本角色任务不需要人再手动认领**。
  // 每个 tick 依次做四件事：
  //   1) 挑就绪卡：owner=本角色、status=todo、deps 全部 done、本轮次未被通知过；
  //   2) WIP 闸：该 owner 的 doing 数 < WIP_LIMIT（与 /api/tasks PUT 同一常量）；
  //   3) **自动接取**：直接把卡写成 doing（复用 checkTransition 的同一套校验，绝不绕过 deps/WIP）；
  //   4) **派发**：向"最近活跃的可用会话"注入一条提示，内容按是否已接取而不同
  //      （已接取 ⇒ 直接开工；未接取 ⇒ 先认领再开工）。注入失败 ⇒ **把卡回滚为 todo**，
  //      绝不把卡挂在"没人干"的 doing 上。
  //
  // 相对旧版修掉的三件事（旧版缺陷见 memory/coder/2026-09-11.md 20:1x 诊断）：
  //   a) 注入目标不再取"会话列表第一个"（实测：14 条提示全飞进同一个长驻会话，新开的会话一条都收不到），
  //      改为**最近活跃 + 可用 agent**，并支持 `targetSessionId` 钉死；
  //   b) `notified` 与 tick 历史**落盘**（旧版只在内存、且 lastFound 是快照 ⇒ "就绪却没注入"完全无痕）；
  //   c) 状态文件**按角色分目录** `%LOCALAPPDATA%\mmcas\<role>\poller.json`（旧版全角色共用一份，互相覆盖），
  //      并自动迁移旧文件。
  const stateDir = path.join(local, role);
  const pollerStateFile = path.join(stateDir, 'poller.json');
  const legacyPollerFile = path.join(local, 'poller.json');
  const POLLER_DEFAULTS = {
    enabled: false, mode: 'off', intervalSec: 120, autoClaim: true, claimStaleMin: 0, targetSessionId: '',
    lastRun: null, lastFound: [], lastBlocked: [], lastAutoClaim: [], history: [], claims: [], notified: [],
    sessions: {}, reworkNotified: {},
  };
  let poller = { ...POLLER_DEFAULTS };
  try { poller = { ...poller, ...JSON.parse(readFileSync(pollerStateFile, 'utf8')) }; }
  catch {
    try { poller = { ...poller, ...JSON.parse(readFileSync(legacyPollerFile, 'utf8')) }; }   // 迁移旧版共享文件
    catch {}
  }
  if (!Array.isArray(poller.claims)) poller.claims = [];
  if (!Array.isArray(poller.history)) poller.history = [];
  if (!poller.sessions || typeof poller.sessions !== 'object') poller.sessions = {};
  if (!poller.reworkNotified || typeof poller.reworkNotified !== 'object') poller.reworkNotified = {};
  if (!['off', 'observe', 'notify', 'auto'].includes(poller.mode)) {
    poller.mode = poller.enabled ? (poller.autoClaim === false ? 'notify' : 'auto') : 'off';
  }
  poller.enabled = poller.mode !== 'off';
  if (poller.mode !== 'off') poller.autoClaim = poller.mode === 'auto';
  let notified = new Set(Array.isArray(poller.notified) ? poller.notified : []);   // 已注入通知的卡（持久化去重）

  // ---------- v1.2：轮询器单例锁（同角色双实例防重复派发） ----------
  // 多实例共用同一 local 目录时（如 3199 主实例 + 3200 演示实例），第二个实例读到
  // 活锁后自动停用 tick，并在 /api/state 的 poller.lock 显性上报；主实例退出（锁释放或
  // pid 消失）后，被封锁实例下一 tick 自动接管。
  const pollerLockFile = path.join(stateDir, 'poller.lock');
  let pollerLock = { ok: true, note: '', holder: '' };
  function acquirePollerLock() {
    const me = { pid: process.pid, instanceId, role, at: new Date().toISOString() };
    try {
      if (existsSync(pollerLockFile)) {
        let holder = null;
        try { holder = JSON.parse(readFileSync(pollerLockFile, 'utf8')); } catch {}
        const pid = Number(holder && holder.pid) || 0;
        const holderInstance = String((holder && holder.instanceId) || '');
        let alive = false;
        if (pid > 0) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = e && e.code === 'EPERM'; } }
        // 面板已无独立端口，锁用 pid + instanceId 区分：同一实例重取 = 自己；
        // 同进程的另一个实例或另一个存活进程 = 冲突。旧锁没有 instanceId 时按自己处理。
        const self = pid === process.pid && (!holderInstance || holderInstance === instanceId);
        if (alive && !self) {
          pollerLock = { ok: false, note: `另一个实例（pid ${pid}${holderInstance ? `，${holderInstance.slice(0, 8)}` : ''}）持有轮询器锁，本实例已停用自动派发`, holder: String(pid) };
          return false;
        }
      }
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(pollerLockFile, JSON.stringify(me, null, 2));
      pollerLock = { ok: true, note: '', holder: String(process.pid) };
      return true;
    } catch (e) {
      pollerLock = { ok: true, note: `锁读写失败（放行）：${String(e).slice(0, 80)}`, holder: '' };
      return true;
    }
  }
  function releasePollerLock() {
    try {
      if (!existsSync(pollerLockFile)) return;
      const holder = JSON.parse(readFileSync(pollerLockFile, 'utf8'));
      if (Number(holder && holder.pid) === process.pid && (!holder.instanceId || holder.instanceId === instanceId)) unlinkSync(pollerLockFile);
    } catch {}
  }
  acquirePollerLock();
  savePoller();   // 启动即落盘一次：把旧版共享 poller.json 迁移转正到 <local>/<role>/poller.json
  ensureAssignments().catch(() => {});
  ensureOutbox().then(() => { drainOutbox(); startAttentionTimer(); scanAttention(); }).catch(() => {});
  ensureExperts().then(() => scanExperts()).catch(() => {});

  function savePoller() {
    try {
      mkdirSync(path.dirname(pollerStateFile), { recursive: true });
      poller.notified = [...notified];
      writeFileSync(pollerStateFile, JSON.stringify(poller, null, 2));
    } catch {}
  }

  function depsPending(card, cards) {
    return parseDepsOf(card).filter((d) => {
      const dep = cards.find((x) => x.id === d);
      return !dep || dep.status !== 'done';
    });
  }
  function priorityRank(c) { return c.priority === 'P0' ? 0 : c.priority === 'P2' ? 2 : 1; }

  function pollerScan() {
    const cards = loadCards();
    const doingCount = cards.filter((c) => c.status === 'doing' && c.owner === role).length;
    const candidates = cards.filter((c) => c.status === 'todo' && c.owner === role
      && depsPending(c, cards).length === 0 && !notified.has(c.id));
    // 接取顺序：priority 升序（P0→P1→P2），同优先级被他人 deps 引用的卡优先（关键路径优先）
    const refCount = (c) => cards.filter((x) => parseDepsOf(x).includes(c.id)).length;
    candidates.sort((a, b) => priorityRank(a) - priorityRank(b) || refCount(b) - refCount(a));
    const open = wipAllowed(doingCount);
    return { ready: open ? candidates : [], blocked: open ? [] : candidates, doingCount, wipOpen: open };
  }

  // 目标会话：最近活跃 + 有可用 agent（fallback：列表末尾，因为列表通常按创建先后排列）
  // v1.2：可传入 excludeIds（Set）——排除已处理过该卡的会话（防同卡重复注入）
  function pickTargetAgent(excludeIds) {
    const list = (ctx && ctx.sessions && typeof ctx.sessions.list === 'function') ? ctx.sessions.list() : [];
    let live = [];
    for (const s of list) {
      const a = ctx && ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(s.id) : null;
      if (a) live.push({ s, a });
    }
    if (excludeIds && excludeIds.size) live = live.filter((x) => !(x.s && excludeIds.has(x.s.id)));
    if (!live.length) return null;
    if (poller.targetSessionId) {
      const hit = live.find((x) => x.s && x.s.id === poller.targetSessionId);
      if (hit) return hit;
    }
    // dsh 的 Session 没有 updatedAt/lastActiveAt；真实活动时间取最后一个事件的 time。
    // 兼容旧版/测试桩的同名字段；都没有时退回 header.createdAt，再退回创建顺序。
    const ts = (x) => {
      const s = (x && x.s) || {};
      for (const k of ['updatedAt', 'lastActiveAt', 'lastActivityAt', 'modifiedAt']) {
        const n = Number(s[k]);
        if (n > 0) return n;
      }
      try {
        const lastSeq = Number(s.seq);
        if (lastSeq > 0) {
          const ev = typeof s.eventAt === 'function' ? s.eventAt(lastSeq - 1) : null;
          if (ev && Number(ev.time) > 0) return Number(ev.time);
          const arr = typeof s.snapshotEvents === 'function' ? s.snapshotEvents(lastSeq - 1) : null;
          if (arr && arr[0] && Number(arr[0].time) > 0) return Number(arr[0].time);
        }
      } catch {}
      const created = Number(s.header && s.header.createdAt);
      return created > 0 ? created : 0;
    };
    const newest = live.slice().sort((a, b) => ts(b) - ts(a))[0];
    return ts(newest) > 0 ? newest : live[live.length - 1];
  }

  // v1.2：某卡历史上被派往过的会话集合（防重复派发；claims 为持久化 card→session 映射）
  function sessionsProcessedCard(cardId) {
    const ids = new Set();
    for (const c of (poller.claims || [])) if (c.id === cardId && c.sessionId) ids.add(c.sessionId);
    return ids;
  }

  function setCardStatus(card, to) {
    const f = cardFile(card.id);
    let text = readFileSync(f, 'utf8');
    text = text.replace(/^status: .*$/m, `status: ${to}`)
      .replace(/^updated: .*$/m, `updated: ${new Date().toISOString().slice(0, 10)}`);
    writeFileSync(f, text);
  }

  // ---------- v1.2：注入与建会话（T2.2/T2.3） ----------

  // 统一注入通道：活会话直接 followup/steer；冷会话经 sessionController.prompt（含 resume）
  async function injectToSession(sessionId, text, mode) {
    if (!sessionId) return false;
    const msg = {
      id: randomUUID(),   // 必须带稳定 id，否则会话持久化校验失败（seq lacks an identified message）
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user', rpcId: 'mmcas-poller-' + Date.now() },
    };
    try {
      const agent = ctx && ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(sessionId) : null;
      if (agent) {
        if (mode === 'steer' && typeof agent.steer === 'function') { agent.steer(msg); return true; }
        if (typeof agent.followup === 'function') { agent.followup(msg); return true; }
      }
    } catch (e) {
      try { if (ctx.logger) ctx.logger.warn('[mmcas-poller] agent 注入失败，尝试 prompt 通道:', String(e)); } catch {}
    }
    try {
      if (ctx && ctx.sessionController && typeof ctx.sessionController.prompt === 'function') {
        // dsh 0.2.1+ 的 prompt(request, signal) 会立即 signal.throwIfAborted()；
        // 不传 signal 会让冷会话兜底通道直接 TypeError（notices/打回续做全部失效）。
        const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(60000)
          : undefined;
        if (signal) {
          await ctx.sessionController.prompt({
            requestId: randomUUID(), sessionId,
            mode: mode === 'steer' ? 'steer' : 'queue',
            content: [{ type: 'text', text }],
          }, signal);
        } else {
          const ac = new AbortController();
          await ctx.sessionController.prompt({
            requestId: randomUUID(), sessionId,
            mode: mode === 'steer' ? 'steer' : 'queue',
            content: [{ type: 'text', text }],
          }, ac.signal);
        }
        return true;
      }
    } catch (e) {
      try { if (ctx.logger) ctx.logger.warn('[mmcas-poller] prompt 注入失败:', String(e)); } catch {}
    }
    return false;
  }

  // 新卡开新会话（T2.2）：标题 = "T-xxx 标题"、cwd = 工作区；尽力归入已注册的 MMCAS workspace
  function findWorkspaceId() {
    try {
      const home = process.env.DSH_HOME || path.join(local, 'dsh-home');
      const wj = JSON.parse(readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8'));
      const rows = (wj && wj.tables && wj.tables.workspaces) || {};
      for (const id of Object.keys(rows)) {
        const r = rows[id];
        if (r && String(r.path || '').replace(/\\/g, '/') === ws) return id;
      }
    } catch {}
    return null;
  }
  async function createSessionForCard(card) {
    try {
      if (!ctx || !ctx.sessionController || typeof ctx.sessionController.create !== 'function') return null;
      // dsh 校验：workspaceId 与 cwd 二选一（"accepts workspaceId or cwd, not both"）——
      // 优先 workspaceId（会话归入 MMCAS workspace），拿不到再退回 cwd。
      const req = {};
      const wid = findWorkspaceId();
      if (wid) req.workspaceId = wid; else req.cwd = ws;
      const created = await ctx.sessionController.create(req);
      const sid = created && created.sessionId;
      if (!sid) return null;
      try { await ctx.sessionController.rename({ sessionId: sid, title: card.id + ' ' + (card.title || '') }); } catch {}
      return sid;
    } catch (e) {
      try { if (ctx.logger) ctx.logger.warn('[mmcas-poller] 新会话创建失败（回退最近活跃注入）:', String(e)); } catch {}
      return null;
    }
  }

  // 可选：回收"僵死认领"（逾期未动 + 卡未被编辑 + 持有会话已不在活跃列表）——默认关闭（claimStaleMin=0）
  function releaseStaleClaims() {
    const ttlMin = Number(poller.claimStaleMin || 0);
    if (!(ttlMin > 0)) return [];
    const released = [];
    const cards = loadCards();
    let activeIds = new Set();
    try {
      activeIds = new Set(((ctx && ctx.sessions && typeof ctx.sessions.list === 'function' ? ctx.sessions.list() : []) || []).map((s) => s.id));
    } catch {}
    for (const cl of [...poller.claims]) {
      const c = cards.find((x) => x.id === cl.id);
      if (!c || c.status !== 'doing') { poller.claims = poller.claims.filter((x) => x !== cl); continue; }
      const at = Date.parse(cl.at) || 0;
      const ageMin = (Date.now() - at) / 60000;
      let mtime = 0;
      try { mtime = statSync(cardFile(c.id)).mtimeMs; } catch {}
      const edited = mtime > at + 1000;
      const holderGone = cl.sessionId ? !activeIds.has(cl.sessionId) : true;
      if (ageMin >= ttlMin && !edited && holderGone) {
        try {
          setCardStatus(c, 'todo');
          released.push(cl.id);
          poller.claims = poller.claims.filter((x) => x !== cl);
          notified.delete(cl.id);
        } catch {}
      }
    }
    return released;
  }

  // ---------- v1.2：跨端消息层（notices/ 文件通道，T3.1/T3.2） ----------
  const NOTICES_DIR = () => path.join(ws, 'notices');
  function parseNoticeFile(fp) {
    try {
      const t = readFileSync(fp, 'utf8');
      const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) return null;
      const fm = {};
      for (const line of m[1].split('\n')) {
        const i = line.indexOf(':');
        if (i > 0) fm[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      }
      const bodyM = t.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/);
      return { ...fm, body: (bodyM ? bodyM[1] : '').replace(/^##\s*正文\s*\n?/, '').trim(), file: fp };
    } catch { return null; }
  }
  function writeNoticeStatus(fp, status, extra) {
    try {
      let t = readFileSync(fp, 'utf8');
      t = t.replace(/^status: .*$/m, 'status: ' + status);
      const adds = [];
      if (extra) for (const [k, v] of Object.entries(extra)) {
        if (!new RegExp('^' + k + ': ', 'm').test(t)) adds.push(k + ': ' + v);
      }
      if (adds.length) t = t.replace(/^(status: .*)$/m, (line0) => line0 + '\n' + adds.join('\n'));
      writeFileSync(fp, t);
      return true;
    } catch { return false; }
  }
  function resolveNoticeTargets(rec) {
    // scope 中的 T-xxx（逗号/空白分隔）→ 对应会话映射；无映射返回 []
    const ids = String(rec.scope || '').split(/[,\s，]+/).filter((x) => isCardId(x));
    const out = [];
    for (const tid of ids) { const sid = (poller.sessions || {})[tid]; if (sid && !out.includes(sid)) out.push(sid); }
    return out;
  }
  const NOTICE_KIND_LABEL = { ruling: '裁决请求', error: '错误上报', stop: '停止指令', info: '一般' };
  async function deliverExpertNotice(rec, fp) {
    await ensureExperts().catch(() => null);
    await ensureOutbox().catch(() => null);
    if (!outbox) return { ok: false, error: 'outbox unavailable' };
    await refreshTeamView().catch(() => {});
    const experts = teamView.team?.experts || {};
    if ((experts.mode || 'off') === 'off' || !isExpertHost()) return { ok: false, error: 'expert host unavailable' };
    let payload = {};
    try {
      const parsed = JSON.parse(rec.body || '{}');
      payload = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      payload = {};
    }
    const mode = rec.to;
    const dimension = String(payload.dimension || (mode === 'reviewer' ? 'model' : 'direction'));
    const cardId = String(payload.cardId || (isCardId(rec.scope) ? rec.scope : ''));
    const note = String(payload.note || rec.body || '');
    const entry = outbox.enqueue({
      kind: 'expert',
      stream: 'expert:' + mode,
      key: 'expert|notice|' + rec.id,
      payload: { mode, dimension, cardId, note, requester: rec.from || role, trigger: 'notice' },
      now: Date.now(),
    });
    try {
      let text = readFileSync(fp, 'utf8');
      text = text.replace(/^status: .*$/m, 'status: delivered');
      if (!/^deliveredAt: /m.test(text)) text = text.replace(/^(status: delivered)$/m, (line) => line + '\ndeliveredAt: ' + new Date().toISOString());
      writeFileSync(fp, text);
    } catch {}
    drainOutbox().catch(() => {});
    return { ok: true, entry };
  }

  async function consumeNotices() {
    const res = { delivered: [], skipped: [] };
    try {
      const dir = NOTICES_DIR();
      if (!existsSync(dir)) return res;
      const files = readdirSync(dir).filter((f) => /^N-[\w-]+\.md$/.test(f)).sort();
      for (const f of files) {
        const fp = path.join(dir, f);
        const rec = parseNoticeFile(fp);
        if (!rec || rec.status !== 'pending') continue;
        if (rec.to === 'guide' || rec.to === 'reviewer') {
          const expertDelivered = await deliverExpertNotice(rec, fp);
          if (expertDelivered.ok) res.delivered.push(rec.id);
          else res.skipped.push(rec.id);
          continue;
        }
        if (rec.to !== role && rec.to !== 'all') continue;
        const label = NOTICE_KIND_LABEL[rec.kind] || rec.kind || '消息';
        const text = '【MMCAS 消息 ' + rec.id + '｜' + label + (rec.urgency === 'urgent' ? '｜紧急' : '') + '】来自 ' + rec.from + '：\n' +
          (rec.body || '') + (rec.scope ? '\n（相关：' + rec.scope + '）' : '') +
          '\n处理完成后请在面板「消息」区或 notice.mjs 回执（ack）。';
        const targets = resolveNoticeTargets(rec);
        let sid = targets[0];
        if (!sid) { const t = pickTargetAgent(); sid = t && t.s.id; }
        if (!sid) { res.skipped.push(rec.id); continue; }
        const delivered = await deliverNotice({
          noticeId: rec.id,
          file: fp,
          sessionId: sid,
          text,
          mode: rec.urgency === 'urgent' ? 'steer' : 'queue',
        });
        if (delivered.ok) res.delivered.push(rec.id);
        else res.skipped.push(rec.id);
      }
    } catch (e) {
      try { if (ctx.logger) ctx.logger.warn('[mmcas-notices] 消费异常:', String(e)); } catch {}
    }
    return res;
  }

  function createNotice(payload) {
    const to = String(payload.to || '').trim();
    if (!['modeler', 'coder', 'writer', 'guide', 'reviewer', 'all'].includes(to)) throw new Error(`非法收件方: ${to}（modeler|coder|writer|guide|reviewer|all）`);
    const kind = ['ruling', 'error', 'stop', 'info'].includes(String(payload.kind)) ? String(payload.kind) : 'info';
    const urgency = payload.urgency === 'urgent' ? 'urgent' : 'normal';
    const scope = String(payload.scope || '').trim();
    const body = String(payload.body || '').trim();
    if (!body) throw new Error('body 必填');
    const dir = NOTICES_DIR();
    mkdirSync(dir, { recursive: true });
    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const id = 'N-' + now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()) + '-' + pad2(now.getHours()) + pad2(now.getMinutes()) + pad2(now.getSeconds()) + '-' + Math.random().toString(36).slice(2, 4);
    const rec = { id, from: role, to, kind, urgency, scope, status: 'pending', at: now.toISOString() };
    const text = '---\n' + Object.entries(rec).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n## 正文\n' + body + '\n';
    writeFileSync(path.join(dir, id + '.md'), text);
    return rec;
  }

  function a2aTokens() {
    try {
      const file = path.join(local, 'a2a-tokens.json');
      if (!existsSync(file)) return {};
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const out = {};
      for (const [tokenRole, value] of Object.entries(raw || {})) {
        if (A2A_ROLES.includes(tokenRole) && typeof value === 'string' && value.trim()) out[tokenRole] = value.trim();
      }
      return out;
    } catch { return {}; }
  }

  function writeA2ATokens(tokens) {
    mkdirSync(local, { recursive: true });
    writeFileSync(path.join(local, 'a2a-tokens.json'), JSON.stringify(tokens, null, 2) + '\n');
  }

  function maskedA2ATokens(tokens) {
    const out = {};
    for (const tokenRole of Object.keys(tokens)) out[tokenRole] = '***';
    return out;
  }

  async function restartA2A() {
    if (a2aTimer) { clearInterval(a2aTimer); a2aTimer = null; }
    if (a2aServer) {
      try { await a2aServer.stop(); } catch {}
      a2aServer = null;
    }
    a2aState.running = false;
    a2aState.enabled = false;
    await startA2A();
  }

  function a2aToken() {
    if (a2aCfg.token) return String(a2aCfg.token).trim();
    if (process.env.MMCAS_A2A_TOKEN) return String(process.env.MMCAS_A2A_TOKEN).trim();
    try {
      const file = path.join(local, 'a2a-token.txt');
      if (existsSync(file)) {
        const value = readFileSync(file, 'utf8').trim();
        if (value) return value;
      }
    } catch {}
    const tokens = a2aTokens();
    if (tokens[role]) return tokens[role];
    return '';
  }

  function localTokenFile() {
    return path.join(local, 'a2a-token.txt');
  }
  function writeLocalA2AToken(token) {
    try {
      mkdirSync(local, { recursive: true });
      writeFileSync(localTokenFile(), String(token || '') + '\n');
      return true;
    } catch { return false; }
  }
  function localMembersRoster() {
    try {
      const file = path.join(ws, 'members.json');
      if (!existsSync(file)) return { version: 1, members: [] };
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return { version: 1, members: [] };
    }
  }
  function a2aTokenHashes() {
    const out = {};
    const roster = localMembersRoster();
    for (const member of Array.isArray(roster.members) ? roster.members : []) {
      if (member && member.a2aTokenHash && A2A_ROLES.includes(member.role)) out[member.a2aTokenHash] = member.role;
    }
    return out;
  }
  async function publishLocalTokenHash(token = '') {
    const value = String(token || a2aToken() || '').trim();
    if (!value) return { ok: false, error: '本机没有 A2A token' };
    const members = await ensureMembersCore().catch(() => null);
    if (!members || typeof members.setMemberToken !== 'function') return { ok: false, error: 'members 模块不可用' };
    const info = members.readMembers(ws);
    const device = localDeviceId();
    const member = (info.roster.members || []).find((item) => item.device === device);
    if (!member) return { ok: false, error: `本机 ${device} 尚未在 members.json 认领` };
    const updated = members.setMemberToken(info.roster, { device, token: value });
    if (!updated.ok) return updated;
    try { members.writeMembers(ws, updated.roster); } catch (error) { return { ok: false, error: String(error.message || error) }; }
    return { ok: true, device, role: updated.member.role, hash: updated.member.a2aTokenHash };
  }
  async function publishAndRestartA2A() {
    try {
      const published = await publishLocalTokenHash();
      if (published?.ok) await restartA2A();
      return published || null;
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  }

  function clearLocalTokenHash() {
    const members = membersCore;
    if (!members || typeof members.setMemberToken !== 'function') return { ok: false, error: 'members 模块不可用' };
    const info = members.readMembers(ws);
    const device = localDeviceId();
    const updated = members.setMemberToken(info.roster, { device, token: '' });
    if (!updated.ok) return updated;
    try { members.writeMembers(ws, updated.roster); } catch (error) { return { ok: false, error: String(error.message || error) }; }
    return { ok: true, device };
  }

  function a2aNoticeKind(kind) {
    return ['stop', 'error', 'ruling', 'info'].includes(String(kind)) ? String(kind) : 'info';
  }

  function a2aSnapshot() {
    const serverState = a2aServer && typeof a2aServer.status === 'function' ? a2aServer.status() : {};
    return {
      enabled: a2aState.enabled,
      running: a2aState.running,
      bind: serverState.bind || a2aState.bind,
      port: serverState.port || a2aState.port,
      loopbackOnly: (serverState.bind || a2aState.bind) === '127.0.0.1',
      role,
      tokenRoles: Object.keys(a2aTokens()),
      tokenHashCount: Object.keys(a2aTokenHashes()).length,
      source: a2aState.source,
      sourceError: a2aState.sourceError || null,
      peers: a2aState.peers,
      peersOnline: a2aState.peersOnline,
      peersTotal: a2aState.peersTotal,
      received: serverState.received || 0,
      accepted: serverState.accepted || 0,
      duplicates: serverState.duplicates || 0,
      rejected: serverState.rejected || 0,
      failures: serverState.failures || 0,
      sent: a2aState.sent,
      fallback: a2aState.fallback,
      lastAt: serverState.lastAt || null,
      lastFrom: serverState.lastFrom || null,
      lastSentAt: a2aState.lastSentAt || null,
      startedAt: serverState.startedAt || null,
      error: a2aState.error || serverState.lastError || null,
    };
  }

  function applyA2APeers(discovery) {
    a2aState.source = discovery.source || null;
    a2aState.sourceError = discovery.error || null;
    a2aState.peers = discovery.peers || {};
    const peers = Object.values(a2aState.peers);
    a2aState.peersTotal = peers.length;
    a2aState.peersOnline = peers.filter((peer) => peer && peer.online !== false).length;
  }

  async function refreshA2APeers() {
    if (!a2aModules) return null;
    const discovery = a2aModules.discovery.discoverPeers({
      role,
      tailscaleBin: a2aCfg.tailscaleBin,
      peers: a2aCfg.peers,
    });
    applyA2APeers(discovery);
    if (a2aState.running) {
      await Promise.all(Object.entries(a2aState.peers).map(async ([peerRole, peer]) => {
        if (!peer || peer.online === false) return;
        const started = Date.now();
        const result = await a2aModules.client.pingPeer(peerRole, {
          ...a2aClientCtx(),
          peers: { [peerRole]: peer },
          timeoutMs: Math.min(Number(a2aCfg.timeoutMs || 3000), 1500),
          retries: 0,
        });
        peer.online = !!result.ok;
        peer.latencyMs = result.ok ? Date.now() - started : null;
        peer.lastError = result.ok ? null : (result.error || 'ping failed');
      }));
      const list = Object.values(a2aState.peers);
      a2aState.peersOnline = list.filter((peer) => peer && peer.online !== false).length;
    }
    return discovery;
  }

  async function handleA2AMessage(rec) {
    if (!a2aModules) return false;
    if (rec.kind === 'ping') return true;
    if (rec.scope === 'remote' && (rec.kind === 'query' || rec.kind === 'reply')) {
      let body = {};
      try {
        body = JSON.parse(rec.body || '{}');
      } catch {}
      if (rec.kind === 'query' && body.type === 'remote-request') {
        if (!VALID_ROLES.includes(rec.from) || !body.requestId) return false;
        const requests = readRemoteList(REMOTE_REQUESTS);
        if (!requests.some((item) => item.id === body.requestId && item.direction === 'in')) {
          requests.push({
            id: String(body.requestId),
            direction: 'in',
            requester: rec.from,
            target: role,
            reason: String(body.reason || ''),
            minutes: Math.min(Math.max(Number(body.minutes) || 15, 1), 60),
            token: String(body.token || ''),
            at: new Date().toISOString(),
            status: 'pending',
          });
          writeRemoteList(REMOTE_REQUESTS, requests);
        }
        return true;
      }
      if (rec.kind === 'reply' && body.type === 'remote-lease') {
        const leases = readRemoteList(REMOTE_LEASES).filter((item) => !(item.direction === 'out' && item.target === rec.from));
        leases.push({
          direction: 'out',
          target: rec.from,
          requester: role,
          token: String(body.token || ''),
          expiresAt: body.expiresAt,
          requestId: String(body.requestId || ''),
          at: new Date().toISOString(),
        });
        writeRemoteList(REMOTE_LEASES, leases);
        const requests = readRemoteList(REMOTE_REQUESTS).map((item) => (item.id === body.requestId ? { ...item, status: 'approved' } : item));
        writeRemoteList(REMOTE_REQUESTS, requests);
        return true;
      }
      if (rec.kind === 'reply' && body.type === 'remote-deny') {
        const requests = readRemoteList(REMOTE_REQUESTS).map((item) => (item.id === body.requestId ? { ...item, status: 'denied' } : item));
        writeRemoteList(REMOTE_REQUESTS, requests);
        return true;
      }
    }
    if (rec.to === 'guide' || rec.to === 'reviewer') {
      await refreshTeamView().catch(() => {});
      await ensureExperts().catch(() => null);
      await ensureExpertHaCore().catch(() => null);
      const experts = teamView.team.experts || {};
      if (!isExpertHost() || (experts.mode || 'off') === 'off') return false;
      let payload = {};
      try {
        const parsed = JSON.parse(rec.body || '{}');
        payload = parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        payload = { note: rec.body };
      }
      const mode = rec.to;
      const dimension = String(payload.dimension || (mode === 'reviewer' ? 'model' : 'direction'));
      const cardId = String(payload.cardId || (isCardId(rec.scope) ? rec.scope : ''));
      const note = String(payload.note || rec.body || '');
      const store = await ensureOutbox().catch(() => null);
      if (!store) return false;
      store.enqueue({
        kind: 'expert',
        stream: 'expert:' + mode,
        key: 'expert|' + rec.id,
        payload: { mode, dimension, cardId, note, requester: rec.from, trigger: 'a2a' },
        now: Date.now(),
      });
      drainOutbox().catch(() => {});
      return true;
    }
    if (rec.kind === 'info' && rec.scope === 'sync') {
      try {
        const body = JSON.parse(rec.body || '{}');
        if (body && body.type === 'sync-hint') {
          const prevAt = Date.parse(syncState.hint.lastAt || '');
          const duplicate = body.head && body.head === syncState.hint.lastHead
            && Number.isFinite(prevAt) && Date.now() - prevAt < 5000;
          if (!duplicate) {
            syncState.hint.received++;
            syncState.hint.lastAt = new Date().toISOString();
            syncState.hint.lastHead = body.head || null;
            if (syncCfg.auto) gitSync('hint').catch(() => {});
          }
          return true;
        }
      } catch {}
    }
    const text = a2aModules.protocol.formatMessage(rec);
    const urgent = a2aModules.protocol.isUrgent(rec);
    const targets = resolveNoticeTargets(rec);
    if (!targets.length) {
      const target = pickTargetAgent();
      if (target) targets.push(target.s.id);
    }
    if (!targets.length) return false;
    const sid = targets[0];
    const delivered = await deliverInject({
      sessionId: sid,
      text,
      mode: urgent ? 'steer' : 'queue',
      stream: 'a2a:' + rec.id,
      key: 'a2a|' + rec.id + '|' + sid,
    });
    return delivered.ok || delivered.pending;
  }

  function a2aClientCtx() {
    const peers = { ...(a2aState.peers || {}) };
    const expertHost = teamView.team?.experts?.host || '';
    if (expertHost) {
      if (expertHost === role) {
        for (const expertMode of ['guide', 'reviewer']) {
          if (!peers[expertMode]) {
            peers[expertMode] = { ip: a2aState.bind || '127.0.0.1', port: a2aState.port || Number(a2aCfg.port || 19400), online: true };
          }
        }
      } else if (peers[expertHost]) {
        for (const expertMode of ['guide', 'reviewer']) {
          if (!peers[expertMode]) {
            peers[expertMode] = { ...peers[expertHost], online: peers[expertHost].online !== false };
          }
        }
      }
    }
    for (const [peerRole, peer] of Object.entries(a2aCfg.peers || {})) {
      if (peers[peerRole]) peers[peerRole] = { ...peers[peerRole], online: true };
    }
    return {
      from: role,
      token: a2aToken(),
      tokens: a2aTokens(),
      port: a2aState.port,
      peers,
      timeoutMs: Number(a2aCfg.timeoutMs || 3000),
      retries: Number(a2aCfg.retries === undefined ? 1 : a2aCfg.retries),
    };
  }

  async function sendA2AMessage(payload) {
    if (!a2aState.running || !a2aModules) return a2aFallback(payload, a2aState.error || '未运行');
    const store = await ensureOutbox().catch(() => null);
    if (!store) return sendA2ADirect(payload);
    const entry = store.enqueue({
      kind: 'a2a-send',
      stream: 'a2a-send:' + payload.to,
      key: 'a2a-send|' + randomUUID(),
      payload,
      now: Date.now(),
    });
    await drainOutbox();
    const after = store.get(entry.id);
    if (after?.state === 'done') return after.result || { ok: true, mode: 'a2a', id: after.id };
    if (['pending', 'waiting', 'running'].includes(after?.state)) {
      return { ok: true, mode: 'queued', id: after.id, error: after.lastError || null };
    }
    return a2aFallback(payload, after?.lastError || 'A2A 发送失败');
  }

  async function startA2A() {
    if (a2aCfg.enabled === false) {
      a2aState.error = 'A2A 已禁用（config.a2a.enabled=false）';
      return;
    }
    const overrides = teamView.team?.transport?.overrides || {};
    if (overrides.a2a === false || overrides.tailscale === false) {
      a2aState.error = `A2A 已由 transport.overrides 关闭（${overrides.a2a === false ? 'a2a' : 'tailscale'}=false）`;
      return;
    }
    const tokens = a2aTokens();
    let token = a2aToken();
    if (!token) {
      token = randomBytes(32).toString('base64url');
      writeLocalA2AToken(token);
    }
    if (!a2aSuppressPublish) await publishLocalTokenHash(token).catch(() => null);
    const hashes = a2aTokenHashes();
    try {
      a2aModules = await loadA2ACore(config.coreDir);
      const discovery = a2aModules.discovery.discoverPeers({
        role,
        tailscaleBin: a2aCfg.tailscaleBin,
        peers: a2aCfg.peers,
      });
      applyA2APeers(discovery);
      const port = Number(a2aCfg.port || config.a2aPort || 19400);
      let bind = String(a2aCfg.bind || discovery.self.ip || '127.0.0.1');
      const build = async (bindAddress) => {
        const server = a2aModules.server.createA2AServer({
          role,
          roles: ['guide', 'reviewer'],
          token,
          tokens,
          tokenHashes: hashes,
          bind: bindAddress,
          port,
          stateFile: path.join(local, 'a2a-state.json'),
          peerRoles: discovery.peers,
          rateLimitPerMin: Number(a2aCfg.rateLimitPerMin || 120),
          maxBodyBytes: Number(a2aCfg.maxBodyBytes || 65536),
          onMessage: handleA2AMessage,
          log: (level, msg) => {
            try { if (ctx && ctx.logger && typeof ctx.logger[level] === 'function') ctx.logger[level]('[mmcas-a2a] ' + msg); } catch {}
          },
        });
        const address = await server.start();
        return { server, address };
      };
      let booted;
      try {
        booted = await build(bind);
      } catch (err) {
        if (bind === '127.0.0.1') throw err;
        bind = '127.0.0.1';
        booted = await build(bind);
      }
      a2aServer = booted.server;
      a2aState.enabled = true;
      a2aState.running = true;
      a2aState.bind = bind;
      a2aState.port = booted.address.port || port;
      a2aState.error = null;
      refreshA2APeers().catch(() => {});
      a2aTimer = setInterval(() => { refreshA2APeers().catch(() => {}); }, 60000);
      if (a2aTimer.unref) a2aTimer.unref();
    } catch (err) {
      a2aState.enabled = false;
      a2aState.running = false;
      a2aState.error = String(err.message || err).slice(0, 200);
    }
  }

  function terminalSpec() {
    const cfg = config.terminal && typeof config.terminal === 'object' ? config.terminal : {};
    if (cfg.shell) return { shell: String(cfg.shell), args: Array.isArray(cfg.args) ? cfg.args.map(String) : [] };
    if (process.platform === 'win32') return { shell: process.env.ComSpec || 'cmd.exe', args: ['/Q', '/K', 'chcp 65001>nul'] };
    return { shell: process.env.SHELL || '/bin/bash', args: ['-i'] };
  }

  function loadPty() {
    if (terminal.ptyTried) return terminal.ptyModule;
    terminal.ptyTried = true;
    const cfg = config.terminal && typeof config.terminal === 'object' ? config.terminal : {};
    const candidates = [];
    if (cfg.ptyModule) candidates.push(String(cfg.ptyModule));
    if (config.coreDir) candidates.push(path.join(String(config.coreDir), 'terminal', 'node-pty'));
    candidates.push(path.join(PANEL_HERE, '..', '..', 'core', 'terminal', 'node-pty'));
    candidates.push(path.join(PANEL_HERE, '..', '..', '..', 'core', 'terminal', 'node-pty'));
    for (const candidate of candidates) {
      try {
        const mod = requireFromPanel(candidate);
        if (mod && typeof mod.spawn === 'function') {
          terminal.ptyModule = mod;
          return mod;
        }
      } catch {}
    }
    return null;
  }

  function cleanTerminalText(text) {
    return String(text)
      .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\r/g, '');
  }

  function terminalPush(text) {
    const clean = cleanTerminalText(text);
    if (!clean) return;
    terminal.seq++;
    terminal.chunks.push({ seq: terminal.seq, at: new Date().toISOString(), text: clean });
    if (terminal.chunks.length > 800) terminal.chunks.splice(0, terminal.chunks.length - 800);
  }

  function terminalSnapshot(since = 0) {
    const firstSeq = terminal.chunks.length ? terminal.chunks[0].seq : 0;
    return {
      ok: true,
      running: terminal.running,
      pid: terminal.pty ? terminal.pty.pid : (terminal.proc ? terminal.proc.pid : null),
      kind: terminal.kind,
      pty: !!terminal.pty,
      shell: terminal.shell,
      cwd: terminal.cwd,
      startedAt: terminal.startedAt,
      seq: terminal.seq,
      truncated: !!since && since + 1 < firstSeq,
      chunks: terminal.chunks.filter((chunk) => chunk.seq > since),
      error: terminal.lastError,
    };
  }

  function terminalOpen() {
    if ((terminal.proc || terminal.pty) && terminal.running) return { ok: true, already: true, ...terminalSnapshot(terminal.seq) };
    const spec = terminalSpec();
    terminal.chunks = [];
    terminal.seq = 0;
    terminal.lastError = null;
    terminal.shell = spec.shell;
    terminal.cwd = ws || process.cwd();
    terminal.startedAt = new Date().toISOString();
    const cfg = config.terminal && typeof config.terminal === 'object' ? config.terminal : {};
    const pty = cfg.pty === false ? null : loadPty();
    if (pty) {
      try {
        const term = pty.spawn(spec.shell, spec.args, {
          name: 'xterm-256color',
          cols: Number(cfg.cols || 120),
          rows: Number(cfg.rows || 30),
          cwd: terminal.cwd,
          env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
        });
        terminal.pty = term;
        terminal.kind = 'pty';
        terminal.running = true;
        term.onData((data) => terminalPush(data));
        term.onExit(({ exitCode, signal }) => {
          terminal.running = false;
          terminalPush('\n[process exited: ' + (exitCode === undefined ? signal : exitCode) + ']\n');
          terminal.pty = null;
        });
        return { ok: true, already: false, ...terminalSnapshot(0) };
      } catch (err) {
        terminal.lastError = String((err && err.message) || err);
        terminal.pty = null;
      }
    }
    try {
      const proc = spawn(spec.shell, spec.args, {
        cwd: terminal.cwd,
        env: { ...process.env, TERM: 'xterm-256color' },
        windowsHide: true,
      });
      terminal.proc = proc;
      terminal.kind = 'pipe';
      terminal.running = true;
      proc.stdout.setEncoding('utf8');
      proc.stderr.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => terminalPush(chunk));
      proc.stderr.on('data', (chunk) => terminalPush(chunk));
      proc.on('error', (err) => { terminal.lastError = String((err && err.message) || err); terminalPush('\n[shell error] ' + terminal.lastError + '\n'); });
      proc.on('exit', (code, signal) => {
        terminal.running = false;
        terminalPush('\n[process exited: ' + (code === null ? signal : code) + ']\n');
        terminal.proc = null;
      });
      return { ok: true, already: false, ...terminalSnapshot(0) };
    } catch (err) {
      terminal.lastError = String((err && err.message) || err);
      terminal.running = false;
      return { ok: false, error: terminal.lastError };
    }
  }

  function terminalInput(data) {
    const text = String(data || '');
    if (!text) return { ok: false, error: 'data 必填' };
    if (text.length > 4096) return { ok: false, error: '单次输入超过 4096 字符' };
    if ((!terminal.proc && !terminal.pty) || !terminal.running) return { ok: false, error: '终端未打开' };
    try {
      if (terminal.pty) terminal.pty.write(text);
      else terminal.proc.stdin.write(text.endsWith('\n') ? text : text + '\n', 'utf8');
      try {
        mkdirSync(local, { recursive: true });
        appendFileSync(path.join(local, 'terminal-audit.log'), new Date().toISOString() + ' ' + role + ' ' + JSON.stringify(text.slice(0, 1000)) + '\n');
      } catch {}
      return { ok: true, seq: terminal.seq };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  }

  function terminalClose() {
    if (!terminal.proc && !terminal.pty) return { ok: true, running: false, kind: terminal.kind };
    try {
      if (terminal.pty) terminal.pty.kill();
      else terminal.proc.kill();
    } catch {}
    terminal.running = false;
    terminal.proc = null;
    terminal.pty = null;
    terminalPush('\n[terminal closed]\n');
    return { ok: true, running: false, kind: terminal.kind, seq: terminal.seq };
  }

  // ---------- v1.2：独立审计（W4：经本地桥的第三方专家审计） ----------
  function findAuditRunner() {
    try {
      if (config.coreDir) {
        const p = path.join(String(config.coreDir), 'audit', 'audit-run.mjs');
        if (existsSync(p)) return p;
      }
    } catch {}
    try {
      const LIB = path.dirname(fileURLToPath(import.meta.url));
      for (const rel of ['../../core', '../../../core']) {
        const p = path.resolve(LIB, rel, 'audit', 'audit-run.mjs');
        if (existsSync(p)) return p;
      }
    } catch {}
    return null;
  }
  const auditState = { running: false, id: '', jobId: '', dimension: '', startedAt: '', result: null };
  const guideState = { running: false, id: '', jobId: '', dimension: '', startedAt: '', result: null };
  // ---- v1.2.x：Reviewer 配置（MMCAS 自有 reviewer.json；dsh 0.2.x 的 settings.yaml 只做只读迁移） ----
  let reviewerCfgCache = { at: 0, data: null };
  let guideCfgCache = { at: 0, data: null };
  function reviewerJsonPath() { return path.join(local, 'reviewer.json'); }
  function guideJsonPath() { return path.join(local, 'guide.json'); }
  function auditDshHome() {
    const mmcasHome = process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
    return process.env.DSH_HOME || path.join(mmcasHome, 'dsh-home');
  }
  function mmcasHomeDir() {
    return process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
  }
  function expertPromptOverride(mode, dimension) {
    const file = path.join(mmcasHomeDir(), 'prompts', mode, `${dimension}.md`);
    try {
      if (!existsSync(file)) return '';
      return readFileSync(file, 'utf8').trim().slice(0, 4000);
    } catch {
      return '';
    }
  }
  function providerConfigPath() {
    if (process.env.MMCAS_PROVIDERS) return String(process.env.MMCAS_PROVIDERS);
    const candidates = [
      path.resolve(PANEL_HERE, '..', '..', '..', 'config', 'providers.yaml'),
      path.resolve(PANEL_HERE, '..', '..', '..', '..', 'config', 'providers.yaml'),
      config.coreDir && path.resolve(String(config.coreDir), '..', '..', 'config', 'providers.yaml'),
      path.join(ws, '..', 'config', 'providers.yaml'),
      path.join(process.cwd(), 'config', 'providers.yaml'),
      path.join(mmcasHomeDir(), 'providers.yaml'),
    ].filter(Boolean);
    return candidates.find((file) => existsSync(file)) || candidates[0];
  }
  function findSwitchProviderCli() {
    const candidates = [
      config.coreDir && path.join(String(config.coreDir), 'switch-provider.mjs'),
      path.join(PANEL_HERE, '..', '..', 'core', 'switch-provider.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'switch-provider.mjs'),
      path.join(PANEL_HERE, '..', '..', '..', '..', 'core', 'switch-provider.mjs'),
      path.join(process.cwd(), 'packages', 'core', 'switch-provider.mjs'),
    ].filter(Boolean);
    return candidates.find((file) => existsSync(file)) || '';
  }
  function memoryEmbedPath() {
    return path.join(mmcasHomeDir(), 'memory-embed.json');
  }
  function findMemoryCli(name) {
    const candidates = [
      config.coreDir && path.join(String(config.coreDir), 'memory', name),
      path.join(PANEL_HERE, '..', '..', 'core', 'memory', name),
      path.join(PANEL_HERE, '..', '..', '..', 'core', 'memory', name),
      path.join(PANEL_HERE, '..', '..', '..', '..', 'core', 'memory', name),
      path.join(process.cwd(), 'packages', 'core', 'memory', name),
    ].filter(Boolean);
    return candidates.find((file) => existsSync(file)) || '';
  }
  function readJsonFile(file) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
    } catch { return null; }
  }
  function readReviewerJson() { return readJsonFile(reviewerJsonPath()); }
  function readGuideJson() { return readJsonFile(guideJsonPath()); }
  function writeExpertJson(file, cfg) {
    try {
      mkdirSync(local, { recursive: true });
      writeFileSync(file, JSON.stringify({ version: 1, ...cfg }, null, 2) + '\n');
      return true;
    } catch { return false; }
  }
  function writeReviewerJson(cfg) { return writeExpertJson(reviewerJsonPath(), cfg); }
  function writeGuideJson(cfg) { return writeExpertJson(guideJsonPath(), cfg); }
  // 旧安装兼容：settings.yaml / settings.yaml.imported 里的 reviewer 段只读。
  function reviewerSection(settingsPath) {
    try {
      if (!existsSync(settingsPath)) return null;
      const lines = readFileSync(settingsPath, 'utf8').split('\n');
      let inSec = false;
      const cfg = {};
      for (const raw of lines) {
        const line = raw.replace(/\r$/, '');
        if (!inSec) { if (/^reviewer\s*:/.test(line)) inSec = true; continue; }
        if (/^\S/.test(line) && line.trim() !== '') break;
        const m = line.match(/^\s+([A-Za-z_][\w-]*)\s*:\s*(.+?)\s*$/);
        if (m) cfg[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
      return Object.keys(cfg).length ? cfg : null;
    } catch { return null; }
  }
  function legacyReviewerSection() {
    const mmcasHome = process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
    const dshHome = process.env.DSH_HOME || path.join(mmcasHome, 'dsh-home');
    for (const name of ['settings.yaml', 'settings.yaml.imported']) {
      const cur = reviewerSection(path.join(dshHome, name));
      if (cur) return cur;
    }
    return null;
  }
  // 在 credentials 的 refs 段内安全设置 key（保留其他 refs/records；避免重复 refs: 段）
  function setCredRef(text, envName, value) {
    const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inRefs = false;
    let inserted = false;
    const keyRe = new RegExp('^\\s+' + envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:');
    for (const line of lines) {
      if (!inRefs && /^refs:\s*\{\s*\}\s*$/.test(line)) {
        out.push('refs:', `  ${envName}: ${value}`);
        inserted = true;
        inRefs = true;
        continue;
      }
      if (!inRefs && /^refs:\s*$/.test(line)) {
        out.push(line);
        inRefs = true;
        continue;
      }
      if (inRefs) {
        if (/^\S/.test(line) && line.trim() !== '') {
          if (!inserted) { out.push(`  ${envName}: ${value}`); inserted = true; }
          inRefs = false;
          out.push(line);
          continue;
        }
        if (keyRe.test(line)) {
          out.push(`  ${envName}: ${value}`);
          inserted = true;
          continue;
        }
      }
      out.push(line);
    }
    if (inRefs && !inserted) { out.push(`  ${envName}: ${value}`); inserted = true; }
    if (!inserted) out.push('refs:', `  ${envName}: ${value}`);
    return out.join('\n').replace(/\n*$/, '\n');
  }
  function runExpertCli(mode, dimension, opts) {
    return new Promise((resolve) => {
      const runner = findAuditRunner();
      if (!runner) { resolve({ ok: false, error: '未找到 audit-run.mjs（在 profile patch 的 mmcas-panel.config 配 coreDir，或使用含 packages/core 的布局）' }); return; }
      const cfgFlag = mode === 'guide' ? '--guide-config' : '--reviewer-config';
      const cfgPath = mode === 'guide' ? guideJsonPath() : reviewerJsonPath();
      const args = [runner, '--mode', mode, '--dimension', dimension, '--workspace', ws,
        '--dsh-home', auditDshHome(), cfgFlag, cfgPath];
      if (opts && opts.dryRun) args.push('--dry-run');
      if (opts && opts.confirm) args.push('--confirm');
      if (opts && opts.model) args.push('--model', String(opts.model));
      if (opts && opts.note) args.push('--note', String(opts.note));
      const child = spawn(process.execPath, args, { cwd: ws, windowsHide: true });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      child.on('error', (e) => resolve({ ok: false, error: String((e && e.message) || e) }));
      child.on('close', (code) => {
        const m = out.match(/(?:EXPERT|AUDIT)_RESULT=(\{.*\})/);
        let parsed = null;
        try { parsed = m ? JSON.parse(m[1]) : null; } catch {}
        if (parsed) resolve({ ...parsed, exitCode: code });
        else resolve({ ok: false, error: `${mode} 进程无结果（exit ${code}）：` + out.trim().slice(-300) });
      });
    });
  }
  function runAuditCli(dimension, opts) { return runExpertCli('reviewer', dimension, opts); }
  function runGuideCli(dimension, opts) { return runExpertCli('guide', dimension, opts); }

  // ---------- v1.2：上下文水位（T2.4；60s 缓存，最多 3 个最近会话） ----------
  let wmCache = { at: 0, data: [] };
  function tokenWatermarks() {
    if (Date.now() - wmCache.at < 60000) return wmCache.data;
    const out = [];
    try {
      if (ctx && ctx.tokenMeter && typeof ctx.tokenMeter.measure === 'function' && ctx.sessions && typeof ctx.sessions.list === 'function') {
        const list = ctx.sessions.list() || [];
        for (const s of list.slice(0, 3)) {
          try {
            const m = ctx.tokenMeter.measure(s);
            out.push({ id: s.id, title: s.title || '', total: m.totalTokens || 0, surface: m.surfaceTokens || 0 });
          } catch {}
        }
      }
    } catch {}
    wmCache = { at: Date.now(), data: out };
    return out;
  }

  async function tickPoller(force) {
    const effectiveMode = poller.mode === 'off' ? (force ? (poller.autoClaim ? 'auto' : 'notify') : 'off') : poller.mode;
    if (effectiveMode === 'off') return { skipped: 'poller off' };
    await ensureAssignments().catch(() => null);
    // v1.2 单例锁：被其他实例持锁时不动作（每 tick 顺带重试获取，主实例退出后可自动接管）
    if (!pollerLock.ok) { acquirePollerLock(); if (!pollerLock.ok) return { skipped: 'locked by another instance', lock: pollerLock.note }; }
    const released = releaseStaleClaims();
    const scan = pollerScan();
    poller.lastRun = new Date().toISOString();
    poller.lastFound = scan.ready.map((c) => c.id);
    poller.lastBlocked = scan.blocked.map((c) => c.id);
    const tick = { at: poller.lastRun, ready: poller.lastFound, blocked: poller.lastBlocked,
      claimed: [], dispatched: [], released, note: '', target: '', newSessions: [], rework: [] };
    if (effectiveMode === 'observe') {
      tick.wouldClaim = scan.ready.map((c) => c.id);
      tick.wouldDispatch = scan.ready.map((c) => c.id);
      tick.note = 'observe 模式：只记录候选，不写卡、不注入';
      poller.history = poller.history.concat([tick]).slice(-20);
      savePoller();
      return tick;
    }
    for (const card of scan.ready) {
      // v1.2：派发前二次读卡（只认文件最末状态——防重编号/打回/并发接取后的过期快照派发）
      const fresh = loadCards().find((c) => c.id === card.id);
      if (!fresh || fresh.status !== 'todo') {
        tick.note = card.id + ' 状态已变化（' + (fresh ? fresh.status : '已删除') + '），跳过派发';
        continue;
      }
      const reworkCount = Number(fresh.rework || 0) || 0;
      const isRework = reworkCount > 0 && reworkCount > Number((poller.reworkNotified || {})[fresh.id] || 0);
      if (isRework) {
        // T2.3：打回续做——优先原会话（card→session 映射），不存在则新建会话兜底
        const prev = poller.sessions[fresh.id] || '';
        let targetId = null;
        let viaNew = false;
        if (prev) {
          let exists = false;
          try { exists = ((ctx.sessions && typeof ctx.sessions.list === 'function' ? ctx.sessions.list() : []) || []).some((s) => s && s.id === prev); } catch {}
          if (exists) targetId = prev;
        }
        if (!targetId) { targetId = await createSessionForCard(fresh); viaNew = true; }
        if (!targetId) { tick.note = fresh.id + ' 续做失败：原会话不存在且新建会话失败（下轮重试）'; continue; }
        const assignment = ensureAssignment(fresh.id, targetId);
        poller.sessions[fresh.id] = targetId;
        let claimed = false;
        if (effectiveMode === 'auto') {
          const chk = checkTransition(fresh, 'doing');
          if (!chk.ok) { tick.note = fresh.id + ' 未能接取: ' + chk.reason; continue; }
          try {
            setCardStatus(fresh, 'doing');
            claimed = true;
            poller.claims = poller.claims.concat([{ id: fresh.id, by: 'poller-rework', sessionId: targetId, at: poller.lastRun }]).slice(-50);
            fresh.status = 'doing';
          } catch (e) { tick.note = fresh.id + ' 接取写盘失败: ' + String(e); continue; }
        }
        const text = '任务轮询器：' + fresh.id + '「' + (fresh.title || '') + '」被打回（第 ' + reworkCount + ' 轮），请继续处理——打回原因见卡面批注。完成后按纪律置 done。';
        const delivered = await deliverInject({
          cardId: fresh.id,
          sessionId: targetId,
          text,
          mode: 'queue',
          claim: claimed,
          assignmentId: assignment?.id,
          stream: 'card:' + fresh.id,
          notifyCard: true,
        });
        const ok = delivered.ok;
        if (ok) {
          poller.reworkNotified[fresh.id] = reworkCount;
          tick.dispatched.push(fresh.id);
          if (claimed) tick.claimed.push(fresh.id);
          tick.rework.push(fresh.id);
          if (viaNew) tick.newSessions.push(targetId);
          tick.target = targetId;
        } else {
          if (assignment) assignments.ended(assignment.id, 'failed', 'inject failed');
          if (claimed) { try { setCardStatus(fresh, 'todo'); } catch {} }
          tick.note = fresh.id + ' 续做注入失败，已回滚（下轮重试）';
        }
        continue;
      }
      // 新卡路径（T2.2）：优先复用本卡已有会话（失败重试不产生孤儿会话）→ 认领 → 注入
      let targetId = '';
      let viaNew = false;
      const prev = poller.sessions[fresh.id] || '';
      if (prev) {
        let exists = false;
        try { exists = ((ctx.sessions && typeof ctx.sessions.list === 'function' ? ctx.sessions.list() : []) || []).some((s) => s && s.id === prev); } catch {}
        if (exists) targetId = prev;
      }
      if (!targetId) { targetId = await createSessionForCard(fresh); viaNew = !!targetId; }
      if (!targetId) {
        const excl = sessionsProcessedCard(fresh.id);
        const tgt = pickTargetAgent(excl);
        if (!tgt) { tick.note = '没有可注入的活跃会话（提示已保留，下轮重试）'; break; }
        targetId = tgt.s && tgt.s.id;
      }
      const assignment = ensureAssignment(fresh.id, targetId);
      poller.sessions[fresh.id] = targetId;
      let claimed = false;
      if (effectiveMode === 'auto') {
        const chk = checkTransition(fresh, 'doing');
        if (!chk.ok) { tick.note = fresh.id + ' 未能接取: ' + chk.reason; continue; }   // 不加 notified ⇒ 下轮再试
        try {
          setCardStatus(fresh, 'doing');
          claimed = true;
          poller.claims = poller.claims.concat([{ id: fresh.id, by: 'poller', sessionId: targetId || '', at: poller.lastRun }]).slice(-50);
          fresh.status = 'doing';                                                    // 本地视图同步，避免同 tick 重复处理
        } catch (e) {
          tick.note = fresh.id + ' 接取写盘失败: ' + String(e);
          continue;
        }
      }
      const text = claimed
        ? '任务轮询器：已**自动接取** ' + fresh.id + '「' + (fresh.title || '') + '」（todo→doing，owner=你）。请直接读取任务卡开始工作（不要重复认领）；完成后按纪律置 done。'
        : '任务轮询器：检测到就绪任务 ' + fresh.id + '「' + (fresh.title || '') + '」（priority ' + (fresh.priority || 'P1') + '，owner=你）。请按接取规则执行：读取任务卡，认领（todo→doing），开始工作。';
      const delivered = await deliverInject({
        cardId: fresh.id,
        sessionId: targetId,
        text,
        mode: 'queue',
        claim: claimed,
        assignmentId: assignment?.id,
        stream: 'card:' + fresh.id,
        notifyCard: true,
      });
      const ok = delivered.ok;
      if (ok) {
        notified.add(fresh.id);
        tick.dispatched.push(fresh.id);
        if (claimed) tick.claimed.push(fresh.id);
        if (viaNew) tick.newSessions.push(targetId);
        tick.target = targetId || '';
      } else {
        if (assignment) assignments.ended(assignment.id, 'failed', 'inject failed');
        if (claimed) {                                                               // 回滚，绝不把卡挂在没人干的状态
          try { setCardStatus(fresh, 'todo'); } catch {}
          poller.claims = poller.claims.filter((x) => x.id !== fresh.id);
          tick.note = fresh.id + ' 派发失败，已回滚为 todo';
        } else {
          tick.note = fresh.id + ' 派发失败';
        }
      }
    }
    // v1.2：notices 消息层消费（T3.1/T3.2——normal=queue、urgent/stop=steer）
    try {
      const nres = await consumeNotices();
      if (nres && nres.delivered && nres.delivered.length) tick.notices = nres.delivered;
    } catch (e) {
      tick.note = (tick.note ? tick.note + '；' : '') + 'notices 消费异常: ' + String(e).slice(0, 80);
    }
    // 通知记录清理：卡消失、或状态离开 todo（已接取/完成）⇒ 清除；退回 todo 后可重新通知
    const byId = new Map(loadCards().map((c) => [c.id, c]));
    for (const id of [...notified]) {
      const c = byId.get(id);
      if (!c || c.status !== 'todo') notified.delete(id);
    }
    // v1.2：卡删除时清理 rework 去重与映射（打回场景卡仍在，不清理）
    for (const id of Object.keys(poller.reworkNotified || {})) {
      if (!byId.get(id)) { delete poller.reworkNotified[id]; delete poller.sessions[id]; }
    }
    try { await scanAttention().catch(() => {}); } catch {}
    try { await drainOutbox(); } catch {}
    poller.history = poller.history.concat([tick]).slice(-20);
    savePoller();
    return tick;
  }

  let pollerTimer = null;
  function applyPollerState() {
    if (pollerTimer) clearInterval(pollerTimer);
    pollerTimer = null;
    if (poller.mode !== 'off') {
      setTimeout(() => tickPoller().catch(() => {}), 1500);       // 启动后稍等再跑，避免与面板首帧抢 IO
      pollerTimer = setInterval(() => tickPoller().catch(() => {}), (poller.intervalSec || 120) * 1000);
    }
  }
  applyPollerState();
  function execOnSlave(role_, cmd, timeoutSec) {
    if (!teamView.caps.remoteControl) return { ok: false, error: '远程控制不可用（legacy 下仅 modeler；equal 模式全员可用）' };
    if (!VALID_ROLES.includes(role_)) return { ok: false, error: '目标角色必须为 modeler/coder/writer' };
    const lease = activeRemoteLease(role_);
    if (!lease) return { ok: false, needsLease: true, error: '需要目标端授权：先在总控发起远程控制请求，由对方确认' };
    const devs = devices();
    const d = devs[role_];
    if (!d || !d.ip) return { ok: false, error: `设备 ${role_} 未上线` };
    if (!d.user) return { ok: false, error: `设备 ${role_} 缺少用户名（%LOCALAPPDATA%\\mmcas\\devices.json 的 user 字段）` };
    // devices.json can be populated from shared workspace docs; never let a
    // crafted user/host turn into an ssh option or shell fragment.
    if (!/^[A-Za-z0-9._\\-]+$/.test(String(d.user)) || String(d.user).startsWith('-') || !isIP(String(d.ip))) {
      return { ok: false, error: `设备 ${role_} 的 user/ip 格式非法` };
    }
    const keyCandidates = [
      path.join(local, 'remote-keys', role, `mmcas-${role}`),
      path.join(local, 'master-key', 'mmcas-master'),
    ];
    const key = keyCandidates.find((candidate) => existsSync(candidate));
    if (!key) return { ok: false, error: `缺少 ${role} 的远程控制 SSH 私钥（remote-keys/${role} 或 master-key）` };
    const secs = Math.min(Math.max(timeoutSec || 30, 5), 300);
    const r = spawnSync('ssh', [
      '-i', key, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=10', '-o', 'BatchMode=yes',
      `${d.user}@${d.ip}`, cmd,
    ], { encoding: 'utf8', timeout: secs * 1000, windowsHide: true });
    try {
      appendFileSync(path.join(local, 'remote-audit.log'), JSON.stringify({
        at: new Date().toISOString(), from: role, target: role_, requestId: lease.requestId,
        ok: r.status === 0, code: r.status ?? null,
      }) + '\n');
    } catch {}
    return {
      ok: r.status === 0,
      code: r.status ?? null,
      stdout: (r.stdout || '').slice(0, 20000),
      stderr: (r.stderr || '').slice(0, 4000),
      error: r.error ? String(r.error) : null,
    };
  }

  // ---------- 环境同步（方案 B：lockfile + 三方同意 + P2P wheelhouse） ----------
  const SYNC_DIR = () => path.join(ws, 'sync');
  function syncFiles() {
    const d = SYNC_DIR();
    if (!existsSync(d)) return { requests: [], responses: [], transfer: null, done: [] };
    const requests = readdirSync(d).filter((f) => f.startsWith('request-') && f.endsWith('.json')).map((f) => {
      try { return JSON.parse(readFileSync(path.join(d, f), 'utf8')); } catch { return null; }
    }).filter(Boolean);
    const responses = readdirSync(d).filter((f) => f.startsWith('response-') && f.endsWith('.json')).map((f) => {
      try { return JSON.parse(readFileSync(path.join(d, f), 'utf8')); } catch { return null; }
    }).filter(Boolean);
    let transfer = null;
    for (const f of readdirSync(d).filter((f) => f.startsWith('transfer-') && f.endsWith('.json'))) {
      try { transfer = JSON.parse(readFileSync(path.join(d, f), 'utf8')); } catch {}
    }
    const done = readdirSync(d).filter((f) => f.startsWith('done-') && f.endsWith('.json')).map((f) => f.replace(/^done-|\.json$/g, ''));
    return { requests, responses, transfer, done };
  }
  function ownTsIp() {
    try {
      const r = spawnSync('C:/Program Files/Tailscale/tailscale.exe', ['ip', '-4'], { encoding: 'utf8', windowsHide: true });
      const ip = (r.stdout || '').trim();
      if (/^100\./.test(ip)) return ip;
    } catch {}
    return '';
  }
  function newSyncId() { return 'S-' + Date.now().toString(36); }

  let wheelServer = null; // 发起端 P2P wheelhouse 静态服务
  const wheelTokens = new Set();

  function serveWheelhouse(dir, bind = '127.0.0.1') {
    // 返回 Promise<token>：端口被占/监听失败时 reject（原实现静默"成功"，远端拉取必败且难诊断）
    if (wheelServer) { try { wheelServer.close(); } catch {} wheelServer = null; }
    const token = randomUUID().replace(/-/g, '');
    wheelTokens.add(token);
    const srv = createServer((req, res) => {
      let p;
      try { p = new URL(req.url, 'http://x').pathname; } catch { res.writeHead(400); res.end('bad request'); return; }
      if (p !== '/' + token && !p.startsWith('/' + token + '/')) { res.writeHead(403); res.end('forbidden'); return; }
      let rel;
      try { rel = decodeURIComponent(p.slice(('/' + token).length)) || '/'; } catch { res.writeHead(400); res.end('bad path'); return; }
      const target = path.resolve(dir, '.' + rel);
      const root = path.resolve(dir);
      const relative = path.relative(root, target);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) { res.writeHead(403); res.end(); return; }
      try {
        const buf = readFileSync(target);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length });
        res.end(buf);
      } catch { res.writeHead(404); res.end('not found'); }
    });
    wheelServer = srv;
    return new Promise((resolve, reject) => {
      srv.once('error', (e) => { wheelServer = null; wheelTokens.delete(token); reject(e); });
      srv.listen(3213, bind, () => resolve(token));
    });
  }

  // 清理过期 wheelhouse 目录（保留当前使用的一个 + 24h 内的；几百 MB 不能无限堆积）
  function cleanupWheelhouses(keepDir) {
    const syncDir = path.join(ws, 'sync');
    if (!existsSync(syncDir)) return;
    let entries = [];
    try { entries = readdirSync(syncDir).filter((f) => f.startsWith('wheelhouse-')); } catch { return; }
    const now = Date.now();
    for (const e of entries) {
      const full = path.join(syncDir, e);
      if (keepDir && path.resolve(full) === path.resolve(keepDir)) continue;
      try {
        const st = statSync(full);
        if (st.isDirectory() && now - st.mtimeMs > 24 * 3600 * 1000) rmSync(full, { recursive: true, force: true });
      } catch {}
    }
  }

  async function prepareWheelhouse(syncId) {
    const id = String(syncId || '').trim();
    if (!SAFE_SYNC_ID_RE.test(id)) return { ok: false, error: '非法同步 id' };
    const envDir = path.join(ws, 'environment');
    if (!existsSync(path.join(envDir, 'pyproject.toml'))) return { ok: false, error: '工作区缺少 environment/pyproject.toml（环境基线未初始化）' };
    const dir = path.join(ws, 'sync', 'wheelhouse-' + id);
    cleanupWheelhouses(dir);
    mkdirSync(dir, { recursive: true });
    // 1. uv export → requirements（精确版本+hash）
    const reqFile = path.join(dir, 'requirements.txt');
    const r1 = spawnSync('uv', ['export', '--format', 'requirements-txt', '-o', reqFile], { encoding: 'utf8', cwd: envDir, timeout: 120000, windowsHide: true });
    if (r1.status !== 0) return { ok: false, error: 'uv export 失败: ' + (r1.stderr || '').slice(0, 300) };
    // 2. uvx pip download → wheelhouse（发起端一次性从镜像源拉取，清华镜像加速；已有 wheel 则复用）
    const existingWheels = readdirSync(dir).filter((f) => f.endsWith('.whl')).length;
    if (existingWheels === 0) {
      const r2 = spawnSync('uvx', ['pip', 'download', '-r', reqFile, '-d', dir], { encoding: 'utf8', cwd: envDir, timeout: 1800000, windowsHide: true, env: { ...process.env, PIP_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple' } });
      if (r2.status !== 0) return { ok: false, error: 'pip download 失败: ' + (r2.stderr || '').slice(0, 300) };
    }
    // 3. 起 P2P 服务（监听失败 / 无 Tailscale IP 时明确报错，杜绝"假成功"）
    const ip = ownTsIp();
    if (!ip) return { ok: false, error: '无法获取本机 Tailscale IP（tailscale 未登录/未上线）——先确认 tailscale status 在线' };
    let token;
    try { token = await serveWheelhouse(dir, ip); } catch (e) { return { ok: false, error: 'P2P 服务启动失败（3213 端口被占用？）: ' + String(e) }; }
    return { ok: true, token, ip, dir };
  }

  function pullEnvironment(transfer) {
    // 接收端：uv sync --find-links P2P --offline（uv 精确 diff，只装差异）
    const envDir = path.join(ws, 'environment');
    const ip = String((transfer && transfer.ip) || '').trim();
    const token = String((transfer && transfer.token) || '').trim();
    if (!isIP(ip)) return { ok: false, out: '', err: '拒绝：transfer.ip 不是合法 IP' };
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(token)) return { ok: false, out: '', err: '拒绝：transfer.token 非法' };
    const url = 'http://' + ip + ':3213/' + token + '/';
    const r = spawnSync('uv', ['sync', '--find-links', url, '--offline'], { encoding: 'utf8', cwd: envDir, timeout: 1800000, windowsHide: true });
    return { ok: r.status === 0, out: (r.stdout || '').slice(-2000), err: (r.stderr || '').slice(0, 800) };
  }
  function json(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
  }
  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      let total = 0;
      req.on('data', (c) => {
        // v1.2.x：按字节收集（Buffer），解码在 end 统一做——消除逐 chunk 字符串拼接在
        // 多字节字符跨 chunk 边界时产出 U+FFFD 的可能
        const buf = Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8');
        chunks.push(buf);
        total += buf.length;
        if (total > 262144) { try { req.destroy(); } catch {} }
      });
      req.on('end', () => {
        const data = Buffer.concat(chunks).toString('utf8');
        if (data.includes('\uFFFD')) { resolve({ __badEncoding: true, rawLen: data.length, rawHead: data.slice(0, 80) }); return; }
        try { resolve(JSON.parse(data || '{}')); }
        catch { resolve({ __parseFail: true, rawLen: data.length, rawHead: data.slice(0, 120) }); }
      });
    });
  }

  const panelToken = String(config.panelToken || process.env.MMCAS_PANEL_TOKEN || '').trim();
  function panelTokenOk(req) {
    if (!panelToken) return true;
    const header = String(req.headers.authorization || '');
    const got = header.startsWith('Bearer ') ? header.slice(7) : String(req.headers['x-mmcas-panel-token'] || '');
    const a = Buffer.from(got, 'utf8');
    const b = Buffer.from(panelToken, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  }
  function loopbackHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  }
  function safeExpertEndpoint(raw, fallback = 'http://127.0.0.1:3220/v1/responses', options = {}) {
    const endpoint = String(raw === undefined || raw === null ? '' : raw).trim() || fallback;
    let url;
    try { url = new URL(endpoint); } catch { return { ok: false, endpoint, error: 'endpoint 不是合法 URL' }; }
    if (url.protocol === 'https:' && options.allowRemote === true) return { ok: true, endpoint };
    if (url.protocol === 'http:' && loopbackHost(url.hostname)) return { ok: true, endpoint };
    return { ok: false, endpoint, error: 'endpoint 只允许本机 http://127.0.0.1/localhost；远程地址需显式 MMCAS_ALLOW_REMOTE_EXPERT_ENDPOINTS=1' };
  }
  function safeExpertKeyEnv(raw, allowed) {
    const value = String(raw === undefined || raw === null ? '' : raw).trim();
    if (!value) return { ok: true, env: '' };
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(value) || !allowed.includes(value)) {
      return { ok: false, env: value, error: `apiKeyEnv 只允许 ${allowed.join(' / ')}` };
    }
    return { ok: true, env: value };
  }
  const EXPERT_KEY_ENVS = ['REVIEWER_API_KEY', 'GUIDE_API_KEY'];
  const EMBED_KEY_RE = /(?:^|_)EMBED_KEY$/i;
  function originAllowed(req, sameOrigin) {
    // Browsers always attach Origin to cross-origin POST/PUT/DELETE. Node
    // fetch/CLI clients normally send none, so "no Origin" remains allowed for
    // local tools; every browser origin must be same-origin to this panel.
    const raw = req.headers.origin;
    const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (fetchSite === 'cross-site' || fetchSite === 'same-site') return false;
    if (raw === undefined) return true;
    if (String(raw).trim() === 'null') return false;
    let url;
    try { url = new URL(String(raw)); } catch { return false; }
    if (url.protocol === 'dsh-app:') return true;
    if (!sameOrigin) return false; // standalone/test server has no browser UI
    const host = String(req.headers.host || '').toLowerCase();
    if (!host) return false;
    if (url.host.toLowerCase() === host) return true;
    // localhost and 127.0.0.1 are the same loopback origin for DSH.
    const originPort = url.port || (url.protocol === 'http:' ? '80' : '443');
    const hostPort = host.split(':')[1] || (url.protocol === 'http:' ? '80' : '443');
    return loopbackHost(url.hostname) && loopbackHost(host.split(':')[0]) && originPort === hostPort;
  }
  function rejectRequest(res, status, message) {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(message);
  }

  const handleManagementRequest = async (req, res, options = {}) => {
    const sameOrigin = options.sameOrigin === true;
    if (!originAllowed(req, sameOrigin)) {
      rejectRequest(res, 403, 'origin not allowed');
      return;
    }
    if (!panelTokenOk(req)) {
      rejectRequest(res, 401, 'panel token required');
      return;
    }
    if (!sameOrigin) {
      // Standalone/test data plane: never emit CORS headers. The old wildcard
      // allowed any web page to drive /api/terminal and /api/exec.
      res.setHeader('X-Content-Type-Options', 'nosniff');
    } else {
      const connection = typeof ctx.get === 'function' ? ctx.get('connection') : null;
      if (connection && typeof connection.requestRejection === 'function') {
        const rejection = connection.requestRejection(req);
        if (rejection !== undefined) { res.writeHead(rejection); res.end(); return; }
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const url = new URL(req.url, 'http://x');
    // Same-origin mount under /mmcas (web and dsh-app:// desktop). Tests and
    // standalone legacy deployments call /api/* directly.
    if (url.pathname === '/mmcas') url.pathname = '/';
    else if (url.pathname.startsWith('/mmcas/')) url.pathname = url.pathname.slice('/mmcas'.length);
    const p = url.pathname;
    try { await refreshTeamView(); } catch {}
    if (teamView.valid === false && !['GET', 'OPTIONS'].includes(req.method) && p !== '/api/team') {
      return json(res, 409, { ok: false, error: 'team.json 非法：' + (teamView.error || 'unknown') });
    }

    if (p === '/api/state' && req.method === 'GET') return json(res, 200, await collectState());
    if (p === '/api/team' && req.method === 'GET') {
      return json(res, 200, { ok: true, team: teamView.team, file: TEAM_FILE, exists: teamView.exists, error: teamView.error || null, valid: teamView.valid !== false });
    }
    if (p === '/api/team' && req.method === 'POST') {
      const core = await ensureTeamCore().catch(() => null);
      if (!core || typeof core.normalizeTeam !== 'function') return json(res, 500, { ok: false, error: 'team 模块不可用' });
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const current = teamView.team || {};
      if (b.experts && typeof b.experts === 'object' && teamView.exists === true && !teamView.caps.manageExperts) {
        const curEx = current.experts || {};
        const nextEx = b.experts;
        const curHa = curEx.ha || {};
        const nextHa = nextEx.ha || {};
        const pick = (value, fallback) => value === undefined ? fallback : value;
        const changed = String(curEx.mode || '') !== String(pick(nextEx.mode, curEx.mode || ''))
          || String(curEx.host || '') !== String(pick(nextEx.host, curEx.host || ''))
          || !!(curEx.guide && curEx.guide.enabled) !== !!(nextEx.guide ? pick(nextEx.guide.enabled, curEx.guide && curEx.guide.enabled) : (curEx.guide && curEx.guide.enabled))
          || !!(curEx.reviewer && curEx.reviewer.enabled) !== !!(nextEx.reviewer ? pick(nextEx.reviewer.enabled, curEx.reviewer && curEx.reviewer.enabled) : (curEx.reviewer && curEx.reviewer.enabled))
          || Number((curEx.guide && curEx.guide.dailyBudgetCny) || 0) !== Number((nextEx.guide ? pick(nextEx.guide.dailyBudgetCny, curEx.guide && curEx.guide.dailyBudgetCny) : (curEx.guide && curEx.guide.dailyBudgetCny)) || 0)
          || Number((curEx.reviewer && curEx.reviewer.dailyBudgetCny) || 0) !== Number((nextEx.reviewer ? pick(nextEx.reviewer.dailyBudgetCny, curEx.reviewer && curEx.reviewer.dailyBudgetCny) : (curEx.reviewer && curEx.reviewer.dailyBudgetCny)) || 0)
          || !!curHa.enabled !== !!pick(nextHa.enabled, curHa.enabled);
        if (changed) return json(res, 403, { ok: false, error: '只有 captain/deputy 可修改专家宿主/模式/预算/HA' });
      }
      if (b.transport && typeof b.transport === 'object' && !String(b.transport.profile || '').trim()) {
        return json(res, 400, {
          ok: false,
          error: '请选择传输方案',
          errors: [{ code: 'transport_profile_missing', field: 'transport.profile', message: '未选择传输方案', fix: '在团队设置中选择 github-only / tailscale-hybrid / relay-hybrid / relay-only' }],
        });
      }
      if (b.transport && typeof b.transport === 'object' && b.transport.profile && !core.TRANSPORT_PROFILE_IDS.includes(String(b.transport.profile))) {
        return json(res, 400, { ok: false, error: `非法 transport profile: ${b.transport.profile}` });
      }
      const nextTransport = (() => {
        if (!b.transport || typeof b.transport !== 'object') return current.transport;
        const incoming = { ...b.transport };
        const changed = incoming.profile && current.transport && incoming.profile !== current.transport.profile;
        const base = changed ? {} : (current.transport || {});
        if (changed) {
          delete incoming.factSource;
          delete incoming.fastPath;
          delete incoming.backupExportRequired;
        }
        return {
          ...base,
          ...incoming,
          relay: {
            ...((base.relay && typeof base.relay === 'object') ? base.relay : {}),
            ...((incoming.relay && typeof incoming.relay === 'object') ? incoming.relay : {}),
          },
        };
      })();
      const next = {
        ...current,
        ...b,
        tailscale: { ...(current.tailscale || {}), ...(b.tailscale && typeof b.tailscale === 'object' ? b.tailscale : {}) },
        permissions: { ...(current.permissions || {}), ...(b.permissions && typeof b.permissions === 'object' ? b.permissions : {}) },
        experts: { ...(current.experts || {}), ...(b.experts && typeof b.experts === 'object' ? b.experts : {}) },
        transport: nextTransport,
      };
      if (typeof b.mode === 'string' && !b.permissions) next.permissions = { ...(current.permissions || {}), mode: b.mode };
      const team = core.normalizeTeam(next);
      const strictTransport = b.transport && typeof b.transport === 'object';
      const transportCheck = core.validateTransport(team, { strict: strictTransport });
      if (!transportCheck.ok) {
        return json(res, 400, {
          ok: false,
          error: '传输方案依赖不完整',
          errors: (transportCheck.issues || []).filter((item) => item.severity === 'error'),
        });
      }
      const check = core.validateTeam(team);
      if (!check.ok) return json(res, 400, { ok: false, error: check.errors.join('; ') });
      const oldCaptain = teamView.exists ? String((teamView.team || {}).captain || '') : '';
      if (teamView.valid !== false && oldCaptain && team.captain !== oldCaptain && role !== oldCaptain && b.confirmCaptain !== true) {
        return json(res, 403, { ok: false, error: `队长变更需当前队长 ${oldCaptain} 确认（或带 confirmCaptain=true）` });
      }
      try {
        writeFileSync(TEAM_FILE, JSON.stringify(team, null, 2) + '\n');
      } catch (error) {
        return json(res, 500, { ok: false, error: String(error.message || error) });
      }
      await refreshTeamView().catch(() => {});
      return json(res, 200, { ok: true, team: teamView.team, valid: teamView.valid !== false });
    }

    // ---- v1.8.1：设置中心数据面（Models / Memory） ----
    if (p === '/api/providers' && req.method === 'GET') {
      const cli = findSwitchProviderCli();
      const configPath = providerConfigPath();
      if (!cli) return json(res, 500, { ok: false, error: '未找到 switch-provider.mjs' });
      if (!existsSync(configPath)) return json(res, 404, { ok: false, error: `未找到 providers.yaml: ${configPath}` });
      const r = spawnSync(process.execPath, [cli, 'list', '--config', configPath, '--json'], { encoding: 'utf8', timeout: 20000, windowsHide: true });
      let data = null;
      try { data = JSON.parse(String(r.stdout || '').trim()); } catch {}
      if (!data) return json(res, 500, { ok: false, error: String(r.stderr || r.stdout || 'provider 列表解析失败').trim().slice(0, 300) });
      return json(res, 200, { ok: true, configPath, providers: data.providers || [] });
    }
    if (p === '/api/providers/switch' && req.method === 'POST') {
      const cli = findSwitchProviderCli();
      const configPath = providerConfigPath();
      if (!cli) return json(res, 500, { ok: false, error: '未找到 switch-provider.mjs' });
      if (!existsSync(configPath)) return json(res, 404, { ok: false, error: `未找到 providers.yaml: ${configPath}` });
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const id = String(b.id || '').trim();
      if (!id) return json(res, 400, { ok: false, error: 'id 必填' });
      const dshHome = auditDshHome();
      const profiles = ['web'];
      if (existsSync(path.join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'))) profiles.push('desktop');
      const args = [cli, 'switch', id, '--config', configPath, '--dsh-home', dshHome, '--profiles', profiles.join(',')];
      if (b.model !== undefined && String(b.model).trim()) args.push('--model', String(b.model).trim());
      if (b.dryRun === true) args.push('--dry-run');
      const r = spawnSync(process.execPath, args, { cwd: ws, encoding: 'utf8', timeout: 60000, windowsHide: true });
      const out = String(r.stdout || '').trim();
      if (r.status !== 0) return json(res, 400, { ok: false, error: String(r.stderr || out || '切换失败').trim().slice(0, 400) });
      return json(res, 200, { ok: true, dryRun: b.dryRun === true, out: out.slice(0, 2000), profiles });
    }
    if (p === '/api/memory/config' && req.method === 'GET') {
      const file = memoryEmbedPath();
      let cfg = null;
      try { cfg = JSON.parse(readFileSync(file, 'utf8')); } catch {}
      const safe = cfg && typeof cfg === 'object' ? {
        provider: cfg.provider === 'openai' ? 'openai' : 'hash',
        endpoint: String(cfg.endpoint || ''),
        model: String(cfg.model || ''),
        apiKeyEnv: String(cfg.apiKeyEnv || ''),
        dim: Number(cfg.dim) || 0,
        batchSize: Number(cfg.batchSize) || 0,
        timeoutMs: Number(cfg.timeoutMs) || 0,
        maxChars: Number(cfg.maxChars) || 0,
      } : { provider: 'hash', endpoint: '', model: '', apiKeyEnv: '', dim: 0, batchSize: 0, timeoutMs: 0, maxChars: 0 };
      return json(res, 200, { ok: true, exists: !!cfg, file, config: safe });
    }
    if (p === '/api/memory/config' && req.method === 'PUT') {
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const provider = b.provider === 'openai' ? 'openai' : 'hash';
      if (provider === 'openai' && !String(b.endpoint || '').trim()) return json(res, 400, { ok: false, error: 'openai 需要 endpoint' });
      if (provider === 'openai' && !String(b.model || '').trim()) return json(res, 400, { ok: false, error: 'openai 需要 model' });
      const endpoint = String(b.endpoint || '').trim();
      if (provider === 'openai') {
        const checked = safeExpertEndpoint(endpoint, 'https://api.openai.com/v1/embeddings', { allowRemote: true });
        if (!checked.ok) return json(res, 400, { ok: false, error: checked.error });
      }
      const apiKeyEnv = String(b.apiKeyEnv || '').trim();
      if (apiKeyEnv && !EMBED_KEY_RE.test(apiKeyEnv)) {
        return json(res, 400, { ok: false, error: 'apiKeyEnv 只允许 *EMBED_KEY（不能指向 provider/expert key）' });
      }
      const cfg = {
        version: 1,
        provider,
        endpoint,
        model: String(b.model || '').trim(),
        apiKeyEnv,
        dim: Math.max(0, Number(b.dim) || 0),
        batchSize: Math.max(0, Number(b.batchSize) || 0),
        timeoutMs: Math.max(0, Number(b.timeoutMs) || 0),
        maxChars: Math.max(0, Number(b.maxChars) || 0),
      };
      try {
        mkdirSync(path.dirname(memoryEmbedPath()), { recursive: true });
        writeFileSync(memoryEmbedPath(), JSON.stringify(cfg, null, 2) + '\n');
      } catch (error) {
        return json(res, 500, { ok: false, error: String(error.message || error) });
      }
      return json(res, 200, { ok: true, file: memoryEmbedPath(), config: { ...cfg, apiKeyEnv: cfg.apiKeyEnv } });
    }
    if (p === '/api/memory/stats' && req.method === 'GET') {
      const cli = findMemoryCli('memory-index.mjs');
      if (!cli) return json(res, 500, { ok: false, error: '未找到 memory-index.mjs' });
      const stale = String(url.searchParams.get('staleDays') || '30');
      const r = spawnSync(process.execPath, [cli, '--workspace', ws, '--stats', '--stale-days', stale, '--json'], { encoding: 'utf8', timeout: 60000, windowsHide: true });
      const raw = String(r.stdout || '').trim();
      const resultLine = raw.split(/\r?\n/).reverse().find((line) => line.startsWith('INDEX_RESULT='));
      let data = null;
      try { data = JSON.parse(resultLine ? resultLine.slice('INDEX_RESULT='.length) : raw); } catch {}
      if (!data) return json(res, 500, { ok: false, error: String(r.stderr || raw || '统计失败').trim().slice(0, 300) });
      return json(res, 200, { ok: true, ...data });
    }
    if (p === '/api/memory/archive' && req.method === 'POST') {
      const cli = findMemoryCli('memory-archive.mjs');
      if (!cli) return json(res, 500, { ok: false, error: '未找到 memory-archive.mjs' });
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const before = String(b.before || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(before)) return json(res, 400, { ok: false, error: 'before 必须是 YYYY-MM-DD' });
      const args = [cli, '--workspace', ws, '--before', before, '--json'];
      if (b.apply === true) args.push('--apply');
      const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 120000, windowsHide: true });
      let data = null;
      try { data = JSON.parse(String(r.stdout || '').trim()); } catch {}
      if (!data) return json(res, 500, { ok: false, error: String(r.stderr || r.stdout || '归档失败').trim().slice(0, 300) });
      return json(res, 200, { ok: true, ...data });
    }

    if (p === '/api/terminal/status' && req.method === 'GET') {
      return json(res, 200, terminalSnapshot(Number(url.searchParams.get('since') || 0)));
    }
    if (p === '/api/terminal/open' && req.method === 'POST') {
      if (!teamView.caps.terminal) return json(res, 403, { ok: false, error: '终端不可用（legacy 下仅 modeler；equal 模式全员可用）' });
      return json(res, 200, terminalOpen());
    }
    if (p === '/api/terminal/input' && req.method === 'POST') {
      if (!teamView.caps.terminal) return json(res, 403, { ok: false, error: '终端不可用（legacy 下仅 modeler；equal 模式全员可用）' });
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      return json(res, 200, terminalInput(b.data));
    }
    if (p === '/api/terminal/poll' && req.method === 'GET') {
      return json(res, 200, terminalSnapshot(Number(url.searchParams.get('since') || 0)));
    }
    if (p === '/api/terminal/close' && req.method === 'POST') {
      if (!teamView.caps.terminal) return json(res, 403, { ok: false, error: '终端不可用（legacy 下仅 modeler；equal 模式全员可用）' });
      return json(res, 200, terminalClose());
    }

    if (p === '/api/a2a/status' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...a2aSnapshot() });
    }
    if (p === '/api/a2a/refresh' && req.method === 'POST') {
      await refreshA2APeers();
      return json(res, 200, { ok: true, ...a2aSnapshot() });
    }
    if (p === '/api/a2a/tokens' && req.method === 'GET') {
      if (!teamView.caps.manageTokens && teamView.team.experts?.host !== role) return json(res, 403, { ok: false, error: 'A2A token 管理不可用（legacy 下仅 modeler；equal 下 captain）' });
      const tokens = a2aTokens();
      return json(res, 200, { ok: true, roles: Object.keys(tokens), masked: maskedA2ATokens(tokens), path: path.join(local, 'a2a-tokens.json') });
    }
    if (p === '/api/a2a/tokens/rotate' && req.method === 'POST') {
      if (!teamView.caps.manageTokens && teamView.team.experts?.host !== role) return json(res, 403, { ok: false, error: 'A2A token 轮换不可用（legacy 下仅 modeler；equal 下 captain）' });
      const b = await readBody(req);
      const tokenRole = String(b.role || '');
      if (!A2A_ROLES.includes(tokenRole)) return json(res, 400, { ok: false, error: '非法 role: ' + tokenRole });
      if (tokenRole === role) {
        const next = randomBytes(32).toString('base64url');
        writeLocalA2AToken(next);
        a2aSuppressPublish = false;
        try { unlinkSync(a2aRevokedFile); } catch {}
        const published = await publishLocalTokenHash(next);
        await restartA2A();
        return json(res, 200, {
          ok: true, action: 'rotate', mode: 'device', role, path: localTokenFile(),
          published, restartRequired: true,
          note: '已轮换本设备 token 并发布哈希；其他端随 members.json 同步后生效',
        });
      }
      const tokens = a2aTokens();
      tokens[tokenRole] = randomBytes(24).toString('base64url');
      writeA2ATokens(tokens);
      await restartA2A();
      return json(res, 200, {
        ok: true, action: 'rotate', role: tokenRole, path: path.join(local, 'a2a-tokens.json'),
        roles: Object.keys(tokens), restartRequired: true,
        note: '已重启本端 A2A；其他端需同步新的 a2a-tokens.json 后才能互发',
      });
    }
    if (p === '/api/a2a/tokens/revoke' && req.method === 'POST') {
      if (!teamView.caps.manageTokens && teamView.team.experts?.host !== role) return json(res, 403, { ok: false, error: 'A2A token 吊销不可用（legacy 下仅 modeler；equal 下 captain）' });
      const b = await readBody(req);
      const tokenRole = String(b.role || '');
      if (!A2A_ROLES.includes(tokenRole)) return json(res, 400, { ok: false, error: '非法 role: ' + tokenRole });
      if (tokenRole === role) {
        const next = randomBytes(32).toString('base64url');
        writeLocalA2AToken(next);
        await ensureMembersCore().catch(() => null);
        a2aSuppressPublish = true;
        try { writeFileSync(a2aRevokedFile, JSON.stringify({ role, revokedAt: new Date().toISOString() }) + '\n'); } catch {}
        const cleared = clearLocalTokenHash();
        await restartA2A();
        return json(res, 200, {
          ok: true, action: 'revoke', mode: 'device', role, path: localTokenFile(),
          cleared, restartRequired: true,
          note: '已吊销本设备对外 token（members.json 哈希已清除）；其他端随 members.json 同步后拒绝本机消息',
        });
      }
      const tokens = a2aTokens();
      delete tokens[tokenRole];
      writeA2ATokens(tokens);
      await restartA2A();
      return json(res, 200, {
        ok: true, action: 'revoke', role: tokenRole, path: path.join(local, 'a2a-tokens.json'),
        roles: Object.keys(tokens), restartRequired: true,
        note: '已吊销并重启本端 A2A；其他端需同步新的 a2a-tokens.json',
      });
    }
    if (p === '/api/a2a/send' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.__badEncoding) return json(res, 400, { ok: false, error: '请求内容编码损坏（非 UTF-8），已拒绝' });
      if (b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const to = String(b.to || '').trim();
      if (!A2A_ROLES.includes(to) && to !== 'all') {
        return json(res, 400, { ok: false, error: `非法收件方: ${to}（${A2A_ROLES.join('|')}|all）` });
      }
      if (!teamView.caps.sendAnyPeer && to !== 'modeler') {
        return json(res, 403, { ok: false, error: 'legacy 下仅 modeler 可向任意端发送消息' });
      }
      const kind = String(b.kind || 'info');
      if (!['ping', 'query', 'reply', 'task-handoff', 'stop', 'error', 'ruling', 'info'].includes(kind)) {
        return json(res, 400, { ok: false, error: '非法 kind: ' + kind });
      }
      const body = String(b.body || '').trim();
      if (!body) return json(res, 400, { ok: false, error: 'body 必填' });
      const urgency = b.urgency === 'urgent' || kind === 'stop' ? 'urgent' : 'normal';
      const result = await sendA2AMessage({
        to,
        kind,
        urgency,
        scope: String(b.scope || '').trim(),
        body,
        ttl: Number(b.ttl || 3600),
      });
      return json(res, 200, result);
    }

    if (p === '/api/memory/search' && req.method === 'GET') {
      const out = await handleMemorySearch(ws, url.searchParams);
      return json(res, out.status, out.body);
    }

    // ---- 看板刷新（含 git 同步；coder/writer 的卡变更由此进入本端） ----
    if (p === '/api/refresh' && req.method === 'GET') {
      const force = url.searchParams.get('force') === '1';
      // 定时器正常时这里直接复用；超过 2 个周期仍是陈的（定时器被关/进程刚起）则兜底补一次
      const stale = Date.now() - (syncState.lastRunMs || 0) > syncCfg.intervalSec * 2000;
      if (syncCfg.auto && force) {
        // 手动刷新：等同步落地再回卡，点一下就能看到 coder/writer 的最新卡
        try { await gitSync('manual'); } catch {}
      } else if (syncCfg.auto && stale) {
        // 自动轮询：同步放后台跑（fetch 一次约 4~5 秒），先回当前卡，不把看板卡住
        gitSync('poll').catch(() => {});
      }
      return json(res, 200, {
        ok: true, cards: await cardsWithStage(), git: gitInfo(),
        sync: { ...syncState, running: !!syncInFlight },
        syncIntervalSec: syncCfg.intervalSec, ts: new Date().toISOString(),
      });
    }
    if (p === '/api/sync' && req.method === 'POST') {
      try { await gitSync('manual'); } catch {}
      return json(res, 200, {
        ok: syncState.ok === true, sync: { ...syncState, running: false },
        cards: await cardsWithStage(), git: gitInfo(), ts: new Date().toISOString(),
      });
    }

    // ---- v1.2：消息层（notices） ----
    if (p === '/api/notices' && req.method === 'GET') {
      const dir = NOTICES_DIR();
      const items = [];
      try {
        if (existsSync(dir)) {
          for (const f of readdirSync(dir).filter((x) => /^N-[\w-]+\.md$/.test(x)).sort().reverse().slice(0, 50)) {
            const rec = parseNoticeFile(path.join(dir, f));
            if (rec) items.push({ id: rec.id, from: rec.from, to: rec.to, kind: rec.kind, urgency: rec.urgency, scope: rec.scope, status: rec.status, at: rec.at, body: (rec.body || '').slice(0, 400) });
          }
        }
      } catch {}
      return json(res, 200, { items });
    }
    if (p === '/api/notices' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.__badEncoding) return json(res, 400, { ok: false, error: '请求内容编码损坏（非 UTF-8），已拒绝' });
      const to = String(b.to || '').trim();
      if (!['modeler', 'coder', 'writer', 'guide', 'reviewer', 'all'].includes(to)) return json(res, 400, { ok: false, error: `非法收件方: ${to}（modeler|coder|writer|guide|reviewer|all）` });
      // 权限：legacy 下 modeler 可对任意端；equal 下全员可对任意端
      if (!teamView.caps.sendAnyPeer && to !== 'modeler') return json(res, 403, { ok: false, error: 'legacy 下仅 modeler 可向任意端发送消息' });
      try {
        const rec = createNotice(b);
        return json(res, 200, { ok: true, id: rec.id });
      } catch (err) {
        return json(res, 400, { ok: false, error: err.message });
      }
    }
    if (p === '/api/notices/ack' && req.method === 'POST') {
      const b = await readBody(req);
      const id = String(b.id || '');
      if (!/^N-[\w-]+$/.test(id)) return json(res, 400, { ok: false, error: '非法消息 id' });
      const fp = path.join(NOTICES_DIR(), id + '.md');
      if (!existsSync(fp)) return json(res, 404, { ok: false, error: `消息不存在: ${id}` });
      const rec = parseNoticeFile(fp);
      if (rec && rec.to !== role && rec.to !== 'all' && !teamView.caps.changeAnyCard) return json(res, 403, { ok: false, error: '仅收件方或 captain 可回执' });
      let t = readFileSync(fp, 'utf8');
      t = t.replace(/^status: .*$/m, 'status: acked');
      if (!/^ackedAt: /m.test(t)) t = t.replace(/^(status: .*)$/m, (line0) => line0 + '\nackedAt: ' + new Date().toISOString() + '\nackedBy: ' + role);
      writeFileSync(fp, t);
      return json(res, 200, { ok: true });
    }

    // ---- v1.2：独立审计（W4） ----
    if (p === '/api/audit' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.__badEncoding) return json(res, 400, { ok: false, error: '请求内容编码损坏（非 UTF-8）', rawLen: b.rawLen, rawHead: b.rawHead });
      if (b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败', rawLen: b.rawLen, rawHead: b.rawHead });
      const dim = ['model', 'code'].includes(String(b.dimension)) ? String(b.dimension) : '';
      if (!dim) return json(res, 400, { ok: false, error: '非法审核维度（model|code；paper 维度仅保留 CLI 兼容）' });
      if (auditState.running) return json(res, 409, { ok: false, error: '已有审核在运行（本端串行执行）' });
      const dry = await runAuditCli(dim, { dryRun: true, model: b.model, note: b.note });
      if (!dry.ok) return json(res, 400, { ok: false, error: dry.error || '材料预检失败' });
      if (dry.estFee > (dry.limit || 30) && !b.confirm) {
        return json(res, 200, { ok: false, needsConfirm: true, est: { estFee: dry.estFee, estTokens: dry.estTokens, chars: dry.chars, files: dry.files } });
      }
      auditState.running = true;
      auditState.id = 'AUD-' + Date.now().toString(36);
      auditState.dimension = dim;
      auditState.startedAt = new Date().toISOString();
      auditState.result = null;
      const job = expertStore.start({ mode: 'reviewer', dimension: dim, requester: role, model: b.model || '' });
      auditState.jobId = job.id;
      const aid = auditState.id;
      runAuditCli(dim, { confirm: !!b.confirm, model: b.model, note: b.note }).then((r) => {
        auditState.running = false;
        expertStore.finish(job.id, r);
        auditState.result = { ...r, jobId: job.id };
        if (r && r.ok && r.reportPath) {
          // 通知（T3.1 联动）：审计报告就绪 → notices 一条给 modeler
          try {
            const dir = NOTICES_DIR();
            mkdirSync(dir, { recursive: true });
            const now = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const nid = 'N-' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds()) + '-' + Math.random().toString(36).slice(2, 4);
            const rec = { id: nid, from: role, to: teamView.team.captain, kind: 'info', urgency: 'normal', scope: '', status: 'pending', at: now.toISOString() };
            const text = '---\n' + Object.entries(rec).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n## 正文\nReviewer 审核（' + dim + '）完成：报告 ' + sharedPath(r.reportPath) + '（耗时 ' + r.elapsedS + 's，估算 ¥' + r.estFee + '）\n';
            writeFileSync(path.join(dir, nid + '.md'), text);
            auditState.result = { ...r, jobId: job.id, notice: nid };
          } catch {}
        }
      });
      return json(res, 200, { ok: true, started: true, id: aid, dimension: dim });
    }
    if (p === '/api/audit/status' && req.method === 'GET') {
      return json(res, 200, { ...auditState, history: expertStore.list('reviewer', 10) });
    }

    // ---- v1.6：Guide（指导者）----
    if (p === '/api/guide' && req.method === 'POST') {
      if (!teamView.caps.requestGuide) return json(res, 403, { ok: false, error: '发起 Guide 不可用（legacy 下仅 modeler；equal 模式全员可用）' });
      const b = await readBody(req);
      if (b.__badEncoding) return json(res, 400, { ok: false, error: '请求内容编码损坏（非 UTF-8）', rawLen: b.rawLen, rawHead: b.rawHead });
      if (b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败', rawLen: b.rawLen, rawHead: b.rawHead });
      const dim = ['direction', 'model', 'code'].includes(String(b.dimension)) ? String(b.dimension) : '';
      if (!dim) return json(res, 400, { ok: false, error: '非法指导维度（direction|model|code）' });
      if (guideState.running) return json(res, 409, { ok: false, error: '已有指导在运行（本端串行执行）' });
      const dry = await runGuideCli(dim, { dryRun: true, model: b.model, note: b.note });
      if (!dry.ok) return json(res, 400, { ok: false, error: dry.error || '材料预检失败' });
      if (dry.estFee > (dry.limit || 50) && !b.confirm) {
        return json(res, 200, { ok: false, needsConfirm: true, est: { estFee: dry.estFee, estTokens: dry.estTokens, chars: dry.chars, files: dry.files } });
      }
      guideState.running = true;
      guideState.id = 'GUID-' + Date.now().toString(36);
      guideState.dimension = dim;
      guideState.startedAt = new Date().toISOString();
      guideState.result = null;
      const job = expertStore.start({ mode: 'guide', dimension: dim, requester: role, model: b.model || '' });
      guideState.jobId = job.id;
      const gid = guideState.id;
      runGuideCli(dim, { confirm: !!b.confirm, model: b.model, note: b.note }).then((r) => {
        guideState.running = false;
        expertStore.finish(job.id, r);
        guideState.result = { ...r, jobId: job.id };
        if (r && r.ok && r.reportPath) {
          try {
            const rec = createNotice({
              to: teamView.team.captain,
              kind: 'info',
              urgency: 'normal',
              scope: '',
              body: 'Guide 指导（' + dim + '）完成：报告 ' + sharedPath(r.reportPath) + '（耗时 ' + r.elapsedS + 's，估算 ¥' + r.estFee + '）',
            });
            guideState.result = { ...r, jobId: job.id, notice: rec.id };
          } catch {}
        }
      });
      return json(res, 200, { ok: true, started: true, id: gid, dimension: dim });
    }
    if (p === '/api/guide/status' && req.method === 'GET') {
      return json(res, 200, { ...guideState, history: expertStore.list('guide', 10) });
    }

    // ---- v1.2 T5.4：桥健康代理（面板展示上游额度/鉴权状态） ----
    if (p === '/api/bridge/health' && req.method === 'GET') {
      try {
        const r = await fetch('http://127.0.0.1:3220/health', { signal: AbortSignal.timeout(3000) });
        const j = await r.json();
        return json(res, 200, { ok: true, bridge: j });
      } catch (e) {
        return json(res, 200, { ok: false, error: '桥不可达（未运行或已换端口）', detail: String((e && e.message) || e).slice(0, 200) });
      }
    }

    // ---- v1.2.x：Reviewer 配置读写（MMCAS reviewer.json；key 仍走 dsh credentials） ----
    if (p === '/api/audit/config' && req.method === 'GET') {
      if (Date.now() - reviewerCfgCache.at < 30000 && reviewerCfgCache.data) return json(res, 200, reviewerCfgCache.data);
      const runner = findAuditRunner();
      if (!runner) return json(res, 200, { ok: false, error: '未找到 audit-run.mjs（配置 coreDir）' });
      const r2 = spawnSync(process.execPath, [runner, '--show-config', '--dsh-home', auditDshHome(), '--reviewer-config', reviewerJsonPath()], { encoding: 'utf8', timeout: 20000, windowsHide: true });
      let cfg = null;
      try { cfg = JSON.parse((r2.stdout || '').trim()); } catch {}
      const data = cfg ? { ok: true, ...cfg } : { ok: false, error: ('解析失败: ' + String(r2.stderr || r2.stdout || '').trim()).slice(0, 220) };
      reviewerCfgCache = { at: Date.now(), data };
      return json(res, 200, data);
    }
    if (p === '/api/audit/config' && req.method === 'PUT') {
      try {
        const b = await readBody(req);
        if (!teamView.caps.manageExperts) return json(res, 403, { ok: false, error: '只有 captain/deputy 可修改审核配置' });
        const mmcasHome = process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
        const dshHome = process.env.DSH_HOME || path.join(mmcasHome, 'dsh-home');
        const credPath = path.join(dshHome, '.credentials.yaml');
        const cur = readReviewerJson() || legacyReviewerSection() || {};
        const endpointIn = b.endpoint !== undefined ? String(b.endpoint).trim() : '';
        const envIn = b.apiKeyEnv !== undefined ? String(b.apiKeyEnv).trim() : '';
        const modelIn = b.model !== undefined ? String(b.model).trim() : '';
        const endpoint = safeExpertEndpoint(endpointIn || cur.endpoint || 'http://127.0.0.1:3220/v1/responses', 'http://127.0.0.1:3220/v1/responses', {
          allowRemote: config.allowRemoteExpertEndpoints === true || process.env.MMCAS_ALLOW_REMOTE_EXPERT_ENDPOINTS === '1',
        });
        if (!endpoint.ok) return json(res, 400, { ok: false, error: endpoint.error });
        const keyEnv = safeExpertKeyEnv(envIn || cur.apiKeyEnv || 'REVIEWER_API_KEY', EXPERT_KEY_ENVS);
        if (!keyEnv.ok) return json(res, 400, { ok: false, error: keyEnv.error });
        const nxt = {
          endpoint: endpoint.endpoint,
          apiKeyEnv: keyEnv.env,
          model: modelIn || cur.model || 'gpt-6-astra',
          protocol: String(b.protocol !== undefined ? b.protocol : (cur.protocol || 'responses')) === 'chat' ? 'chat' : 'responses',
          maxFeeCny: Number(b.maxFeeCny !== undefined ? b.maxFeeCny : (cur.maxFeeCny || 30)) || 30,
        };
        if (!writeReviewerJson(nxt)) return json(res, 500, { ok: false, error: 'reviewer.json 写入失败' });
        if (b.apiKey && String(b.apiKey).trim()) {
          const k = String(b.apiKey).trim();
          const c = existsSync(credPath) ? readFileSync(credPath, 'utf8') : 'version: 1\nrefs:\n';
          writeFileSync(credPath, setCredRef(c, nxt.apiKeyEnv, k));
        }
        reviewerCfgCache = { at: 0, data: null };
        return json(res, 200, { ok: true, path: reviewerJsonPath() });
      } catch (e) {
        return json(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 220) });
      }
    }

    // ---- v1.6：Guide 配置读写（MMCAS guide.json；key 仍走 dsh credentials） ----
    if (p === '/api/guide/config' && req.method === 'GET') {
      if (Date.now() - guideCfgCache.at < 30000 && guideCfgCache.data) return json(res, 200, guideCfgCache.data);
      const runner = findAuditRunner();
      if (!runner) return json(res, 200, { ok: false, error: '未找到 audit-run.mjs（配置 coreDir）' });
      const r2 = spawnSync(process.execPath, [runner, '--mode', 'guide', '--show-config', '--dsh-home', auditDshHome(), '--guide-config', guideJsonPath()], { encoding: 'utf8', timeout: 20000, windowsHide: true });
      let cfg = null;
      try { cfg = JSON.parse((r2.stdout || '').trim()); } catch {}
      const data = cfg ? { ok: true, ...cfg } : { ok: false, error: ('解析失败: ' + String(r2.stderr || r2.stdout || '').trim()).slice(0, 220) };
      guideCfgCache = { at: Date.now(), data };
      return json(res, 200, data);
    }
    if (p === '/api/guide/config' && req.method === 'PUT') {
      try {
        const b = await readBody(req);
        if (!teamView.caps.manageExperts) return json(res, 403, { ok: false, error: '只有 captain/deputy 可修改指导配置' });
        const mmcasHome = process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas');
        const dshHome = process.env.DSH_HOME || path.join(mmcasHome, 'dsh-home');
        const credPath = path.join(dshHome, '.credentials.yaml');
        const cur = readGuideJson() || {};
        const endpointIn = b.endpoint !== undefined ? String(b.endpoint).trim() : '';
        const envIn = b.apiKeyEnv !== undefined ? String(b.apiKeyEnv).trim() : '';
        const modelIn = b.model !== undefined ? String(b.model).trim() : '';
        const endpoint = safeExpertEndpoint(endpointIn || cur.endpoint || 'http://127.0.0.1:3220/v1/responses', 'http://127.0.0.1:3220/v1/responses', {
          allowRemote: config.allowRemoteExpertEndpoints === true || process.env.MMCAS_ALLOW_REMOTE_EXPERT_ENDPOINTS === '1',
        });
        if (!endpoint.ok) return json(res, 400, { ok: false, error: endpoint.error });
        const keyEnv = safeExpertKeyEnv(envIn || cur.apiKeyEnv || 'GUIDE_API_KEY', EXPERT_KEY_ENVS);
        if (!keyEnv.ok) return json(res, 400, { ok: false, error: keyEnv.error });
        const nxt = {
          endpoint: endpoint.endpoint,
          apiKeyEnv: keyEnv.env,
          model: modelIn || cur.model || 'gpt-6-astra',
          protocol: String(b.protocol !== undefined ? b.protocol : (cur.protocol || 'responses')) === 'chat' ? 'chat' : 'responses',
          maxFeeCny: Number(b.maxFeeCny !== undefined ? b.maxFeeCny : (cur.maxFeeCny || 50)) || 50,
        };
        if (!writeGuideJson(nxt)) return json(res, 500, { ok: false, error: 'guide.json 写入失败' });
        if (b.apiKey && String(b.apiKey).trim()) {
          const k = String(b.apiKey).trim();
          const c = existsSync(credPath) ? readFileSync(credPath, 'utf8') : 'version: 1\nrefs:\n';
          writeFileSync(credPath, setCredRef(c, nxt.apiKeyEnv, k));
        }
        guideCfgCache = { at: 0, data: null };
        return json(res, 200, { ok: true, path: guideJsonPath() });
      } catch (e) {
        return json(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 220) });
      }
    }

    // ---- v1.2：回程卡（问题卡；legacy 下 coder/writer → modeler，equal 下任意角色） ----
    if (p === '/api/backcard' && req.method === 'POST') {
      if (!teamView.caps.backCard) return json(res, 403, { ok: false, error: '回程卡不可用（legacy 下仅 coder/writer；equal 模式全员可用）' });
      const b = await readBody(req);
      if (b.__badEncoding) return json(res, 400, { ok: false, error: '请求内容编码损坏（非 UTF-8），已拒绝' });
      if (b.owner && teamView.team.permissions.mode !== 'equal') {
        return json(res, 400, { ok: false, error: 'legacy 回程卡不接受 owner（固定 captain/modeler）' });
      }
      const title = String(b.title || '').trim();
      const desc = String(b.desc || '').trim();
      const evidence = String(b.evidence || '').trim();
      const owner = String(b.owner || teamView.team.captain);
      if (!VALID_ROLES.includes(owner)) return json(res, 400, { ok: false, error: `非法 owner: ${owner}` });
      if (!title) return json(res, 400, { ok: false, error: 'title 必填' });
      mkdirSync(tasksDir(), { recursive: true });
      const cards = loadCards();
      const id = nextId(cards, role);
      const today = new Date().toISOString().slice(0, 10);
      const card = `---\nid: ${id}\ntitle: ${title}\nstatus: todo\nspec: v5\nowner: ${owner}\ncreatedBy: ${role}\npriority: P1\ncreated: ${today}\nupdated: ${today}\ndeps: []\norigin: ${role}\n---\n## 问题描述\n${desc || title}\n\n## 证据引用\n${evidence || '（待补充）'}\n\n## 进度记录\n\n## 批注\n`;
      writeFileSync(cardFile(id), card);
      return json(res, 200, { ok: true, id });
    }

    if (p === '/api/tasks' && req.method === 'GET') return json(res, 200, { cards: await cardsWithStage() });

    if (p === '/api/tasks' && req.method === 'POST') {
      if (!teamView.caps.createCard) return json(res, 403, { ok: false, error: '创建任务卡不可用（legacy 下仅 modeler；equal 模式全员可用）' });
      const b = await readBody(req);
      if (b.__badEncoding) return json(res, 400, { ok: false, error: '请求内容编码损坏（非 UTF-8），已拒绝' });
      const title = String(b.title || '').trim();
      const owner = String(b.owner || 'coder');
      const desc = String(b.desc || '').trim();
      const priority = String(b.priority || 'P1');
      const deps = Array.isArray(b.deps) ? b.deps.map(String) : [];
      if (!title) return json(res, 400, { ok: false, error: 'title 必填' });
      if (!VALID_ROLES.includes(owner)) return json(res, 400, { ok: false, error: `非法 owner: ${owner}` });
      if (!VALID_PRIORITY.includes(priority)) return json(res, 400, { ok: false, error: `非法 priority: ${priority}` });
      mkdirSync(tasksDir(), { recursive: true });
      const cards = loadCards();
      for (const d of deps) {
        if (!cards.some((c) => c.id === d)) return json(res, 400, { ok: false, error: `依赖不存在: ${d}` });
      }
      const nums = cards.map((c) => parseInt(c.id.replace(/\D/g, ''), 10) || 0);
      const id = nextId(cards, role);
      const today = new Date().toISOString().slice(0, 10);
      const card = `---\nid: ${id}\ntitle: ${title}\nstatus: todo\nspec: v5\nowner: ${owner}\ncreatedBy: ${role}\npriority: ${priority}\ncreated: ${today}\nupdated: ${today}\ndeps: [${deps.join(', ')}]\n---\n## 目标\n${desc || title}\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n`;
      writeFileSync(cardFile(id), card);
      return json(res, 200, { ok: true, id });
    }

    if (p === '/api/tasks/report' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const id = String(b.id || '').trim();
      const state = String(b.state || '').trim();
      if (!id) return json(res, 400, { ok: false, error: 'id 必填' });
      if (!['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped', 'answer'].includes(state)) {
        return json(res, 400, { ok: false, error: `非法 state: ${state}` });
      }
      const cli = taskcardCli();
      if (!cli) return json(res, 500, { ok: false, error: '未找到 taskcard.mjs' });
      const args = [cli, 'report', tasksDir(), id, '--as', role, '--state', state];
      if (b.question !== undefined && String(b.question).trim()) args.push('--question', String(b.question).trim());
      if (b.evidence !== undefined && String(b.evidence).trim()) args.push('--evidence', String(b.evidence).trim());
      if (b.note !== undefined && String(b.note).trim()) args.push('--note', String(b.note).trim());
      const result = spawnSync(process.execPath, args, { cwd: ws, encoding: 'utf8', windowsHide: true, timeout: 15000 });
      const output = String(result.stdout || '').trim();
      if (result.status !== 0) {
        return json(res, 400, { ok: false, error: String(result.stderr || output || result.error || '报告失败').trim().slice(0, 300) });
      }
      return json(res, 200, { ok: true, out: output });
    }

    if (p === '/api/tasks/handoff' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const all = loadCards();
      const card = all.find((c) => c.id === b.id);
      if (!card) return json(res, 404, { ok: false, error: `未找到任务卡: ${b.id}` });
      if (!(teamView.caps.changeAnyCard || card.owner === role)) {
        return json(res, 403, { ok: false, error: `仅 ${card.owner} 或 captain 可转交 ${b.id}（本端角色 ${role}）` });
      }
      if (card.status === 'done') return json(res, 400, { ok: false, error: '已完成卡不能转交' });
      const to = String(b.to || '').trim();
      if (!VALID_ROLES.includes(to)) return json(res, 400, { ok: false, error: `非法 owner: ${to}` });
      if (to === card.owner) return json(res, 400, { ok: false, error: `任务卡已属于 ${to}` });
      const reason = String(b.reason || '').trim();
      let text = readFileSync(cardFile(card.id), 'utf8');
      text = text.replace(/^owner: .*$/m, `owner: ${to}`).replace(/^updated: .*$/m, `updated: ${new Date().toISOString().slice(0, 10)}`);
      text = appendHandoffLine(text, role, to, reason);
      writeFileSync(cardFile(card.id), text);
      let notice = null;
      if (teamView.caps.sendAnyPeer || to === 'modeler') {
        try {
          notice = await sendA2AMessage({
            to,
            kind: 'task-handoff',
            urgency: 'normal',
            scope: card.id,
            body: `${card.id} 由 ${role} 转交给 ${to}${reason ? `：${reason}` : ''}。请读取任务卡并确认。`,
            ttl: 3600,
          });
        } catch (error) {
          notice = { ok: false, error: String(error.message || error) };
        }
      }
      return json(res, 200, { ok: true, id: card.id, owner: to, notice });
    }

    if (p === '/api/tasks' && req.method === 'PUT') {
      const b = await readBody(req);
      const all = loadCards();
      const card = all.find((c) => c.id === b.id);
      if (!card) return json(res, 404, { ok: false, error: `未找到任务卡: ${b.id}` });
      // 单写者纪律：owner 或 captain 可改卡（端点拒绝，不只是 UI 隐藏）
      if (!(teamView.caps.changeAnyCard || card.owner === role)) {
        return json(res, 403, { ok: false, error: `仅 ${card.owner} 或 captain 可修改 ${b.id}（本端角色 ${role}）` });
      }
      let text = readFileSync(cardFile(b.id), 'utf8');
      let transitionWarning = '';
      if (b.status && b.status !== card.status) {
        const r = checkTransition(card, b.status, { reason: b.reason });
        if (!r.ok) return json(res, 400, { ok: false, error: r.reason });
        if (r.warning) transitionWarning = r.warning;
        text = text.replace(/^status: .*$/m, `status: ${b.status}`).replace(/^updated: .*$/m, `updated: ${new Date().toISOString().slice(0, 10)}`);
        // v1.2：打回（done→todo）——原因入批注 + rework 计数 + 允许重新派发（清 notified）
        if (card.status === 'done' && b.status === 'todo') {
          text = appendReworkNote(text, String(b.reason || '').trim());
          text = bumpRework(text);
          notified.delete(card.id);
        }
      }
      if (b.title !== undefined) text = text.replace(/^title: .*$/m, `title: ${String(b.title).trim()}`);
      if (b.owner !== undefined) {
        if (!teamView.caps.changeAnyCard) return json(res, 403, { ok: false, error: '只有 captain 可改 owner' });
        if (!VALID_ROLES.includes(b.owner)) return json(res, 400, { ok: false, error: `非法 owner: ${b.owner}` });
        text = text.replace(/^owner: .*$/m, `owner: ${b.owner}`);
      }
      if (b.desc !== undefined) {
        const d = String(b.desc).trim();
        text = text.replace(/^## 目标\n[\s\S]*?(?=\n## 产出物)/, `## 目标\n${d}`);
      }
      if (b.priority !== undefined) {
        if (!VALID_PRIORITY.includes(b.priority)) return json(res, 400, { ok: false, error: `非法 priority: ${b.priority}` });
        text = text.replace(/^priority: .*$/m, `priority: ${b.priority}`);
      }
      if (b.deps !== undefined) {
        const deps = Array.isArray(b.deps) ? b.deps.map(String) : [];
        for (const d of deps) {
          if (d === b.id) return json(res, 400, { ok: false, error: '依赖不能指向自己' });
          if (!all.some((c) => c.id === d)) return json(res, 400, { ok: false, error: `依赖不存在: ${d}` });
        }
        text = text.replace(/^deps: .*$/m, `deps: [${deps.join(', ')}]`);
      }
      writeFileSync(cardFile(b.id), text);
      return json(res, 200, Object.assign({ ok: true }, transitionWarning ? { warning: transitionWarning } : {}));
    }

    if (p === '/api/tasks' && req.method === 'DELETE') {
      const b = await readBody(req);
      const all = loadCards();
      const card = all.find((c) => c.id === b.id);
      if (!card) return json(res, 404, { ok: false, error: `未找到任务卡: ${b.id}` });
      if (!(teamView.caps.changeAnyCard || card.owner === role)) {
        return json(res, 403, { ok: false, error: `仅 ${card.owner} 或 captain 可删除 ${b.id}（本端角色 ${role}）` });
      }
      // 被依赖防护：删除会让下游卡永久等待（DAG 死锁）
      const dependents = all.filter((c) => c.id !== b.id && parseDepsOf(c).includes(b.id));
      if (dependents.length && !b.force) {
        return json(res, 400, { ok: false, error: `${b.id} 被 ${dependents.map((c) => c.id).join(', ')} 依赖，删除会造成依赖死锁（确认后传 force:true）` });
      }
      unlinkSync(cardFile(b.id));
      return json(res, 200, { ok: true, deletedDependents: dependents.length });
    }

    if (p === '/api/members' && req.method === 'GET') {
      const core = await ensureMembersCore().catch(() => null);
      if (!core) return json(res, 500, { ok: false, error: 'members 模块不可用' });
      const info = core.readMembers(ws);
      const device = localDeviceId();
      return json(res, 200, {
        ok: true,
        roster: info.roster,
        file: info.file,
        exists: info.exists,
        error: info.error || null,
        device,
        doctor: core.membersDoctor(teamView.team, info.roster, { device }),
      });
    }
    if (p === '/api/invites' && req.method === 'GET') {
      const core = await ensureInvitesCore().catch(() => null);
      if (!core) return json(res, 500, { ok: false, error: 'invites 模块不可用' });
      const info = core.readInvites(ws);
      return json(res, 200, {
        ok: true,
        invites: info.invites.invites.map(({ codeHash, ...rest }) => rest),
        exists: info.exists,
        error: info.error || null,
        doctor: core.invitesDoctor(info.invites),
      });
    }
    if (p === '/api/invites' && req.method === 'POST') {
      const core = await ensureInvitesCore().catch(() => null);
      if (!core) return json(res, 500, { ok: false, error: 'invites 模块不可用' });
      const canInvite = teamView.caps.captain || teamView.caps.deputy || role === 'modeler';
      if (!canInvite) return json(res, 403, { ok: false, error: '仅 captain/deputy 可生成邀请' });
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const captain = b.captain === true;
      if (captain && !teamView.caps.captain) return json(res, 403, { ok: false, error: '仅当前 captain 可邀请 captain' });
      if (captain && b.confirmCaptain !== true) return json(res, 400, { ok: false, error: '邀请 captain 需要显式确认（confirmCaptain=true）' });
      const info = core.readInvites(ws);
      const result = core.createInvite(info.invites, {
        role: b.role,
        captain,
        allowCaptain: teamView.caps.captain,
        ttlHours: b.ttlHours,
        createdBy: role,
        person: b.person,
      });
      if (!result.ok) return json(res, 400, { ok: false, error: result.error });
      try {
        core.writeInvites(ws, result.invites);
      } catch (error) {
        return json(res, 500, { ok: false, error: String(error.message || error) });
      }
      return json(res, 200, {
        ok: true,
        invite: { ...result.invite, codeHash: undefined },
        token: result.token,
        bundle: core.inviteBundle(result.invite, result.token, teamView.team),
        doctor: core.invitesDoctor(result.invites),
      });
    }
    if (p === '/api/members/claim' && req.method === 'POST') {
      const core = await ensureMembersCore().catch(() => null);
      if (!core) return json(res, 500, { ok: false, error: 'members 模块不可用' });
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const device = String(b.device || localDeviceId()).trim();
      const info = core.readMembers(ws);
      if (String(b.token || '').trim()) {
        const invites = await ensureInvitesCore().catch(() => null);
        if (!invites) return json(res, 500, { ok: false, error: 'invites 模块不可用' });
        const inviteInfo = invites.readInvites(ws);
        const invited = invites.claimInvite({
          invites: inviteInfo.invites,
          roster: info.roster,
          token: b.token,
          device,
          person: b.person,
          force: b.force === true,
          confirmCaptain: b.confirmCaptain === true,
        });
        if (!invited.ok) return json(res, invited.conflict ? 409 : 400, { ok: false, error: invited.error, conflict: !!invited.conflict });
        try {
          core.writeMembers(ws, invited.roster);
          invites.writeInvites(ws, invited.invites);
        } catch (error) {
          return json(res, 500, { ok: false, error: String(error.message || error) });
        }
        const tokenPublished = await publishAndRestartA2A();
        return json(res, 200, {
          ok: true,
          member: invited.member,
          roster: invited.roster,
          invite: { ...invited.invite, codeHash: undefined },
          tokenPublished,
          doctor: core.membersDoctor(teamView.team, invited.roster, { device }),
        });
      }
      const result = core.claimMember(info.roster, {
        device,
        person: b.person,
        role: b.role,
        captain: b.captain === true,
        confirmCaptain: b.confirmCaptain === true,
        force: b.force === true,
        publicKey: b.publicKey,
      });
      if (!result.ok) return json(res, result.conflict ? 409 : 400, { ok: false, error: result.error, conflict: !!result.conflict });
      try {
        core.writeMembers(ws, result.roster);
      } catch (error) {
        return json(res, 500, { ok: false, error: String(error.message || error) });
      }
      const tokenPublished = await publishAndRestartA2A();
      return json(res, 200, {
        ok: true,
        member: result.member,
        roster: result.roster,
        tokenPublished,
        doctor: core.membersDoctor(teamView.team, result.roster, { device }),
      });
    }
    if (p === '/api/transport/doctor' && req.method === 'GET') {
      const core = await ensureTeamCore().catch(() => null);
      if (!core || typeof core.transportDoctor !== 'function') return json(res, 500, { ok: false, error: 'transport 模块不可用' });
      let lastExportAt = '';
      try { lastExportAt = JSON.parse(readFileSync(path.join(local, role, 'relay-backup.json'), 'utf8')).at || ''; } catch {}
      const relayInfo = typeof core.relayConfig === 'function' ? core.relayConfig(teamView.team) : { enabled: false };
      const relayProbe = relayInfo.enabled && typeof core.probeRelay === 'function'
        ? core.probeRelay({ gitBin: syncCfg.gitBin, url: relayInfo.url, branch: syncCfg.branch })
        : null;
      return json(res, 200, core.transportDoctor(teamView.team, { a2a: a2aState.running, strict: teamView.exists === true, lastExportAt, relayProbe }));
    }
    if (p === '/api/transport/recommend' && req.method === 'POST') {
      const core = await ensureTeamCore().catch(() => null);
      if (!core || typeof core.recommendTransport !== 'function') return json(res, 500, { ok: false, error: 'transport 模块不可用' });
      const b = await readBody(req);
      return json(res, 200, {
        ok: true,
        profile: core.recommendTransport({
          repo: b.repo !== undefined ? String(b.repo) : teamView.team.repo,
          tailscale: b.tailscale !== undefined ? b.tailscale === true : !!(teamView.team.tailscale && teamView.team.tailscale.enabled),
          relay: b.relay !== undefined ? String(b.relay) : ((teamView.team.transport || {}).relay || {}).url,
        }),
      });
    }
    if (p === '/api/roles' && req.method === 'GET') {
      const home = auditDshHome();
      const patchFile = path.join(home, 'profiles', 'web', 'cordis.patch.yml');
      let patch = '';
      try { patch = readFileSync(patchFile, 'utf8'); } catch {}
      const presets = [...patch.matchAll(/- id: preset-(modeler|coder|writer)\b/g)].map((match) => match[1]);
      let activeRole = role;
      try { activeRole = JSON.parse(readFileSync(path.join(home, 'mmcas-active-role.json'), 'utf8')).role || role; } catch {}
      let versions = {};
      try { versions = JSON.parse(readFileSync(path.join(home, 'mmcas-role-versions.json'), 'utf8')).roles || {}; } catch {}
      return json(res, 200, {
        ok: true,
        currentRole: role,
        activeRole,
        presets: [...new Set(presets)],
        available: ['modeler', 'coder', 'writer'],
        canSwitch: new Set(presets).size >= 3,
        dshHome: home,
        versions,
        note: '切换角色需新建会话并重启 dsh/MMCAS；已有非空会话不会原地换 composition。',
      });
    }
    if (p === '/api/roles/switch' && req.method === 'POST') {
      const core = await ensureRoleSwitchCore().catch(() => null);
      if (!core || typeof core.switchRole !== 'function') return json(res, 500, { ok: false, error: 'switch-role 模块不可用' });
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const nextRole = String(b.role || '').trim();
      if (!['modeler', 'coder', 'writer'].includes(nextRole)) return json(res, 400, { ok: false, error: `非法 role: ${nextRole}` });
      const members = await ensureMembersCore().catch(() => null);
      const device = localDeviceId();
      let membersUpdated = false;
      if (members) {
        const info = members.readMembers(ws);
        const roleOwner = info.roster.members.find((member) => member.role === nextRole);
        if (roleOwner && roleOwner.device !== device && b.force !== true) {
          return json(res, 409, { ok: false, conflict: true, error: `角色 ${nextRole} 已被 ${roleOwner.device} 认领（需要 force）` });
        }
        if (info.roster.members.length || b.claim !== false) {
          const claimed = members.claimMember(info.roster, { device, role: nextRole, person: b.person || '', force: b.force === true });
          if (!claimed.ok) return json(res, claimed.conflict ? 409 : 400, { ok: false, error: claimed.error, conflict: !!claimed.conflict });
          try { members.writeMembers(ws, claimed.roster); membersUpdated = true; } catch {}
        }
      }
      const home = auditDshHome();
      const profiles = ['web'];
      if (existsSync(path.join(home, 'profiles', 'desktop', 'cordis.patch.yml'))) profiles.push('desktop');
      const roleModel = String((teamView.team.roleModels || {})[nextRole] || '');
      const result = core.switchRole({ home, role: nextRole, profiles, roleModel });
      if (!result.ok) return json(res, 400, { ok: false, error: (result.errors || result.profiles?.filter((p) => !p.ok).map((p) => p.error) || []).join('; ') });
      const tokenPublished = await publishAndRestartA2A();
      return json(res, 200, { ok: true, ...result, membersUpdated, device, tokenPublished, note: result.note });
    }
    if (p === '/api/relay/backup' && req.method === 'POST') {
      if (!(teamView.caps.captain || teamView.caps.deputy)) return json(res, 403, { ok: false, error: '仅 captain/deputy 可导出 relay 备份' });
      const core = await ensureRelayCore().catch(() => null);
      if (!core || typeof core.createGitBundle !== 'function') return json(res, 500, { ok: false, error: 'relay 模块不可用' });
      const outDir = path.join(local, role, 'relay-backups');
      const result = core.createGitBundle({ workspace: ws, outDir, gitBin: syncCfg.gitBin });
      if (!result.ok) return json(res, 500, { ok: false, error: result.error });
      try {
        writeFileSync(path.join(local, role, 'relay-backup.json'), JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2) + '\n');
      } catch {}
      return json(res, 200, { ok: true, file: result.file, bytes: result.bytes });
    }
    if (p === '/api/relay/status' && req.method === 'GET') {
      const core = await ensureRelayCore().catch(() => null);
      const info = core ? core.relayConfig(teamView.team || {}) : { enabled: false };
      let backup = null;
      try { backup = JSON.parse(readFileSync(path.join(local, role, 'relay-backup.json'), 'utf8')); } catch {}
      const maxAgeHours = Math.max(1, Number(teamView.team?.transport?.backupMaxAgeHours) || 24);
      const backupFresh = !!(backup && backup.at && Date.now() - Date.parse(backup.at) <= maxAgeHours * 3600 * 1000);
      return json(res, 200, { ok: true, relay: info, backup, backupFresh, backupMaxAgeHours: maxAgeHours, remote: info.enabled ? info.remote : '' });
    }
    if (p === '/api/attention/status' && req.method === 'GET') {
      const store = readAttentionDelivered();
      return json(res, 200, { ok: true, delivered: Object.keys(store.delivered).length });
    }
    if (p === '/api/attention/scan' && req.method === 'POST') {
      const result = await scanAttention();
      return json(res, 200, { ok: true, ...result });
    }
    if (p === '/api/remote/status' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...remoteSummary() });
    }
    if (p === '/api/remote/request' && req.method === 'POST') {
      if (!teamView.caps.remoteControl) return json(res, 403, { ok: false, error: '远程控制不可用（legacy 下仅 modeler；equal 模式全员可用）' });
      const b = await readBody(req);
      const target = String(b.target || '').trim();
      if (!VALID_ROLES.includes(target) || target === role) return json(res, 400, { ok: false, error: `非法目标: ${target}` });
      const minutes = Math.min(Math.max(Number(b.minutes) || 15, 1), 60);
      const id = 'RR-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
      const token = randomUUID();
      const requests = readRemoteList(REMOTE_REQUESTS);
      requests.push({
        id,
        direction: 'out',
        requester: role,
        target,
        reason: String(b.reason || ''),
        minutes,
        token,
        at: new Date().toISOString(),
        status: 'pending',
      });
      writeRemoteList(REMOTE_REQUESTS, requests);
      const result = await sendA2AMessage({
        to: target,
        kind: 'query',
        urgency: 'normal',
        scope: 'remote',
        body: JSON.stringify({ type: 'remote-request', requestId: id, requester: role, reason: String(b.reason || ''), minutes, token }),
      });
      if (!result.ok || result.mode === 'notice') {
        writeRemoteList(REMOTE_REQUESTS, readRemoteList(REMOTE_REQUESTS).map((item) => (item.id === id ? { ...item, status: 'unreachable' } : item)));
        return json(res, 503, { ok: false, error: `A2A 不可达，远程控制请求未送达（${result.error || result.mode || ''}）` });
      }
      return json(res, 200, { ok: true, id, target, minutes, mode: result.mode });
    }
    if (p === '/api/remote/approve' && req.method === 'POST') {
      const b = await readBody(req);
      const id = String(b.id || '');
      const requests = readRemoteList(REMOTE_REQUESTS);
      const request = requests.find((item) => item.id === id && item.direction === 'in' && item.status === 'pending');
      if (!request) return json(res, 404, { ok: false, error: '未找到待批准的远程控制请求' });
      const minutes = Math.min(Math.max(Number(b.minutes) || request.minutes || 15, 1), 60);
      const expiresAt = new Date(Date.now() + minutes * 60000).toISOString();
      const leases = readRemoteList(REMOTE_LEASES);
      leases.push({
        direction: 'in',
        requester: request.requester,
        target: role,
        token: request.token,
        expiresAt,
        requestId: id,
        at: new Date().toISOString(),
      });
      writeRemoteList(REMOTE_LEASES, leases);
      writeRemoteList(REMOTE_REQUESTS, requests.map((item) => (item.id === id ? { ...item, status: 'approved' } : item)));
      await sendA2AMessage({
        to: request.requester,
        kind: 'reply',
        urgency: 'normal',
        scope: 'remote',
        body: JSON.stringify({ type: 'remote-lease', requestId: id, token: request.token, expiresAt, target: role }),
      });
      return json(res, 200, { ok: true, id, expiresAt, minutes });
    }
    if (p === '/api/remote/deny' && req.method === 'POST') {
      const b = await readBody(req);
      const id = String(b.id || '');
      const requests = readRemoteList(REMOTE_REQUESTS);
      const request = requests.find((item) => item.id === id && item.direction === 'in' && item.status === 'pending');
      if (!request) return json(res, 404, { ok: false, error: '未找到待处理的远程控制请求' });
      writeRemoteList(REMOTE_REQUESTS, requests.map((item) => (item.id === id ? { ...item, status: 'denied' } : item)));
      await sendA2AMessage({
        to: request.requester,
        kind: 'reply',
        urgency: 'normal',
        scope: 'remote',
        body: JSON.stringify({ type: 'remote-deny', requestId: id, target: role }),
      });
      return json(res, 200, { ok: true, id });
    }

    if (p === '/api/exec' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, execOnSlave(String(b.role || ''), String(b.cmd || ''), Number(b.timeoutSec || 30)));
    }

    // ---- 任务轮询器开关（自动接取 + 派发） ----
    if (p === '/api/experts/status' && req.method === 'GET') {
      await ensureExperts().catch(() => null);
      await refreshTeamView().catch(() => {});
      return json(res, 200, { ok: true, ...expertSummary() });
    }
    if (p === '/api/experts/scan' && req.method === 'POST') {
      const result = await scanExperts();
      return json(res, 200, { ok: true, ...result });
    }
    if (p === '/api/experts/run' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.__badEncoding || b.__parseFail) return json(res, 400, { ok: false, error: '请求体解析失败' });
      const result = await runExpertJob({
        mode: String(b.mode || ''),
        dimension: String(b.dimension || ''),
        cardId: String(b.cardId || ''),
        note: String(b.note || ''),
        trigger: String(b.trigger || 'manual'),
        confirm: b.confirm === true,
        allowOverBudget: teamView.caps.manageExperts === true,
        readOnly: b.readOnly === true || b.permissionMode === 'read-only',
      });
      return json(res, 200, result);
    }
    if (p === '/api/outbox' && req.method === 'GET') {
      await ensureOutbox().catch(() => null);
      return json(res, 200, { ok: true, summary: outboxSummary(), items: outbox ? outbox.list().slice(-50) : [] });
    }
    if (p === '/api/outbox/retry' && req.method === 'POST') {
      const b = await readBody(req);
      await ensureOutbox().catch(() => null);
      if (!outbox) return json(res, 503, { ok: false, error: 'outbox unavailable' });
      const item = outbox.retry(String(b.id || ''));
      if (!item) return json(res, 404, { ok: false, error: '未找到可重试条目' });
      await drainOutbox();
      return json(res, 200, { ok: true, item: outbox.get(item.id) });
    }
    if (p === '/api/outbox/drop' && req.method === 'POST') {
      const b = await readBody(req);
      await ensureOutbox().catch(() => null);
      if (!outbox) return json(res, 503, { ok: false, error: 'outbox unavailable' });
      const item = outbox.drop(String(b.id || ''), 'manual');
      if (!item) return json(res, 404, { ok: false, error: '未找到条目' });
      return json(res, 200, { ok: true, item });
    }
    if (p === '/api/poller' && req.method === 'GET') {
      return json(res, 200, { ...poller, notified: [...notified] });
    }
    if (p === '/api/poller' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.mode === 'string' && ['off', 'observe', 'notify', 'auto'].includes(b.mode)) poller.mode = b.mode;
      if (typeof b.enabled === 'boolean') {
        if (!b.enabled) poller.mode = 'off';
        else if (poller.mode === 'off') poller.mode = b.autoClaim === false ? 'notify' : 'auto';
      }
      if (typeof b.autoClaim === 'boolean') {
        poller.autoClaim = b.autoClaim;
        if (poller.mode !== 'off') poller.mode = b.autoClaim ? 'auto' : 'notify';
      }
      poller.enabled = poller.mode !== 'off';
      if (poller.mode !== 'off') poller.autoClaim = poller.mode === 'auto';
      if (b.intervalSec) poller.intervalSec = Math.min(Math.max(Number(b.intervalSec) || 120, 30), 600);
      if (b.claimStaleMin !== undefined) poller.claimStaleMin = Math.max(Number(b.claimStaleMin) || 0, 0);
      if (b.targetSessionId !== undefined) poller.targetSessionId = String(b.targetSessionId || '');
      savePoller();
      acquirePollerLock();   // v1.2：开关操作时重试获取锁（主实例退出后本实例可接管）
      applyPollerState();
      return json(res, 200, { ok: true, mode: poller.mode, enabled: poller.enabled, intervalSec: poller.intervalSec,
        autoClaim: poller.autoClaim, claimStaleMin: poller.claimStaleMin,
        targetSessionId: poller.targetSessionId });
    }
    // 手动踢一脚：立刻跑一个 tick（diagnostics + "不想等 120 秒"）
    if (p === '/api/poller/now' && req.method === 'POST') {
      const tick = await tickPoller(true);
      return json(res, 200, { ok: true, tick });
    }

    // ---- 环境同步 ----
    if (p === '/api/env-sync' && req.method === 'GET') {
      return json(res, 200, syncFiles());
    }
    if (p === '/api/env-sync/request' && req.method === 'POST') {
      mkdirSync(SYNC_DIR(), { recursive: true });
      const id = newSyncId();
      const reqObj = { id, from: role, ts: new Date().toISOString(), note: `请批准环境对齐（由 ${role} 发起）` };
      writeFileSync(path.join(SYNC_DIR(), `request-${id}.json`), JSON.stringify(reqObj, null, 2));
      return json(res, 200, { ok: true, id });
    }
    if (p === '/api/env-sync/respond' && req.method === 'POST') {
      const b = await readBody(req);
      const syncId = String(b.id || '').trim();
      if (!SAFE_SYNC_ID_RE.test(syncId)) return json(res, 400, { ok: false, error: '非法同步 id' });
      mkdirSync(SYNC_DIR(), { recursive: true });
      const resp = { id: syncId, from: role, agree: !!b.agree, ts: new Date().toISOString() };
      writeFileSync(path.join(SYNC_DIR(), `response-${resp.id}-${role}.json`), JSON.stringify(resp, null, 2));
      return json(res, 200, { ok: true });
    }
    if (p === '/api/env-sync/prepare' && req.method === 'POST') {
      const b = await readBody(req);
      if (teamView.team.permissions.mode !== 'equal' && role !== 'modeler') return json(res, 403, { ok: false, error: '环境准备不可用（legacy 下仅 modeler）' });
      const syncId = String(b.id || '').trim();
      if (!SAFE_SYNC_ID_RE.test(syncId)) return json(res, 400, { ok: false, error: '非法同步 id' });
      const r = await prepareWheelhouse(syncId);
      if (r.ok) {
        // sync/transfer-*.json is committed to the shared workspace; keep the
        // local wheelhouse path out of it (it contains the user profile path).
        const tr = { id: syncId, from: role, ip: r.ip, token: r.token, ts: new Date().toISOString() };
        writeFileSync(path.join(SYNC_DIR(), `transfer-${tr.id}.json`), JSON.stringify(tr, null, 2));
        return json(res, 200, { ok: true, transfer: { ...tr, dir: r.dir } });
      }
      return json(res, 500, r);
    }
    if (p === '/api/env-sync/pull' && req.method === 'POST') {
      const b = await readBody(req);
      const transfer = b.transfer && typeof b.transfer === 'object' ? b.transfer : {};
      const syncId = String(transfer.id || '').trim();
      if (!SAFE_SYNC_ID_RE.test(syncId)) return json(res, 400, { ok: false, error: '非法同步 id' });
      const r = pullEnvironment(transfer);
      if (r.ok) {
        writeFileSync(path.join(SYNC_DIR(), `done-${syncId}-${role}.json`), JSON.stringify({ ts: new Date().toISOString(), role }), 'utf8');
      }
      return json(res, 200, r);
    }

    res.writeHead(404);
    res.end('not found');
  };

  // Production mounts the management API on DSH's own Web Server:
  //   web:      http://<dsh-host>:<port>/mmcas/api/*
  //   desktop:  dsh-app://app/mmcas/api/*
  // No second loopback port, no location.port derivation, no 19398 special case.
  // A standalone listener remains only for tests and embedders that do not
  // provide a webServer service; production never selects it.
  let server = null;
  function startStandaloneServer() {
    if (server) return;
    const dataPort = config.port || 3210;
    server = createServer(handleManagementRequest);
    server.on('error', (e) => {
      if (ctx && ctx.logger) ctx.logger.warn('[mmcas-panel] standalone data service failed to listen:', e.code || e.message);
    });
    server.listen(dataPort, '127.0.0.1');
  }
  function mountManagementRoutes(webCtx) {
    const webServer = webCtx && webCtx.webServer;
    if (!webServer || typeof webServer.register !== 'function') {
      startStandaloneServer();
      return;
    }
    try {
      const dispose = webServer.register({
        kind: 'prefix',
        path: '/mmcas',
        handler: (req, res) => handleManagementRequest(req, res, { sameOrigin: true }),
      });
      if (typeof webCtx.effect === 'function') webCtx.effect(() => dispose);
      else if (typeof webCtx.on === 'function') webCtx.on('dispose', dispose);
    } catch (error) {
      if (ctx && ctx.logger) ctx.logger.warn('[mmcas-panel] /mmcas route registration failed; falling back to standalone data service:', error && (error.message || error));
      startStandaloneServer();
    }
  }
  if (ctx && typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (webCtx) => { mountManagementRoutes(webCtx); });
  } else {
    startStandaloneServer();
  }
  startA2A().catch((err) => { a2aState.error = String(err.message || err).slice(0, 200); });
  if (ctx && typeof ctx.on === 'function') ctx.on('dispose', () => {
    if (syncTimer) clearInterval(syncTimer);
    if (daemonHintTimer) clearInterval(daemonHintTimer);
    if (fsWatcher) { try { fsWatcher.close(); } catch {} }
    if (fsWatchTimer) clearTimeout(fsWatchTimer);
    if (pollerTimer) clearInterval(pollerTimer);
    if (outboxTimer) clearInterval(outboxTimer);
    if (attentionTimer) clearInterval(attentionTimer);
    if (expertTimer) clearInterval(expertTimer);
    if (a2aTimer) clearInterval(a2aTimer);
    if (a2aServer) a2aServer.stop().catch(() => {});
    if (terminal.pty) { try { terminal.pty.kill(); } catch {} }
    if (terminal.proc) { try { terminal.proc.kill(); } catch {} }
    releasePollerLock();
    if (server) {
      // Keep-alive sockets from tests/panels would otherwise hold the process
      // open until their timeout (observed as a 180s test hang).
      try { server.closeIdleConnections?.(); } catch {}
      try { server.closeAllConnections?.(); } catch {}
      server.close();
    }
  });
  return { collectState, gitSync };
}
