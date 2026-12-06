#!/usr/bin/env node
import { normalizeTransport, normalizeOverrides, validateTransport, transportDoctor } from './transport.mjs';
import { relayConfig, relayRemotes } from './relay.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}

const baseTeam = {
  repo: 'git@example/team.git',
  tailscale: { enabled: true },
  transport: {
    profile: 'relay-hybrid',
    relay: { url: 'ssh://relay', enabled: true },
    overrides: {},
  },
};

console.log('\n[TO1] overrides 规范化与生效');
{
  const overrides = normalizeOverrides({ github: false, tailscale: true, a2a: false, relay: true, syncHint: false, factSource: 'relay', fastPath: 'relay', junk: 1 });
  check('TO1 只保留白名单', !('junk' in overrides) && overrides.github === false && overrides.factSource === 'relay', JSON.stringify(overrides));
  const transport = normalizeTransport({
    profile: 'relay-hybrid',
    relay: { url: 'ssh://relay' },
    overrides: { relay: false, github: false, factSource: 'relay', fastPath: 'relay' },
  });
  check('TO1 relay 可关闭', transport.relay.enabled === false, JSON.stringify(transport));
  check('TO1 事实源/快路径覆盖', transport.factSource === 'relay' && transport.fastPath === 'relay', JSON.stringify(transport));
}

console.log('\n[TO2] 冲突校验');
{
  const badGithub = validateTransport({ ...baseTeam, transport: { ...baseTeam.transport, overrides: { github: false, factSource: 'github' } } });
  check('TO2 GitHub 事实源不能关闭 GitHub', badGithub.ok === false && badGithub.errors.some((e) => /事实源为 GitHub/.test(e)), JSON.stringify(badGithub.errors));
  const badA2A = validateTransport({ ...baseTeam, transport: { ...baseTeam.transport, overrides: { a2a: false, fastPath: 'a2a' } } });
  check('TO2 A2A 快路径不能关闭 A2A', badA2A.ok === false && badA2A.errors.some((e) => /快路径为 A2A/.test(e)), JSON.stringify(badA2A.errors));
  const badRelay = validateTransport({ ...baseTeam, transport: { ...baseTeam.transport, overrides: { relay: false, factSource: 'relay' } } });
  check('TO2 relay 事实源不能关闭 relay', badRelay.ok === false && badRelay.errors.some((e) => /事实源为 relay/.test(e)), JSON.stringify(badRelay.errors));
  const badTailscale = validateTransport({ ...baseTeam, transport: { ...baseTeam.transport, overrides: { tailscale: false } } });
  check('TO2 relay-hybrid 不能关闭 Tailscale', badTailscale.ok === false && badTailscale.errors.some((e) => /不能关闭 Tailscale/.test(e)), JSON.stringify(badTailscale.errors));
  const warningBackup = validateTransport({
    ...baseTeam,
    transport: { profile: 'relay-only', relay: { url: 'ssh://relay', enabled: true }, overrides: { backupExportRequired: false } },
  });
  check('TO2 relay-only 关闭备份仅警告', warningBackup.ok === true && warningBackup.warnings.some((w) => /备份/.test(w)), JSON.stringify(warningBackup.warnings));
}

console.log('\n[TO3] relayConfig / relayRemotes');
{
  const relay = relayConfig({ ...baseTeam, transport: { ...baseTeam.transport, overrides: { github: false } } });
  check('TO3 GitHub 关闭后不镜像', relay.mirror === '' && relay.githubEnabled === false && relay.fallback === false, JSON.stringify(relay));
  check('TO3 remotes 只剩 relay', relayRemotes(relay).join(',') === 'mmcas-relay', relayRemotes(relay).join(','));
  const disabled = relayConfig({ ...baseTeam, transport: { ...baseTeam.transport, overrides: { relay: false, factSource: 'github', fastPath: 'none' } } });
  check('TO3 relay 关闭后回落默认', disabled.enabled === false && relayRemotes(disabled).join(',') === 'origin', JSON.stringify(disabled));
  const only = relayConfig({ transport: { profile: 'relay-only', relay: { url: 'ssh://relay', enabled: true }, overrides: {} } });
  check('TO3 relay-only 不镜像', only.only === true && only.mirror === '' && relayRemotes(only).join(',') === 'mmcas-relay', JSON.stringify(only));
}

console.log('\n[TO4] Doctor 展示覆盖');
{
  const doctor = transportDoctor({ ...baseTeam, transport: { ...baseTeam.transport, overrides: { syncHint: false, a2a: false } } }, { a2a: true });
  check('TO4 overrides 可见', doctor.checks.some((c) => c.id === 'overrides'), JSON.stringify(doctor.checks));
  check('TO4 A2A 关闭告警', doctor.checks.some((c) => c.id === 'a2a' && c.status !== 'ok'), JSON.stringify(doctor.checks));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
