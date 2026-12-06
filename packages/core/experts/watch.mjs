#!/usr/bin/env node
/**
 * MMCAS expert watch —— 专家里程碑检测（只读）
 *
 * 比较两次任务卡快照，产出 Guide/Reviewer 的候选触发：
 *   - reviewer: card.done（owner=modeler/coder）、card.rework
 *   - guide:    card.created:P0、deps.changed、phase.changed
 * 去重键 = mode|rule|cardId|revision；同一修订不重复触发。
 * 本模块只记录/返回触发，不调用模型、不写卡；observe/notify/auto 由 supervisor 决定。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const VERSION = 1;
const MAX_SEEN = 200;
const MAX_HISTORY = 100;

export const DEFAULT_TRIGGERS = {
  reviewer: ['card.done', 'card.rework'],
  guide: ['card.created:P0', 'deps.changed', 'phase.changed'],
};

export function cardRevision(card) {
  const body = String(card?.body || '');
  const reports = body.split(/\r?\n/).filter((line) => /^-\s+\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}\s+\[(modeler|coder|writer)\|/.test(line)).length;
  return `${card?.updated || ''}#${reports}`;
}

export function cardSnapshot(card) {
  return {
    status: card?.status || '',
    owner: card?.owner || '',
    priority: card?.priority || '',
    rework: Number(card?.rework || 0),
    deps: String(card?.deps || ''),
    updated: card?.updated || '',
    revision: cardRevision(card),
  };
}

function readState(file) {
  try {
    if (!existsSync(file)) return { version: VERSION, initialized: false, cards: {}, phase: null, seen: {}, history: [] };
    const value = JSON.parse(readFileSync(file, 'utf8'));
    return {
      version: VERSION,
      initialized: value.initialized === true,
      cards: value.cards && typeof value.cards === 'object' ? value.cards : {},
      phase: value.phase || null,
      seen: value.seen && typeof value.seen === 'object' ? value.seen : {},
      history: Array.isArray(value.history) ? value.history : [],
    };
  } catch {
    return { version: VERSION, initialized: false, cards: {}, phase: null, seen: {}, history: [] };
  }
}

function writeState(file, state) {
  mkdirSync(path.dirname(file), { recursive: true });
  const seen = Object.entries(state.seen).slice(-MAX_SEEN);
  const history = state.history.slice(-MAX_HISTORY);
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify({ ...state, seen: Object.fromEntries(seen), history }, null, 2) + '\n');
  renameSync(tmp, file);
}

function detect(prevCards, cards, previousPhase, config) {
  const triggers = [];
  const now = new Date().toISOString();
  const rules = {
    reviewer: new Set(config?.reviewer?.triggers || DEFAULT_TRIGGERS.reviewer),
    guide: new Set(config?.guide?.triggers || DEFAULT_TRIGGERS.guide),
  };
  const add = (mode, rule, card, reason) => {
    if (!rules[mode].has(rule)) return;
    triggers.push({
      mode,
      rule,
      cardId: card.id,
      revision: cardRevision(card),
      reason: reason || rule,
      at: now,
    });
  };
  for (const card of cards) {
    const prev = prevCards[card.id];
    if (!prev) {
      if (card.priority === 'P0') add('guide', 'card.created:P0', card, '新关键路径卡');
      continue;
    }
    if (prev.status !== 'done' && card.status === 'done' && ['modeler', 'coder'].includes(card.owner)) {
      add('reviewer', 'card.done', card, '卡完成，待审模型/代码');
    }
    if (Number(card.rework || 0) > Number(prev.rework || 0)) {
      add('reviewer', 'card.rework', card, `打回第 ${card.rework} 轮`);
    }
    const deps = String(card.deps || '');
    if (prev.deps !== deps && (card.priority === 'P0' || deps)) {
      add('guide', 'deps.changed', card, '依赖图变化');
    }
  }
  if (config?.phase && config.phase !== previousPhase) {
    triggers.push({
      mode: 'guide',
      rule: 'phase.changed',
      cardId: '',
      revision: String(config.phase),
      reason: `阶段变化：${previousPhase || '未设置'} → ${config.phase}`,
      at: now,
    });
  }
  return triggers;
}

export function triggerKey(trigger) {
  return `${trigger.mode}|${trigger.rule}|${trigger.cardId}|${trigger.revision}`;
}

export function createExpertWatch(file) {
  let state = readState(file);

  return {
    scan(cards, config = {}, now = Date.now()) {
      const triggers = [];
      if (state.initialized) {
        for (const trigger of detect(state.cards, cards, state.phase, config)) {
          const key = triggerKey(trigger);
          if (state.seen[key]) continue;
          state.seen[key] = trigger.at;
          triggers.push(trigger);
          state.history.push(trigger);
        }
      }
      const nextCards = {};
      for (const card of cards) nextCards[card.id] = cardSnapshot(card);
      state.cards = nextCards;
      state.phase = config.phase || null;
      state.initialized = true;
      writeState(file, state);
      return triggers;
    },
    listHistory(limit = 20) {
      return state.history.slice(-Math.max(1, limit)).reverse();
    },
    state() {
      return state;
    },
    file,
  };
}
