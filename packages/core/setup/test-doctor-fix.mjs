#!/usr/bin/env node
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'doctor.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-doctor-fix-'));
const BASE = path.join(ROOT, 'install');
const HOME = path.join(ROOT, 'mmcas-home');
const DSH_HOME = path.join(HOME, 'dsh-home');
let pass = 0;
let fail = 0;

function check(name, condition, extra) {
  if (condition) {
    pass++;
    console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : ''));
  } else {
    fail++;
    console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : ''));
  }
}

const plugin = path.join(BASE, 'pkg', 'plugins', 'dsh-panel-mmcas');
mkdirSync(plugin, { recursive: true });
writeFileSync(path.join(plugin, 'package.json'), JSON.stringify({ name: '@mmcas/dsh-panel', engines: { dsh: '>=0.2.1-rc.3 <0.3.0' } }, null, 2));
writeFileSync(path.join(BASE, 'VERSION'), '2.0.0\n');
mkdirSync(path.join(BASE, 'config'), { recursive: true });
writeFileSync(path.join(BASE, 'config', 'providers.example.yaml'), 'providers:\n  - id: deepseek\n    api_key: sk-your-key-here\n');
writeFileSync(path.join(BASE, 'config', 'install-plan.json'), JSON.stringify({ schemaVersion: 1, mode: 'team', role: 'coder' }, null, 2));
mkdirSync(path.join(BASE, 'workspace', '.git'), { recursive: true });
writeFileSync(path.join(BASE, 'workspace', '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = git@example.com:team/ws.git\n');
writeFileSync(path.join(BASE, 'workspace', 'team.json'), JSON.stringify({ version: 1, repo: 'git@example.com:team/ws.git', tailscale: { enabled: false }, captain: 'coder', transport: { profile: 'github-only' } }, null, 2));
writeFileSync(path.join(BASE, 'workspace', 'keep-me.md'), 'user content\n');

const profile = path.join(DSH_HOME, 'profiles', 'web');
mkdirSync(profile, { recursive: true });
writeFileSync(path.join(profile, 'package.json'), JSON.stringify({ name: 'dsh-profile-web', dependencies: { '@mmcas/dsh-panel': 'link:missing' } }, null, 2));
writeFileSync(path.join(profile, 'cordis.patch.yml'), `- id: mmcas-panel
  config:
    workspaceDir: ${path.join(BASE, 'workspace').replace(/\\/g, '/')}
    port: 59140
    role: coder
- id: other
  config:
    keep: yes
    port: 1234
`);
const scope = path.join(profile, 'node_modules', '@mmcas');
mkdirSync(scope, { recursive: true });
const brokenLink = path.join(scope, 'dsh-panel');
try { symlinkSync(path.join(ROOT, 'does-not-exist'), brokenLink, 'junction'); } catch {}

function runFixAt(base, mode = 'team') {
  const result = spawnSync(process.execPath, [CLI, '--fix', '--json', '--mode', mode, base], {
    encoding: 'utf8',
    env: { ...process.env, MMCAS_HOME: HOME, MMCAS_DSH_HOME: DSH_HOME, MMCAS_A2A_PORT: '47199' },
    timeout: 30000,
  });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  return { result, json };
}
function runFix() {
  return runFixAt(BASE, 'team');
}

console.log('\n[DF1] doctor --fix 安全修复');
const { result, json } = runFix();
check('DF1 输出 JSON', json !== null && Array.isArray(json.results), (result.stderr || result.stdout || '').trim().slice(0, 200));
check('DF1 返回 fixes 列表', json && Array.isArray(json.fixes) && json.fixes.length > 0, JSON.stringify(json && json.fixes));
check('DF1 创建 secrets/<role>', existsSync(path.join(HOME, 'secrets', 'coder')));
check('DF1 创建 logs', existsSync(path.join(HOME, 'logs')));
check('DF1 创建 experts', existsSync(path.join(HOME, 'experts')));
check('DF1 清理失效链接', (() => { try { lstatSync(brokenLink); return false; } catch { return true; } })());
const patch = readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8');
const blocks = patch.split(/- id: /);
const panelBlock = blocks.find((block) => block.startsWith('mmcas-panel')) || '';
const otherBlock = blocks.find((block) => block.startsWith('other')) || '';
check('DF1 删除 stale port', !/^\s{4}port:/m.test(panelBlock), panelBlock);
check('DF1 保留 mmcas-panel', /id: mmcas-panel/.test(patch));
check('DF1 保留其他配置', /id: other/.test(patch) && /keep: yes/.test(patch));
check('DF1 保留其他插件 port', /port: 1234/.test(otherBlock), otherBlock);
check('DF1 从 example 创建 providers.yaml', existsSync(path.join(BASE, 'config', 'providers.yaml'))
  && readFileSync(path.join(BASE, 'config', 'providers.yaml'), 'utf8') === readFileSync(path.join(BASE, 'config', 'providers.example.yaml'), 'utf8'));
const plan = JSON.parse(readFileSync(path.join(BASE, 'config', 'install-plan.json'), 'utf8'));
check('DF1 install-plan 补 mmcasVersion', plan.mmcasVersion === '2.0.0', JSON.stringify(plan));
check('DF1 install-plan 补 needsAdmin', typeof plan.needsAdmin === 'boolean');
check('DF1 install-plan 补 steps', plan.steps && typeof plan.steps === 'object' && plan.steps.tailscale && plan.steps.sync);
check('DF1 install-plan 补 createdAt', typeof plan.createdAt === 'string' && !Number.isNaN(Date.parse(plan.createdAt)));
check('DF1 不写 secret 值', !JSON.stringify(plan).includes('sk-'));
check('DF1 workspace 内容保留', existsSync(path.join(BASE, 'workspace', 'keep-me.md')));
check('DF1 git remote 保留', readFileSync(path.join(BASE, 'workspace', '.git', 'config'), 'utf8').includes('git@example.com:team/ws.git'));
check('DF1 secrets 目录无文件', existsSync(path.join(HOME, 'secrets', 'coder')) && readdirSync(path.join(HOME, 'secrets', 'coder')).length === 0);

console.log('\n[DF2] 二次运行幂等');
const second = runFix();
check('DF2 第二次 fixes 为空', second.json && Array.isArray(second.json.fixes) && second.json.fixes.length === 0, JSON.stringify(second.json && second.json.fixes));
check('DF2 providers 未被覆盖', readFileSync(path.join(BASE, 'config', 'providers.yaml'), 'utf8') === readFileSync(path.join(BASE, 'config', 'providers.example.yaml'), 'utf8'));
check('DF2 install-plan 未被改动', JSON.parse(readFileSync(path.join(BASE, 'config', 'install-plan.json'), 'utf8')).createdAt === plan.createdAt);

console.log('\n[DF3] solo 模式不写 team 配置');
{
  const soloBase = path.join(ROOT, 'solo-install');
  const soloHome = path.join(ROOT, 'solo-home');
  mkdirSync(path.join(soloBase, 'config'), { recursive: true });
  writeFileSync(path.join(soloBase, 'config', 'providers.example.yaml'), 'providers:\n  - id: deepseek\n    api_key: sk-your-key-here\n');
  writeFileSync(path.join(soloBase, 'config', 'install-plan.json'), JSON.stringify({ schemaVersion: 1, mode: 'solo', role: 'modeler' }, null, 2));
  const result = spawnSync(process.execPath, [CLI, '--fix', '--json', '--mode', 'solo', soloBase], {
    encoding: 'utf8',
    env: { ...process.env, MMCAS_HOME: soloHome, MMCAS_DSH_HOME: path.join(soloHome, 'dsh-home') },
    timeout: 30000,
  });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  check('DF3 输出 JSON', json !== null, (result.stderr || result.stdout || '').slice(0, 160));
  check('DF3 不创建 providers.yaml', !existsSync(path.join(soloBase, 'config', 'providers.yaml')));
  check('DF3 不创建 secrets', !existsSync(path.join(soloHome, 'secrets')));
  check('DF3 不创建 experts', !existsSync(path.join(soloHome, 'experts')));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
