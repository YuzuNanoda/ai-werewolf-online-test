const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const ROOM_IDLE_MINUTES = Number(process.env.ROOM_IDLE_MINUTES || 360);
const ROOM_IDLE_MS = ROOM_IDLE_MINUTES * 60 * 1000;

const PUBLIC_DIR = path.join(__dirname, 'public');

const ROLE_LABELS = {
  werewolf: '狼人',
  villager: '平民',
  seer: '预言家',
  witch: '女巫',
  hunter: '猎人',
  idiot: '白痴',
};

const PRESETS = {
  classic8: {
    key: 'classic8',
    label: '经典 8 人局',
    description: '2 狼人 + 预言家 + 女巫 + 4 平民',
    totalSeats: 8,
    roles: ['werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager', 'villager', 'villager'],
    winRule: 'parity',
  },
  fast10: {
    key: 'fast10',
    label: '10 人速推局',
    description: '3 狼人 + 预言家 + 女巫 + 猎人 + 4 平民',
    totalSeats: 10,
    roles: ['werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'villager', 'villager', 'villager', 'villager'],
    winRule: 'parity',
  },
  standard12: {
    key: 'standard12',
    label: '12 人标准场',
    description: '4 狼人 + 预言家 + 女巫 + 猎人 + 白痴 + 4 平民',
    totalSeats: 12,
    roles: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'idiot', 'villager', 'villager', 'villager', 'villager'],
    winRule: 'edge',
  },
};

const AVATARS = ['🦊', '🐺', '🦁', '🐻', '🦅', '🐲', '🦄', '🐱', '🐼', '🐯', '🐸', '🐵', '🐰', '🐧', '🐙', '🐨'];
const BOT_BASE_NAMES = ['狐狸', '灰狼', '雄狮', '棕熊', '苍鹰', '飞龙', '独角兽', '花猫', '熊猫', '猛虎', '青蛙', '猴子', '兔子', '企鹅', '章鱼', '考拉'];
const BOT_STYLES = [
  { key: 'calm', label: '冷静分析派', opener: '我先盘一下逻辑。', closer: '先这样，后面看票型。', words: ['逻辑', '视角', '票型'] },
  { key: 'sharp', label: '嘴硬输出派', opener: '我直说了。', closer: '别再犹豫了。', words: ['狼味', '可疑', '不对劲'] },
  { key: 'funny', label: '搞笑整活派', opener: '我先把场子热一下。', closer: '但该投还是得投。', words: ['上票', '冲', '节目效果'] },
  { key: 'gentle', label: '温柔耐心派', opener: '我慢慢说，不急。', closer: '大家理性一点。', words: ['信息', '节奏', '观察'] },
  { key: 'elder', label: '老年说书派', opener: '老夫看人多年。', closer: '这话先记账。', words: ['经验', '神情', '站边'] },
  { key: 'otaku', label: '中二动漫派', opener: '命运的齿轮开始转动了。', closer: '今日便审判此人。', words: ['真相', '预兆', '审判'] },
];

const PHASE_LABELS = {
  lobby: '等待开始',
  night_wolves: '夜晚：狼人行动',
  night_seer: '夜晚：预言家查验',
  night_witch: '夜晚：女巫行动',
  day_discussion: '白天：讨论发言',
  day_vote: '白天：投票放逐',
  hunter_shot: '猎人开枪',
  ended: '游戏结束',
};

const PHASE_TIMEOUTS = {
  night_wolves: 45_000,
  night_seer: 20_000,
  night_witch: 25_000,
  day_discussion: 90_000,
  day_vote: 35_000,
  hunter_shot: 25_000,
};

const rooms = new Map();

function randomId(length = 24) {
  return crypto.randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
}

function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function uniqueRoomCode() {
  let code = randomRoomCode();
  while (rooms.has(code)) code = randomRoomCode();
  return code;
}

function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function clampText(value, maxLen) {
  return String(value || '').replace(/[<>]/g, '').trim().slice(0, maxLen);
}

function safeName(name) {
  const text = clampText(name, 12);
  return text || `玩家${Math.floor(Math.random() * 900 + 100)}`;
}

function now() {
  return Date.now();
}

function isoNow() {
  return new Date().toISOString();
}

function updateSeats(room) {
  room.players.forEach((player, index) => {
    player.seat = index + 1;
  });
}

function makePlayer({ name, isBot = false }) {
  const style = BOT_STYLES[Math.floor(Math.random() * BOT_STYLES.length)];
  const avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
  return {
    id: randomId(10),
    name,
    isBot,
    ready: isBot,
    authToken: isBot ? null : randomId(32),
    avatar,
    role: null,
    alive: true,
    canVote: true,
    revealedRole: null,
    styleKey: style.key,
    styleLabel: style.label,
    seerChecks: [],
    witchSaveAvailable: true,
    witchPoisonAvailable: true,
    idiotRevealed: false,
    disconnectedAt: null,
    lastSeenAt: now(),
  };
}

function nextBotName(room) {
  const used = new Set(room.players.map((p) => p.name));
  for (let round = 1; round < 100; round += 1) {
    for (const base of BOT_BASE_NAMES) {
      const candidate = `${base}${round}`;
      if (!used.has(candidate)) return candidate;
    }
  }
  return `机器人${room.players.length + 1}`;
}

function createRoom(hostName, presetKey = 'classic8') {
  const preset = PRESETS[presetKey] || PRESETS.classic8;
  const code = uniqueRoomCode();
  const host = makePlayer({ name: safeName(hostName), isBot: false });
  const room = {
    code,
    createdAt: now(),
    updatedAt: now(),
    hostPlayerId: host.id,
    presetKey: preset.key,
    status: 'lobby',
    phase: 'lobby',
    phaseStartedAt: null,
    phaseEndsAt: null,
    nightNumber: 0,
    dayNumber: 0,
    players: [host],
    feed: [],
    feedSeq: 1,
    botSchedule: [],
    publicClaims: [],
    suspicion: {},
    winner: null,
    endSummary: null,
    lastVoteSummary: null,
    pending: {
      wolves: { votes: {} },
      seer: { targetByPlayerId: {} },
      witch: { decisionByPlayerId: {} },
      vote: { votes: {} },
      hunter: null,
      nightResult: null,
    },
  };
  updateSeats(room);
  addFeed(room, { audience: 'public', type: 'system', text: `房间 ${code} 已创建，等待玩家加入。` });
  rooms.set(code, room);
  return { room, host };
}

function touchRoom(room) {
  room.updatedAt = now();
}

function addFeed(room, entry) {
  const item = {
    id: room.feedSeq++,
    at: isoNow(),
    audience: entry.audience || 'public',
    type: entry.type || 'system',
    text: clampText(entry.text, 600),
    senderId: entry.senderId || null,
    senderName: entry.senderName || null,
  };
  room.feed.push(item);
  if (room.feed.length > 220) room.feed = room.feed.slice(-220);
  touchRoom(room);
  return item;
}

