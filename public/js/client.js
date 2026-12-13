import { SoundEngine } from './audio.js';
import { GameRenderer } from './renderer.js';
import { InputController } from './controls.js';
import { createTransport } from './transport.js';

const params = new URLSearchParams(window.location.search);
const isEmbedSim = params.get('embed') === '1';

const el = {
  appShell: document.getElementById('appShell'),
  homeView: document.getElementById('homeView'),
  lobbyView: document.getElementById('lobbyView'),
  gameStage: document.getElementById('gameStage'),
  gameOverModal: document.getElementById('gameOverModal'),

  // Home controls
  playerNameInput: document.getElementById('playerNameInput'),
  createLayoutStrip: document.getElementById('createLayoutStrip'),
  createLayoutFacing: document.getElementById('createLayoutFacing'),
  createRoomBtn: document.getElementById('createRoomBtn'),
  joinCodeInput: document.getElementById('joinCodeInput'),
  joinRoomBtn: document.getElementById('joinRoomBtn'),
  homeError: document.getElementById('homeError'),
  homeStatus: document.getElementById('homeStatus'),
  homeStatusText: document.getElementById('homeStatusText'),
  homeStatusPct: document.getElementById('homeStatusPct'),
  homeStatusBar: document.getElementById('homeStatusBar'),
  lanHintText: document.getElementById('lanHintText'),

  // Lobby elements
  roomCodeDisplay: document.getElementById('roomCodeDisplay'),
  lanUrlDisplay: document.getElementById('lanUrlDisplay'),
  qrContainer: document.getElementById('qrContainer'),
  playerCountBadge: document.getElementById('playerCountBadge'),
  formationBoard: document.getElementById('formationBoard'),
  lobbyLayoutToggle: document.getElementById('lobbyLayoutToggle'),
  lobbyLayoutStrip: document.getElementById('lobbyLayoutStrip'),
  lobbyLayoutFacing: document.getElementById('lobbyLayoutFacing'),
  tierBadge: document.getElementById('tierBadge'),
  diffSummaryGrid: document.getElementById('diffSummaryGrid'),
  diffTierDesc: document.getElementById('diffTierDesc'),
  toggleScalingTableBtn: document.getElementById('toggleScalingTableBtn'),
  scalingTableWrap: document.getElementById('scalingTableWrap'),
  scalingTableBody: document.getElementById('scalingTableBody'),
  shipGrid: document.getElementById('shipGrid'),
  startMatchBtn: document.getElementById('startMatchBtn'),
  readyBtn: document.getElementById('readyBtn'),
  leaveRoomBtn: document.getElementById('leaveRoomBtn'),
  lobbyError: document.getElementById('lobbyError'),

  // Game HUD
  hudWave: document.getElementById('hudWave'),
  hudScore: document.getElementById('hudScore'),
  hudTier: document.getElementById('hudTier'),
  coreBarFill: document.getElementById('coreBarFill'),
  coreHpText: document.getElementById('coreHpText'),
  tiltToggleBtn: document.getElementById('tiltToggleBtn'),
  muteToggleBtn: document.getElementById('muteToggleBtn'),
  botToggleBtn: document.getElementById('botToggleBtn'),
  gameCanvas: document.getElementById('gameCanvas'),
  aimSlider: document.getElementById('aimSlider'),
  aimReadout: document.getElementById('aimReadout'),
  fireBtn: document.getElementById('fireBtn'),
  chargeBtn: document.getElementById('chargeBtn'),

  // Game Over
  finalWave: document.getElementById('finalWave'),
  finalScore: document.getElementById('finalScore'),
  finalCrossKills: document.getElementById('finalCrossKills'),
  finalSpyKills: document.getElementById('finalSpyKills'),
  finalScoreboard: document.getElementById('finalScoreboard'),
  rematchBtn: document.getElementById('rematchBtn'),
  backToLobbyBtn: document.getElementById('backToLobbyBtn'),
};

let ws = null;
let myPlayerId = null;
let currentRoomCode = null;
let currentLobby = null;
let selectedHomeLayout = params.get('layout') === 'facing' ? 'facing' : 'strip';
let lanBaseUrl = window.location.origin;
let isReady = false;
let gameOverShown = false;

