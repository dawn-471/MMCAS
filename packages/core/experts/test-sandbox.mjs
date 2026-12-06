#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { prepareSandbox, readReport, writeExpertReport } from './sandbox.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-expert-sandbox-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function write(rel, content) {
  const file = path.join(ROOT, 'ws', rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}
write('tasks/T-001.md', '---\nid: T-001\n---\n');
write('memory/coder/2026-11-15.md', '## 10:00\nnote\n');
write('workspace/modeling/model.md', 'model text');
write('workspace/code/a.py', 'print(1)');
write('workspace/code/plot.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
write('workspace/code/big.md', 'x'.repeat(100));

console.log('\n[SB1] prepare');
{
  const sandbox = prepareSandbox(path.join(ROOT, 'ws'), path.join(ROOT, 'sandbox'), 'job-1', { maxFileBytes: 50 });
  check('SB1 dir', existsSync(sandbox.dir));
  check('SB1 tasks 复制', existsSync(path.join(sandbox.dir, 'tasks', 'T-001.md')));
  check('SB1 memory 复制', existsSync(path.join(sandbox.dir, 'memory', 'coder', '2026-11-15.md')));
  check('SB1 code 文本复制', existsSync(path.join(sandbox.dir, 'workspace', 'code', 'a.py')));
  check('SB1 二进制跳过', !existsSync(path.join(sandbox.dir, 'workspace', 'code', 'plot.png')));
  check('SB1 超大跳过', !existsSync(path.join(sandbox.dir, 'workspace', 'code', 'big.md')));
  check('SB1 files/chars', sandbox.files >= 3 && sandbox.chars > 0, JSON.stringify(sandbox));
}

console.log('\n[SB2] report');
{
  const sandbox = path.join(ROOT, 'sandbox', 'job-2');
  mkdirSync(sandbox, { recursive: true });
  check('SB2 无报告', readReport(sandbox) === '');
  writeFileSync(path.join(sandbox, 'report.md'), 'findings\n');
  check('SB2 readReport', readReport(sandbox) === 'findings');
  const file = writeExpertReport(path.join(ROOT, 'ws'), 'reviewer', 'model', 'REV-123456', 'A/B/C findings', { cardId: 'T-001', model: 'm', sessionId: 's' });
  check('SB2 报告落 audit', existsSync(file) && file.includes(path.join('workspace', 'audit')), file);
  const text = readFileSync(file, 'utf8');
  check('SB2 header/正文', /# Reviewer · model/.test(text) && /A\/B\/C findings/.test(text) && /card: T-001/.test(text));
  const guide = writeExpertReport(path.join(ROOT, 'ws'), 'guide', 'direction', 'GUI-1', 'routes');
  check('SB2 guide 落 guidance', existsSync(guide) && guide.includes(path.join('workspace', 'guidance')), guide);
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
