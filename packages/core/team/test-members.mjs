#!/usr/bin/env node
import { normalizeMembers, validateMembers, claimMember, membersDoctor, DEFAULT_MEMBERS, setMemberToken, tokenHash, tokenHashes, roleForTokenHash } from './members.mjs';

let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}

console.log('\n[MB1] 归一化/校验');
{
  const empty = normalizeMembers();
  check('MB1 默认空 roster', empty.version === 1 && empty.members.length === 0);
  const roster = normalizeMembers({ members: [
    { device: 'dev-a', person: 'A', role: 'coder', captain: true, joinedAt: '2026-11-16' },
    { device: '', role: 'writer' },
    { device: 'dev-b', role: 'nope' },
  ] });
  check('MB1 过滤非法项', roster.members.length === 1 && roster.members[0].role === 'coder', JSON.stringify(roster));
  check('MB1 空 roster 合法', validateMembers(DEFAULT_MEMBERS).ok === true);
  const dup = { version: 1, members: [
    { device: 'a', role: 'coder' },
    { device: 'b', role: 'coder' },
    { device: 'a', role: 'writer' },
  ] };
  const checkDup = validateMembers(dup);
  check('MB1 重复 role/device', checkDup.ok === false && checkDup.errors.some((e) => /role/.test(e)) && checkDup.errors.some((e) => /device/.test(e)), JSON.stringify(checkDup.errors));
  const twoCaptains = validateMembers({ version: 1, members: [
    { device: 'a', role: 'coder', captain: true },
    { device: 'b', role: 'writer', captain: true },
  ] });
  check('MB1 双 captain 拒绝', twoCaptains.ok === false && twoCaptains.errors.some((e) => /captain/.test(e)));
}

console.log('\n[MB2] 认领/冲突/强制');
{
  let result = claimMember(DEFAULT_MEMBERS, { device: 'dev-a', person: 'A', role: 'coder' });
  check('MB2 首人认领', result.ok === true && result.roster.members[0].role === 'coder', JSON.stringify(result.error || ''));
  result = claimMember(result.roster, { device: 'dev-b', role: 'coder' });
  check('MB2 角色冲突', result.ok === false && result.conflict === true, JSON.stringify(result));
  result = claimMember(result.roster, { device: 'dev-b', role: 'coder', force: true });
  check('MB2 force 覆盖', result.ok === true && result.roster.members.length === 1 && result.roster.members[0].device === 'dev-b', JSON.stringify(result.roster));
  result = claimMember(result.roster, { device: 'dev-b', person: 'B2', role: 'writer' });
  check('MB2 同设备改角色', result.ok === true && result.roster.members[0].role === 'writer', JSON.stringify(result.roster));
}

console.log('\n[MB3] captain 确认/转移');
{
  let result = claimMember(DEFAULT_MEMBERS, { device: 'dev-a', role: 'modeler', captain: true });
  check('MB3 captain 需确认', result.ok === false && /confirmCaptain/.test(result.error || ''), JSON.stringify(result));
  result = claimMember(DEFAULT_MEMBERS, { device: 'dev-a', role: 'modeler', captain: true, confirmCaptain: true });
  check('MB3 captain 确认后成功', result.ok === true && result.roster.members[0].captain === true, JSON.stringify(result.error || ''));
  const roster = {
    version: 1,
    members: [
      { device: 'dev-a', role: 'modeler', captain: true },
      { device: 'dev-b', role: 'coder' },
    ],
  };
  result = claimMember(roster, { device: 'dev-b', role: 'coder', captain: true, confirmCaptain: true });
  check('MB3 captain 转移', result.ok === true && result.roster.members.filter((m) => m.captain).length === 1 && result.roster.members.find((m) => m.captain).device === 'dev-b', JSON.stringify(result.roster));
}

console.log('\n[MB4] 配对体检');
{
  const team = { repo: 'git@x/y.git', tailscale: { enabled: true }, captain: 'coder' };
  let doctor = membersDoctor(team, DEFAULT_MEMBERS, { device: 'dev-a' });
  check('MB4 空 roster 提醒', doctor.ok === true && doctor.missing.length === 3 && doctor.checks.some((c) => c.id === 'local' && c.status === 'warn'), JSON.stringify(doctor.checks));
  const roster = { version: 1, members: [
    { device: 'dev-a', role: 'modeler' },
    { device: 'dev-b', role: 'coder', captain: true },
    { device: 'dev-c', role: 'writer' },
  ] };
  doctor = membersDoctor(team, roster, { device: 'dev-a' });
  check('MB4 三角色齐全', doctor.ok === true && doctor.missing.length === 0 && doctor.captain === 'coder', JSON.stringify(doctor.checks));
  doctor = membersDoctor({ ...team, captain: 'modeler' }, roster, { device: 'dev-a' });
  check('MB4 captain 不一致', doctor.ok === false && doctor.checks.some((c) => c.id === 'captain' && c.status === 'fail'), JSON.stringify(doctor.checks));
  doctor = membersDoctor(team, roster, { device: 'dev-z' });
  check('MB4 本机未认领', doctor.checks.some((c) => c.id === 'local' && c.status === 'warn'), JSON.stringify(doctor.checks));
}

console.log('\n[MB5] per-device token 哈希');
{
  const roster = { version: 1, members: [
    { device: 'dev-a', role: 'modeler' },
    { device: 'dev-b', role: 'coder' },
  ] };
  const updated = setMemberToken(roster, { device: 'dev-a', token: 'token-a' });
  check('MB5 写入哈希', updated.ok === true && updated.member.a2aTokenHash === tokenHash('token-a'), JSON.stringify(updated.member));
  check('MB5 按哈希查角色', roleForTokenHash(updated.roster, tokenHash('token-a')) === 'modeler');
  check('MB5 哈希映射', tokenHashes(updated.roster)[tokenHash('token-a')] === 'modeler', JSON.stringify(tokenHashes(updated.roster)));
  const cleared = setMemberToken(updated.roster, { device: 'dev-a', token: '' });
  check('MB5 清空哈希', cleared.ok === true && cleared.member.a2aTokenHash === '' && Object.keys(tokenHashes(cleared.roster)).length === 0);
  check('MB5 未认领设备拒绝', setMemberToken(roster, { device: 'dev-z', token: 'x' }).ok === false);
  check('MB5 哈希不进 validate 错误', validateMembers(updated.roster).ok === true);
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
process.exit(fail === 0 ? 0 : 1);
