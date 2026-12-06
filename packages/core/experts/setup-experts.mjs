#!/usr/bin/env node
/**
 * v1.8.1: wire expert profiles into setup.
 *
 * Reads workspace/team.json, MMCAS guide.json/reviewer.json, and generates
 * profiles/guide + profiles/reviewer in the expert DSH_HOME. Safe to re-run.
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
}
function has(name) { return args.includes(`--${name}`); }
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

const base = path.resolve(arg('base', process.cwd()));
const dshHome = arg('dsh-home', process.env.DSH_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas', 'dsh-home'));
const mmcasHome = arg('mmcas-home', process.env.MMCAS_HOME || path.join(os.homedir(), 'AppData', 'Local', 'mmcas'));
const expertHome = arg('expert-home', process.env.MMCAS_EXPERT_HOME || path.join(mmcasHome, 'experts', 'dsh-home'));
let dshBin = arg('dsh-bin', process.env.MMCAS_DSH_BIN || '');
const dryRun = has('dry-run');

function findDshBin() {
  if (dshBin && existsSync(dshBin)) return dshBin;
  try {
    const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    const root = String(npm.stdout || '').trim().split(/\r?\n/).pop();
    const candidates = root ? [
      path.join(root, '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
      path.join(root, '@deepseek-ai', 'dsh', 'bin', 'dsh.js'),
      path.join(root, '@deepseek-ai', 'dsh', 'bin.js'),
    ] : [];
    return candidates.find((file) => existsSync(file)) || '';
  } catch {
    return '';
  }
}

const teamFile = path.join(base, 'workspace', 'team.json');
const team = readJson(teamFile);
if (!team) {
  console.log(`[mmcas] 未找到 ${teamFile}，跳过专家 profile`);
  process.exit(0);
}
const experts = team.experts || {};
if (!experts.host || (experts.mode || 'off') === 'off') {
  console.log('[mmcas] team.json 未启用专家宿主/模式，跳过专家 profile');
  process.exit(0);
}
if (!dshBin) dshBin = findDshBin();
const writer = path.join(HERE, 'write-expert-config.mjs');
if (!existsSync(writer)) {
  console.error(`[mmcas] 缺少 write-expert-config.mjs: ${writer}`);
  process.exit(1);
}
mkdirSync(expertHome, { recursive: true });

let failed = 0;
for (const mode of ['guide', 'reviewer']) {
  const profileDir = path.join(expertHome, 'profiles', mode);
  const cfg = readJson(path.join(mmcasHome, `${mode}.json`)) || {};
  const model = String(cfg.model || experts[mode]?.model || (mode === 'guide' ? 'deepseek-v4-pro' : 'deepseek-v4-flash'));
  const apiKeyEnv = String(cfg.apiKeyEnv || (mode === 'guide' ? 'GUIDE_API_KEY' : 'REVIEWER_API_KEY'));
  const baseUrl = String(cfg.endpoint || '').replace(/\/responses\/?$/, '').replace(/\/chat\/completions\/?$/, '');
  const persona = path.join(base, 'pkg', mode, 'role.md');
  const profileExists = existsSync(path.join(profileDir, 'package.json'));
  const argvArgs = [writer, '--home', expertHome, '--mode', mode, '--model', model, '--apiKeyEnv', apiKeyEnv];
  if (baseUrl.startsWith('http')) argvArgs.push('--baseUrl', baseUrl);
  if (existsSync(persona)) argvArgs.push('--persona', persona);
  if (!profileExists && dshBin) argvArgs.push('--dsh', dshBin);
  else argvArgs.push('--no-init');
  if (dryRun) argvArgs.push('--dry-run');
  const result = spawnSync(process.execPath, argvArgs, { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const out = String(result.stdout || result.stderr || '').trim();
  if (result.status !== 0) {
    failed++;
    console.warn(`[mmcas] ${mode} expert profile 生成失败${dryRun ? '（dry-run）' : ''}: ${out.slice(0, 300)}`);
  } else {
    console.log(`[mmcas] ${mode} expert profile OK: ${profileDir}`);
    if (!dryRun && !existsSync(path.join(profileDir, 'package.json'))) {
      writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({
        name: `dsh-profile-${mode}`,
        private: true,
        dependencies: { '@deepseek-ai/dsh-base': '*' },
      }, null, 2) + '\n');
      console.log(`[mmcas] ${mode} profile 缺少 headless manifest；已写入占位 package.json，请在 setup 中重跑或用 dsh 从 headless 模板创建。`);
    }
  }
}
process.exit(failed ? 1 : 0);
