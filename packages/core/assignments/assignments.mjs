#!/usr/bin/env node
/**
 * MMCAS assignments —— 派工生命周期（pending / running / ended）
 *
 * 每个角色一份 `<MMCAS_HOME>/<role>/assignments.json`；单写者。
 * 记录 cardId、sessionId、outboxId、outcome、attempts、时间；供 poller/outbox/面板/stage 使用。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const VERSION = 1;
const MAX_ITEMS = 200;

function nowIso() {
  return new Date().toISOString();
}

function newId() {
  return 'ASG-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function readState(file) {
  try {
    if (!existsSync(file)) return { version: VERSION, items: [] };
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (!value || !Array.isArray(value.items)) return { version: VERSION, items: [] };
    return { version: VERSION, items: value.items };
  } catch {
    return { version: VERSION, items: [] };
  }
}

function trim(items) {
  const active = items.filter((item) => item.state !== 'ended');
  const ended = items.filter((item) => item.state === 'ended').slice(-MAX_ITEMS);
  return [...active, ...ended].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

function writeState(file, state) {
  const items = trim(state.items);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify({ version: VERSION, items }, null, 2) + '\n');
  renameSync(tmp, file);
}

export function createAssignments(file) {
  let state = readState(file);

  function save() {
    state.items = trim(state.items);
    writeState(file, state);
  }

  function get(id) {
    return state.items.find((item) => item.id === id) || null;
  }

  function activeForCard(cardId) {
    return [...state.items].reverse().find((item) => item.cardId === cardId && item.state !== 'ended') || null;
  }

  function latestForCard(cardId) {
    return [...state.items].reverse().find((item) => item.cardId === cardId) || null;
  }

  function sessionForCard(cardId) {
    return [...state.items].reverse().find((item) => item.cardId === cardId && item.sessionId)?.sessionId || '';
  }

  function end(item, outcome, error) {
    if (!item || item.state === 'ended') return item;
    item.state = 'ended';
    item.outcome = outcome || 'done';
    item.endedAt = nowIso();
    item.lastError = error || null;
    return item;
  }

  return {
    create({ cardId, sessionId = '', outboxId = '', reason = '' } = {}) {
      if (!cardId) throw new Error('cardId 必填');
      for (const item of state.items) {
        if (item.cardId === cardId && item.state !== 'ended') end(item, 'released', reason || 'superseded');
      }
      const item = {
        id: newId(),
        cardId,
        sessionId: sessionId || '',
        outboxId: outboxId || '',
        state: 'pending',
        outcome: null,
        attempts: 0,
        createdAt: nowIso(),
        startedAt: null,
        endedAt: null,
        lastError: null,
      };
      state.items.push(item);
      save();
      return item;
    },

    get,
    activeForCard,
    latestForCard,
    sessionForCard,

    started(id) {
      const item = get(id);
      if (!item) return null;
      item.state = 'running';
      item.startedAt = nowIso();
      item.endedAt = null;
      item.outcome = null;
      item.attempts = Number(item.attempts || 0) + 1;
      item.lastError = null;
      save();
      return item;
    },

    ended(id, outcome = 'done', error = null) {
      const item = get(id);
      if (!item) return null;
      end(item, outcome, error);
      save();
      return item;
    },

    setSession(id, sessionId) {
      const item = get(id);
      if (!item) return null;
      item.sessionId = sessionId || '';
      save();
      return item;
    },

    setOutbox(id, outboxId) {
      const item = get(id);
      if (!item) return null;
      item.outboxId = outboxId || '';
      save();
      return item;
    },

    list(filter = {}) {
      return state.items.filter((item) => {
        if (filter.cardId && item.cardId !== filter.cardId) return false;
        if (filter.state && item.state !== filter.state) return false;
        if (filter.outcome && item.outcome !== filter.outcome) return false;
        return true;
      });
    },

    recoverInterrupted() {
      let count = 0;
      for (const item of state.items) {
        if (item.state !== 'running') continue;
        end(item, 'interrupted', 'host restarted');
        count++;
      }
      if (count) save();
      return count;
    },

    migrateFromPoller(poller) {
      if (!poller || state.items.length) return 0;
      let count = 0;
      for (const claim of Array.isArray(poller.claims) ? poller.claims : []) {
        if (!claim || !claim.id) continue;
        state.items.push({
          id: newId(),
          cardId: claim.id,
          sessionId: claim.sessionId || poller.sessions?.[claim.id] || '',
          outboxId: '',
          state: 'ended',
          outcome: 'released',
          attempts: 1,
          createdAt: claim.at || nowIso(),
          startedAt: claim.at || null,
          endedAt: claim.at || nowIso(),
          lastError: 'migrated from poller.claims',
        });
        count++;
      }
      if (!count && poller.sessions && typeof poller.sessions === 'object') {
        for (const [cardId, sessionId] of Object.entries(poller.sessions)) {
          state.items.push({
            id: newId(),
            cardId,
            sessionId: sessionId || '',
            outboxId: '',
            state: 'ended',
            outcome: 'released',
            attempts: 0,
            createdAt: nowIso(),
            startedAt: null,
            endedAt: nowIso(),
            lastError: 'migrated from poller.sessions',
          });
          count++;
        }
      }
      if (count) save();
      return count;
    },

    file,
    _state: () => state,
  };
}
