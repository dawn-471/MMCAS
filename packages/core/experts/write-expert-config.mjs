#!/usr/bin/env node
/**
 * MMCAS expert profile 配置生成
 *
 * 用法:
 *   node write-expert-config.mjs --home <expertDSHHome> --mode guide|reviewer
 *        --model <model> --apiKeyEnv <ENV> [--baseUrl <url>] [--persona <file>]
 *        [--dsh <dsh bin.js>] [--no-init] [--force] [--dry-run]
 *
 * 默认从 headless 模板生成 profiles/<mode>；然后写 cordis.patch.yml
 * （personaPrefix / agent-default-model / llm-deepseek）。不读取或写入真实 key。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : null;
}
function has(name) {
  return args.includes(`--${name}`);
}

const home = arg('home');
const mode = String(arg('mode') || '');
const model = String(arg('model') || 'deepseek-flash');
const apiKeyEnv = String(arg('apiKeyEnv') || (mode === 'reviewer' ? 'REVIEWER_API_KEY' : 'GUIDE_API_KEY'));
const baseUrl = arg('baseUrl');
const personaFile = arg('persona');
const dshBin = arg('dsh');
const force = has('force');
const dryRun = has('dry-run');
const noInit = has('no-init');

if (!home || !['guide', 'reviewer'].includes(mode)) {
  console.error('用法: write-expert-config.mjs --home <expertHome> --mode guide|reviewer --model <model> --apiKeyEnv <ENV> [--baseUrl <url>] [--persona <file>] [--dsh <bin.js>] [--no-init] [--force] [--dry-run]');
  process.exit(2);
}

const profileDir = path.join(home, 'profiles', mode);
const patchFile = path.join(profileDir, 'cordis.patch.yml');

if (!existsSync(path.join(profileDir, 'package.json')) && !noInit) {
  if (!dshBin) {
    console.error(`profiles/${mode} 不存在；需要 --dsh <dsh bin.js> 从 headless 模板创建，或加 --no-init 只写 patch`);
    process.exit(2);
  }
  const result = spawnSync(process.execPath, [dshBin, mode, '--from-default-profile', 'headless', '--help'], {
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) {
    console.error(`创建 profiles/${mode} 失败: ${String(result.stderr || result.stdout || result.error || '').trim().slice(0, 300)}`);
    process.exit(1);
  }
}
mkdirSync(profileDir, { recursive: true });

const persona = personaFile && existsSync(personaFile)
  ? readFileSync(personaFile, 'utf8').trim()
  : (mode === 'reviewer'
    ? 'You are Reviewer, a read-only expert agent for a mathematical modeling team. Audit the mathematical model and code only. Do not modify files, do not execute work, and answer with evidence.'
    : 'You are Guide, a read-only expert agent for a mathematical modeling team. Judge direction, critical path, and 2-3 attack routes. Do not write code or paper, and do not modify files.');
const personaLines = persona.split(/\r?\n/).map((line) => '      ' + line).join('\n');
const base = baseUrl ? `\n    baseURL: '${String(baseUrl).replace(/'/g, "''")}'` : '';
const patch = `- id: system-prompt
  config:
    personaPrefix: |
${personaLines}
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: deepseek-official
    model: ${model}
- id: llm-deepseek
  name: "@deepseek-ai/dsh-llm-deepseek-api-key"
  config:${base}
    apiKeyEnv: ${apiKeyEnv}
    models:
      - id: ${model}
        name: ${model}
        contextWindow: 1000000
`;

if (dryRun) {
  console.log(patch);
  process.exit(0);
}
if (existsSync(patchFile) && !force) {
  console.error(`已存在 ${patchFile}（需要覆盖请加 --force）`);
  process.exit(1);
}
writeFileSync(patchFile, patch);
console.log(`OK 已写入 ${patchFile}（mode=${mode}, model=${model}, apiKeyEnv=${apiKeyEnv}）`);
