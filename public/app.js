const SESSION_KEY = 'ai-werewolf-online-session-v1';
const POLL_MS = 1500;

const refs = {
  homeCard: document.getElementById('homeCard'),
  roomCard: document.getElementById('roomCard'),
  leaveBtn: document.getElementById('leaveBtn'),
  nameInput: document.getElementById('nameInput'),
  presetSelect: document.getElementById('presetSelect'),
  createBtn: document.getElementById('createBtn'),
  roomCodeInput: document.getElementById('roomCodeInput'),
  joinBtn: document.getElementById('joinBtn'),
  roomCodeText: document.getElementById('roomCodeText'),
  copyCodeBtn: document.getElementById('copyCodeBtn'),
  phaseBadge: document.getElementById('phaseBadge'),
  timerText: document.getElementById('timerText'),
  statusBanner: document.getElementById('statusBanner'),
  presetLabel: document.getElementById('presetLabel'),
  roundLabel: document.getElementById('roundLabel'),
  aliveLabel: document.getElementById('aliveLabel'),
  hostControls: document.getElementById('hostControls'),
  hostPresetSelect: document.getElementById('hostPresetSelect'),
  changePresetBtn: document.getElementById('changePresetBtn'),
  addBotBtn: document.getElementById('addBotBtn'),
  removeBotBtn: document.getElementById('removeBotBtn'),
  startGameBtn: document.getElementById('startGameBtn'),
  restartRoomBtn: document.getElementById('restartRoomBtn'),
  playersList: document.getElementById('playersList'),
  readyBtn: document.getElementById('readyBtn'),
  myRoleCard: document.getElementById('myRoleCard'),
  actionPanel: document.getElementById('actionPanel'),
  feedList: document.getElementById('feedList'),
  chatComposer: document.getElementById('chatComposer'),
  chatInput: document.getElementById('chatInput'),
  sendChatBtn: document.getElementById('sendChatBtn'),
  toast: document.getElementById('toast'),
};

let session = loadSession();
let state = null;
let pollTimer = null;
let countdownTimer = null;
let polling = false;
let lastFeedId = null;

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function saveSession(nextSession) {
  session = nextSession;
  localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
}

function clearSession() {
  session = null;
  state = null;
  lastFeedId = null;
  localStorage.removeItem(SESSION_KEY);
  stopPolling();
  render();
}

function showToast(text, duration = 1800) {
  refs.toast.textContent = text;
  refs.toast.classList.remove('hidden');
  window.clearTimeout(showToast._timer);
  showToast._timer = window.setTimeout(() => refs.toast.classList.add('hidden'), duration);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload = await response.json().catch(() => ({ ok: false, error: '服务器返回了无效数据' }));
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error || '请求失败');
  }
  return payload;
}

function sessionPayload(extra = {}) {
  if (!session) return extra;
  return {
    roomCode: session.roomCode,
    playerId: session.playerId,
    authToken: session.authToken,
    ...extra,
  };
}

function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer);
  if (countdownTimer) window.clearInterval(countdownTimer);
  pollTimer = null;
  countdownTimer = null;
}

function startPolling() {
  stopPolling();
  pollState();
  pollTimer = window.setInterval(pollState, POLL_MS);
  countdownTimer = window.setInterval(renderCountdownOnly, 1000);
}

async function restoreSession() {
  if (!session) return;
  try {
    const data = await api('/api/resume', {
      method: 'POST',
      body: sessionPayload(),
    });
    state = data.state;
    render();
    startPolling();
  } catch (error) {
    clearSession();
    showToast(`会话已失效：${error.message}`);
  }
}

async function pollState() {
  if (!session || polling) return;
  polling = true;
  try {
    const query = new URLSearchParams(sessionPayload()).toString();
    state = await api(`/api/state?${query}`);
    render();
  } catch (error) {
    if (/身份校验失败|房间不存在|玩家不存在/.test(error.message)) {
      clearSession();
      showToast(error.message);
    }
  } finally {
    polling = false;
  }
}

function phaseBannerText() {
  if (!state) return '尚未进入房间';
  const room = state.room;
  const me = state.me;
  if (room.status === 'lobby') {
    return room.allHumansReady
      ? '所有真人玩家都已准备，房主现在可以点“开始游戏”。'
      : '等待真人玩家点击“我已准备”，房主才能开局。';
  }
  if (room.status === 'ended') {
    return room.endSummary || '游戏结束';
  }
  if (!me.alive) {
    return `你已经出局，可以继续观战。当前阶段：${room.phaseLabel}`;
  }
  if (state.availableAction) {
    return `轮到你操作：${state.availableAction.title}`;
  }
  if (state.controls.canChat) {
    return '现在是白天讨论阶段，你可以在下方发言。';
  }
  return `当前阶段：${room.phaseLabel}，请等待其他玩家操作。`;
}