function getPreset(room) {
  return PRESETS[room.presetKey] || PRESETS.classic8;
}

function getPlayer(room, playerId) {
  return room.players.find((player) => player.id === playerId) || null;
}

function getAlivePlayers(room) {
  return room.players.filter((player) => player.alive);
}

function getAliveWolves(room) {
  return room.players.filter((player) => player.alive && player.role === 'werewolf');
}

function getAliveGood(room) {
  return room.players.filter((player) => player.alive && player.role !== 'werewolf');
}

function getAliveVillagers(room) {
  return room.players.filter((player) => player.alive && player.role === 'villager');
}

function getAliveGods(room) {
  return room.players.filter((player) => player.alive && ['seer', 'witch', 'hunter', 'idiot'].includes(player.role));
}

function aliveOthers(room, playerId) {
  return room.players.filter((player) => player.alive && player.id !== playerId);
}

function countReadyHumans(room) {
  return room.players.filter((player) => !player.isBot && player.ready).length;
}

function allHumansReady(room) {
  const humans = room.players.filter((player) => !player.isBot);
  return humans.length > 0 && humans.every((player) => player.ready);
}

function addBot(room) {
  const preset = getPreset(room);
  if (room.status !== 'lobby') throw new Error('游戏已经开始，不能再加机器人');
  if (room.players.length >= preset.totalSeats) throw new Error('人数已满');
  const bot = makePlayer({ name: nextBotName(room), isBot: true });
  room.players.push(bot);
  updateSeats(room);
  addFeed(room, { audience: 'public', type: 'system', text: `${bot.name} 已加入房间。` });
  touchRoom(room);
  return bot;
}

function removeLastBot(room) {
  if (room.status !== 'lobby') throw new Error('游戏已经开始，不能删机器人');
  const index = [...room.players].reverse().findIndex((player) => player.isBot);
  if (index === -1) throw new Error('当前没有机器人可删');
  const actualIndex = room.players.length - 1 - index;
  const [removed] = room.players.splice(actualIndex, 1);
  updateSeats(room);
  addFeed(room, { audience: 'public', type: 'system', text: `${removed.name} 已移出房间。` });
  touchRoom(room);
  return removed;
}

function fillBotsToPreset(room) {
  const preset = getPreset(room);
  while (room.players.length < preset.totalSeats) addBot(room);
}

function clearGameData(room) {
  room.winner = null;
  room.endSummary = null;
  room.lastVoteSummary = null;
  room.publicClaims = [];
  room.suspicion = {};
  room.botSchedule = [];
  room.pending = {
    wolves: { votes: {} },
    seer: { targetByPlayerId: {} },
    witch: { decisionByPlayerId: {} },
    vote: { votes: {} },
    hunter: null,
    nightResult: null,
  };
  room.players.forEach((player) => {
    player.role = null;
    player.alive = true;
    player.canVote = true;
    player.revealedRole = null;
    player.seerChecks = [];
    player.witchSaveAvailable = true;
    player.witchPoisonAvailable = true;
    player.idiotRevealed = false;
    player.ready = player.isBot ? true : false;
  });
}

function resetRoomToLobby(room) {
  clearGameData(room);
  room.status = 'lobby';
  room.phase = 'lobby';
  room.phaseStartedAt = null;
  room.phaseEndsAt = null;
  room.nightNumber = 0;
  room.dayNumber = 0;
  room.feed = [];
  room.feedSeq = 1;
  addFeed(room, { audience: 'public', type: 'system', text: `房间已重置，重新回到大厅。` });
  touchRoom(room);
}

function assignRoles(room) {
  const preset = getPreset(room);
  const roles = shuffle(preset.roles);
  room.players.forEach((player, index) => {
    player.role = roles[index];
    player.revealedRole = null;
    player.alive = true;
    player.canVote = true;
    player.seerChecks = [];
    player.witchSaveAvailable = true;
    player.witchPoisonAvailable = true;
    player.idiotRevealed = false;
  });
}

function startPhase(room, phaseKey) {
  room.phase = phaseKey;
  room.phaseStartedAt = now();
  room.phaseEndsAt = PHASE_TIMEOUTS[phaseKey] ? now() + PHASE_TIMEOUTS[phaseKey] : null;
  room.botSchedule = [];
  touchRoom(room);
}

function scheduleBotAction(room, dueAt, playerId, kind) {
  room.botSchedule.push({ id: randomId(8), dueAt, playerId, kind, done: false });
}

function randomDelay(minMs, maxMs) {
  return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
}

function scoreTarget(room, targetId) {
  return Number(room.suspicion[targetId] || 0);
}

function bumpSuspicion(room, targetId, amount) {
  room.suspicion[targetId] = Number(room.suspicion[targetId] || 0) + amount;
}

function getStyle(player) {
  return BOT_STYLES.find((style) => style.key === player.styleKey) || BOT_STYLES[0];
}

function claimTextToInfo(text) {
  const cleaned = String(text || '');
  const info = [];
  if (/我是.?预言家/.test(cleaned)) info.push({ type: 'claim-role', role: 'seer' });
  if (/我是.?女巫/.test(cleaned)) info.push({ type: 'claim-role', role: 'witch' });
  if (/我是.?猎人/.test(cleaned)) info.push({ type: 'claim-role', role: 'hunter' });
  const wolfMatch = cleaned.match(/(\d+)号.*?(是狼人|像狼|查杀)/);
  if (wolfMatch) info.push({ type: 'claim-target', targetSeat: Number(wolfMatch[1]), result: 'wolf' });
  const goodMatch = cleaned.match(/(\d+)号.*?(是好人|金水)/);
  if (goodMatch) info.push({ type: 'claim-target', targetSeat: Number(goodMatch[1]), result: 'good' });
  return info;
}

function recordClaimsFromText(room, sender, text) {
  const claims = claimTextToInfo(text);
  claims.forEach((claim) => {
    if (claim.type === 'claim-role') {
      room.publicClaims.push({ byPlayerId: sender.id, bySeat: sender.seat, role: claim.role, at: now() });
    }
    if (claim.type === 'claim-target') {
      const target = room.players.find((player) => player.seat === claim.targetSeat);
      if (!target) return;
      room.publicClaims.push({
        byPlayerId: sender.id,
        bySeat: sender.seat,
        targetId: target.id,
        targetSeat: target.seat,
        result: claim.result,
        at: now(),
      });
      if (claim.result === 'wolf') bumpSuspicion(room, target.id, 1.6);
      if (claim.result === 'good') bumpSuspicion(room, target.id, -0.8);
    }
  });
}

function findLatestClaim(room, predicate) {
  for (let i = room.publicClaims.length - 1; i >= 0; i -= 1) {
    const item = room.publicClaims[i];
    if (predicate(item)) return item;
  }
  return null;
}

