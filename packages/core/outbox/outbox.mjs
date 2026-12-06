#!/usr/bin/env node
/**
 * MMCAS outbox —— 持久投递队列（先落盘、后执行）
 *
 * 每个角色一份 `<MMCAS_HOME>/<role>/outbox.json`；单写者；当前接 inject，
 * 后续可扩展 expert / a2a-send / notice-deliver。调度字段用 epoch ms，便于测试。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, openSync, closeSync, unlinkSync, statSync } from 'node:fs';
import path from 'node:path';

const VERSION = 1;
const MAX_ITEMS = 500;
const TERMINAL_KEEP = 200;

export const BACKOFF = {
  inject: { first: 2000, max: 60000, maxAttempts: 5 },
  expert: { first: 5000, max: 300000, maxAttempts: 3 },
  'a2a-send': { first: 2000, max: 60000, maxAttempts: 5 },
  'notice-deliver': { first: 10000, max: 300000, maxAttempts: 10 },
};

function nowMs(value) {
  if (value === undefined || value === null) return Date.now();
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function iso(value = Date.now()) {
  return new Date(nowMs(value)).toISOString();
}

function newId() {
  return 'OB-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function readState(file) {
  try {
    if (!existsSync(file)) return { version: VERSION, seq: 0, items: [] };
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (!value || !Array.isArray(value.items)) return { version: VERSION, seq: 0, items: [] };
    return { version: VERSION, seq: Number(value.seq) || 0, items: value.items };
  } catch {
    return { version: VERSION, seq: 0, items: [] };
  }
}

function trim(items) {
  const active = items.filter((item) => !['done', 'failed', 'dropped'].includes(item.state));
  const terminal = items.filter((item) => ['done', 'failed', 'dropped'].includes(item.state)).slice(-TERMINAL_KEEP);
  return [...active, ...terminal].sort((a, b) => Number(a.seq) - Number(b.seq));
}

function writeState(file, state) {
  const items = trim(state.items);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify({ version: VERSION, seq: state.seq, items }, null, 2) + '\n');
  renameSync(tmp, file);
}

export function createOutbox(file) {
  let state = readState(file);
  const lockFile = path.join(path.dirname(file), path.basename(file).replace(/\.json$/i, '') + '.lock');
  const sleepCell = new Int32Array(new SharedArrayBuffer(4));

  function sleep(ms) {
    try { Atomics.wait(sleepCell, 0, 0, ms); } catch { /* no-op */ }
  }

  function withLock(fn) {
    mkdirSync(path.dirname(lockFile), { recursive: true });
    const deadline = Date.now() + 2000;
    let fd = null;
    while (fd === null) {
      try {
        fd = openSync(lockFile, 'wx');
        writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        try {
          const mtime = statSync(lockFile).mtimeMs;
          if (Date.now() - mtime > 10000) {
            unlinkSync(lockFile);
            continue;
          }
        } catch {}
        if (Date.now() > deadline) throw new Error('outbox lock timeout: ' + lockFile);
        sleep(25);
      }
    }
    try {
      state = readState(file);
      return fn();
    } finally {
      try { closeSync(fd); } catch {}
      try { unlinkSync(lockFile); } catch {}
    }
  }

  function save() {
    state.items = trim(state.items);
    writeState(file, state);
  }

  function get(id) {
    return state.items.find((item) => item.id === id) || null;
  }

  function isTerminal(item) {
    return ['done', 'failed', 'dropped'].includes(item.state);
  }

  function dues(now, limit) {
    const at = nowMs(now);
    const groups = new Map();
    for (const item of state.items) {
      if (!groups.has(item.stream)) groups.set(item.stream, []);
      groups.get(item.stream).push(item);
    }
    const out = [];
    for (const items of groups.values()) {
      items.sort((a, b) => Number(a.seq) - Number(b.seq));
      const head = items.find((item) => !isTerminal(item));
      if (!head) continue;
      if (head.state === 'running') continue;
      if (Number(head.nextAt || 0) > at) continue;
      out.push(head);
    }
    out.sort((a, b) => Number(a.seq) - Number(b.seq));
    return Number(limit) > 0 ? out.slice(0, Number(limit)) : out;
  }

  const api = {
    enqueue({ kind = 'inject', stream, key, payload = {}, nextAt, now } = {}) {
      if (!key) throw new Error('outbox key 必填');
      const streamName = stream || key;
      const at = nowMs(now);
      const existing = state.items.find((item) => item.key === key && !isTerminal(item));
      if (existing) {
        existing.payload = payload;
        existing.nextAt = nextAt === undefined ? at : nowMs(nextAt);
        existing.updatedAt = iso(at);
        save();
        return existing;
      }
      const item = {
        id: newId(),
        kind,
        stream: streamName,
        key,
        seq: Number(state.seq || 0) + 1,
        state: 'pending',
        attempts: 0,
        nextAt: nextAt === undefined ? at : nowMs(nextAt),
        leaseUntil: null,
        owner: null,
        payload,
        lastError: null,
        createdAt: iso(at),
        updatedAt: iso(at),
        result: null,
      };
      state.seq = item.seq;
      state.items.push(item);
      save();
      return item;
    },

    get,
    list(filter = {}) {
      return state.items.filter((item) => {
        if (filter.kind && item.kind !== filter.kind) return false;
        if (filter.stream && item.stream !== filter.stream) return false;
        if (filter.state && item.state !== filter.state) return false;
        return true;
      });
    },
    due(now, options = {}) {
      return dues(now, options.limit);
    },
    claim(id, { owner = '', leaseMs = 60000, now } = {}) {
      const item = get(id);
      if (!item || isTerminal(item) || item.state === 'running') return null;
      const at = nowMs(now);
      item.state = 'running';
      item.attempts = Number(item.attempts || 0) + 1;
      item.owner = owner;
      item.leaseUntil = at + Math.max(1000, Number(leaseMs) || 60000);
      item.updatedAt = iso(at);
      save();
      return item;
    },
    succeed(id, result = {}) {
      const item = get(id);
      if (!item) return null;
      item.state = 'done';
      item.result = result;
      item.updatedAt = iso();
      item.leaseUntil = null;
      item.owner = null;
      save();
      return item;
    },
    fail(id, error, { now, maxAttempts, backoffMs } = {}) {
      const item = get(id);
      if (!item) return null;
      const cfg = BACKOFF[item.kind] || { first: 2000, max: 60000, maxAttempts: 5 };
      const at = nowMs(now);
      item.lastError = String(error && error.message ? error.message : error || 'failed');
      item.updatedAt = iso(at);
      item.leaseUntil = null;
      item.owner = null;
      const limit = Number(maxAttempts) > 0 ? Number(maxAttempts) : cfg.maxAttempts;
      if (Number(item.attempts || 0) >= limit) {
        item.state = 'failed';
        item.nextAt = at;
      } else {
        const base = Number(backoffMs) > 0 ? Number(backoffMs) : cfg.first;
        const delay = Math.min(cfg.max, base * Math.pow(2, Math.max(0, Number(item.attempts || 0) - 1)));
        item.state = 'pending';
        item.nextAt = at + delay;
      }
      save();
      return item;
    },
    wait(id, reason, nextAt, { now } = {}) {
      const item = get(id);
      if (!item || isTerminal(item)) return null;
      const at = nowMs(now);
      item.state = 'waiting';
      item.nextAt = nextAt === undefined ? at + 10000 : nowMs(nextAt);
      item.lastError = reason ? String(reason) : item.lastError;
      item.updatedAt = iso(at);
      item.leaseUntil = null;
      item.owner = null;
      save();
      return item;
    },
    recover(now) {
      const at = nowMs(now);
      let count = 0;
      for (const item of state.items) {
        if (item.state !== 'running') continue;
        if (Number(item.leaseUntil || 0) > at) continue;
        item.state = 'pending';
        item.nextAt = at;
        item.leaseUntil = null;
        item.owner = null;
        item.updatedAt = iso(at);
        count++;
      }
      if (count) save();
      return count;
    },
    retry(id, now) {
      const item = get(id);
      if (!item || !['failed', 'dropped'].includes(item.state)) return null;
      const at = nowMs(now);
      item.state = 'pending';
      item.attempts = 0;
      item.nextAt = at;
      item.lastError = null;
      item.updatedAt = iso(at);
      item.leaseUntil = null;
      item.owner = null;
      save();
      return item;
    },
    drop(id, reason) {
      const item = get(id);
      if (!item) return null;
      item.state = 'dropped';
      item.lastError = reason ? String(reason) : item.lastError;
      item.updatedAt = iso();
      item.leaseUntil = null;
      item.owner = null;
      save();
      return item;
    },
    file,
    lockFile,
    _state: () => state,
  };
  const mutators = ['enqueue', 'claim', 'succeed', 'fail', 'wait', 'recover', 'retry', 'drop'];
  const out = { ...api };
  for (const name of mutators) {
    out[name] = (...args) => withLock(() => api[name](...args));
  }
  for (const name of ['get', 'list', 'due']) {
    out[name] = (...args) => { state = readState(file); return api[name](...args); };
  }
  out._state = () => { state = readState(file); return state; };
  return out;
}