function bannerClassName() {
  if (!state) return 'banner';
  if (state.room.status === 'ended') {
    return `banner ${state.room.winner === 'good' ? 'good' : 'danger'}`;
  }
  if (state.availableAction || state.controls.canChat) return 'banner warn';
  return 'banner';
}

function renderCountdownOnly() {
  if (!state) return;
  const endsAt = state.room.phaseEndsAt;
  if (!endsAt) {
    refs.timerText.textContent = '--:--';
    return;
  }
  const diff = Math.max(0, endsAt - Date.now());
  const mm = String(Math.floor(diff / 60000)).padStart(2, '0');
  const ss = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
  refs.timerText.textContent = `${mm}:${ss}`;
}

function render() {
  const inRoom = Boolean(session && state);
  refs.homeCard.classList.toggle('hidden', inRoom);
  refs.roomCard.classList.toggle('hidden', !inRoom);
  refs.leaveBtn.classList.toggle('hidden', !inRoom);

  if (!inRoom) {
    refs.roomCodeInput.value = '';
    return;
  }

  const room = state.room;
  const me = state.me;

  refs.roomCodeText.textContent = room.code;
  refs.phaseBadge.textContent = room.phaseLabel;
  refs.presetLabel.textContent = `${room.presetLabel} · ${room.presetDescription}`;
  refs.roundLabel.textContent = room.status === 'lobby'
    ? '等待开始'
    : `第 ${room.nightNumber} 夜 / 第 ${room.dayNumber} 天`;
  refs.aliveLabel.textContent = `${room.counts.alive} / ${room.counts.total}`;
  refs.statusBanner.className = bannerClassName();
  refs.statusBanner.textContent = phaseBannerText();
  refs.hostPresetSelect.value = room.presetKey;

  refs.hostControls.classList.toggle('hidden', !me.isHost);
  refs.changePresetBtn.disabled = !state.controls.canChangePreset;
  refs.addBotBtn.disabled = !state.controls.canAddBot;
  refs.removeBotBtn.disabled = !state.controls.canRemoveBot;
  refs.startGameBtn.disabled = !state.controls.canStart;
  refs.restartRoomBtn.classList.toggle('hidden', !state.controls.canRestart);

  refs.readyBtn.classList.toggle('hidden', !state.controls.canToggleReady);
  refs.readyBtn.textContent = me.ready ? '取消准备' : '我已准备';

  renderPlayers();
  renderRoleCard();
  renderActionPanel();
  renderFeed();
  renderCountdownOnly();
}

function renderPlayers() {
  const room = state.room;
  const me = state.me;
  refs.playersList.innerHTML = state.players.map((player) => {
    const chips = [];
    chips.push(`<span class="status-chip ${player.alive ? 'status-alive' : 'status-dead'}">${player.alive ? '存活' : '出局'}</span>`);
    if (room.status === 'lobby') {
      chips.push(`<span class="status-chip status-ready">${player.ready ? '已准备' : '未准备'}</span>`);
    }
    const role = player.publicRoleLabel ? ` · 身份：${player.publicRoleLabel}` : '';
    const extra = [player.isBot ? 'AI' : '真人'];
    if (player.id === room.hostPlayerId) extra.push('房主');
    if (player.id === me.id) extra.push('你');
    if (!player.canVote && player.alive) extra.push('失去投票权');
    return `
      <div class="player-item">
        <div class="player-left">
          <div class="avatar">${player.avatar}</div>
          <div>
            <div class="player-name">${player.seat}号 ${escapeHtml(player.name)}</div>
            <div class="player-meta">${extra.join(' · ')}${role}</div>
          </div>
        </div>
        <div class="btn-row">${chips.join('')}</div>
      </div>
    `;
  }).join('');
}