function getTopSuspicious(room, options, excludeIds = []) {
  const excluded = new Set(excludeIds);
  const sorted = [...options]
    .filter((player) => !excluded.has(player.id))
    .sort((a, b) => scoreTarget(room, b.id) - scoreTarget(room, a.id));
  return sorted[0] || null;
}

function chooseRandom(list) {
  if (!list.length) return null;
  return list[Math.floor(Math.random() * list.length)];
}

function getVisibleWolfMates(room, playerId) {
  return room.players.filter((player) => player.role === 'werewolf' && player.id !== playerId);
}

function botWolfTarget(room, wolf) {
  const candidates = room.players.filter((player) => player.alive && player.role !== 'werewolf');
  if (!candidates.length) return null;
  const seerClaim = findLatestClaim(room, (item) => item.role === 'seer');
  if (seerClaim) {
    const claimer = getPlayer(room, seerClaim.byPlayerId);
    if (claimer && claimer.alive && claimer.role !== 'werewolf') return claimer;
  }
  const topHuman = getTopSuspicious(room, candidates.filter((player) => !player.isBot));
  if (topHuman && Math.random() < 0.6) return topHuman;
  const topAny = getTopSuspicious(room, candidates);
  return topAny || chooseRandom(candidates);
}

function botSeerTarget(room, seer) {
  const checked = new Set(seer.seerChecks.map((item) => item.targetId));
  const candidates = room.players.filter((player) => player.alive && player.id !== seer.id && !checked.has(player.id));
  if (!candidates.length) return chooseRandom(room.players.filter((player) => player.alive && player.id !== seer.id));
  const suspicious = getTopSuspicious(room, candidates);
  return suspicious || chooseRandom(candidates);
}

function botWitchDecision(room, witch) {
  const result = room.pending.nightResult;
  const killTarget = result ? getPlayer(room, result.killTargetId) : null;
  const canSelfSave = room.nightNumber === 1;
  if (killTarget && witch.witchSaveAvailable) {
    const isSelf = killTarget.id === witch.id;
    const saveChance = isSelf ? (canSelfSave ? 0.7 : 0) : 0.55;
    if (Math.random() < saveChance) {
      return { mode: 'save', targetId: killTarget.id };
    }
  }
  if (witch.witchPoisonAvailable && room.dayNumber >= 1) {
    const candidates = room.players.filter((player) => player.alive && player.id !== witch.id);
    const top = getTopSuspicious(room, candidates);
    if (top && scoreTarget(room, top.id) >= 1.5 && Math.random() < 0.55) {
      return { mode: 'poison', targetId: top.id };
    }
  }
  return { mode: 'skip' };
}

function botVoteTarget(room, bot) {
  const aliveTargets = room.players.filter((player) => player.alive && player.id !== bot.id);
  if (!aliveTargets.length) return 'abstain';

  if (bot.role === 'seer') {
    const knownWolf = bot.seerChecks.find((item) => item.isWolf && (getPlayer(room, item.targetId) || {}).alive);
    if (knownWolf) return knownWolf.targetId;
  }

  if (bot.role !== 'werewolf') {
    const seerWolfClaim = findLatestClaim(room, (item) => item.result === 'wolf');
    if (seerWolfClaim) {
      const target = getPlayer(room, seerWolfClaim.targetId);
      if (target && target.alive && target.id !== bot.id) return target.id;
    }
  }

  if (bot.role === 'werewolf') {
    const candidates = aliveTargets.filter((player) => player.role !== 'werewolf');
    const target = getTopSuspicious(room, candidates) || chooseRandom(candidates);
    return target ? target.id : 'abstain';
  }

  const target = getTopSuspicious(room, aliveTargets) || chooseRandom(aliveTargets);
  return target ? target.id : 'abstain';
}

function botHunterTarget(room, hunter) {
  const candidates = room.players.filter((player) => player.alive && player.id !== hunter.id);
  const target = getTopSuspicious(room, candidates) || chooseRandom(candidates);
  return target ? target.id : null;
}

function generateBotSpeech(room, bot) {
  const style = getStyle(bot);
  const alive = room.players.filter((player) => player.alive && player.id !== bot.id);
  const top = getTopSuspicious(room, alive);
  const knownWolf = bot.role === 'seer'
    ? bot.seerChecks.find((item) => item.isWolf && (getPlayer(room, item.targetId) || {}).alive)
    : null;
  const knownGood = bot.role === 'seer'
    ? bot.seerChecks.find((item) => !item.isWolf && (getPlayer(room, item.targetId) || {}).alive)
    : null;

  let body = '';
  if (knownWolf) {
    const target = getPlayer(room, knownWolf.targetId);
    if (target) {
      body = `我是预言家，昨晚查了 ${target.seat}号，结果是狼人，今天优先出 ${target.seat} 号。`;
    }
  }
  if (!body && knownGood) {
    const target = getPlayer(room, knownGood.targetId);
    if (target) {
      body = `${target.seat} 号我觉得偏好，我更想看 ${top ? `${top.seat} 号` : '后置位'} 的发言和票型。`;
    }
  }
  if (!body && bot.role === 'werewolf') {
    body = top
      ? `${top.seat} 号现在狼味最重，站边和投票都不自然，我建议今天先上票 ${top.seat} 号。`
      : `我现在更看重发言顺序和票型，先听完再说。`;
  }
  if (!body && bot.role === 'witch') {
    body = top
      ? `${top.seat} 号我会重点盯着，今天别轻易散票。`
      : `信息还不够，先别急着冲票，听听后置位。`;
  }
  if (!body && bot.role === 'hunter') {
    body = top
      ? `${top.seat} 号给我的感觉最差，今天我会看他投谁。`
      : `我想先看谁在硬带节奏。`;
  }
  if (!body) {
    body = top
      ? `${top.seat} 号的发言、站边和票型都让我不太舒服，今天先重点看 ${top.seat} 号。`
      : `我先保留意见，等大家都聊过再定。`;
  }

  const flair = `${style.opener}${body}${style.closer}`;
  return flair.slice(0, 180);
}

function parseMajority(voteMap) {
  const tally = {};
  Object.values(voteMap).forEach((targetId) => {
    if (!targetId || targetId === 'abstain') return;
    tally[targetId] = (tally[targetId] || 0) + 1;
  });
  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return { winnerId: null, tally };
  const topVotes = entries[0][1];
  const topIds = entries.filter((item) => item[1] === topVotes).map((item) => item[0]);
  const winnerId = topIds.length === 1 ? topIds[0] : chooseRandom(topIds);
  return { winnerId, tally, topVotes, tiedIds: topIds };
}

function checkWinner(room) {
  const wolves = getAliveWolves(room).length;
  if (wolves === 0) return 'good';
  const good = getAliveGood(room).length;
  const preset = getPreset(room);
  if (preset.winRule === 'edge') {
    const villagers = getAliveVillagers(room).length;
    const gods = getAliveGods(room).length;
    if (villagers === 0 || gods === 0) return 'wolf';
    return null;
  }
  if (wolves >= good) return 'wolf';
  return null;
}

