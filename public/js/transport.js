// Unified realtime transport: uses native WebSocket on Wi-Fi LAN and falls back
// automatically to HTTP JSON sync (/api/send + /api/poll) behind proxies that block WebSockets.

const WS_CONNECT_TIMEOUT_MS = 1800;
const HTTP_POLL_INTERVAL_MS = 100;

function randomClientId() {
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createTransport({ onOpen, onMessage, onError, onClose, onFallback } = {}) {
  let mode = 'connecting'; // 'connecting' | 'ws' | 'http' | 'closed'
  let ws = null;
  let wsTimer = null;
  let cid = null;
  let pollTimer = null;
  let pollFailures = 0;

  const deliver = (messages) => {
    if (!Array.isArray(messages)) return;
    for (const msg of messages) {
      if (mode === 'closed') return;
      onMessage?.(msg);
    }
  };

  function startHttpFallback() {
    if (mode === 'http' || mode === 'closed') return;
    clearTimeout(wsTimer);
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }

    mode = 'http';
    cid = randomClientId();
    onFallback?.();

    // Verify HTTP reachability with an instant poll before reporting open
    fetch(`/api/poll?cid=${encodeURIComponent(cid)}`, { cache: 'no-store' })
      .then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp.json();
      })
      .then((data) => {
        if (mode === 'closed') return;
        onOpen?.('http');
        deliver(data.messages);
        schedulePoll(HTTP_POLL_INTERVAL_MS);
      })
      .catch(() => {
        if (mode === 'closed') return;
        mode = 'closed';
        onError?.('Không thể kết nối tới máy chủ (cả WebSocket và HTTP đều thất bại).');
      });
  }

  function schedulePoll(delayMs = HTTP_POLL_INTERVAL_MS) {
    if (mode !== 'http') return;
    pollTimer = setTimeout(async () => {
      if (mode !== 'http') return;
      try {
        const resp = await fetch(`/api/poll?cid=${encodeURIComponent(cid)}&wait=1`, {
          cache: 'no-store',
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        pollFailures = 0;
        deliver(data.messages);
        schedulePoll(HTTP_POLL_INTERVAL_MS);
      } catch {
        pollFailures += 1;
        // Back off cleanly on transient proxy throttling instead of permanently dropping session
        const backoff = Math.min(2000, 250 * pollFailures);
        schedulePoll(backoff);
      }
    }, delayMs);
  }

  const forceHttp =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('transport') === 'http';
  if (forceHttp) {
    startHttpFallback();
  } else {
    // Try native WebSocket first for lowest LAN latency
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}`);

      wsTimer = setTimeout(() => {
        if (mode === 'connecting') startHttpFallback();
      }, WS_CONNECT_TIMEOUT_MS);

      ws.addEventListener('open', () => {
        if (mode !== 'connecting') {
          ws?.close();
          return;
        }
        clearTimeout(wsTimer);
        mode = 'ws';
        onOpen?.('ws');
      });

      ws.addEventListener('message', (ev) => {
        if (mode !== 'ws') return;
        try {
          onMessage?.(JSON.parse(ev.data));
        } catch {
          // ignore
        }
      });

      ws.addEventListener('error', () => {
        if (mode === 'connecting') {
          startHttpFallback();
        } else if (mode === 'ws') {
          onError?.('Kết nối WebSocket bị gián đoạn.');
        }
      });

      ws.addEventListener('close', () => {
        clearTimeout(wsTimer);
        if (mode === 'connecting') {
          startHttpFallback();
        } else if (mode === 'ws') {
          mode = 'closed';
          onClose?.();
        }
      });
    } catch {
      startHttpFallback();
    }
  }

  return {
    getMode() {
      return mode;
    },
    isOpen() {
      return mode === 'ws' || mode === 'http';
    },
    send(msg) {
      if (mode === 'ws' && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
        return;
      }
      if (mode === 'http' && cid) {
        fetch('/api/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cid, msg }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data) deliver(data.messages);
          })
          .catch(() => {});
      }
    },
    close() {
      if (mode === 'closed') return;
      const prevMode = mode;
      mode = 'closed';
      clearTimeout(wsTimer);
      clearTimeout(pollTimer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      if (prevMode === 'http' && cid) {
        fetch('/api/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cid }),
          keepalive: true,
        }).catch(() => {});
      }
    },
  };
}
