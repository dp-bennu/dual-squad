import { createTransport } from './transport.js';

// Multi-Phone Wi-Fi Simulator Controller with automatic WebSocket + HTTP fallback

const SHIP_ROTATION = ['square', 'triangle', 'cross', 'chevron', 'circle', 'hexagon', 'kite', 'star'];

const countSelect = document.getElementById('simCountSelect');
const layoutSelect = document.getElementById('simLayoutSelect');
const autoBotCheck = document.getElementById('simAutoBot');
const launchBtn = document.getElementById('simLaunchBtn');
const startMatchBtn = document.getElementById('simStartMatchBtn');
const roomBadge = document.getElementById('simRoomBadge');
const stage = document.getElementById('simStage');
const simStatus = document.getElementById('simStatus');
const simStatusText = document.getElementById('simStatusText');
const simStatusPct = document.getElementById('simStatusPct');
const simStatusBar = document.getElementById('simStatusBar');

let bootstrapTransport = null;
let currentCode = null;
let targetCount = 4;
let transportMode = 'ws';

function setSimProgress(pct, text, ready = false) {
  simStatus.classList.toggle('ready', ready);
  simStatusText.textContent = text;
  simStatusPct.textContent = `${pct}%`;
  simStatusBar.style.width = `${pct}%`;
}

function buildPhoneFrame(index, code, layout, isBot, flipped) {
  const frame = document.createElement('div');
  frame.className = `sim-phone-frame${flipped ? ' flipped-frame' : ''}`;

  const label = document.createElement('div');
  label.className = 'sim-phone-label';
  label.innerHTML = `<span>MÁY #${index + 1}${flipped ? ' (QUAY 180°)' : ''}</span><span>${isBot ? 'BOT' : 'BẠN ĐIỀU KHIỂN'}</span>`;

  const ship = SHIP_ROTATION[index % SHIP_ROTATION.length];
  const iframe = document.createElement('iframe');
  iframe.dataset.phoneIndex = String(index);
  iframe.title = `Virtual Phone ${index + 1}`;
  const modeQuery = transportMode === 'http' ? '&transport=http' : '';
  const targetUrl = `/?room=${encodeURIComponent(code)}&name=${encodeURIComponent(`Máy ${index + 1}`)}&ship=${ship}&bot=${isBot ? '1' : '0'}&embed=1${modeQuery}`;

  if (index === 0) {
    iframe.src = targetUrl;
  } else {
    setTimeout(() => {
      iframe.src = targetUrl;
    }, 150 + index * 100);
  }

  frame.appendChild(label);
  frame.appendChild(iframe);
  return frame;
}

function launchSimulation() {
  if (bootstrapTransport) {
    bootstrapTransport.close();
    bootstrapTransport = null;
  }
  stage.innerHTML = '';
  startMatchBtn.disabled = true;
  launchBtn.disabled = true;

  targetCount = Number(countSelect.value) || 4;
  const layout = layoutSelect.value === 'facing' ? 'facing' : 'strip';
  const useBotsForOthers = autoBotCheck.checked;
  currentCode = null;
  transportMode = 'ws';

  roomBadge.textContent = 'ĐANG TẠO...';
  setSimProgress(15, '1/3 Đang kết nối máy chủ...', false);

  const tr = createTransport({
    onFallback: () => {
      transportMode = 'http';
      setSimProgress(22, '1/3 Proxy chặn WebSocket — đang chuyển sang kết nối HTTP dự phòng...', false);
    },
    onOpen: (mode) => {
      transportMode = mode;
      setSimProgress(
        30,
        `2/3 Đang khởi tạo phòng cho ${targetCount} máy (${mode === 'http' ? 'HTTP Sync' : 'WebSocket'})...`,
        false
      );
      tr.send({
        type: 'create_room',
        name: 'Bootstrap',
        layout,
        shipId: 'square',
      });
    },
    onError: (errMsg) => {
      launchBtn.disabled = false;
      roomBadge.textContent = 'LỖI KẾT NỐI';
      setSimProgress(0, errMsg || 'Không thể kết nối máy chủ. Bấm KHỞI TẠO PHÒNG để thử lại.', false);
    },
    onMessage: (msg) => {
      if (msg.type === 'joined') {
        currentCode = msg.code;
        roomBadge.textContent = `PHÒNG ${currentCode} · 0/${targetCount}`;
        setSimProgress(
          40,
          `3/3 Đã tạo phòng ${currentCode} — Đang kết nối máy ảo (0/${targetCount})...`,
          false
        );
        mountPhones(targetCount, currentCode, layout, useBotsForOthers);
      } else if (msg.type === 'lobby' && msg.players.length >= 2 && tr.isOpen()) {
        // Transfer host cleanly to Phone #1 and close bootstrap session
        tr.close();
        launchBtn.disabled = false;
      }
    },
  });

  bootstrapTransport = tr;
}