function finishGame(room, winner) {
  room.status = 'ended';
  room.phase = 'ended';
  room.phaseStartedAt = now();
  room.phaseEndsAt = null;
  room.winner = winner;
  room.players.forEach((player) => {
    player.revealedRole = player.role;
  });
  const label = winner === 'wolf' ? '狼人阵营获胜' : '好人阵营获胜';
  room.endSummary = label;
  addFeed(room, { audience: 'public', type: 'system', text: `游戏结束：${label}。点击“重新开一局”可回到大厅。` });
  touchRoom(room);
}

function maybeFinish(room) {
  const winner = checkWinner(room);
  if (winner) {
    finishGame(room, winner);
    return true;
  }
  return false;
}

function applyDeaths(room, deaths) {
  const ordered = [];
  deaths.forEach((death) => {
    const player = getPlayer(room, death.playerId);
    if (!player || !player.alive) return;
    player.alive = false;
    player.revealedRole = player.role;
    ordered.push({ ...death, player });
  });
  ordered.forEach((death) => {
    addFeed(room, {
      audience: 'public',
      type: 'system',
      text: `${death.player.seat}号 ${death.player.name} 出局，身份是【${ROLE_LABELS[death.player.role]}】。`,
    });
  });
  return ordered;
}

function maybeEnterHunterShot(room, deathList, nextFn) {
  const hunterDeath = deathList.find((item) => item.player.role === 'hunter' && item.cause !== 'poison');
  if (!hunterDeath) {
    nextFn();
    return;
  }
  room.pending.hunter = {
    shooterId: hunterDeath.player.id,
    source: hunterDeath.cause,
    next: nextFn,
    choice: null,
  };
  startPhase(room, 'hunter_shot');
  addFeed(room, { audience: 'public', type: 'system', text: `猎人 ${hunterDeath.player.seat}号 ${hunterDeath.player.name} 可以开枪带走一人。` });
  if (hunterDeath.player.isBot) {
    scheduleBotAction(room, now() + randomDelay(2500, 5000), hunterDeath.player.id, 'hunter-shot');
  }
}

function resolveHunterShot(room) {
  const pending = room.pending.hunter;
  if (!pending) return;
  const shooter = getPlayer(room, pending.shooterId);
  const target = pending.choice ? getPlayer(room, pending.choice) : null;
  const next = pending.next;
  room.pending.hunter = null;

  if (target && target.alive && shooter && shooter.id !== target.id) {
    addFeed(room, { audience: 'public', type: 'system', text: `猎人带走了 ${target.seat}号 ${target.name}。` });
    const deaths = applyDeaths(room, [{ playerId: target.id, cause: 'hunter' }]);
    maybeEnterHunterShot(room, deaths, () => {
      if (!maybeFinish(room)) next();
    });
    return;
  }

  addFeed(room, { audience: 'public', type: 'system', text: '猎人没有开枪。' });
  if (!maybeFinish(room)) next();
}

function enterNightWolves(room) {
  room.pending.wolves = { votes: {} };
  room.pending.seer = { targetByPlayerId: {} };
  room.pending.witch = { decisionByPlayerId: {} };
  room.pending.nightResult = null;
  room.nightNumber += 1;
  startPhase(room, 'night_wolves');
  addFeed(room, { audience: 'public', type: 'system', text: `第 ${room.nightNumber} 夜开始，天黑请闭眼。` });

  const wolves = getAliveWolves(room);
  wolves.forEach((wolf) => {
    if (wolf.isBot) scheduleBotAction(room, now() + randomDelay(2000, 4500), wolf.id, 'wolf-kill');
  });
}

function enterNightSeer(room) {
  room.pending.seer = { targetByPlayerId: {} };
  startPhase(room, 'night_seer');
  addFeed(room, { audience: 'public', type: 'system', text: '预言家请查验。' });
  const seer = room.players.find((player) => player.alive && player.role === 'seer');
  if (seer && seer.isBot) scheduleBotAction(room, now() + randomDelay(1500, 3500), seer.id, 'seer-check');
}

function enterNightWitch(room, killTargetId) {
  room.pending.nightResult = { killTargetId, saved: false, poisonedTargetId: null };
  room.pending.witch = { decisionByPlayerId: {} };
  startPhase(room, 'night_witch');
  const witch = room.players.find((player) => player.alive && player.role === 'witch');
  const target = killTargetId ? getPlayer(room, killTargetId) : null;
  addFeed(room, { audience: 'public', type: 'system', text: '女巫请行动。' });
  if (witch && target) {
    addFeed(room, {
      audience: `player:${witch.id}`,
      type: 'system',
      text: `今晚死亡信息：${target.seat}号 ${target.name} 被狼人刀中。`,
    });
  }
  if (witch && witch.isBot) scheduleBotAction(room, now() + randomDelay(2000, 4000), witch.id, 'witch-act');
}

function resolveNight(room) {
  const result = room.pending.nightResult || { killTargetId: null, saved: false, poisonedTargetId: null };
  const deaths = [];
  if (result.killTargetId && !result.saved) deaths.push({ playerId: result.killTargetId, cause: 'wolf' });
  if (result.poisonedTargetId && result.poisonedTargetId !== result.killTargetId) deaths.push({ playerId: result.poisonedTargetId, cause: 'poison' });

  if (!deaths.length) {
    addFeed(room, { audience: 'public', type: 'system', text: '昨夜是平安夜。' });
    room.dayNumber += 1;
    if (!maybeFinish(room)) enterDayDiscussion(room);
    return;
  }

  room.dayNumber += 1;
  const applied = applyDeaths(room, deaths);
  maybeEnterHunterShot(room, applied, () => {
    if (!maybeFinish(room)) enterDayDiscussion(room);
  });
}

function enterDayDiscussion(room) {
  startPhase(room, 'day_discussion');
  room.pending.vote = { votes: {} };
  addFeed(room, { audience: 'public', type: 'system', text: `天亮了，现在是第 ${room.dayNumber} 天发言阶段。` });

  const speakingBots = room.players.filter((player) => player.alive && player.isBot);
  let pointer = now() + 2500;
  speakingBots.forEach((bot) => {
    scheduleBotAction(room, pointer, bot.id, 'day-speech');
    pointer += randomDelay(2800, 4200);
  });
}

function enterDayVote(room) {
  room.pending.vote = { votes: {} };
  startPhase(room, 'day_vote');
  addFeed(room, { audience: 'public', type: 'system', text: '讨论结束，请所有存活玩家投票放逐。' });
  room.players.forEach((player) => {
    if (player.alive && player.canVote && player.isBot) {
      scheduleBotAction(room, now() + randomDelay(1800, 4800), player.id, 'day-vote');
    }
  });
}

