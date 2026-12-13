import { MAX_PLAYERS, computeWaveDifficulty, buildScalingTable } from './scaling.js';
import { PLAYER_COLORS, SHIP_LIST, getShipSpec } from './ships.js';
import { GameEngine, CELL_W, CELL_H } from './gameEngine.js';

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existing) {
  for (let tries = 0; tries < 200; tries += 1) {
    let code = '';
    for (let i = 0; i < 4; i += 1) {
      code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    if (!existing.has(code)) return code;
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

export class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.nextPlayerId = 1;
  }

  createRoom({ layout = 'strip', hostName = 'Máy 1', shipId = 'square', ws = null } = {}) {
    const code = generateRoomCode(this.rooms);
    const room = {
      code,
      layout: layout === 'facing' ? 'facing' : 'strip',
      hostId: null,
      players: new Map(),
      engine: null,
      createdAt: Date.now(),
      tickCounter: 0,
    };
    room.engine = new GameEngine(room);
    this.rooms.set(code, room);

    const { player } = this.addPlayer(code, { name: hostName, shipId, ws });
    return { room, player };
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(String(code).trim().toUpperCase()) || null;
  }

  addPlayer(code, { name, shipId = 'square', ws = null, bot = false } = {}) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Không tìm thấy mã phòng này.' };

    const connectedCount = Array.from(room.players.values()).filter((p) => p.connected).length;
    if (connectedCount >= MAX_PLAYERS) {
      return { error: `Phòng đã đạt tối đa ${MAX_PLAYERS} máy chơi cùng lúc.` };
    }

    // Pick first unused color
    const usedColors = new Set(
      Array.from(room.players.values())
        .filter((p) => p.connected)
        .map((p) => p.color.id)
    );
    const color =
      PLAYER_COLORS.find((c) => !usedColors.has(c.id)) ||
      PLAYER_COLORS[connectedCount % PLAYER_COLORS.length];

    const id = `p${this.nextPlayerId++}`;
    const slot = connectedCount;
    const cleanName =
      (name || '').trim().slice(0, 14) || `Máy ${slot + 1}`;
    const validShip = getShipSpec(shipId).id;

    const player = {
      id,
      name: cleanName,
      slot,
      col: slot,
      row: 0,
      flipped: false,
      viewX: slot * CELL_W,
      viewY: 0,
      shipId: validShip,
      color,
      ready: false,
      connected: true,
      ws,
      x: slot * CELL_W + CELL_W / 2,
      y: CELL_H * 0.8,
      aimAngle: 0,
      ammo: 10,
      maxAmmo: 10,
      hp: 100,
      maxHp: 100,
      fireTimer: 0,
      chargeTime: 0,
      invulnTimer: 0,
      kills: 0,
      crossKills: 0,
      spyKills: 0,
      damageDealt: 0,
      input: {
        targetX: 0.5,
        targetY: 0.8,
        aimAngle: 0,
        firing: false,
        charging: false,
        releaseCharge: false,
        bot: !!bot,
      },
    };

    room.players.set(id, player);
    room.emptyAt = null;
    if (!room.hostId || !room.players.has(room.hostId)) {
      room.hostId = id;
    }

    room.engine.assignSlotGeometry();
    if (room.engine.state === 'playing') {
      // Mid-match hot join! Spawn them cleanly & recalibrate difficulty upward
      const spec = getShipSpec(player.shipId);
      player.maxHp = spec.health;
      player.hp = spec.health;
      player.maxAmmo = spec.maxAmmo;
      player.ammo = spec.maxAmmo;
      player.invulnTimer = 2.0;
      const wp = room.engine.localToWorld(player, 0.5, 0.8);
      player.x = wp.x;
      player.y = wp.y;
      room.engine.recalibrateForSquadChange();
    }

    this.broadcastLobby(room);
    return { room, player };
  }

  removePlayer(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return;
    const player = room.players.get(playerId);
    if (!player) return;

    player.connected = false;
    player.ws = null;
    room.players.delete(playerId);

    const remaining = Array.from(room.players.values()).filter((p) => p.connected);
    if (remaining.length === 0) {
      // Keep empty lobby alive briefly so Host phone flicker or Render reconnect doesn't break QR joins
      room.hostId = null;
      room.emptyAt = Date.now();
      if (room.engine.state === 'playing') {
        room.engine.state = 'lobby';
      }
      return;
    }

    if (room.hostId === playerId) {
      room.hostId = remaining[0].id;
    }

    room.engine.assignSlotGeometry();
    if (room.engine.state === 'playing') {
      room.engine.recalibrateForSquadChange();
    }

    this.broadcastLobby(room);
  }

  pruneEmptyRooms(graceMs = 30_000, now = Date.now()) {
    for (const [code, room] of this.rooms.entries()) {
      if (room.emptyAt && now - room.emptyAt >= graceMs) {
        this.rooms.delete(code);
      }
    }
  }

  setLayout(code, playerId, layout) {
    const room = this.getRoom(code);
    if (!room || room.hostId !== playerId || room.engine.state === 'playing') return;
    room.layout = layout === 'facing' ? 'facing' : 'strip';
    room.engine.assignSlotGeometry();
    this.broadcastLobby(room);
  }

  reorderSlot(code, playerId, targetPlayerId, direction) {
    const room = this.getRoom(code);
    if (!room || room.hostId !== playerId || room.engine.state === 'playing') return;
    const list = room.engine.getActivePlayers();
    const idx = list.findIndex((p) => p.id === targetPlayerId);
    if (idx === -1) return;
    const swapIdx = idx + (direction < 0 ? -1 : 1);
    if (swapIdx < 0 || swapIdx >= list.length) return;

    const tmpSlot = list[idx].slot;
    list[idx].slot = list[swapIdx].slot;
    list[swapIdx].slot = tmpSlot;
    room.engine.assignSlotGeometry();
    this.broadcastLobby(room);
  }

  updatePlayerChoice(code, playerId, { shipId, name, ready, bot }) {
    const room = this.getRoom(code);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p) return;

    if (shipId) p.shipId = getShipSpec(shipId).id;
    if (typeof name === 'string' && name.trim()) p.name = name.trim().slice(0, 14);
    if (typeof ready === 'boolean') p.ready = ready;
    if (typeof bot === 'boolean') p.input.bot = bot;

    this.broadcastLobby(room);
  }

  startMatch(code, playerId) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Phòng không tồn tại.' };
    if (room.hostId !== playerId) return { error: 'Chỉ chủ phòng mới có thể bắt đầu.' };

    room.engine.startMatch();
    this.broadcast(room, {
      type: 'match_started',
      layout: room.layout,
      metrics: room.engine.getLayoutMetrics(),
    });
    this.broadcastLobby(room);
    return { ok: true };
  }

  returnToLobby(code, playerId) {
    const room = this.getRoom(code);
    if (!room || room.hostId !== playerId) return;
    room.engine.state = 'lobby';
    room.engine.bullets = [];
    room.engine.enemies = [];
    room.engine.enemyBullets = [];
    room.engine.events = [];
    for (const p of room.players.values()) {
      p.ready = false;
    }
    this.broadcastLobby(room);
  }

  handleInput(code, playerId, msg) {
    const room = this.getRoom(code);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p) return;

    if (Number.isFinite(msg.targetX)) p.input.targetX = Math.max(0, Math.min(1, msg.targetX));
    if (Number.isFinite(msg.targetY)) p.input.targetY = Math.max(0, Math.min(1, msg.targetY));
    if (Number.isFinite(msg.aimAngle)) p.input.aimAngle = Math.max(-1.2, Math.min(1.2, msg.aimAngle));
    if (typeof msg.firing === 'boolean') p.input.firing = msg.firing;
    if (typeof msg.charging === 'boolean') p.input.charging = msg.charging;
    if (msg.releaseCharge) p.input.releaseCharge = true;
    if (typeof msg.bot === 'boolean') p.input.bot = msg.bot;
  }

  buildLobbyPayload(room) {
    const players = room.engine.getActivePlayers();
    const count = Math.max(1, players.length);
    const diffPreview = computeWaveDifficulty(count, 1);

    return {
      type: 'lobby',
      code: room.code,
      state: room.engine.state,
      layout: room.layout,
      hostId: room.hostId,
      maxPlayers: MAX_PLAYERS,
      metrics: room.engine.getLayoutMetrics(),
      difficultyPreview: diffPreview,
      scalingTable: buildScalingTable(1).map((d) => ({
        n: d.playerCount,
        tier: d.tier.label,
        vnLabel: d.tier.vnLabel,
        hpMult: d.hpMult,
        enemyCount: d.enemyCount,
        teamMaxHp: d.teamMaxHp,
        spyPct: Math.round(d.spyChance * 100),
        bossEvery: d.tier.bossEveryWaves,
        threatRating: d.threatRating,
      })),
      ships: SHIP_LIST.map((s) => ({
        id: s.id,
        name: s.name,
        role: s.role,
        description: s.description,
        stats: s.stats,
      })),
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        slot: p.slot,
        col: p.col,
        row: p.row,
        flipped: p.flipped,
        shipId: p.shipId,
        color: p.color.hex,
        colorName: p.color.name,
        ready: p.ready,
        bot: !!p.input.bot,
        isHost: p.id === room.hostId,
      })),
    };
  }

  broadcastLobby(room) {
    this.broadcast(room, this.buildLobbyPayload(room));
  }

  broadcast(room, payload) {
    const raw = JSON.stringify(payload);
    for (const p of room.players.values()) {
      if (p.ws && p.ws.readyState === 1) {
        p.ws.send(raw);
      }
    }
  }

  tickAll(dt) {
    for (const room of this.rooms.values()) {
      if (room.engine.state !== 'playing') continue;
      room.engine.step(dt);
      room.tickCounter += 1;
      // Broadcast snapshots at 25–30 Hz (every 2 ticks of 60Hz loop = 30 Hz)
      if (room.tickCounter % 2 === 0 || room.engine.state === 'gameover') {
        this.broadcast(room, room.engine.buildSnapshot());
      }
    }
  }
}
