#!/usr/bin/env node
/**
 * MMCAS expert runner —— 专家 headless 进程与事件解析
 *
 * 通过 `node <dshBin> --profile <guide|reviewer> --json <task>` 启动一个工作项，
 * 解析 NDJSON 事件（session/status/text/tool-xxx/final），返回会话 id、usage、最终文本与退出码。
 * 运行时 cwd 应由 supervisor 指向临时沙箱；本模块不复制材料、不写真实工作区。
 */
import { spawn } from 'node:child_process';

export const EXPERT_MODES = ['guide', 'reviewer'];

export function parseExpertEvent(line) {
  const text = String(line || '').trim();
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export function summarizeEvents(events) {
  let sessionId = '';
  let cwd = '';
  let usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let finalText = '';
  let finalReason = null;
  let error = '';
  let texts = 0;
  let toolCalls = 0;
  for (const event of events) {
    if (!event || !event.type) continue;
    if (event.type === 'session') {
      sessionId = event.sessionId || sessionId;
      cwd = event.cwd || cwd;
    } else if (event.type === 'status' && event.usage) {
      usage = {
        inputTokens: usage.inputTokens + (Number(event.usage.inputTokens) || 0),
        outputTokens: usage.outputTokens + (Number(event.usage.outputTokens) || 0),
        totalTokens: usage.totalTokens + (Number(event.usage.totalTokens) || 0),
      };
    } else if (event.type === 'text') {
      texts++;
    } else if (event.type === 'tool_call' || event.type === 'tool_call_start') {
      toolCalls++;
    } else if (event.type === 'final') {
      finalText = String(event.text || '');
      finalReason = event.reason || null;
    } else if (event.type === 'error') {
      error = String(event.message || 'error');
    }
  }
  return { sessionId, cwd, usage, finalText, finalReason, error, texts, toolCalls };
}

export function runExpert(options = {}) {
  const {
    dshBin,
    profile,
    task,
    cwd,
    expertHome,
    env = {},
    permissionMode = 'workspace-write',
    timeoutMs = 15 * 60 * 1000,
    onEvent,
    killTree = false,
  } = options;
  if (!dshBin) return Promise.reject(new Error('dshBin 必填'));
  if (!EXPERT_MODES.includes(profile)) return Promise.reject(new Error(`非法专家 profile: ${profile}`));
  if (!task) return Promise.reject(new Error('task 必填'));
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const events = [];
    let stdout = '';
    let stderr = '';
    let pending = '';
    let timedOut = false;
    const child = spawn(process.execPath, [dshBin, '--profile', profile, '--json', String(task)], {
      cwd: cwd || process.cwd(),
      env: { ...process.env, DSH_HOME: expertHome || process.env.DSH_HOME || '', ...env, DSH_PERMISSION_MODE: permissionMode },
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch {}
      if (killTree && process.platform === 'win32' && child.pid) {
        try {
          const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
          killer.on('error', () => {});
        } catch {}
      }
    }, Math.max(1000, Number(timeoutMs) || 15 * 60 * 1000));
    if (timer.unref) timer.unref();
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      for (const line of lines) {
        const event = parseExpertEvent(line);
        if (!event) continue;
        events.push(event);
        try { if (onEvent) onEvent(event); } catch {}
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 16000) stderr = stderr.slice(-16000);
    });
    child.on('error', (error) => {
      stderr += String(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (pending.trim()) {
        const event = parseExpertEvent(pending);
        if (event) { events.push(event); try { if (onEvent) onEvent(event); } catch {} }
      }
      const summary = summarizeEvents(events);
      resolve({
        ok: code === 0 && !timedOut,
        code: code === null ? -1 : code,
        timedOut,
        durationMs: Date.now() - startedAt,
        profile,
        permissionMode,
        sessionId: summary.sessionId,
        cwd: summary.cwd || cwd || '',
        finalText: summary.finalText,
        finalReason: summary.finalReason,
        usage: summary.usage,
        texts: summary.texts,
        toolCalls: summary.toolCalls,
        error: summary.error || (code === 0 ? '' : stderr.trim().slice(0, 2000)),
        stderr: stderr.trim().slice(0, 4000),
        events,
      });
    });
  });
}