function resolveDayVote(room) {
  const voteMap = room.pending.vote.votes || {};
  const result = parseMajority(voteMap);
  const summary = Object.entries(voteMap).map(([voterId, targetId]) => {
    const voter = getPlayer(room, voterId);
    const target = targetId === 'abstain' ? null : getPlayer(room, targetId);
    if (!voter) return null;
    return `${voter.seat}号→${target ? `${target.seat}号` : '弃票'}`;
  }).filter(Boolean);
  room.lastVoteSummary = summary;

  if (!result.winnerId || (result.tiedIds && result.tiedIds.length > 1)) {
    addFeed(room, { audience: 'public', type: 'system', text: `本轮平票或无人投票，无人被放逐。票型：${summary.join('，') || '无有效投票'}。` });
    if (!maybeFinish(room)) enterNightWolves(room);
    return;
  }

  const target = getPlayer(room, result.winnerId);
  if (!target || !target.alive) {
    if (!maybeFinish(room)) enterNightWolves(room);
    return;
  }

  addFeed(room, { audience: 'public', type: 'system', text: `投票结果：${summary.join('，') || '无有效投票'}。` });

  if (target.role === 'idiot' && !target.idiotRevealed) {
    target.idiotRevealed = true;
    target.canVote = false;
    target.revealedRole = 'idiot';
    addFeed(room, { audience: 'public', type: 'system', text: `${target.seat}号 ${target.name} 翻牌为【白痴】，本次不死，但之后不能再投票。` });
    if (!maybeFinish(room)) enterNightWolves(room);
    return;
  }

  const applied = applyDeaths(room, [{ playerId: target.id, cause: 'vote' }]);
  maybeEnterHunterShot(room, applied, () => {
    if (!maybeFinish(room)) enterNightWolves(room);
  });
}

function getPhaseActors(room) {
  if (room.phase === 'night_wolves') return getAliveWolves(room);
  if (room.phase === 'night_seer') return room.players.filter((player) => player.alive && player.role === 'seer');
  if (room.phase === 'night_witch') return room.players.filter((player) => player.alive && player.role === 'witch');
  if (room.phase === 'day_vote') return room.players.filter((player) => player.alive && player.canVote);
  if (room.phase === 'hunter_shot' && room.pending.hunter) {
    const shooter = getPlayer(room, room.pending.hunter.shooterId);
    return shooter ? [shooter] : [];
  }
  return [];
}

function maybeAdvancePhase(room) {
  if (room.status !== 'running') return;

  if (room.phase === 'night_wolves') {
    const wolves = getAliveWolves(room);
    const actedIds = Object.keys(room.pending.wolves.votes || {});
    const everyoneDone = wolves.every((wolf) => actedIds.includes(wolf.id));
    if (wolves.length === 0 || everyoneDone) {
      const voteMap = room.pending.wolves.votes || {};
      const result = parseMajority(voteMap);
      enterNightSeer(room);
      room.pending.nightResult = { killTargetId: result.winnerId, saved: false, poisonedTargetId: null };
    }
    return;
  }

  if (room.phase === 'night_seer') {
    const seers = room.players.filter((player) => player.alive && player.role === 'seer');
    const actedIds = Object.keys(room.pending.seer.targetByPlayerId || {});
    const everyoneDone = seers.every((seer) => actedIds.includes(seer.id));
    if (seers.length === 0 || everyoneDone) {
      const killTargetId = room.pending.nightResult ? room.pending.nightResult.killTargetId : null;
      enterNightWitch(room, killTargetId);
    }
    return;
  }

  if (room.phase === 'night_witch') {
    const witches = room.players.filter((player) => player.alive && player.role === 'witch');
    const actedIds = Object.keys(room.pending.witch.decisionByPlayerId || {});
    const everyoneDone = witches.every((witch) => actedIds.includes(witch.id));
    if (witches.length === 0 || everyoneDone) resolveNight(room);
    return;
  }

  if (room.phase === 'day_vote') {
    const voters = room.players.filter((player) => player.alive && player.canVote);
    const actedIds = Object.keys(room.pending.vote.votes || {});
    const everyoneDone = voters.every((player) => actedIds.includes(player.id));
    if (voters.length === 0 || everyoneDone) resolveDayVote(room);
    return;
  }

  if (room.phase === 'hunter_shot') {
    const pending = room.pending.hunter;
    if (pending && pending.choice !== undefined) resolveHunterShot(room);
  }
}

function runBotAction(room, player, kind) {
  if (!player || !player.isBot) return;
  if (room.status !== 'running') return;

  if (kind === 'wolf-kill' && room.phase === 'night_wolves' && player.alive && player.role === 'werewolf') {
    const target = botWolfTarget(room, player);
    if (target) room.pending.wolves.votes[player.id] = target.id;
    maybeAdvancePhase(room);
    return;
  }

  if (kind === 'seer-check' && room.phase === 'night_seer' && player.alive && player.role === 'seer') {
    const target = botSeerTarget(room, player);
    if (target) handleSeerCheck(room, player, target.id);
    maybeAdvancePhase(room);
    return;
  }

  if (kind === 'witch-act' && room.phase === 'night_witch' && player.alive && player.role === 'witch') {
    const decision = botWitchDecision(room, player);
    handleWitchAction(room, player, decision);
    maybeAdvancePhase(room);
    return;
  }

  if (kind === 'day-speech' && room.phase === 'day_discussion' && player.alive) {
    const speech = generateBotSpeech(room, player);
    addFeed(room, { audience: 'public', type: 'chat', senderId: player.id, senderName: `${player.seat}号 ${player.name}`, text: speech });
    recordClaimsFromText(room, player, speech);
    touchRoom(room);
    return;
  }

  if (kind === 'day-vote' && room.phase === 'day_vote' && player.alive && player.canVote) {
    const targetId = botVoteTarget(room, player);
    room.pending.vote.votes[player.id] = targetId;
    if (targetId && targetId !== 'abstain') bumpSuspicion(room, targetId, 0.6);
    maybeAdvancePhase(room);
    return;
  }

  if (kind === 'hunter-shot' && room.phase === 'hunter_shot' && room.pending.hunter && room.pending.hunter.shooterId === player.id) {
    const target = botHunterTarget(room, player);
    room.pending.hunter.choice = target ? target.id : null;
    maybeAdvancePhase(room);
  }
}

function handleSeerCheck(room, seer, targetId) {
  const target = getPlayer(room, targetId);
  if (!target || !target.alive || target.id === seer.id) throw new Error('查验目标无效');
  seer.seerChecks.push({
    targetId: target.id,
    targetName: target.name,
    targetSeat: target.seat,
    isWolf: target.role === 'werewolf',
    atNight: room.nightNumber,
  });
  room.pending.seer.targetByPlayerId[seer.id] = target.id;
  addFeed(room, {
    audience: `player:${seer.id}`,
    type: 'system',
    text: `你查验了 ${target.seat}号 ${target.name}，结果：${target.role === 'werewolf' ? '狼人' : '好人'}。`,
  });
}

