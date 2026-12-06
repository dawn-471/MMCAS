#!/usr/bin/env node
/**
 * MMCAS expert sandbox —— 专家材料副本与报告回写
 *
 * prepareSandbox 把任务卡/记忆/选定工作区文本复制到临时目录，专家 cwd 指向副本；
 * readReport 读取专家写入的 report.md；writeExpertReport 把报告写回 workspace 的 audit/guidance。
 * 真实工作区不被专家直接写。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const TEXT_EXT = new Set(['.md', '.txt', '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.json', '.jsonl', '.yaml', '.yml', '.csv', '.tsv', '.tex', '.r', '.jl', '.ipynb', '.log', '.ini', '.toml']);
const SKIP_DIR = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist', 'build']);

function isText(file) {
  const ext = path.extname(file).toLowerCase();
  return TEXT_EXT.has(ext);
}

function collectFiles(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIR.has(entry)) continue;
    const file = path.join(dir, entry);
    let stat;
    try { stat = statSync(file); } catch { continue; }
    if (stat.isDirectory()) collectFiles(file, base, out);
    else if (isText(file)) out.push(file);
  }
  return out;
}

export function prepareSandbox(workspace, root, jobId, options = {}) {
  const dir = path.join(root, jobId);
  mkdirSync(dir, { recursive: true });
  const include = options.include || ['tasks', 'memory', 'workspace/modeling', 'workspace/code'];
  const maxFileBytes = Number(options.maxFileBytes || 2_000_000);
  let files = 0;
  let chars = 0;
  for (const rel of include) {
    const src = path.join(workspace, rel);
    if (!existsSync(src)) continue;
    cpSync(src, path.join(dir, rel), {
      recursive: true,
      filter: (source) => {
        const name = path.basename(source);
        if (SKIP_DIR.has(name)) return false;
        try {
          const stat = statSync(source);
          if (stat.isFile() && (!isText(source) || stat.size > maxFileBytes)) return false;
        } catch {
          return false;
        }
        return true;
      },
    });
  }
  for (const file of collectFiles(dir)) {
    try {
      files++;
      chars += readFileSync(file, 'utf8').length;
    } catch {}
  }
  return { dir, files, chars, include };
}

export function readReport(dir) {
  for (const name of ['report.md', 'REPORT.md', 'Report.md']) {
    const file = path.join(dir, name);
    if (!existsSync(file)) continue;
    try { return readFileSync(file, 'utf8').trim(); } catch {}
  }
  return '';
}

export function writeExpertReport(workspace, mode, dimension, jobId, text, meta = {}) {
  const folder = mode === 'reviewer' ? 'audit' : 'guidance';
  const prefix = mode === 'reviewer' ? 'AUDIT' : 'GUIDE';
  const dir = path.join(workspace, 'workspace', folder);
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const file = path.join(dir, `${prefix}-${dimension || 'all'}-${stamp}-${String(jobId).slice(-6)}.md`);
  const header = [
    `# ${mode === 'reviewer' ? 'Reviewer' : 'Guide'} · ${dimension || 'all'}`,
    '',
    `- job: ${jobId}`,
    `- mode: ${mode}`,
    `- dimension: ${dimension || 'all'}`,
    `- card: ${meta.cardId || '-'}`,
    `- model: ${meta.model || '-'}`,
    `- session: ${meta.sessionId || '-'}`,
    `- createdAt: ${new Date().toISOString()}`,
    '',
    '---',
    '',
  ].join('\n');
  writeFileSync(file, header + String(text || '').trim() + '\n');
  return file;
}