function renderRoleCard() {
  const me = state.me;
  if (!me.role) {
    refs.myRoleCard.className = 'role-card empty';
    refs.myRoleCard.textContent = '游戏还没开始。开始后你会在这里看到自己的身份、阵营和专属信息。';
    return;
  }

  const teammateText = me.teammates.length
    ? me.teammates.map((player) => `${player.seat}号 ${player.name}${player.alive ? '' : '（已出局）'}`).join('、')
    : '无';

  const checks = me.seerChecks.length
    ? me.seerChecks.map((item) => `${item.targetSeat}号 ${item.targetName}：${item.isWolf ? '狼人' : '好人'}`).join('<br />')
    : '暂无';

  refs.myRoleCard.className = 'role-card';
  refs.myRoleCard.innerHTML = `
    <div class="role-title">${me.avatar} ${me.roleLabel}</div>
    <div class="kv-list">
      <div class="kv-item"><span>你的座位</span><strong>${me.seat}号</strong></div>
      <div class="kv-item"><span>你的状态</span><strong>${me.alive ? '存活' : '出局'}</strong></div>
      <div class="kv-item"><span>你的风格</span><strong>${escapeHtml(me.styleLabel)}</strong></div>
      ${me.role === 'werewolf' ? `<div class="kv-item"><span>狼人队友</span><strong>${escapeHtml(teammateText)}</strong></div>` : ''}
      ${me.role === 'seer' ? `<div class="kv-item"><span>查验记录</span><strong style="text-align:right;">${checks}</strong></div>` : ''}
      ${me.role === 'witch' ? `<div class="kv-item"><span>解药 / 毒药</span><strong>${me.witchSaveAvailable ? '可用' : '已用'} / ${me.witchPoisonAvailable ? '可用' : '已用'}</strong></div>` : ''}
      ${!me.canVote && me.alive ? `<div class="kv-item"><span>特殊状态</span><strong>你已失去投票权</strong></div>` : ''}
    </div>
  `;
}

function renderActionPanel() {
  const me = state.me;
  const action = state.availableAction;
  const canChat = state.controls.canChat;

  refs.chatComposer.classList.toggle('hidden', !canChat);

  if (!action) {
    refs.actionPanel.className = 'action-panel empty';
    refs.actionPanel.textContent = me.alive
      ? `当前阶段：${state.room.phaseLabel}。${canChat ? '你可以在下方发言。' : '请等待其他玩家或系统推进。'}`
      : '你已经出局，当前只能观战。';
    return;
  }

  refs.actionPanel.className = 'action-panel';

  if (action.type === 'witch-act') {
    const poisonButtons = action.canPoison
      ? action.poisonOptions.map((option) => `
          <button class="option-btn" data-kind="witch-poison" data-id="${option.id}">毒 ${escapeHtml(option.label)}</button>
        `).join('')
      : '<div class="muted">毒药已用完</div>';

    refs.actionPanel.innerHTML = `
      <div class="action-title">${escapeHtml(action.title)}</div>
      <div class="action-desc">${escapeHtml(action.description)}</div>
      <div class="option-grid">
        ${action.canSave ? `<button class="option-btn" data-kind="witch-save" data-id="${action.saveTargetId}">使用解药救人</button>` : ''}
        <button class="option-btn" data-kind="witch-skip">今晚什么都不做</button>
        ${poisonButtons}
      </div>
    `;
    bindPanelButtons();
    return;
  }

  const optionsHtml = action.options.map((option) => `
    <button class="option-btn ${action.selected === option.id ? 'active' : ''}" data-kind="${action.type}" data-id="${option.id}">${escapeHtml(option.label)}</button>
  `).join('');

  const extra = action.type === 'day-vote'
    ? `<button class="option-btn ${action.selected === 'abstain' ? 'active' : ''}" data-kind="day-vote" data-id="abstain">弃票</button>`
    : action.type === 'hunter-shot'
      ? `<button class="option-btn ${!action.selected ? 'active' : ''}" data-kind="hunter-shot" data-id="">不开枪</button>`
      : '';

  refs.actionPanel.innerHTML = `
    <div class="action-title">${escapeHtml(action.title)}</div>
    <div class="action-desc">${escapeHtml(action.description)}</div>
    <div class="option-grid">${optionsHtml}${extra}</div>
  `;
  bindPanelButtons();
}

function bindPanelButtons() {
  refs.actionPanel.querySelectorAll('[data-kind]').forEach((button) => {
    button.addEventListener('click', async () => {
      const kind = button.getAttribute('data-kind');
      const id = button.getAttribute('data-id');
      try {
        if (kind === 'wolf-kill') {
          await doAction('wolf-kill', { targetId: id });
        } else if (kind === 'seer-check') {
          await doAction('seer-check', { targetId: id });
        } else if (kind === 'day-vote') {
          await doAction('day-vote', { targetId: id || 'abstain' });
        } else if (kind === 'hunter-shot') {
          await doAction('hunter-shot', { targetId: id || null });
        } else if (kind === 'witch-save') {
          await doAction('witch-act', { mode: 'save', targetId: id });
        } else if (kind === 'witch-poison') {
          await doAction('witch-act', { mode: 'poison', targetId: id });
        } else if (kind === 'witch-skip') {
          await doAction('witch-act', { mode: 'skip' });
        }
      } catch (error) {
        showToast(error.message);
      }
    });
  });
}