function handleWitchAction(room, witch, decision) {
  const nightResult = room.pending.nightResult || { killTargetId: null, saved: false, poisonedTargetId: null };
  const killTarget = nightResult.killTargetId ? getPlayer(room, nightResult.killTargetId) : null;
  const action = decision || { mode: 'skip' };

  if (action.mode === 'save') {
    if (!witch.witchSaveAvailable) throw new Error('解药已经用过了');
    if (!killTarget) throw new Error('今晚没有可救的人');
    if (killTarget.id === witch.id && room.nightNumber !== 1) throw new Error('只有第一夜允许自救');
    witch.witchSaveAvailable = false;
    nightResult.saved = true;
    nightResult.poisonedTargetId = nightResult.poisonedTargetId || null;
    room.pending.witch.decisionByPlayerId[witch.id] = { mode: 'save', targetId: killTarget.id };
    addFeed(room, { audience: `player:${witch.id}`, type: 'system', text: `你使用了解药，救下了 ${killTarget.seat}号 ${killTarget.name}。` });
    room.pending.nightResult = nightResult;
    return;
  }

  if (action.mode === 'poison') {
    const target = getPlayer(room, action.targetId);
    if (!witch.witchPoisonAvailable) throw new Error('毒药已经用过了');
    if (!target || !target.alive || target.id === witch.id) throw new Error('毒杀目标无效');
    witch.witchPoisonAvailable = false;
    nightResult.poisonedTargetId = target.id;
    room.pending.witch.decisionByPlayerId[witch.id] = { mode: 'poison', targetId: target.id };
    addFeed(room, { audience: `player:${witch.id}`, type: 'system', text: `你使用了毒药，目标是 ${target.seat}号 ${target.name}。` });
    room.pending.nightResult = nightResult;
    return;
  }

  room.pending.witch.decisionByPlayerId[witch.id] = { mode: 'skip' };
}

function beginGame(room) {
  const preset = getPreset(room);
  if (room.players.length > preset.totalSeats) throw new Error('当前人数超过了本模式座位上限');
  fillBotsToPreset(room);
  updateSeats(room);
  clearGameData(room);
  assignRoles(room);
  room.status = 'running';
  room.feed = [];
  room.feedSeq = 1;
  addFeed(room, { audience: 'public', type: 'system', text: `游戏开始，本局模式：${getPreset(room).label}。` });
  addFeed(room, { audience: 'public', type: 'system', text: '系统会自动推进夜晚、发言和投票阶段。' });
  room.players.forEach((player) => {
    if (player.role === 'werewolf') {
      const mates = getVisibleWolfMates(room, player.id).map((mate) => `${mate.seat}号 ${mate.name}`).join('、') || '无';
      addFeed(room, {
        audience: `player:${player.id}`,
        type: 'system',
        text: `你的身份是【${ROLE_LABELS[player.role]}】。你的狼人队友：${mates}。`,
      });
    } else {
      addFeed(room, {
        audience: `player:${player.id}`,
        type: 'system',
        text: `你的身份是【${ROLE_LABELS[player.role]}】。`,
      });
    }
  });
  room.nightNumber = 0;
  room.dayNumber = 0;
  enterNightWolves(room);
}

function tickRooms() {
  const current = now();
  for (const [code, room] of rooms.entries()) {
    if (current - room.updatedAt > ROOM_IDLE_MS) {
      rooms.delete(code);
      continue;
    }

    room.botSchedule.forEach((task) => {
      if (task.done || task.dueAt > current) return;
      task.done = true;
      const player = getPlayer(room, task.playerId);
      try {
        runBotAction(room, player, task.kind);
      } catch (error) {
        addFeed(room, { audience: 'public', type: 'system', text: `机器人动作失败：${error.message}` });
      }
    });
    room.botSchedule = room.botSchedule.filter((task) => !task.done);

    if (room.status !== 'running') continue;
    if (!room.phaseEndsAt) continue;
    if (current < room.phaseEndsAt) continue;

    if (room.phase === 'night_wolves') {
      const voteMap = room.pending.wolves.votes || {};
      const wolves = getAliveWolves(room);
      wolves.forEach((wolf) => {
        if (!voteMap[wolf.id]) {
          const target = botWolfTarget(room, wolf);
          if (target) voteMap[wolf.id] = target.id;
        }
      });
      room.pending.wolves.votes = voteMap;
      maybeAdvancePhase(room);
      continue;
    }

    if (room.phase === 'night_seer') {
      const seer = room.players.find((player) => player.alive && player.role === 'seer');
      if (seer && !room.pending.seer.targetByPlayerId[seer.id]) {
        const target = botSeerTarget(room, seer);
        if (target) handleSeerCheck(room, seer, target.id);
      }
      maybeAdvancePhase(room);
      continue;
    }

    if (room.phase === 'night_witch') {
      const witch = room.players.find((player) => player.alive && player.role === 'witch');
      if (witch && !room.pending.witch.decisionByPlayerId[witch.id]) {
        handleWitchAction(room, witch, { mode: 'skip' });
      }
      maybeAdvancePhase(room);
      continue;
    }

    if (room.phase === 'day_discussion') {
      enterDayVote(room);
      continue;
    }

    if (room.phase === 'day_vote') {
      room.players.filter((player) => player.alive && player.canVote).forEach((player) => {
        if (!(player.id in room.pending.vote.votes)) room.pending.vote.votes[player.id] = 'abstain';
      });
      maybeAdvancePhase(room);
      continue;
    }

    if (room.phase === 'hunter_shot') {
      if (room.pending.hunter && room.pending.hunter.choice === null) room.pending.hunter.choice = null;
      resolveHunterShot(room);
    }
  }
}

function getPublicRoleForViewer(room, viewer, player) {
  if (!player.role) return null;
  if (player.id === viewer.id) return player.role;
  if (room.status === 'ended') return player.role;
  if (player.revealedRole) return player.revealedRole;
  if (viewer.role === 'werewolf' && player.role === 'werewolf') return player.role;
  return null;
}

