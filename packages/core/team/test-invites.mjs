#!/usr/bin/env node
import { createInvite, claimInvite, inviteBundle, invitesDoctor, normalizeInvites, DEFAULT_INVITES } from './invites.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}

const team = { repo: 'git@example/invites.git', tailscale: { enabled: true }, transport: { profile: 'tailscale-hybrid' } };

console.log('\n[IV1] 创建/哈希');
{
  const created = createInvite(DEFAULT_INVITES, { role: 'coder', createdBy: 'modeler', ttlHours: 24, now: Date.parse('2026-11-16T10:00:00Z') });
  check('IV1 创建成功', created.ok === true && !!created.token && created.token.length > 20, JSON.stringify(created.error || ''));
  check('IV1 只存哈希', created.invites.invites[0].codeHash !== created.token && /^[a-f0-9]{64}$/.test(created.invites.invites[0].codeHash));
  check('IV1 TTL/角色', created.invites.invites[0].role === 'coder' && created.invites.invites[0].expiresAt === '2026-11-17T10:00:00.000Z', JSON.stringify(created.invites.invites[0]));
  check('IV1 非法角色', createInvite(DEFAULT_INVITES, { role: 'nobody' }).ok === false);
  check('IV1 captain 默认禁止', createInvite(DEFAULT_INVITES, { role: 'modeler', captain: true }).ok === false);
  const bundle = inviteBundle(created.invite, created.token, team);
  check('IV1 bundle', bundle.role === 'coder' && bundle.repo === team.repo && bundle.transportProfile === 'tailscale-hybrid', JSON.stringify(bundle));
}

console.log('\n[IV2] 认领/一次性/冲突');
{
  const created = createInvite(DEFAULT_INVITES, { role: 'coder', createdBy: 'modeler', ttlHours: 24, now: Date.now() });
  let result = claimInvite({ invites: created.invites, roster: DEFAULT_INVITES, token: created.token, device: 'dev-a', person: 'A' });
  check('IV2 凭码认领', result.ok === true && result.member.role === 'coder' && result.invites.invites[0].usedAt, JSON.stringify(result.error || ''));
  const first = result;
  result = claimInvite({ invites: first.invites, roster: first.roster, token: created.token, device: 'dev-b' });
  check('IV2 一次性', result.ok === false && /已使用/.test(result.error || ''), JSON.stringify(result));
  const created2 = createInvite(DEFAULT_INVITES, { role: 'coder', createdBy: 'modeler', ttlHours: 24, now: Date.now() });
  result = claimInvite({ invites: created2.invites, roster: first.roster, token: created2.token, device: 'dev-b' });
  check('IV2 角色冲突', result.ok === false && result.conflict === true, JSON.stringify(result));
  const created3 = createInvite(DEFAULT_INVITES, { role: 'writer', createdBy: 'modeler', ttlHours: 24, now: Date.now() });
  result = claimInvite({ invites: created3.invites, roster: first.roster, token: created3.token, device: 'dev-b', person: 'B' });
  check('IV2 另一角色', result.ok === true && result.roster.members.some((m) => m.role === 'writer' && m.device === 'dev-b'), JSON.stringify(result.error || ''));
}

console.log('\n[IV3] 过期/captain');
{
  const old = createInvite(DEFAULT_INVITES, { role: 'writer', createdBy: 'modeler', ttlHours: 1, now: Date.now() - 2 * 3600 * 1000 });
  let result = claimInvite({ invites: old.invites, roster: DEFAULT_INVITES, token: old.token, device: 'dev-a' });
  check('IV3 过期拒绝', result.ok === false && /过期/.test(result.error || ''), JSON.stringify(result));
  const cap = createInvite(DEFAULT_INVITES, { role: 'modeler', createdBy: 'modeler', captain: true, allowCaptain: true, ttlHours: 24, now: Date.now() });
  check('IV3 captain 邀请可创建', cap.ok === true, JSON.stringify(cap.error || ''));
  result = claimInvite({ invites: cap.invites, roster: DEFAULT_INVITES, token: cap.token, device: 'dev-a' });
  check('IV3 captain 需确认', result.ok === false && /confirmCaptain/.test(result.error || ''), JSON.stringify(result));
  result = claimInvite({ invites: cap.invites, roster: DEFAULT_INVITES, token: cap.token, device: 'dev-a', confirmCaptain: true });
  check('IV3 captain 认领', result.ok === true && result.member.captain === true, JSON.stringify(result.error || ''));
}

console.log('\n[IV4] 体检');
{
  const created = createInvite(DEFAULT_INVITES, { role: 'coder', createdBy: 'modeler', ttlHours: 24, now: Date.now() });
  const doctor = invitesDoctor(created.invites);
  check('IV4 active', doctor.ok === true && doctor.active === 1 && doctor.used === 0, JSON.stringify(doctor));
  const normalized = normalizeInvites({ invites: [{ id: 'x', codeHash: 'bad', role: 'nope' }] });
  check('IV4 过滤损坏项', normalized.invites.length === 0, JSON.stringify(normalized));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
