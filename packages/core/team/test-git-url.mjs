#!/usr/bin/env node
import { validateGitUrl, validateGitRef } from './git-url.mjs';
import { probeRelay } from './relay.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}

console.log('\n[GU1] 合法 URL/本地路径');
for (const value of [
  'git@github.com:org/ws.git',
  'git@example/team.git',
  'ssh://git@github.com/org/ws.git',
  'ssh://relay',
  'https://github.com/org/ws.git',
  'file:///C:/tmp/relay.git',
  'C:\\tmp\\relay.git',
  '/tmp/relay.git',
  './relay.git',
  'relay.git',
]) {
  const result = validateGitUrl(value);
  check('GU1 ' + value, result.ok === true, result.error);
}

console.log('\n[GU2] 选项注入/危险协议');
for (const value of [
  '--upload-pack=calc',
  '-c core.sshCommand=calc',
  ' --upload-pack=calc',
  'ext::sh -c calc',
  'ssh://-oProxyCommand=calc/',
  'https://-evil.example/repo.git',
  'a\u0000b',
]) {
  const result = validateGitUrl(value);
  check('GU2 ' + JSON.stringify(value), result.ok === false, JSON.stringify(result));
}

console.log('\n[GU2b] 拒绝把凭据写进仓库 URL');
for (const value of [
  'https://token@github.com/org/ws.git',
  'https://oauth2:ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/org/ws.git',
  'http://user:pass@example.com/ws.git',
  'git://user@example.com/ws.git',
  'https://github.com/org/ws.git?access_token=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
]) {
  const result = validateGitUrl(value);
  check('GU2b ' + value.replace(/:[^/@]+@/, ':***@'), result.ok === false, JSON.stringify(result));
}
for (const value of ['git@github.com:org/ws.git', 'ssh://git@github.com/org/ws.git', 'https://github.com/org/ws.git']) {
  const result = validateGitUrl(value);
  check('GU2b 允许无密钥 URL ' + value, result.ok === true, result.error);
}

console.log('\n[GU3] 分支名校验');
for (const value of ['main', 'release/2.0', 'feat/v2']) {
  check('GU3 ' + value, validateGitRef(value).ok === true);
}
for (const value of ['--upload-pack=calc', '-c foo', '..\\evil', 'a..b', 'a//b', 'a.lock', '']) {
  check('GU3 reject ' + JSON.stringify(value), validateGitRef(value).ok === false);
}

console.log('\n[GU4] probeRelay 在 spawn 前拒绝注入');
const hostile = probeRelay({ url: '--upload-pack=calc', branch: 'main', timeoutMs: 1000 });
check('GU4 拒绝--upload-pack', hostile.ok === false && /- 开头|选项注入/.test(hostile.error), hostile.error);
const hostileBranch = probeRelay({ url: 'file:///tmp/relay.git', branch: '--upload-pack=calc', timeoutMs: 1000 });
check('GU4 拒绝恶意 branch', hostileBranch.ok === false && /分支/.test(hostileBranch.error), hostileBranch.error);

console.log(`\n==== ${pass} passed, ${fail} failed ====`);
process.exit(fail ? 1 : 0);