function buildAvailableAction(room, me) {
  if (room.status !== 'running' || !me.alive) return null;

  if (room.phase === 'night_wolves' && me.role === 'werewolf') {
    return {
      type: 'wolf-kill',
      title: '狼人刀人',
      description: '选择一名非狼人玩家作为今晚目标。',
      options: room.players
        .filter((player) => player.alive && player.role !== 'werewolf')
        .map((player) => ({ id: player.id, label: `${player.seat}号 ${player.name}` })),
      selected: room.pending.wolves.votes[me.id] || null,
    };
  }

  if (room.phase === 'night_seer' && me.role === 'seer') {
    return {
      type: 'seer-check',
      title: '预言家查验',
      description: '选择一名存活玩家查身份。',
      options: room.players
        .filter((player) => player.alive && player.id !== me.id)
        .map((player) => ({ id: player.id, label: `${player.seat}号 ${player.name}` })),
      selected: room.pending.seer.targetByPlayerId[me.id] || null,
    };
  }

  if (room.phase === 'night_witch' && me.role === 'witch') {
    const result = room.pending.nightResult || { killTargetId: null };
    const target = result.killTargetId ? getPlayer(room, result.killTargetId) : null;
    const canSave = Boolean(target && me.witchSaveAvailable && !(target.id === me.id && room.nightNumber !== 1));
    return {
      type: 'witch-act',
      title: '女巫行动',
      description: target
        ? `今晚被刀的是 ${target.seat}号 ${target.name}。你可以选择救人、毒人，或者什么都不做。`
        : '今晚无人被刀，你可以选择是否用毒。',
      canSave,
      saveTargetId: canSave && target ? target.id : null,
      canPoison: me.witchPoisonAvailable,
      poisonOptions: room.players
        .filter((player) => player.alive && player.id !== me.id)
        .map((player) => ({ id: player.id, label: `${player.seat}号 ${player.name}` })),
      selected: room.pending.witch.decisionByPlayerId[me.id] || null,
      potions: {
        save: me.witchSaveAvailable,
        poison: me.witchPoisonAvailable,
      },
    };
  }

  if (room.phase === 'day_vote' && me.canVote) {
    return {
      type: 'day-vote',
      title: '白天投票',
      description: '投票放逐一名玩家，或者选择弃票。',
      options: room.players
        .filter((player) => player.alive && player.id !== me.id)
        .map((player) => ({ id: player.id, label: `${player.seat}号 ${player.name}` })),
      selected: room.pending.vote.votes[me.id] || null,
    };
  }

  if (room.phase === 'hunter_shot' && room.pending.hunter && room.pending.hunter.shooterId === me.id) {
    return {
      type: 'hunter-shot',
      title: '猎人开枪',
      description: '你可以带走一名存活玩家，也可以放弃。',
      options: room.players
        .filter((player) => player.alive && player.id !== me.id)
        .map((player) => ({ id: player.id, label: `${player.seat}号 ${player.name}` })),
      selected: room.pending.hunter.choice || null,
    };
  }

  return null;
}

function buildStateForPlayer(room, me) {
  const visibleFeed = room.feed
    .filter((entry) => {
      if (entry.audience === 'public') return true;
      if (entry.audience === `player:${me.id}`) return true;
      if (entry.audience === 'wolves') return me.role === 'werewolf';
      return false;
    })
    .slice(-120)
    .map((entry) => ({
      id: entry.id,
      at: entry.at,
      type: entry.type,
      text: entry.text,
      senderName: entry.senderName,
    }));

  const players = room.players.map((player) => {
    const publicRole = getPublicRoleForViewer(room, me, player);
    return {
      id: player.id,
      seat: player.seat,
      name: player.name,
      avatar: player.avatar,
      isBot: player.isBot,
      alive: player.alive,
      ready: player.ready,
      canVote: player.canVote,
      publicRoleLabel: publicRole ? ROLE_LABELS[publicRole] : null,
    };
  });

  const teammates = me.role === 'werewolf'
    ? getVisibleWolfMates(room, me.id).map((player) => ({ id: player.id, seat: player.seat, name: player.name, alive: player.alive }))
    : [];

  return {
    ok: true,
    room: {
      code: room.code,
      status: room.status,
      phase: room.phase,
      phaseLabel: PHASE_LABELS[room.phase] || room.phase,
      phaseEndsAt: room.phaseEndsAt,
      nightNumber: room.nightNumber,
      dayNumber: room.dayNumber,
      presetKey: room.presetKey,
      presetLabel: getPreset(room).label,
      presetDescription: getPreset(room).description,
      totalSeats: getPreset(room).totalSeats,
      hostPlayerId: room.hostPlayerId,
      winner: room.winner,
      winnerLabel: room.winner === 'wolf' ? '狼人阵营获胜' : room.winner === 'good' ? '好人阵营获胜' : null,
      endSummary: room.endSummary,
      allHumansReady: allHumansReady(room),
      counts: {
        alive: room.players.filter((player) => player.alive).length,
        total: room.players.length,
      },
    },
    me: {
      id: me.id,
      seat: me.seat,
      name: me.name,
      avatar: me.avatar,
      isBot: me.isBot,
      isHost: room.hostPlayerId === me.id,
      ready: me.ready,
      alive: me.alive,
      canVote: me.canVote,
      role: me.role,
      roleLabel: me.role ? ROLE_LABELS[me.role] : null,
      teammates,
      seerChecks: me.seerChecks,
      witchSaveAvailable: me.witchSaveAvailable,
      witchPoisonAvailable: me.witchPoisonAvailable,
      styleLabel: me.styleLabel,
    },
    players,
    feed: visibleFeed,
    availableAction: buildAvailableAction(room, me),
    lastVoteSummary: room.lastVoteSummary,
    controls: {
      canToggleReady: room.status === 'lobby' && !me.isBot,
      canChangePreset: room.status === 'lobby' && room.hostPlayerId === me.id,
      canAddBot: room.status === 'lobby' && room.hostPlayerId === me.id && room.players.length < getPreset(room).totalSeats,
      canRemoveBot: room.status === 'lobby' && room.hostPlayerId === me.id && room.players.some((player) => player.isBot),
      canStart: room.status === 'lobby' && room.hostPlayerId === me.id && allHumansReady(room),
      canRestart: room.status === 'ended' && room.hostPlayerId === me.id,
      canChat: room.phase === 'day_discussion' && room.status === 'running' && me.alive,
    },
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(data));
      } catch (error) {
        reject(new Error('JSON 格式错误'));
      }
    });
    req.on('error', reject);
  });
}