function renderFeed() {
  refs.feedList.innerHTML = state.feed.map((item) => `
    <div class="feed-item ${item.type === 'chat' ? 'chat' : ''}">
      <div class="feed-head">
        <span>${item.senderName ? escapeHtml(item.senderName) : '系统'}</span>
        <span>${formatTime(item.at)}</span>
      </div>
      <div class="feed-text">${escapeHtml(item.text)}</div>
    </div>
  `).join('');

  const latestId = state.feed.length ? state.feed[state.feed.length - 1].id : null;
  if (latestId !== lastFeedId) {
    refs.feedList.scrollTop = refs.feedList.scrollHeight;
    lastFeedId = latestId;
  }
}

async function doAction(type, extra = {}) {
  if (!session) return;
  const data = await api('/api/action', {
    method: 'POST',
    body: sessionPayload({ type, ...extra }),
  });
  state = data.state;
  render();
}

function formatTime(isoText) {
  const date = new Date(isoText);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

refs.createBtn.addEventListener('click', async () => {
  const name = refs.nameInput.value.trim();
  if (!name) {
    showToast('先输入你的昵称');
    return;
  }
  try {
    const data = await api('/api/create-room', {
      method: 'POST',
      body: { name, presetKey: refs.presetSelect.value },
    });
    saveSession({ roomCode: data.roomCode, playerId: data.playerId, authToken: data.authToken });
    state = data.state;
    render();
    startPolling();
    showToast(`房间 ${data.roomCode} 创建成功`);
  } catch (error) {
    showToast(error.message);
  }
});

refs.joinBtn.addEventListener('click', async () => {
  const name = refs.nameInput.value.trim();
  const roomCode = refs.roomCodeInput.value.trim().toUpperCase();
  if (!name) {
    showToast('先输入你的昵称');
    return;
  }
  if (!roomCode) {
    showToast('请输入房间号');
    return;
  }
  try {
    const data = await api('/api/join-room', {
      method: 'POST',
      body: { name, roomCode },
    });
    saveSession({ roomCode: data.roomCode, playerId: data.playerId, authToken: data.authToken });
    state = data.state;
    render();
    startPolling();
    showToast(`已加入房间 ${data.roomCode}`);
  } catch (error) {
    showToast(error.message);
  }
});

refs.roomCodeInput.addEventListener('input', () => {
  refs.roomCodeInput.value = refs.roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
});

refs.copyCodeBtn.addEventListener('click', async () => {
  if (!state) return;
  try {
    await navigator.clipboard.writeText(state.room.code);
    showToast('房间号已复制');
  } catch (_) {
    showToast('复制失败，请手动复制');
  }
});

refs.leaveBtn.addEventListener('click', () => {
  clearSession();
  showToast('已退出当前房间');
});

refs.readyBtn.addEventListener('click', async () => {
  try {
    await doAction('toggle-ready');
  } catch (error) {
    showToast(error.message);
  }
});

refs.changePresetBtn.addEventListener('click', async () => {
  try {
    await doAction('set-preset', { presetKey: refs.hostPresetSelect.value });
    showToast('模式已切换');
  } catch (error) {
    showToast(error.message);
  }
});

refs.addBotBtn.addEventListener('click', async () => {
  try {
    await doAction('add-bot');
  } catch (error) {
    showToast(error.message);
  }
});

refs.removeBotBtn.addEventListener('click', async () => {
  try {
    await doAction('remove-bot');
  } catch (error) {
    showToast(error.message);
  }
});

refs.startGameBtn.addEventListener('click', async () => {
  try {
    await doAction('start-game');
    showToast('游戏已开始');
  } catch (error) {
    showToast(error.message);
  }
});

refs.restartRoomBtn.addEventListener('click', async () => {
  try {
    await doAction('restart-room');
    showToast('已回到大厅，可以重新准备开局');
  } catch (error) {
    showToast(error.message);
  }
});

refs.sendChatBtn.addEventListener('click', async () => {
  const text = refs.chatInput.value.trim();
  if (!text) {
    showToast('先输入发言内容');
    return;
  }
  try {
    await doAction('send-chat', { text });
    refs.chatInput.value = '';
  } catch (error) {
    showToast(error.message);
  }
});

refs.chatInput.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    refs.sendChatBtn.click();
  }
});

render();
restoreSession();