const sound = new SoundEngine();
if (isEmbedSim) {
  document.body.classList.add('embed-mode');
  // Mute simulator iframes by default to avoid 10x audio overlap
  sound.setMuted(true);
}

const renderer = new GameRenderer(el.gameCanvas, sound);
const input = new InputController({
  canvas: el.gameCanvas,
  renderer,
  aimSlider: el.aimSlider,
  aimReadout: el.aimReadout,
  fireBtn: el.fireBtn,
  chargeBtn: el.chargeBtn,
  soundEngine: sound,
  onInput: (payload) => send(payload),
});

function send(obj) {
  if (ws && ws.isOpen()) {
    ws.send(obj);
  }
}

function showError(targetEl, msg) {
  if (!targetEl) return;
  if (!msg) {
    targetEl.classList.add('hidden');
    targetEl.textContent = '';
  } else {
    targetEl.textContent = msg;
    targetEl.classList.remove('hidden');
  }
}

function switchScreen(mode) {
  document.body.classList.toggle('in-game', mode === 'game');
  el.appShell.classList.toggle('hidden', mode === 'game');
  el.homeView.classList.toggle('hidden', mode !== 'home');
  el.lobbyView.classList.toggle('hidden', mode !== 'lobby');
  el.gameStage.classList.toggle('hidden', mode !== 'game');
  if (mode !== 'game') {
    el.gameOverModal.classList.add('hidden');
    gameOverShown = false;
  } else {
    requestAnimationFrame(() => renderer.resize());
  }
}

async function fetchNetworkInfo() {
  const isLocal = /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
  try {
    const resp = await fetch('/api/network-info');
    if (!resp.ok) return;
    const info = await resp.json();
    lanBaseUrl = isLocal && info.lanUrl ? info.lanUrl : window.location.origin;
    if (el.lanHintText) {
      el.lanHintText.textContent = isLocal
        ? `Địa chỉ Wi-Fi LAN: ${lanBaseUrl}`
        : `Máy chủ Web: ${lanBaseUrl}`;
    }
  } catch {
    lanBaseUrl = window.location.origin;
  }
}

function setInitProgress(pct, text, busy = true) {
  if (!el.homeStatus) return;
  if (pct === null) {
    el.homeStatus.classList.add('hidden');
    el.homeStatus.classList.remove('ready');
    el.createRoomBtn.disabled = false;
    el.joinRoomBtn.disabled = false;
    return;
  }
  el.homeStatus.classList.remove('hidden');
  el.homeStatus.classList.toggle('ready', pct >= 100);
  el.homeStatusText.textContent = text;
  el.homeStatusPct.textContent = `${pct}%`;
  el.homeStatusBar.style.width = `${pct}%`;
  el.createRoomBtn.disabled = busy;
  el.joinRoomBtn.disabled = busy;
}

async function refreshQr(roomCode) {
  if (!el.qrContainer || isEmbedSim) return;
  const joinUrl = `${lanBaseUrl}/?room=${encodeURIComponent(roomCode)}`;
  if (el.lanUrlDisplay) el.lanUrlDisplay.textContent = 'Đang tạo mã QR Wi-Fi...';
  try {
    const resp = await fetch(`/api/qr?url=${encodeURIComponent(joinUrl)}`);
    if (resp.ok) {
      el.qrContainer.innerHTML = await resp.text();
    }
  } catch {
    // ignore
  }
  const isPrivatePreview = /\.usercontent\.goog$/i.test(window.location.hostname);
  if (el.lanUrlDisplay) {
    el.lanUrlDisplay.textContent = isPrivatePreview
      ? 'KHUNG PREVIEW RIÊNG TƯ (máy khác không quét QR được) — Hãy mở link .onrender.com trên Render!'
      : joinUrl;
  }
}