window.addEventListener('message', (ev) => {
  const data = ev.data;
  if (!data || data.type !== 'sim_lobby' || data.code !== currentCode) return;

  const connected = Math.min(targetCount, Number(data.count) || 0);
  roomBadge.textContent = `PHÒNG ${currentCode} · ${connected}/${targetCount} MÁY`;
  const modeTag = transportMode === 'http' ? ' · HTTP Sync' : '';

  if (data.state === 'playing') {
    setSimProgress(100, `ĐANG CHIẾN ĐẤU · Phòng ${currentCode} (${connected}/${targetCount} máy${modeTag})`, true);
    return;
  }

  if (connected >= targetCount) {
    startMatchBtn.disabled = false;
    launchBtn.disabled = false;
    setSimProgress(
      100,
      `Sẵn sàng! Phòng ${currentCode} đã kết nối đủ ${connected}/${targetCount} máy${modeTag} — Bấm BẮT ĐẦU TRẬN.`,
      true
    );
  } else {
    const pct = 40 + Math.round((connected / targetCount) * 55);
    setSimProgress(
      pct,
      `3/3 Phòng ${currentCode} — Đang kết nối máy ảo (${connected}/${targetCount}${modeTag})...`,
      false
    );
  }
});

function mountPhones(count, code, layout, useBotsForOthers) {
  stage.innerHTML = '';

  if (layout === 'facing' && count >= 2) {
    const topRow = document.createElement('div');
    topRow.className = 'sim-row';
    const divider = document.createElement('div');
    divider.className = 'rift-divider';
    divider.style.width = '100%';
    divider.style.maxWidth = '1100px';
    divider.textContent = 'KHE NỨT TRUNG TÂM · ĐẠN & ĐỊCH BAY XUYÊN GIỮA 2 HÀNG';
    const bottomRow = document.createElement('div');
    bottomRow.className = 'sim-row';

    for (let i = 0; i < count; i += 1) {
      const isTop = i % 2 === 1;
      const isBot = i > 0 && useBotsForOthers;
      const frame = buildPhoneFrame(i, code, layout, isBot, isTop);
      if (isTop) topRow.appendChild(frame);
      else bottomRow.appendChild(frame);
    }

    stage.appendChild(topRow);
    stage.appendChild(divider);
    stage.appendChild(bottomRow);
  } else {
    const row = document.createElement('div');
    row.className = 'sim-row';
    for (let i = 0; i < count; i += 1) {
      const isBot = i > 0 && useBotsForOthers;
      row.appendChild(buildPhoneFrame(i, code, layout, isBot, false));
    }
    stage.appendChild(row);
  }
}

startMatchBtn.addEventListener('click', () => {
  const iframes = Array.from(stage.querySelectorAll('iframe'));
  for (const frame of iframes) {
    const btn = frame.contentDocument?.getElementById('startMatchBtn');
    if (btn && !btn.classList.contains('hidden')) {
      btn.click();
      return;
    }
  }
});

launchBtn.addEventListener('click', launchSimulation);
launchSimulation();