function contentType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.json')) return 'application/json; charset=utf-8';
  if (filePath.endsWith('.png')) return 'image/png';
  if (filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) return 'image/jpeg';
  if (filePath.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function serveStatic(req, res, pathname) {
  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  filePath = path.normalize(filePath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { ok: false, error: '禁止访问' });
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendJson(res, 404, { ok: false, error: '文件不存在' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType(filePath),
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

function requireSession(payload) {
  const room = rooms.get(String(payload.roomCode || '').toUpperCase());
  if (!room) throw new Error('房间不存在');
  const me = getPlayer(room, payload.playerId);
  if (!me || me.isBot) throw new Error('玩家不存在');
  if (me.authToken !== payload.authToken) throw new Error('身份校验失败，请重新进入房间');
  me.lastSeenAt = now();
  me.disconnectedAt = null;
  touchRoom(room);
  return { room, me };
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/create-room' && req.method === 'POST') {
    const body = await readBody(req);
    const presetKey = PRESETS[body.presetKey] ? body.presetKey : 'classic8';
    const { room, host } = createRoom(body.name, presetKey);
    sendJson(res, 200, {
      ok: true,
      roomCode: room.code,
      playerId: host.id,
      authToken: host.authToken,
      state: buildStateForPlayer(room, host),
    });
    return;
  }

  if (pathname === '/api/join-room' && req.method === 'POST') {
    const body = await readBody(req);
    const code = String(body.roomCode || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) throw new Error('房间不存在');
    if (room.status !== 'lobby') throw new Error('游戏已经开始，不能中途加入');
    const preset = getPreset(room);
    if (room.players.length >= preset.totalSeats) throw new Error('房间已经满员');
    const player = makePlayer({ name: safeName(body.name), isBot: false });
    room.players.push(player);
    updateSeats(room);
    addFeed(room, { audience: 'public', type: 'system', text: `${player.name} 加入了房间。` });
    sendJson(res, 200, {
      ok: true,
      roomCode: room.code,
      playerId: player.id,
      authToken: player.authToken,
      state: buildStateForPlayer(room, player),
    });
    return;
  }

  if (pathname === '/api/resume' && req.method === 'POST') {
    const body = await readBody(req);
    const { room, me } = requireSession(body);
    sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
    return;
  }

  if (pathname === '/api/state' && req.method === 'GET') {
    const urlObj = new URL(req.url, `http://${req.headers.host}`);
    const { room, me } = requireSession({
      roomCode: urlObj.searchParams.get('roomCode'),
      playerId: urlObj.searchParams.get('playerId'),
      authToken: urlObj.searchParams.get('authToken'),
    });
    sendJson(res, 200, buildStateForPlayer(room, me));
    return;
  }

  if (pathname === '/api/action' && req.method === 'POST') {
    const body = await readBody(req);
    const { room, me } = requireSession(body);
    const type = String(body.type || '');

    if (type === 'toggle-ready') {
      if (room.status !== 'lobby') throw new Error('只能在大厅准备');
      me.ready = !me.ready;
      addFeed(room, { audience: 'public', type: 'system', text: `${me.name}${me.ready ? ' 已准备' : ' 取消准备'}。` });
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'set-preset') {
      if (room.status !== 'lobby') throw new Error('游戏开始后不能换模式');
      if (room.hostPlayerId !== me.id) throw new Error('只有房主能改模式');
      if (!PRESETS[body.presetKey]) throw new Error('模式不存在');
      const nextPreset = PRESETS[body.presetKey];
      const humanCount = room.players.filter((player) => !player.isBot).length;
      if (humanCount > nextPreset.totalSeats) throw new Error('这个模式座位更少，当前真人人数已经超过上限');
      room.presetKey = body.presetKey;
      const preset = getPreset(room);
      while (room.players.length > preset.totalSeats) {
        const botIndex = room.players.findIndex((player) => player.isBot);
        if (botIndex === -1) break;
        room.players.splice(botIndex, 1);
      }
      updateSeats(room);
      addFeed(room, { audience: 'public', type: 'system', text: `房主把模式切换为 ${preset.label}。` });
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'add-bot') {
      if (room.hostPlayerId !== me.id) throw new Error('只有房主能加机器人');
      addBot(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'remove-bot') {
      if (room.hostPlayerId !== me.id) throw new Error('只有房主能删机器人');
      removeLastBot(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'start-game') {
      if (room.hostPlayerId !== me.id) throw new Error('只有房主能开始');
      if (room.status !== 'lobby') throw new Error('游戏已经开始');
      if (!allHumansReady(room)) throw new Error('请先让所有真人玩家点准备');
      beginGame(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'restart-room') {
      if (room.hostPlayerId !== me.id) throw new Error('只有房主能重开');
      if (room.status !== 'ended') throw new Error('当前还不能重开');
      resetRoomToLobby(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'send-chat') {
      if (room.status !== 'running' || room.phase !== 'day_discussion') throw new Error('现在不能发言');
      if (!me.alive) throw new Error('出局后不能发言');
      const text = clampText(body.text, 180);
      if (!text) throw new Error('发言不能为空');
      addFeed(room, { audience: 'public', type: 'chat', senderId: me.id, senderName: `${me.seat}号 ${me.name}`, text });
      recordClaimsFromText(room, me, text);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'wolf-kill') {
      if (room.phase !== 'night_wolves' || me.role !== 'werewolf' || !me.alive) throw new Error('现在不能刀人');
      const target = getPlayer(room, body.targetId);
      if (!target || !target.alive || target.role === 'werewolf') throw new Error('目标无效');
      room.pending.wolves.votes[me.id] = target.id;
      addFeed(room, { audience: `player:${me.id}`, type: 'system', text: `你选择了 ${target.seat}号 ${target.name}。` });
      maybeAdvancePhase(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'seer-check') {
      if (room.phase !== 'night_seer' || me.role !== 'seer' || !me.alive) throw new Error('现在不能查验');
      handleSeerCheck(room, me, body.targetId);
      maybeAdvancePhase(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'witch-act') {
      if (room.phase !== 'night_witch' || me.role !== 'witch' || !me.alive) throw new Error('现在不能用药');
      handleWitchAction(room, me, { mode: body.mode, targetId: body.targetId || null });
      maybeAdvancePhase(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'day-vote') {
      if (room.phase !== 'day_vote' || !me.alive || !me.canVote) throw new Error('现在不能投票');
      if (body.targetId !== 'abstain') {
        const target = getPlayer(room, body.targetId);
        if (!target || !target.alive || target.id === me.id) throw new Error('投票目标无效');
      }
      room.pending.vote.votes[me.id] = body.targetId || 'abstain';
      if (body.targetId && body.targetId !== 'abstain') bumpSuspicion(room, body.targetId, 0.6);
      maybeAdvancePhase(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    if (type === 'hunter-shot') {
      if (room.phase !== 'hunter_shot' || !room.pending.hunter || room.pending.hunter.shooterId !== me.id) throw new Error('现在不能开枪');
      if (body.targetId) {
        const target = getPlayer(room, body.targetId);
        if (!target || !target.alive || target.id === me.id) throw new Error('开枪目标无效');
        room.pending.hunter.choice = target.id;
      } else {
        room.pending.hunter.choice = null;
      }
      maybeAdvancePhase(room);
      sendJson(res, 200, { ok: true, state: buildStateForPlayer(room, me) });
      return;
    }

    throw new Error('不支持的操作');
  }

  throw new Error('接口不存在');
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host}`);
    const pathname = urlObj.pathname;
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
      return;
    }
    serveStatic(req, res, pathname);
  } catch (error) {
    sendJson(res, 400, { ok: false, error: error.message || '服务器错误' });
  }
});

setInterval(tickRooms, 1000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`AI 狼人杀联机版已启动: http://0.0.0.0:${PORT}`);
});
