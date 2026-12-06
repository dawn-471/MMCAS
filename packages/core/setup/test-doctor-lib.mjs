#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from './doctor-lib.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-doctor-lib-'));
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

// minimal install + profile fixtures
const plugin = path.join(BASE, 'pkg', 'plugins', 'dsh-panel-mmcas');
mkdirSync(plugin, { recursive: true });
writeFileSync(path.join(plugin, 'package.json'), JSON.stringify({ name: '@mmcas/dsh-panel', engines: { dsh: '>=0.2.1-rc.3 <0.3.0' } }, null, 2));
mkdirSync(path.join(BASE, 'workspace', '.git'), { recursive: true });
mkdirSync(path.join(HOME, 'secrets', 'coder'), { recursive: true });
writeFileSync(path.join(HOME, 'a2a-token.txt'), 'test-token\n');

const profile = path.join(DSH_HOME, 'profiles', 'web');
mkdirSync(profile, { recursive: true });
writeFileSync(path.join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-web',
  dependencies: { '@mmcas/dsh-panel': 'link:../../pkg/plugins/dsh-panel-mmcas' },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@mmcas/dsh-panel'] } },
}, null, 2));
writeFileSync(path.join(profile, 'cordis.patch.yml'), `- id: mmcas-panel
  config:
    workspaceDir: ${path.join(BASE, 'workspace').replace(/\\/g, '/')}
    role: coder
`);
mkdirSync(path.join(profile, 'node_modules', '@mmcas', 'dsh-panel'), { recursive: true });

console.log('\n[DOC1] runChecks 结构');
const result = await runChecks({ root: BASE, dshHome: DSH_HOME, mmcasHome: HOME, platform: process.platform, probe: false, mode: 'team' });
check('DOC1 返回 root', result.root === path.resolve(BASE), result.root);
check('DOC1 counts 三项数字', result.counts && ['ok', 'warn', 'fail'].every((key) => typeof result.counts[key] === 'number'), JSON.stringify(result.counts));
check('DOC1 results 非空数组', Array.isArray(result.results) && result.results.length > 0, String(result.results && result.results.length));
check('DOC1 每项有 id/level/message', result.results.every((item) => item.id && ['ok', 'warn', 'fail'].includes(item.level) && item.message), JSON.stringify(result.results.find((item) => !item.id || !item.message)));
check('DOC1 counts 与 results 一致', result.counts.ok === result.results.filter((item) => item.level === 'ok').length
  && result.counts.warn === result.results.filter((item) => item.level === 'warn').length
  && result.counts.fail === result.results.filter((item) => item.level === 'fail').length);
check('DOC1 包含 plugin-package', result.results.some((item) => item.id === 'plugin-package' && item.level === 'ok'));
check('DOC1 包含 profile-web', result.results.some((item) => item.id === 'profile-web' && item.level === 'ok'));
check('DOC1 包含 workspace', result.results.some((item) => item.id === 'workspace' && item.level === 'ok'));
check('DOC1 传入 mode 生效', result.mode === 'team', result.mode);

console.log('\n[DOC2] dshOnly 只跑 DSH 检查');
const dshOnly = await runChecks({ root: BASE, dshHome: DSH_HOME, mmcasHome: HOME, platform: process.platform, probe: false, dshOnly: true });
check('DOC2 返回结构完整', dshOnly.counts && Array.isArray(dshOnly.results));
check('DOC2 不包含插件检查', !dshOnly.results.some((item) => item.id === 'plugin-package'));
check('DOC2 只包含 dsh 前缀检查', dshOnly.results.every((item) => /^dsh[-]/.test(item.id)), JSON.stringify(dshOnly.results.map((item) => item.id)));

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
