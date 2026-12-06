#!/usr/bin/env node
/**
 * MMCAS stage —— 任务卡结构化报告解析与派生阶段
 *
 * 报告行（append-only，写在卡正文“进度记录”区）：
 *   - 2026-11-14 20:34 [coder|waiting] 问题：缺失值如何处理？证据：code/clean.py:42
 *   - 2026-11-14 20:51 [modeler|answer] 用中位数填补。
 *
 * 阶段是只读派生值，不落盘；优先级见 docs/v1.7-superagent-alignment.md §3.1。
 */

export const REPORT_STATES = ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped', 'answer'];
export const ATTENTION_STAGES = ['delivery-failed', 'awaiting-answer', 'blocked', 'failed', 'ready-unflipped', 'stalled'];

export const STAGE_LABELS = {
  done: '已完成',
  'delivery-failed': '投递失败',
  'awaiting-answer': '等待回答',
  blocked: '受阻',
  failed: '失败',
  'ready-unflipped': '待落 done',
  stalled: '疑似停摆',
  working: '进行中',
  'waiting-deps': '等待依赖',
  queued: '待接取',
  idle: '空闲',
  unknown: '未知',
};

const REPORT_RE = /^-\s+(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2})\s+\[(modeler|coder|writer)\|(progress|waiting|ready|blocked|failed|dropped|answer)\]\s*(.*)$/;

export function parseReports(cardOrBody) {
  const body = typeof cardOrBody === 'string' ? cardOrBody : String(cardOrBody?.body || '');
  const out = [];
  for (const line of body.split(/\r?\n/)) {
    const match = REPORT_RE.exec(line.trim());
    if (!match) continue;
    out.push({
      at: match[1].replace(' ', 'T'),
      role: match[2],
      state: match[3],
      text: String(match[4] || '').trim(),
      line: line.trim(),
    });
  }
  return out;
}

export function latestReport(cardOrBody) {
  const reports = parseReports(cardOrBody).filter((item) => item.state !== 'answer');
  return reports.length ? reports[reports.length - 1] : null;
}

export function openAttention(cardOrBody) {
  const reports = parseReports(cardOrBody);
  let pending = null;
  for (const report of reports) {
    if (report.state === 'waiting') pending = report;
    else if (report.state === 'answer') pending = null;
  }
  if (!pending) return null;
  const question = pending.text.replace(/^问题：\s*/, '').replace(/\s*证据：.*$/, '').trim();
  return { ...pending, question: question || pending.text };
}

function parseTime(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const ms = Date.parse(dateOnly ? `${text}T00:00:00` : text);
  return Number.isFinite(ms) ? ms : null;
}

export function deriveStage(card, options = {}) {
  const status = card?.status;
  const reports = parseReports(card);
  const last = latestReport(card);
  const attention = openAttention(card);
  const now = Number(options.now || Date.now());
  const stallMin = Math.max(1, Number(options.stallMin || 30));
  const depsPending = Array.isArray(options.depsPending) ? options.depsPending : [];
  const assignment = options.assignment || null;
  const deliveryFailed = options.deliveryFailed === true || assignment?.outcome === 'failed';
  const ageMin = (() => {
    const times = [parseTime(last?.at), parseTime(card?.updated), parseTime(card?.created)];
    if (assignment?.state === 'running') times.push(parseTime(assignment.startedAt));
    const valid = times.filter((value) => value !== null);
    if (!valid.length) return null;
    return Math.max(0, Math.round((now - Math.max(...valid)) / 60000));
  })();
  let stage = 'unknown';
  if (status === 'done') stage = 'done';
  else if (deliveryFailed) stage = 'delivery-failed';
  else if (attention) stage = 'awaiting-answer';
  else if (last?.state === 'blocked') stage = 'blocked';
  else if (last?.state === 'failed') stage = 'failed';
  else if (status === 'doing' && last?.state === 'ready') stage = 'ready-unflipped';
  else if (status === 'doing' && ageMin !== null && ageMin >= stallMin) stage = 'stalled';
  else if (status === 'doing') stage = 'working';
  else if (status === 'todo' && depsPending.length) stage = 'waiting-deps';
  else if (status === 'todo') stage = 'queued';
  else if (status === 'doing') stage = 'idle';
  return {
    stage,
    label: STAGE_LABELS[stage] || stage,
    report: last,
    attention,
    ageMin,
    needsPerson: ATTENTION_STAGES.includes(stage),
  };
}

export function isAttentionStage(stage) {
  return ATTENTION_STAGES.includes(stage);
}
