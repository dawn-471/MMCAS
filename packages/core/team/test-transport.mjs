#!/usr/bin/env node
import { normalizeTransport, recommendTransport, validateTransport, transportDoctor, TRANSPORT_PROFILES } from './transport.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}

console.log('\n[TP1] presets 与归一化');
{
  const base = normalizeTransport();
  check('TP1 默认 github-only', base.profile === 'github-only' && base.factSource === 'github' && base.fastPath === 'none');
  const ts = normalizeTransport({ profile: 'tailscale-hybrid' });
  check('TP1 tailscale-hybrid 快路径', ts.fastPath === 'a2a' && ts.relay.enabled === false && ts.backupExportRequired === false);
  const rh = normalizeTransport({ profile: 'relay-hybrid', relay: { url: 'https://relay.example' } });
  check('TP1 relay-hybrid', rh.factSource === 'github' && rh.fastPath === 'relay' && rh.relay.enabled === true, JSON.stringify(rh));
  const ro = normalizeTransport({ profile: 'relay-only', relay: { url: 'https://relay.example' } });
  check('TP1 relay-only', ro.factSource === 'relay' && ro.backupExportRequired === true, JSON.stringify(ro));
  check('TP1 未知 profile 回退', normalizeTransport({ profile: 'nope' }).profile === 'github-only');
  const override = normalizeTransport({ profile: 'github-only', fastPath: 'a2a', relay: { enabled: true, url: 'http://r' } });
  check('TP1 高级覆盖', override.fastPath === 'a2a' && override.relay.enabled === true, JSON.stringify(override));
  check('TP1 profiles 元数据', Object.keys(TRANSPORT_PROFILES).length === 4 && TRANSPORT_PROFILES['relay-only'].experimental === true);
}

console.log('\n[TP2] 推荐');
{
  check('TP2 无依赖', recommendTransport({}) === 'github-only');
  check('TP2 repo+tailscale', recommendTransport({ repo: 'git@x/y.git', tailscale: true }) === 'tailscale-hybrid');
  check('TP2 repo+relay', recommendTransport({ repo: 'git@x/y.git', relay: 'https://relay' }) === 'relay-hybrid');
  check('TP2 relay-only', recommendTransport({ relay: 'https://relay' }) === 'relay-only');
  check('TP2 tailscale 无 repo', recommendTransport({ tailscale: true }) === 'github-only');
}

console.log('\n[TP3] 校验');
{
  let result = validateTransport({ repo: 'git@x/y.git', tailscale: { enabled: false }, transport: { profile: 'tailscale-hybrid' } });
  check('TP3 tailscale 必需', result.ok === false && result.errors.some((e) => /Tailscale/.test(e)), JSON.stringify(result.errors));
  result = validateTransport({ repo: 'git@x/y.git', tailscale: { enabled: true }, transport: { profile: 'tailscale-hybrid' } });
  check('TP3 tailscale-hybrid 合法', result.ok === true, JSON.stringify(result.errors));
  result = validateTransport({ repo: 'git@x/y.git', tailscale: { enabled: true }, transport: { profile: 'relay-hybrid' } });
  check('TP3 relay URL 必需', result.ok === false && result.errors.some((e) => /relay URL/.test(e)), JSON.stringify(result.errors));
  result = validateTransport({ repo: 'git@x/y.git', tailscale: { enabled: true }, transport: { profile: 'relay-hybrid', relay: { url: 'https://relay' } } });
  check('TP3 relay-hybrid 合法', result.ok === true, JSON.stringify(result.errors));
  result = validateTransport({ tailscale: { enabled: true }, transport: { profile: 'relay-only', relay: { url: 'https://relay' } } });
  check('TP3 relay-only 合法', result.ok === true, JSON.stringify(result.errors));
  check('TP3 relay-only 警告', result.warnings.some((w) => /实验性/.test(w)) && result.warnings.some((w) => /备份/.test(w)), JSON.stringify(result.warnings));
  result = validateTransport({ tailscale: { enabled: true }, transport: { profile: 'github-only' } });
  check('TP3 无 repo 警告', result.ok === true && result.warnings.some((w) => /Git 仓库/.test(w)), JSON.stringify(result.warnings));
}

console.log('\n[TP4] Doctor');
{
  let result = transportDoctor({
    repo: 'git@x/y.git',
    tailscale: { enabled: true },
    transport: { profile: 'tailscale-hybrid' },
  }, { a2a: true });
  check('TP4 hybrid 健康', result.ok === true && result.profile === 'tailscale-hybrid', JSON.stringify(result.checks));
  check('TP4 检查项', result.checks.some((c) => c.id === 'tailscale' && c.status === 'ok') && result.checks.some((c) => c.id === 'a2a' && c.status === 'ok'));
  result = transportDoctor({
    tailscale: { enabled: false },
    transport: { profile: 'relay-hybrid' },
  }, { a2a: false });
  check('TP4 relay 失败可见', result.ok === false && result.checks.some((c) => c.status === 'fail'), JSON.stringify(result.checks));
  check('TP4 推荐', result.recommended === 'github-only', result.recommended);
  result = transportDoctor({
    tailscale: { enabled: true },
    transport: { profile: 'relay-only', relay: { url: 'https://relay' }, backupExportRequired: true },
  });
  check('TP4 备份提醒', result.checks.some((c) => c.id === 'backup' && c.status === 'warn'), JSON.stringify(result.checks));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