function connectWs(onOpenAction) {
  if (ws && ws.isOpen()) {
    onOpenAction();
    return;
  }
  if (ws) {
    ws.close();
    ws = null;
  }

  ws = createTransport({
    onFallback: () => {
      setInitProgress(45, 'Chuyển sang kết nối HTTP dự phòng (qua Proxy)...', true);
    },
    onOpen: () => {
      onOpenAction();
    },
    onError: (errMsg) => {
      setInitProgress(null);
      showError(el.homeError, errMsg || 'Không thể kết nối tới máy chủ Wi-Fi.');
    },
    onClose: () => {
      ws = null;
    },
    onMessage: (msg) => {
      if (msg.type === 'error') {
        setInitProgress(null);
        showError(el.homeError, msg.message);
        showError(el.lobbyError, msg.message);
        return;
      }

      if (msg.type === 'joined') {
        myPlayerId = msg.playerId;
        currentRoomCode = msg.code;
        renderer.setPlayerId(myPlayerId);
        setInitProgress(90, `3/3 Đã vào phòng ${msg.code} — Đang tải sảnh & mã QR...`, true);
        showError(el.homeError, null);
        showError(el.lobbyError, null);
        refreshQr(msg.code);
        if (params.get('bot') === '1') {
          input.setBot(true);
          el.botToggleBtn?.classList.add('btn-accent');
        }
        return;
      }

      if (msg.type === 'lobby') {
        currentLobby = msg;
        setInitProgress(null);
        renderLobby(msg);
        if (isEmbedSim && window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'sim_lobby',
              code: msg.code,
              count: msg.players.filter((p) => p.name !== 'Bootstrap').length,
              state: msg.state,
            },
            '*'
          );
        }
        if (msg.state === 'playing') {
          switchScreen('game');
        } else {
          switchScreen('lobby');
        }
        return;
      }

      if (msg.type === 'match_started') {
        gameOverShown = false;
        el.gameOverModal.classList.add('hidden');
        switchScreen('game');
        return;
      }

      if (msg.type === 'state') {
        if (el.gameStage.classList.contains('hidden')) {
          switchScreen('game');
        }
        renderer.ingestState(msg);
        updateHud(msg);
        if (msg.state === 'gameover' && !gameOverShown) {
          gameOverShown = true;
          showGameOver(msg);
        }
      }
    },
  });
}

function renderLobby(lobby) {
  const me = lobby.players.find((p) => p.id === myPlayerId);
  const amHost = lobby.hostId === myPlayerId;

  el.roomCodeDisplay.textContent = lobby.code;
  el.playerCountBadge.textContent = `${lobby.players.length} / ${lobby.maxPlayers} MÁY`;

  // Layout controls (host can toggle)
  el.lobbyLayoutStrip.classList.toggle('active', lobby.layout === 'strip');
  el.lobbyLayoutFacing.classList.toggle('active', lobby.layout === 'facing');
  el.lobbyLayoutStrip.disabled = !amHost;
  el.lobbyLayoutFacing.disabled = !amHost;

  // Render physical phone formation diagram
  renderFormation(lobby, amHost);

  // Live dynamic difficulty scaling preview
  const d = lobby.difficultyPreview;
  el.tierBadge.textContent = `${d.tier.label} · Độ khó ${d.threatRating}/10`;
  el.diffTierDesc.textContent = d.tier.description;
  el.diffSummaryGrid.innerHTML = `
    <div class="diff-stat">
      <div class="diff-stat-label">Máu Lõi Đội</div>
      <div class="diff-stat-value">${d.teamMaxHp} HP</div>
    </div>
    <div class="diff-stat">
      <div class="diff-stat-label">Máu Địch (Wave 1)</div>
      <div class="diff-stat-value">×${d.hpMult}</div>
    </div>
    <div class="diff-stat">
      <div class="diff-stat-label">Số Địch / Wave 1</div>
      <div class="diff-stat-value">${d.enemyCount}</div>
    </div>
    <div class="diff-stat">
      <div class="diff-stat-label">Điệp Viên Màu</div>
      <div class="diff-stat-value">${Math.round(d.spyChance * 100)}%</div>
    </div>
  `;

  // Scaling table 1..10
  if (el.scalingTableBody && lobby.scalingTable) {
    el.scalingTableBody.innerHTML = lobby.scalingTable
      .map(
        (row) => `
      <tr class="${row.n === lobby.players.length ? 'current-n' : ''}">
        <td>${row.n} máy</td>
        <td>${row.tier}</td>
        <td>${row.teamMaxHp}</td>
        <td>×${row.hpMult}</td>
        <td>${row.enemyCount}</td>
        <td>${row.spyPct}%</td>
        <td>Mỗi ${row.bossEvery}W</td>
      </tr>`
      )
      .join('');
  }

  // Ship selector with live pixel-arcade SVG sprite previews
  const shipColor = me?.color || '#00F0FF';
  el.shipGrid.innerHTML = lobby.ships
    .map((s) => {
      const selected = me && me.shipId === s.id;
      return `
        <button type="button" class="ship-card ${selected ? 'selected' : ''}" data-ship="${s.id}">
          <div class="ship-card-head">
            <span class="ship-card-name">${s.name}</span>
            <span class="ship-sprite-preview" aria-hidden="true">${shipPreviewSvg(s.id, selected ? '#FFE600' : shipColor)}</span>
          </div>
          <span class="ship-card-role">${s.role}</span>
          <div class="ship-bars">
            <div class="ship-bar-row"><span>MÁU</span><div class="ship-bar-track"><div class="ship-bar-fill" style="width:${s.stats.health * 20}%"></div></div></div>
            <div class="ship-bar-row"><span>ST</span><div class="ship-bar-track"><div class="ship-bar-fill" style="width:${s.stats.damage * 20}%"></div></div></div>
            <div class="ship-bar-row"><span>TỐC</span><div class="ship-bar-track"><div class="ship-bar-fill" style="width:${s.stats.speed * 20}%"></div></div></div>
          </div>
        </button>`;
    })
    .join('');

  el.shipGrid.querySelectorAll('[data-ship]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.unlock();
      send({ type: 'update_choice', shipId: btn.dataset.ship });
    });
  });

  // Start / Ready buttons
  el.startMatchBtn.classList.toggle('hidden', !amHost);
  el.readyBtn.classList.toggle('hidden', amHost);
  if (me) {
    isReady = me.ready;
    el.readyBtn.textContent = isReady ? 'ĐÃ SẴN SÀNG' : 'SẴN SÀNG';
  }
}

