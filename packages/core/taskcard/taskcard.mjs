#!/usr/bin/env node
/**
 * MMCAS taskcard v5 —— 任务卡状态机护栏（三态 + 角色前缀卡号 + captain）
 *
 * 用法:
 *   node taskcard.mjs validate <tasksDir> [--as <role>]
 *   node taskcard.mjs update <tasksDir> <id> <to-status> [--reason <原因>] [--as <role>]
 *   node taskcard.mjs list <tasksDir>
 *   node taskcard.mjs create <tasksDir> <title> --owner <role> --priority <P0|P1|P2>
 *        [--deps <T-001,T-C002>] [--desc <text>] [--as <role>]
 *   node taskcard.mjs create <tasksDir> <title> --from <role> [--owner <role>]
 *        [--desc <text>] [--evidence <证据>] [--as <role>]   # 回程/问题卡
 *   node taskcard.mjs edit <tasksDir> <id> [--title <t>] [--owner <role>]
 *        [--priority <P0|P1|P2>] [--deps <ids>] [--desc <t>] [--as <role>]
 *   node taskcard.mjs delete <tasksDir> <id> [--force] [--as <role>]
 *   node taskcard.mjs report <tasksDir> <id> --as <role> --state <state>
 *        [--question <问题>] [--evidence <证据>] [--note <说明>]
 *
 * 团队模式由 <workspace>/team.json 决定：
 *   - 缺失 = legacy：captain=modeler，modeler-only 建卡/改任意卡；卡号 T-001 递增。
 *   - equal：三角色可建卡；新卡号按创建者前缀 T-M001/T-C001/T-W001；captain 可兜底。
 * 旧 T-001 在两种模式下都合法。行为细节见 specs/task-card.md v5。
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import {
  ROLES,
  EXPERT_ROLES,
  ROLE_BY_PREFIX,
  capabilities,
  nextCardId,
  normalizeTeam,
  parseCardId,
  readTeam,
  sortCards,
  teamPathForTasks,
} from '../team/team.mjs';
import { REPORT_STATES, openAttention } from './stage.mjs';

const VALID_STATUS = ['todo', 'doing', 'done'];
const VALID_PRIORITY = ['P0', 'P1', 'P2'];
const WIP_LIMIT = Math.max(parseInt(process.env.MMCAS_WIP_LIMIT || '0', 10) || 0, 0);
const TRANSITIONS = {
  todo: ['doing'],
  doing: ['done', 'todo'],
  done: ['todo'],
};

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : null;
}

function actorRole() {
  const value = String(arg('as') || process.env.MMCAS_ROLE || 'modeler').trim();
  if (!ROLES.includes(value)) throw new Error(`非法 --as: ${value}（modeler|coder|writer）`);
  return value;
}

function loadTeam(tasksDir) {
  const info = readTeam(path.dirname(path.resolve(tasksDir)));
  if (info.error) throw new Error(`team.json 非法（${teamPathForTasks(tasksDir)}）：${info.error}`);
  return { ...info, team: normalizeTeam(info.team) };
}

function parseCard(file) {
  const text = readFileSync(file, 'utf8');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return { id: path.basename(file, '.md'), valid: false, error: '缺少 frontmatter' };
  const fm = {};
  for (const line of match[1].split('\n')) {
    const kv = line.split(':');
    if (kv.length >= 2) fm[kv[0].trim()] = kv.slice(1).join(':').trim();
  }
  const idInfo = parseCardId(fm.id || path.basename(file, '.md'));
  const ok = VALID_STATUS.includes(fm.status);
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').trim();
  return {
    ...fm,
    id: fm.id || path.basename(file, '.md'),
    file,
    body,
    valid: ok && !!idInfo,
    error: !ok ? `非法状态: ${fm.status}` : !idInfo ? `非法卡号: ${fm.id}` : null,
  };
}

function loadCards(tasksDir) {
  if (!existsSync(tasksDir)) return [];
  return readdirSync(tasksDir).filter((file) => file.endsWith('.md') && file !== 'README.md')
    .map((file) => parseCard(path.join(tasksDir, file)));
}

function parseDeps(card) {
  return (card.deps || '').replace(/[\[\]']/g, '').split(',').map((item) => item.trim()).filter(Boolean);
}

function parseDepsArg(value) {
  if (value === null || value === undefined) return null;
  return String(value).replace(/[\[\]']/g, '').split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean);
}

function checkTransition(card, to, allCards, options) {
  if (!VALID_STATUS.includes(to)) return { ok: false, reason: `目标状态非法: ${to}` };
  if (!card.valid) return { ok: false, reason: card.error };
  const allowed = TRANSITIONS[card.status] || [];
  if (!allowed.includes(to)) return { ok: false, reason: `非法迁移: ${card.status} -> ${to}（允许: ${allowed.join(', ') || '无'}）` };
  if (to === 'doing' && card.status === 'todo') {
    const deps = parseDeps(card);
    const pending = deps.filter((dep) => {
      const found = (allCards || []).find((item) => item.id === dep);
      return !found || found.status !== 'done';
    });
    if (pending.length) return { ok: false, reason: `依赖未完成，等待: ${pending.join(', ')}` };
    const doingCount = (allCards || []).filter((item) => item.status === 'doing' && item.owner === card.owner).length;
    if (WIP_LIMIT > 0 && doingCount >= WIP_LIMIT) return { ok: false, reason: `WIP 超限：${card.owner} 已有 ${doingCount} 个进行中任务（上限 ${WIP_LIMIT}）` };
  }
  if (to === 'todo' && card.status === 'done') {
    const reason = String((options && options.reason) || '').trim();
    if (!reason) return { ok: false, reason: '打回必须填写原因（--reason <原因>）' };
    const dependents = (allCards || []).filter((item) => item.id !== card.id && parseDeps(item).includes(card.id) && item.status !== 'todo');
    return { ok: true, reason: '', warning: dependents.length ? `打回影响已开始的下游卡：${dependents.map((item) => item.id).join(', ')}（请评估是否连带重做）` : '' };
  }
  return { ok: true, reason: '' };
}

function appendReworkNote(text, reason) {
  const line = `- ${new Date().toISOString().slice(0, 10)} 打回：${reason}`;
  if (/## 批注\s*\n/.test(text)) return text.replace(/(## 批注\s*\n)/, `$1${line}\n`);
  return text.trimEnd() + `\n\n## 批注\n${line}\n`;
}

function localStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function appendReportLine(text, line) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((item) => /^##\s*进度记录\s*$/.test(item));
  if (start >= 0) {
    let end = lines.length;
    for (let index = start + 1; index < lines.length; index++) {
      if (/^##\s+/.test(lines[index])) { end = index; break; }
    }
    while (end > start + 1 && lines[end - 1].trim() === '') end--;
    lines.splice(end, 0, line);
    return lines.join('\n');
  }
  const annotation = lines.findIndex((item) => /^##\s*批注\s*$/.test(item));
  if (annotation >= 0) {
    lines.splice(annotation, 0, '## 进度记录', line, '');
    return lines.join('\n');
  }
  return text.trimEnd() + `\n\n## 进度记录\n${line}\n`;
}

function bumpRework(text) {
  if (/^rework: \d+$/m.test(text)) return text.replace(/^rework: (\d+)$/m, (match, count) => `rework: ${Number(count) + 1}`);
  if (/^deps: .*$/m.test(text)) return text.replace(/^(deps: .*)$/m, `$1\nrework: 1`);
  return text.replace(/^(updated: .*)$/m, `$1\nrework: 1`);
}

function assertCanModify(team, actor, card, action) {
  const caps = capabilities(team, actor);
  if (caps.changeAnyCard || card.owner === actor) return caps;
  throw new Error(`仅 ${card.owner} 或 captain 可${action} ${card.id}（当前角色 ${actor}）`);
}

function assertCanCreate(team, actor) {
  const caps = capabilities(team, actor);
  if (!caps.createCard) throw new Error(`创建正式卡需要 captain 权限或 equal 模式（当前角色 ${actor}）`);
  return caps;
}

const command = process.argv[2];
const dir = process.argv[3];
if (!command || !dir) {
  console.error('用法: taskcard validate|list|create|edit|delete <tasksDir> 或 taskcard update <tasksDir> <id> <to-status>');
  process.exit(2);
}

try {
  if (command === 'list') {
    const cards = sortCards(loadCards(dir));
    for (const card of cards) {
      console.log(`  ${String(card.id).padEnd(10)} [${(card.priority || '-').padEnd(2)}] [${card.status}]  ${card.title || '(无标题)'}  owner=${card.owner || '-'}`);
    }
    process.exit(0);
  }

  if (command === 'validate') {
    const cards = loadCards(dir);
    const teamInfo = loadTeam(dir);
    const team = teamInfo.team;
    const ids = new Set(cards.map((card) => card.id));
    let fail = 0;
    if (!ROLES.includes(team.captain)) { console.log(`FAIL team.json: 非法 captain ${team.captain}`); fail++; }
    for (const card of cards) {
      if (!card.valid) { console.log(`FAIL ${card.id}: ${card.error}`); fail++; }
      if (path.basename(card.file, '.md') !== card.id) { console.log(`FAIL ${card.id}: 文件名与 id 不一致`); fail++; }
      if (card.owner && !ROLES.includes(card.owner)) { console.log(`FAIL ${card.id}: 非法 owner: ${card.owner}`); fail++; }
      const createdBy = card.createdBy || card.origin;
      if (createdBy && !ROLES.includes(createdBy) && !EXPERT_ROLES.includes(createdBy)) {
        console.log(`FAIL ${card.id}: 非法 createdBy/origin: ${createdBy}`); fail++;
      }
      if (card.priority && !VALID_PRIORITY.includes(card.priority)) { console.log(`FAIL ${card.id}: 非法 priority: ${card.priority}`); fail++; }
      for (const dep of parseDeps(card)) {
        if (!ids.has(dep)) { console.log(`FAIL ${card.id}: 依赖不存在 ${dep}`); fail++; }
      }
    }
    const seen = new Set();
    for (const card of cards) {
      if (seen.has(card.id)) { console.log(`FAIL ${card.id}: 卡号重复`); fail++; }
      seen.add(card.id);
    }
    console.log(fail === 0 ? `OK 全部 ${cards.length} 张任务卡校验通过（mode=${team.permissions.mode}）` : `${fail} 项问题`);
    process.exit(fail === 0 ? 0 : 1);
  }

  if (command === 'report') {
    const id = process.argv[4];
    const state = String(arg('state') || '').trim();
    if (!REPORT_STATES.includes(state)) throw new Error(`非法 --state: ${state}（${REPORT_STATES.join('|')}）`);
    const actor = actorRole();
    const team = loadTeam(dir).team;
    const cards = loadCards(dir);
    const card = cards.find((item) => item.id === id);
    if (!card) throw new Error(`未找到任务卡: ${id}`);
    if (state === 'answer') {
      const attention = openAttention(card);
      if (!attention) throw new Error('当前没有未回答的 Attention');
      const text = String(arg('note') || arg('answer') || '').trim();
      if (!text) throw new Error('answer 需要 --note <回答>');
      let body = readFileSync(card.file, 'utf8');
      body = appendReportLine(body, `- ${localStamp()} [${actor}|answer] ${text}`);
      body = body.replace(/^updated: .*$/m, `updated: ${new Date().toISOString().slice(0, 10)}`);
      writeFileSync(card.file, body);
      console.log(`OK ${id} 已记录回答（${attention.role} 的 Attention）`);
      process.exit(0);
    }
    assertCanModify(team, actor, card, '追加报告');
    if (card.status === 'done') throw new Error('卡已完成；如需继续请先打回');
    const question = String(arg('question') || '').trim();
    const evidence = String(arg('evidence') || '').trim();
    const note = String(arg('note') || '').trim();
    if (state === 'waiting') {
      if (!question) throw new Error('waiting 需要 --question <一个具体问题>');
      if (openAttention(card)) throw new Error('已有未回答的 Attention；先回答或撤回');
    }
    const defaults = { progress: '进展', ready: '完成，待落 done', blocked: '受阻', failed: '失败', dropped: '无需处理' };
    const text = state === 'waiting'
      ? `问题：${question}${evidence ? ` 证据：${evidence}` : ''}${note ? ` ${note}` : ''}`
      : (note || evidence || defaults[state] || '');
    let body = readFileSync(card.file, 'utf8');
    body = appendReportLine(body, `- ${localStamp()} [${actor}|${state}] ${text}`);
    body = body.replace(/^updated: .*$/m, `updated: ${new Date().toISOString().slice(0, 10)}`);
    writeFileSync(card.file, body);
    console.log(`OK ${id} 已记录报告 [${state}]`);
    process.exit(0);
  }

  if (command === 'update') {
    const id = process.argv[4];
    const to = process.argv[5];
    const reason = arg('reason');
    const actor = actorRole();
    const team = loadTeam(dir).team;
    const cards = loadCards(dir);
    const card = cards.find((item) => item.id === id);
    if (!card) throw new Error(`未找到任务卡: ${id}`);
    assertCanModify(team, actor, card, '修改');
    const result = checkTransition(card, to, cards, { reason });
    if (!result.ok) { console.error(`拒绝: ${result.reason}`); process.exit(1); }
    let text = readFileSync(card.file, 'utf8');
    const updated = new Date().toISOString().slice(0, 10);
    text = text.replace(/^status: .*$/m, `status: ${to}`)
      .replace(/^updated: .*$/m, `updated: ${updated}`);
    if (card.status === 'done' && to === 'todo') {
      text = appendReworkNote(text, String(reason || '').trim());
      text = bumpRework(text);
    }
    writeFileSync(card.file, text);
    console.log(`OK ${id}: ${card.status} -> ${to}${result.warning ? '（注意：' + result.warning + '）' : ''}`);
    process.exit(0);
  }

  if (command === 'create') {
    const title = process.argv[4];
    const fromRole = arg('from');
    const actor = actorRole();
    const team = loadTeam(dir).team;
    if (!title) {
      console.error('用法: taskcard create <tasksDir> <标题> [--owner <role>] [--priority P0-P2] [--deps ids] [--desc 说明] [--from <role>] [--as <role>]');
      process.exit(2);
    }
    if (fromRole) {
      const fromCaps = capabilities(team, fromRole);
      if (!fromCaps.backCard) throw new Error(`回程卡来源角色非法: ${fromRole}（mode=${team.permissions.mode}）`);
      if (arg('priority') || arg('deps')) throw new Error('回程卡通道不接受 --priority/--deps（由护栏固定为 P1/无依赖）');
      if (arg('owner') && team.permissions.mode !== 'equal') throw new Error('legacy 回程卡不接受 --owner（owner 固定 captain/modeler）');
      const owner = String(arg('owner') || team.captain).trim();
      if (!ROLES.includes(owner)) throw new Error(`非法 owner: ${owner}`);
      const cards = loadCards(dir);
      const id = nextCardId(cards, team, fromRole);
      const today = new Date().toISOString().slice(0, 10);
      const desc = arg('desc') || '';
      const evidence = arg('evidence') || '';
      const card = `---\nid: ${id}\ntitle: ${title}\nstatus: todo\nspec: v5\nowner: ${owner}\ncreatedBy: ${fromRole}\npriority: P1\ncreated: ${today}\nupdated: ${today}\ndeps: []\norigin: ${fromRole}\n---\n## 问题描述\n${desc || title}\n\n## 证据引用\n${evidence || '（待补充）'}\n\n## 进度记录\n\n## 批注\n`;
      writeFileSync(path.join(dir, `${id}.md`), card);
      console.log(`OK 已创建回程卡 ${id}（origin=${fromRole} → owner=${owner}, P1）`);
      process.exit(0);
    }
    assertCanCreate(team, actor);
    const owner = arg('owner') || 'coder';
    const desc = arg('desc') || '';
    const priority = arg('priority') || 'P1';
    const deps = parseDepsArg(arg('deps')) || [];
    if (!ROLES.includes(owner)) throw new Error(`非法 owner: ${owner}`);
    if (!VALID_PRIORITY.includes(priority)) throw new Error(`非法 priority: ${priority}`);
    const cards = loadCards(dir);
    const knownIds = new Set(cards.map((card) => card.id));
    for (const dep of deps) {
      if (!knownIds.has(dep)) throw new Error(`依赖不存在: ${dep}`);
    }
    const id = nextCardId(cards, team, actor);
    const today = new Date().toISOString().slice(0, 10);
    const card = `---\nid: ${id}\ntitle: ${title}\nstatus: todo\nspec: v5\nowner: ${owner}\ncreatedBy: ${actor}\npriority: ${priority}\ncreated: ${today}\nupdated: ${today}\ndeps: [${deps.join(', ')}]\n---\n## 目标\n${desc || title}\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n`;
    writeFileSync(path.join(dir, `${id}.md`), card);
    console.log(`OK 已创建 ${id}（owner=${owner}${deps.length ? `, deps=[${deps.join(', ')}]` : ''}）`);
    process.exit(0);
  }

  if (command === 'edit') {
    const id = process.argv[4];
    const title = arg('title');
    const owner = arg('owner');
    const desc = arg('desc');
    const priority = arg('priority');
    const depsArg = arg('deps');
    const actor = actorRole();
    const team = loadTeam(dir).team;
    const cards = loadCards(dir);
    const card = cards.find((item) => item.id === id);
    if (!card) throw new Error(`未找到任务卡: ${id}`);
    const caps = assertCanModify(team, actor, card, '编辑');
    if (owner && !ROLES.includes(owner)) throw new Error(`非法 owner: ${owner}`);
    if (owner && !caps.changeAnyCard && owner !== card.owner) throw new Error('只有 captain 可改 owner');
    if (priority && !VALID_PRIORITY.includes(priority)) throw new Error(`非法 priority: ${priority}`);
    if (depsArg !== null) {
      const knownIds = new Set(cards.map((item) => item.id));
      for (const dep of parseDepsArg(depsArg)) {
        if (dep === id) throw new Error(`依赖不能指向自己: ${id}`);
        if (!knownIds.has(dep)) throw new Error(`依赖不存在: ${dep}`);
      }
    }
    if (!title && !owner && !desc && !priority && depsArg === null) {
      throw new Error('edit 至少需要一个 --title/--owner/--priority/--deps/--desc');
    }
    let text = readFileSync(card.file, 'utf8');
    const today = new Date().toISOString().slice(0, 10);
    if (title) text = text.replace(/^title: .*$/m, `title: ${title}`);
    if (owner) text = text.replace(/^owner: .*$/m, `owner: ${owner}`);
    if (priority) text = text.replace(/^priority: .*$/m, `priority: ${priority}`);
    if (depsArg !== null) text = text.replace(/^deps: .*$/m, `deps: [${parseDepsArg(depsArg).join(', ')}]`);
    if (desc) text = text.replace(/^## 目标\n[\s\S]*?(?=\n## 产出物)/, `## 目标\n${desc}`);
    text = text.replace(/^updated: .*$/m, `updated: ${today}`);
    writeFileSync(card.file, text);
    const fields = [title && 'title', owner && 'owner', priority && 'priority', depsArg !== null && 'deps', desc && 'desc'].filter(Boolean);
    console.log(`OK ${id} 已更新（${fields.join(', ')}）`);
    process.exit(0);
  }

  if (command === 'delete') {
    const id = process.argv[4];
    const force = process.argv.includes('--force');
    const actor = actorRole();
    const team = loadTeam(dir).team;
    const cards = loadCards(dir);
    const card = cards.find((item) => item.id === id);
    if (!card) throw new Error(`未找到任务卡: ${id}`);
    assertCanModify(team, actor, card, '删除');
    const dependents = cards.filter((item) => item.id !== id && parseDeps(item).includes(id));
    if (dependents.length && !force) {
      console.error(`拒绝: ${id} 被以下卡依赖，删除会造成依赖死锁: ${dependents.map((item) => item.id).join(', ')}`);
      console.error('（先解除其 deps，或确认无误后用 --force 强制删除）');
      process.exit(1);
    }
    unlinkSync(card.file);
    console.log(`OK 已删除 ${id}${dependents.length ? `（强制，${dependents.length} 张下游卡依赖已断）` : ''}`);
    process.exit(0);
  }

  console.error('未知命令');
  process.exit(2);
} catch (error) {
  console.error('拒绝: ' + String(error && error.message ? error.message : error));
  process.exit(1);
}