const MINI_SPRITES = {
  square: ['..1.1..', '.11111.', '1122211', '1111111', '1.111.1', '3..3..3'],
  triangle: ['...1...', '..121..', '.11111.', '.11111.', '11.1.11', '1..3..1'],
  circle: ['..111..', '.11211.', '1122211', '1111111', '.11311.', '..3.3..'],
  chevron: ['...1...', '..121..', '.11211.', '1111111', '11.1.11', '1..3..1'],
  cross: ['..111..', '..121..', '1112111', '1111111', '1.111.1', '..3.3..'],
  hexagon: ['.11111.', '1122211', '1111111', '1111111', '.11311.', '..333..'],
  kite: ['...1...', '..121..', '.11211.', '1111111', '.11111.', '..131..'],
  star: ['...1...', '..121..', '1112111', '.11111.', '11.3.11', '1..3..1'],
};

function shipPreviewSvg(shipId, color) {
  const rows = MINI_SPRITES[shipId] || MINI_SPRITES.square;
  let rects = '';
  rows.forEach((line, r) => {
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      if (ch === '.') continue;
      const fill = ch === '2' ? '#FFFDF5' : ch === '3' ? '#FF006E' : color;
      rects += `<rect x="${c * 3}" y="${r * 3}" width="3" height="3" fill="${fill}"/>`;
    }
  });
  return `<svg width="21" height="18" viewBox="0 0 21 18" shape-rendering="crispEdges">${rects}</svg>`;
}

function renderFormation(lobby, amHost) {
  const renderSlot = (p) => {
    const isMe = p.id === myPlayerId;
    return `
      <div class="phone-slot ${isMe ? 'is-me' : ''} ${p.flipped ? 'flipped' : ''}" style="border-color: ${p.color}">
        <span class="slot-index">P${p.slot + 1}${p.flipped ? ' 180' : ''}</span>
        <div class="slot-dot" style="background: ${p.color}"></div>
        <span class="slot-name">${escapeHtml(p.name)}</span>
        <span class="slot-meta">${p.shipId.toUpperCase()}${p.isHost ? ' [HOST]' : ''}</span>
        ${
          amHost && lobby.players.length > 1
            ? `<div class="slot-controls">
                <button type="button" class="slot-btn" aria-label="Dịch trái" data-move="-1" data-pid="${p.id}">&lt;</button>
                <button type="button" class="slot-btn" aria-label="Dịch phải" data-move="1" data-pid="${p.id}">&gt;</button>
              </div>`
            : ''
        }
      </div>`;
  };

  if (lobby.layout === 'facing' && lobby.players.length >= 2) {
    const topRow = lobby.players.filter((p) => p.row === 0);
    const bottomRow = lobby.players.filter((p) => p.row === 1);
    el.formationBoard.innerHTML = `
      <div class="formation-row">${topRow.map(renderSlot).join('')}</div>
      <div class="rift-divider">KHE NỨT TRUNG TÂM · XẾP ĐẦU MÁY CHẠM NHAU</div>
      <div class="formation-row">${bottomRow.map(renderSlot).join('')}</div>
    `;
  } else {
    el.formationBoard.innerHTML = `
      <div class="formation-row">${lobby.players.map(renderSlot).join('')}</div>
    `;
  }

  el.formationBoard.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', () => {
      send({
        type: 'reorder_slot',
        targetPlayerId: btn.dataset.pid,
        direction: Number(btn.dataset.move),
      });
    });
  });
}

function updateHud(st) {
  el.hudWave.textContent = `W${st.wave}`;
  el.hudScore.textContent = st.score.toLocaleString('vi-VN');
  el.hudTier.textContent = `${st.difficulty.playerCount}P · ${st.difficulty.tierId.toUpperCase()}`;

  const hpPct = Math.max(0, Math.min(100, (st.teamHp / Math.max(1, st.teamMaxHp)) * 100));
  el.coreBarFill.style.width = `${hpPct}%`;
  el.coreBarFill.style.background =
    hpPct > 50 ? '#38FF7A' : hpPct > 25 ? '#FFE600' : '#FF1E2D';
  el.coreHpText.textContent = `${st.teamHp}/${st.teamMaxHp}`;
}

function showGameOver(st) {
  el.finalWave.textContent = `Wave ${st.wave}`;
  el.finalScore.textContent = st.score.toLocaleString('vi-VN');
  el.finalCrossKills.textContent = String(st.crossScreenKills);
  el.finalSpyKills.textContent = String(st.spyKills);

  const sorted = [...st.players].sort((a, b) => b.kills - a.kills);
  el.finalScoreboard.innerHTML = sorted
    .map(
      (p) => `
      <div class="score-row">
        <div class="score-row-left">
          <span class="slot-dot" style="width:12px;height:12px;background:${p.color}"></span>
          <strong>#${p.slot + 1} ${escapeHtml(p.name)}</strong>
        </div>
        <span>${p.kills} hạ · ${p.crossKills} chi viện</span>
      </div>`
    )
    .join('');

  const amHost = currentLobby && currentLobby.hostId === myPlayerId;
  el.rematchBtn.classList.toggle('hidden', !amHost);
  el.backToLobbyBtn.classList.toggle('hidden', !amHost);
  el.gameOverModal.classList.remove('hidden');
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

// ==================== UI EVENT WIRING ====================

el.createLayoutStrip.addEventListener('click', () => {
  selectedHomeLayout = 'strip';
  el.createLayoutStrip.classList.add('active');
  el.createLayoutFacing.classList.remove('active');
});

el.createLayoutFacing.addEventListener('click', () => {
  selectedHomeLayout = 'facing';
  el.createLayoutFacing.classList.add('active');
  el.createLayoutStrip.classList.remove('active');
});

el.createRoomBtn.addEventListener('click', () => {
  sound.unlock();
  showError(el.homeError, null);
  const name = el.playerNameInput.value.trim() || 'Máy 1';
  setInitProgress(33, '1/3 Đang kết nối máy chủ Wi-Fi...', true);
  connectWs(() => {
    setInitProgress(66, '2/3 Đang khởi tạo mã phòng...', true);
    send({ type: 'create_room', name, layout: selectedHomeLayout, shipId: 'square' });
  });
});

el.joinRoomBtn.addEventListener('click', () => {
  sound.unlock();
  const code = el.joinCodeInput.value.trim().toUpperCase();
  if (!code) {
    showError(el.homeError, 'Hãy nhập mã phòng 4 ký tự.');
    return;
  }
  showError(el.homeError, null);
  const name = el.playerNameInput.value.trim() || '';
  setInitProgress(40, '1/2 Đang kết nối máy chủ Wi-Fi...', true);
  connectWs(() => {
    setInitProgress(75, `2/2 Đang vào phòng ${code}...`, true);
    send({ type: 'join_room', code, name, shipId: 'square' });
  });
});

el.lobbyLayoutStrip.addEventListener('click', () => send({ type: 'set_layout', layout: 'strip' }));
el.lobbyLayoutFacing.addEventListener('click', () => send({ type: 'set_layout', layout: 'facing' }));

el.toggleScalingTableBtn.addEventListener('click', () => {
  el.scalingTableWrap.classList.toggle('hidden');
});

el.startMatchBtn.addEventListener('click', () => {
  sound.unlock();
  send({ type: 'start_match' });
});

el.readyBtn.addEventListener('click', () => {
  sound.unlock();
  isReady = !isReady;
  send({ type: 'update_choice', ready: isReady });
});

el.leaveRoomBtn.addEventListener('click', () => {
  if (ws) ws.close();
  currentRoomCode = null;
  myPlayerId = null;
  switchScreen('home');
});

el.rematchBtn.addEventListener('click', () => {
  sound.unlock();
  send({ type: 'start_match' });
});

el.backToLobbyBtn.addEventListener('click', () => {
  send({ type: 'return_lobby' });
});

el.tiltToggleBtn.addEventListener('click', async () => {
  const on = await input.toggleTilt();
  el.tiltToggleBtn.textContent = on ? 'NGHIÊNG: BẬT' : 'NGHIÊNG';
  el.tiltToggleBtn.classList.toggle('btn-accent', on);
});

el.muteToggleBtn.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  if (!sound.muted) sound.unlock();
  el.muteToggleBtn.textContent = sound.muted ? 'ÂM: TẮT' : 'ÂM: BẬT';
});

el.botToggleBtn.addEventListener('click', () => {
  const next = !input.state.bot;
  input.setBot(next);
  el.botToggleBtn.textContent = next ? 'AUTO: BẬT' : 'AUTO';
  el.botToggleBtn.classList.toggle('btn-accent', next);
});

window.addEventListener('resize', () => renderer.resize());

// 60 FPS client render + keyboard loop
let lastFrame = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!el.gameStage.classList.contains('hidden')) {
    input.stepKeyboard(dt);
    renderer.renderFrame(dt);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

const copyRoomLinkBtn = document.getElementById('copyRoomLinkBtn');
if (copyRoomLinkBtn) {
  copyRoomLinkBtn.addEventListener('click', async () => {
    if (!currentRoomCode) return;
    const joinUrl = `${lanBaseUrl}/?room=${encodeURIComponent(currentRoomCode)}`;
    try {
      await navigator.clipboard.writeText(joinUrl);
      copyRoomLinkBtn.textContent = 'ĐÃ SAO CHÉP LINK!';
      setTimeout(() => {
        copyRoomLinkBtn.textContent = 'SAO CHÉP LINK MỜI';
      }, 2000);
    } catch {
      window.prompt('Sao chép link mời phòng:', joinUrl);
    }
  });
}

// Boot: fetch LAN address & support URL query auto-join (?room=XXXX&name=May2&bot=1)
fetchNetworkInfo();
const rawUrlRoom = params.get('room');
const urlRoom = rawUrlRoom ? rawUrlRoom.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4) : '';
const urlName = params.get('name');
const urlShip = params.get('ship') || 'square';
if (urlName) el.playerNameInput.value = urlName;
if (urlRoom) {
  el.joinCodeInput.value = urlRoom;
  setInitProgress(35, `1/2 Đang kết nối máy chủ để vào phòng ${urlRoom}...`, true);
  connectWs(() => {
    setInitProgress(75, `2/2 Đang tham gia phòng ${urlRoom}...`, true);
    send({
      type: 'join_room',
      code: urlRoom,
      name: urlName || '',
      shipId: urlShip,
      bot: params.get('bot') === '1',
    });
  });
}
