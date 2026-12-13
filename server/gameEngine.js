import { computeWaveDifficulty } from './scaling.js';
import { getShipSpec } from './ships.js';

export const CELL_W = 400;
export const CELL_H = 680;
export const DEATH_LINE_MARGIN = 26;
const CHARGE_AMMO_COST = 2.2;

let nextEntityId = 1;
function uid() {
  nextEntityId = (nextEntityId % 1_000_000) + 1;
  return nextEntityId;
}

// Segment-to-point squared distance prevents fast bullets from tunneling through small shards
function distPointToSegmentSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

export class GameEngine {
  constructor(room) {
    this.room = room; // { code, layout: 'strip' | 'facing', players: Map }
    this.state = 'lobby'; // 'lobby' | 'playing' | 'gameover'
    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.crossScreenKills = 0;
    this.spyKills = 0;
    this.bossesDefeated = 0;
    this.elapsedSec = 0;

    this.difficulty = computeWaveDifficulty(1, 1);
    this.teamMaxHp = this.difficulty.teamMaxHp;
    this.teamHp = this.teamMaxHp;

    this.bullets = [];
    this.enemies = [];
    this.enemyBullets = [];
    this.events = []; // transient FX/audio events cleared after snapshot broadcast

    this.waveEnemiesRemainingToSpawn = 0;
    this.spawnTimer = 0;
    this.waveBannerTimer = 0;
    this.waveClearDelay = 0;
    this.bossSpawnedThisWave = false;
    this.lastActiveCount = 0;
  }

  getLayoutMetrics() {
    const players = this.getActivePlayers();
    const count = Math.max(1, players.length);
    if (this.room.layout === 'facing' && count >= 2) {
      const cols = Math.ceil(count / 2);
      return {
        layout: 'facing',
        cols,
        rows: 2,
        worldW: cols * CELL_W,
        worldH: 2 * CELL_H,
        riftY: CELL_H,
      };
    }
    return {
      layout: 'strip',
      cols: count,
      rows: 1,
      worldW: count * CELL_W,
      worldH: CELL_H,
      riftY: 0,
    };
  }

  getActivePlayers() {
    return Array.from(this.room.players.values())
      .filter((p) => p.connected)
      .sort((a, b) => a.slot - b.slot);
  }

  assignSlotGeometry() {
    const players = this.getActivePlayers();
    const metrics = this.getLayoutMetrics();

    players.forEach((p, idx) => {
      p.slot = idx;
      if (metrics.layout === 'facing') {
        // Even slots on Bottom row (row=1, upright), Odd slots on Top row (row=0, flipped 180°)
        p.row = idx % 2 === 0 ? 1 : 0;
        p.col = Math.floor(idx / 2);
        p.flipped = p.row === 0;
      } else {
        p.row = 0;
        p.col = idx;
        p.flipped = false;
      }
      p.viewX = p.col * CELL_W;
      p.viewY = p.row * CELL_H;
    });

    return metrics;
  }

  startMatch() {
    const players = this.getActivePlayers();
    if (players.length === 0) return false;

    this.assignSlotGeometry();
    this.state = 'playing';
    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.crossScreenKills = 0;
    this.spyKills = 0;
    this.bossesDefeated = 0;
    this.elapsedSec = 0;

    this.bullets = [];
    this.enemies = [];
    this.enemyBullets = [];
    this.events = [];

    this.lastActiveCount = players.length;
    this.difficulty = computeWaveDifficulty(players.length, 1);
    this.teamMaxHp = this.difficulty.teamMaxHp;
    this.teamHp = this.teamMaxHp;

    // Initialize every player ship inside its assigned viewport
    for (const p of players) {
      const spec = getShipSpec(p.shipId);
      p.maxHp = spec.health;
      p.hp = spec.health;
      p.ammo = spec.maxAmmo;
      p.maxAmmo = spec.maxAmmo;
      p.fireTimer = 0;
      p.chargeTime = 0;
      p.invulnTimer = 1.5;
      p.kills = 0;
      p.crossKills = 0;
      p.spyKills = 0;
      p.damageDealt = 0;

      // Local normalized coords (0..1)
      p.localX = 0.5;
      p.localY = 0.8;
      p.aimAngle = 0;
      const worldPos = this.localToWorld(p, p.localX, p.localY);
      p.x = worldPos.x;
      p.y = worldPos.y;
    }

    this.beginWave(1);
    return true;
  }

  localToWorld(player, localX, localY) {
    const lx = Math.max(0.06, Math.min(0.94, localX));
    const ly = Math.max(0.32, Math.min(0.92, localY));
    if (player.flipped) {
      return {
        x: player.viewX + (1 - lx) * CELL_W,
        y: player.viewY + (1 - ly) * CELL_H,
      };
    }
    return {
      x: player.viewX + lx * CELL_W,
      y: player.viewY + ly * CELL_H,
    };
  }

  beginWave(waveNum) {
    const active = this.getActivePlayers();
    const count = Math.max(1, active.length);
    this.wave = waveNum;
    this.lastActiveCount = count;
    this.difficulty = computeWaveDifficulty(count, waveNum);

    // Adjust teamMaxHp proportionally if squad size changed mid-match
    const prevMax = this.teamMaxHp;
    this.teamMaxHp = this.difficulty.teamMaxHp;
    if (prevMax > 0 && this.teamMaxHp !== prevMax) {
      const ratio = this.teamHp / prevMax;
      this.teamHp = Math.min(this.teamMaxHp, Math.max(1, Math.round(ratio * this.teamMaxHp)));
    }

    // Small between-wave shield recovery (15% of max HP)
    if (waveNum > 1) {
      this.teamHp = Math.min(this.teamMaxHp, this.teamHp + Math.round(this.teamMaxHp * 0.15));
      for (const p of active) {
        p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.35));
      }
    }

    this.waveEnemiesRemainingToSpawn = this.difficulty.enemyCount;
    this.waveIsBossWave = this.difficulty.isBossWave;
    this.spawnTimer = 0.8;
    this.waveBannerTimer = 2.4;
    this.waveClearDelay = 0;
    this.bossSpawnedThisWave = false;

    this.pushEvent({
      kind: 'wave_start',
      wave: waveNum,
      isBossWave: this.waveIsBossWave,
      tierLabel: this.difficulty.tier.vnLabel,
      threatRating: this.difficulty.threatRating,
    });
  }

  /**
   * Called automatically when a device joins or leaves during a live match.
   */
  recalibrateForSquadChange() {
    if (this.state !== 'playing') return;
    const active = this.getActivePlayers();
    if (active.length === 0) {
      this.state = 'gameover';
      return;
    }

    const metrics = this.assignSlotGeometry();
    const count = active.length;
    if (count !== this.lastActiveCount) {
      const prevMax = this.teamMaxHp;
      const prevEnemyCount = this.difficulty.enemyCount || 1;
      this.lastActiveCount = count;
      this.difficulty = computeWaveDifficulty(count, this.wave);
      this.teamMaxHp = this.difficulty.teamMaxHp;
      if (prevMax > 0) {
        const ratio = this.teamHp / prevMax;
        this.teamHp = Math.min(this.teamMaxHp, Math.max(1, Math.round(ratio * this.teamMaxHp)));
      }
      // Proportionally scale remaining unspawned enemies to match new squad size
      if (this.waveEnemiesRemainingToSpawn > 0) {
        const remRatio = this.waveEnemiesRemainingToSpawn / prevEnemyCount;
        this.waveEnemiesRemainingToSpawn = Math.max(
          1,
          Math.round(remRatio * this.difficulty.enemyCount)
        );
      }

      const activeIds = new Set(active.map((p) => p.id));
      for (const e of this.enemies) {
        if (e.spyOwnerId && !activeIds.has(e.spyOwnerId)) {
          e.spyOwnerId = null;
          e.spyColor = null;
        }
        if (e.kind === 'boss' && e.bossColorOwnerId && !activeIds.has(e.bossColorOwnerId)) {
          const nextOwner = active[Math.floor(Math.random() * active.length)];
          e.bossColorOwnerId = nextOwner.id;
          e.bossColorHex = nextOwner.color.hex;
          e.color = nextOwner.color.hex;
        }
        // Keep enemies inside the updated world width
        e.x = Math.max(e.radius + 8, Math.min(metrics.worldW - e.radius - 8, e.x));
      }

      // Immediately snap players into their updated viewport bounds
      for (const p of active) {
        p.x = Math.max(p.viewX + 24, Math.min(p.viewX + CELL_W - 24, p.x));
        const minY = p.flipped ? p.viewY + 46 : p.viewY + CELL_H * 0.34;
        const maxY = p.flipped ? p.viewY + CELL_H * 0.66 : p.viewY + CELL_H - 46;
        p.y = Math.max(minY, Math.min(maxY, p.y));
      }

      this.pushEvent({
        kind: 'scaling_update',
        playerCount: count,
        tierLabel: this.difficulty.tier.vnLabel,
        threatRating: this.difficulty.threatRating,
      });
    }
  }

  pushEvent(ev) {
    if (this.events.length < 80) {
      this.events.push(ev);
    }
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  step(dt) {
    if (this.state !== 'playing') return;

    this.elapsedSec += dt;
    const metrics = this.getLayoutMetrics();
    const players = this.getActivePlayers();
    if (players.length === 0) {
      this.state = 'gameover';
      return;
    }

    if (this.waveBannerTimer > 0) {
      this.waveBannerTimer = Math.max(0, this.waveBannerTimer - dt);
    }

    // 1. Update players (including optional AI co-pilot for simulator/testing)
    for (const p of players) {
      if (p.input.bot) {
        this.runBotAI(p, dt, metrics);
      }
      this.updatePlayer(p, dt, metrics);
    }

    // 2. Spawn enemies & Bosses according to dynamic scaling
    this.updateSpawning(dt, metrics, players);

    // 3. Update player bullets (with cross-screen traversal & collisions)
    this.updateBullets(dt, metrics, players);

    // 4. Update enemies (movement, cross-screen portal FX, shooting, death-line breach)
    this.updateEnemies(dt, metrics, players);

    // 5. Update enemy bullets
    this.updateEnemyBullets(dt, metrics, players);

    // 6. Check wave completion or defeat
    if (this.teamHp <= 0) {
      this.teamHp = 0;
      this.state = 'gameover';
      this.pushEvent({ kind: 'game_over', wave: this.wave, score: this.score });
      return;
    }

    if (
      this.waveEnemiesRemainingToSpawn <= 0 &&
      this.enemies.length === 0 &&
      (!this.waveIsBossWave || this.bossSpawnedThisWave)
    ) {
      this.waveClearDelay += dt;
      if (this.waveClearDelay >= 2.0) {
        this.beginWave(this.wave + 1);
      }
    }
  }

  runBotAI(player, dt, metrics) {
    // Prioritize: (1) Spies matching my color anywhere, (2) Boss matching my color, (3) Closest threat in my lane
    let target = null;
    let bestScore = -Infinity;

    for (const e of this.enemies) {
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      const dist = Math.hypot(dx, dy) + 1;

      // Ignore enemies behind us in strip mode, or behind us in facing mode
      const forwardSign = player.flipped ? 1 : -1;
      if ((e.y - player.y) * forwardSign < -30) continue;

      let priority = 1000 / dist;
      const inMyCol = Math.floor(e.x / CELL_W) === player.col;
      if (inMyCol) priority *= 2.1;
      if (e.spyOwnerId === player.id) priority *= 4.5;
      else if (e.spyOwnerId && e.spyOwnerId !== player.id) priority *= 0.05;
      if (e.kind === 'boss') {
        priority *= e.bossColorOwnerId === player.id ? 3.5 : 1.3;
      }

      if (priority > bestScore) {
        bestScore = priority;
        target = e;
      }
    }

    if (target) {
      // Move horizontally inside own viewport toward target X
      const desiredWorldX = Math.max(
        player.viewX + 34,
        Math.min(player.viewX + CELL_W - 34, target.x)
      );
      let desiredLocalX = (desiredWorldX - player.viewX) / CELL_W;
      if (player.flipped) desiredLocalX = 1 - desiredLocalX;
      player.input.targetX = desiredLocalX;
      player.input.targetY = 0.79;

      // Aim diagonally if target is on another screen!
      const dx = target.x - player.x;
      const dy = target.y - player.y;
      const forwardY = player.flipped ? dy : -dy;
      const lateralX = player.flipped ? -dx : dx;
      const rawAngle = Math.atan2(lateralX, Math.max(40, forwardY));
      player.input.aimAngle = Math.max(-1.05, Math.min(1.05, rawAngle));
      player.input.firing = player.ammo >= 1;
      player.input.charging = false;
    } else {
      player.input.targetX = 0.5 + Math.sin(this.elapsedSec * 1.4 + player.slot) * 0.25;
      player.input.targetY = 0.8;
      player.input.aimAngle = 0;
      player.input.firing = false;
    }
  }

  updatePlayer(p, dt, metrics) {
    const spec = getShipSpec(p.shipId);

    // Refill ammo
    p.ammo = Math.min(p.maxAmmo, p.ammo + spec.refillRate * dt);
    if (p.fireTimer > 0) p.fireTimer = Math.max(0, p.fireTimer - dt);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);

    // Move smoothly toward desired normalized position
    const targetWorld = this.localToWorld(p, p.input.targetX, p.input.targetY);
    const dx = targetWorld.x - p.x;
    const dy = targetWorld.y - p.y;
    const dist = Math.hypot(dx, dy);
    const maxStep = spec.speed * dt * 1.55;
    if (dist > 1) {
      const move = Math.min(dist, maxStep);
      p.x += (dx / dist) * move;
      p.y += (dy / dist) * move;
    }

    // Clamp cleanly inside player's assigned viewport
    p.x = Math.max(p.viewX + 24, Math.min(p.viewX + CELL_W - 24, p.x));
    const minY = p.flipped ? p.viewY + 46 : p.viewY + CELL_H * 0.34;
    const maxY = p.flipped ? p.viewY + CELL_H * 0.66 : p.viewY + CELL_H - 46;
    p.y = Math.max(minY, Math.min(maxY, p.y));

    // Smooth aim angle
    const clampedAim = Math.max(-1.12, Math.min(1.12, Number(p.input.aimAngle) || 0));
    p.aimAngle = clampedAim;

    // Charging shot
    if (p.input.charging && p.ammo >= 1) {
      p.chargeTime = Math.min(1.2, p.chargeTime + dt);
    }

    if (p.input.releaseCharge) {
      p.input.releaseCharge = false;
      if (p.chargeTime >= 0.35 && p.ammo >= CHARGE_AMMO_COST) {
        this.fireBullet(p, spec, Math.min(1, p.chargeTime / 1.0));
      } else if (p.fireTimer <= 0 && p.ammo >= 1) {
        this.fireBullet(p, spec, 0);
      }
      p.chargeTime = 0;
    } else if (p.input.firing && !p.input.charging && p.fireTimer <= 0 && p.ammo >= 1) {
      this.fireBullet(p, spec, 0);
    }
  }

  fireBullet(player, spec, chargePct) {
    const isCharged = chargePct >= 0.35;
    const ammoCost = isCharged ? CHARGE_AMMO_COST : 1;
    if (player.ammo < ammoCost) return;

    player.ammo -= ammoCost;
    player.fireTimer = spec.fireCooldown * (isCharged ? 1.35 : 1);

    // Base forward direction in world space
    const baseAngle = player.flipped
      ? Math.PI / 2 - player.aimAngle
      : -Math.PI / 2 + player.aimAngle;

    const count = isCharged && spec.spread === 1 ? 1 : spec.spread;
    const spreadStep = count === 3 ? 0.24 : count === 2 ? 0.1 : 0;

    for (let i = 0; i < count; i += 1) {
      const offsetIdx = i - (count - 1) / 2;
      const angle = baseAngle + offsetIdx * spreadStep;
      const speed = spec.bulletSpeed * (isCharged ? 1.12 : 1);
      const damage = spec.damage * (isCharged ? 1 + (spec.chargeMult - 1) * chargePct : 1);

      this.bullets.push({
        id: uid(),
        ownerId: player.id,
        ownerSlot: player.slot,
        color: player.color.hex,
        x: player.x + Math.cos(angle) * 20,
        y: player.y + Math.sin(angle) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: isCharged ? 9 + chargePct * 5 : 5,
        damage,
        pierce: isCharged ? spec.pierce + 1 : spec.pierce,
        splashRadius: isCharged ? Math.max(spec.splashRadius, 36) : spec.splashRadius,
        charged: isCharged,
        healsCoreOnKill: isCharged ? spec.healsCoreOnChargeKill || 0 : 0,
        originCol: player.col,
        originRow: player.row,
        crossedScreen: false,
        hitIds: new Set(),
        ttl: 3.4,
      });
    }

    this.pushEvent({
      kind: isCharged ? 'charge_shot' : 'shot',
      x: player.x,
      y: player.y,
      color: player.color.hex,
      slot: player.slot,
    });
  }

  updateSpawning(dt, metrics, players) {
    // Boss wave trigger when ~50% of regular wave remains
    if (
      this.waveIsBossWave &&
      !this.bossSpawnedThisWave &&
      this.waveEnemiesRemainingToSpawn <= Math.floor(this.difficulty.enemyCount * 0.5)
    ) {
      this.spawnBoss(metrics, players);
      this.bossSpawnedThisWave = true;
    }

    if (this.waveEnemiesRemainingToSpawn <= 0) return;
    if (this.enemies.length >= this.difficulty.maxConcurrent) return;

    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;

    const intervalSec = this.difficulty.spawnIntervalMs / 1000;
    this.spawnTimer = intervalSec * (0.82 + Math.random() * 0.36);

    // For larger squads (4+), occasionally trigger synchronized pincer bursts across multiple phones
    const burst =
      Math.random() < 0.25 && this.difficulty.pincerBurstSize > 1
        ? Math.min(this.difficulty.pincerBurstSize, this.waveEnemiesRemainingToSpawn)
        : 1;

    for (let i = 0; i < burst; i += 1) {
      if (this.enemies.length >= this.difficulty.maxConcurrent) break;
      this.spawnRegularEnemy(metrics, players);
      this.waveEnemiesRemainingToSpawn -= 1;
    }
  }

  spawnRegularEnemy(metrics, players) {
    const d = this.difficulty;
    const roll = Math.random();

    let kind = 'grunt';
    if (roll < d.spyChance && players.length >= 2) {
      kind = 'spy';
    } else if (roll < d.spyChance + d.splitterChance) {
      kind = 'splitter';
    } else if (roll < d.spyChance + d.splitterChance + d.armoredChance) {
      kind = 'armored';
    }

    // Pick spawn lane
    const spawnCol = Math.floor(Math.random() * metrics.cols);
    const x = spawnCol * CELL_W + 45 + Math.random() * (CELL_W - 90);

    let y = -26;
    let dirY = 1; // +1 moves down toward bottom death line, -1 moves up toward top death line (facing mode)
    if (metrics.layout === 'facing') {
      // Spawn at the Center Rift moving ONLY toward an occupied cell in this column
      y = metrics.riftY;
      const colHasTop = players.some((p) => p.col === spawnCol && p.row === 0);
      const colHasBottom = players.some((p) => p.col === spawnCol && p.row === 1);
      if (colHasTop && colHasBottom) {
        dirY = Math.random() < 0.5 ? 1 : -1;
      } else {
        dirY = colHasBottom ? 1 : -1;
      }
      y += dirY * 14;
    }

    const crossDrift =
      metrics.cols > 1 && Math.random() < d.crossScreenChance
        ? (Math.random() < 0.5 ? -1 : 1) * (42 + Math.random() * 68) * d.speedMult
        : (Math.random() - 0.5) * 28;

    let baseHp = 32;
    let baseSpeed = 76;
    let radius = 19;
    let scoreValue = 100;
    let color = '#E8F7FF';
    let spyOwnerId = null;
    let spyColor = null;

    if (kind === 'splitter') {
      baseHp = 44;
      baseSpeed = 68;
      radius = 22;
      scoreValue = 160;
      color = '#FF7A00';
    } else if (kind === 'armored') {
      baseHp = 82;
      baseSpeed = 50;
      radius = 25;
      scoreValue = 220;
      color = '#FF1E2D';
    } else if (kind === 'spy') {
      // Pick an owner from a DIFFERENT lane/phone whenever possible so teammates MUST cross-fire!
      const otherLanePlayers = players.filter(
        (p) => p.col !== spawnCol || (metrics.layout === 'facing' && (dirY === 1 ? p.row === 0 : p.row === 1))
      );
      const pool = otherLanePlayers.length > 0 ? otherLanePlayers : players;
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      spyOwnerId = chosen.id;
      spyColor = chosen.color.hex;
      color = chosen.color.hex;
      baseHp = 38;
      baseSpeed = 70;
      radius = 21;
      scoreValue = 250;
    }

    const maxHp = Math.round(baseHp * d.hpMult);
    const vy = dirY * baseSpeed * d.speedMult;

    this.enemies.push({
      id: uid(),
      kind,
      x,
      y,
      vx: crossDrift,
      vy,
      dirY,
      radius,
      hp: maxHp,
      maxHp,
      color,
      spyOwnerId,
      spyColor,
      scoreValue,
      shootTimer: kind === 'armored' ? 2.2 + Math.random() * 1.4 : 999,
      wobblePhase: Math.random() * Math.PI * 2,
      hitFlash: 0,
    });
  }

  spawnBoss(metrics, players) {
    const d = this.difficulty;
    const owner = players[Math.floor(Math.random() * players.length)];
    const startX = metrics.worldW * 0.5;
    const startY = metrics.layout === 'facing' ? metrics.riftY : 96;

    this.enemies.push({
      id: uid(),
      kind: 'boss',
      x: startX,
      y: startY,
      vx: (115 + d.playerCount * 14) * (Math.random() < 0.5 ? 1 : -1),
      vy: 0,
      dirY: 1,
      radius: 44,
      hp: d.bossHp,
      maxHp: d.bossHp,
      color: owner.color.hex,
      spyOwnerId: null,
      bossColorOwnerId: owner.id,
      bossColorHex: owner.color.hex,
      colorShiftTimer: 7.0,
      shootTimer: 1.6,
      scoreValue: 1500 * d.bossTier,
      wobblePhase: 0,
      hitFlash: 0,
      bossTier: d.bossTier,
    });

    this.pushEvent({
      kind: 'boss_spawn',
      x: startX,
      y: startY,
      hp: d.bossHp,
      bossTier: d.bossTier,
      color: owner.color.hex,
    });
  }

  updateBullets(dt, metrics, players) {
    const playerById = new Map(players.map((p) => [p.id, p]));
    const surviving = [];
    this.pendingEnemies = [];

    for (const b of this.bullets) {
      const prevX = b.x;
      const prevY = b.y;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.ttl -= dt;

      if (b.ttl <= 0 || b.x < -30 || b.x > metrics.worldW + 30 || b.y < -30 || b.y > metrics.worldH + 30) {
        continue;
      }

      // Detect screen-edge portal crossing!
      const prevCol = Math.floor(prevX / CELL_W);
      const currCol = Math.floor(b.x / CELL_W);
      if (prevCol !== currCol && currCol >= 0 && currCol < metrics.cols) {
        b.crossedScreen = true;
        this.pushEvent({
          kind: 'portal',
          x: Math.max(prevCol, currCol) * CELL_W,
          y: b.y,
          color: b.color,
          axis: 'x',
        });
      }
      if (metrics.layout === 'facing') {
        const crossedRift =
          (prevY < metrics.riftY && b.y >= metrics.riftY) ||
          (prevY > metrics.riftY && b.y <= metrics.riftY);
        if (crossedRift) {
          b.crossedScreen = true;
          this.pushEvent({
            kind: 'portal',
            x: b.x,
            y: metrics.riftY,
            color: b.color,
            axis: 'y',
          });
        }
      }

      let consumed = false;

      for (const e of this.enemies) {
        if (e.hp <= 0 || b.hitIds.has(e.id)) continue;
        const hitR = e.radius + b.radius;
        if (distPointToSegmentSq(e.x, e.y, prevX, prevY, b.x, b.y) <= hitR * hitR) {
          b.hitIds.add(e.id);

          // Check Color-Locked Spy mechanic!
          if (e.spyOwnerId && e.spyOwnerId !== b.ownerId) {
            this.pushEvent({
              kind: 'spy_deflect',
              x: b.x,
              y: b.y,
              color: e.spyColor,
            });
            consumed = true;
            break;
          }

          let dmg = b.damage;
          let crit = false;
          if (e.kind === 'boss' && e.bossColorOwnerId) {
            if (e.bossColorOwnerId === b.ownerId) {
              dmg *= 1.5;
              crit = true;
            } else {
              dmg *= 0.45;
            }
          }

          const shooter = playerById.get(b.ownerId);
          this.applyDamageToEnemy(e, dmg, shooter, b, crit);

          // Splash damage for Circle / Hexagon / Charged shots
          if (b.splashRadius > 0) {
            for (const other of this.enemies) {
              if (other.id === e.id || other.hp <= 0) continue;
              if (other.spyOwnerId && other.spyOwnerId !== b.ownerId) continue;
              if (Math.hypot(other.x - b.x, other.y - b.y) <= b.splashRadius + other.radius) {
                this.applyDamageToEnemy(other, dmg * 0.55, shooter, b, false);
              }
            }
            this.pushEvent({
              kind: 'explosion',
              x: b.x,
              y: b.y,
              radius: b.splashRadius,
              color: b.color,
            });
          }

          b.pierce -= 1;
          if (b.pierce <= 0) {
            consumed = true;
            break;
          }
        }
      }

      if (!consumed) {
        surviving.push(b);
      }
    }

    if (this.pendingEnemies.length > 0) {
      this.enemies.push(...this.pendingEnemies);
      this.pendingEnemies = [];
    }
    this.bullets = surviving;
  }

  applyDamageToEnemy(enemy, dmg, shooter, bullet, crit) {
    enemy.hp -= dmg;
    enemy.hitFlash = 0.12;
    if (shooter) shooter.damageDealt += Math.round(dmg);

    if (enemy.hp <= 0) {
      const isCrossScreen =
        bullet.crossedScreen ||
        Math.floor(enemy.x / CELL_W) !== bullet.originCol ||
        (this.room.layout === 'facing' &&
          Math.floor(enemy.y / CELL_H) !== bullet.originRow);

      const bonus = isCrossScreen ? 1.35 : 1.0;
      const pts = Math.round(enemy.scoreValue * this.difficulty.scoreMult * bonus);
      this.score += pts;
      this.kills += 1;

      if (shooter) {
        shooter.kills += 1;
        if (isCrossScreen) {
          shooter.crossKills += 1;
          this.crossScreenKills += 1;
        }
        if (enemy.kind === 'spy') {
          shooter.spyKills += 1;
          this.spyKills += 1;
        }
      }

      if (bullet.healsCoreOnKill > 0) {
        this.teamHp = Math.min(this.teamMaxHp, this.teamHp + bullet.healsCoreOnKill);
      }

      if (enemy.kind === 'boss') {
        this.bossesDefeated += 1;
        this.teamHp = Math.min(this.teamMaxHp, this.teamHp + Math.round(this.teamMaxHp * 0.25));
      }

      // Splitter spawns 2 fast diagonal shards after bullet collision finishes
      if (enemy.kind === 'splitter') {
        this.spawnSplitterShards(enemy);
      }

      this.pushEvent({
        kind: enemy.kind === 'boss' ? 'boss_kill' : 'enemy_kill',
        x: enemy.x,
        y: enemy.y,
        color: enemy.spyColor || enemy.color,
        points: pts,
        crossScreen: isCrossScreen,
      });
    } else {
      this.pushEvent({
        kind: crit ? 'crit_hit' : 'hit',
        x: enemy.x,
        y: enemy.y,
        color: bullet.color,
      });
    }
  }

  spawnSplitterShards(parent) {
    const dest = this.pendingEnemies || this.enemies;
    for (const side of [-1, 1]) {
      dest.push({
        id: uid(),
        kind: 'shard',
        x: parent.x + side * 14,
        y: parent.y,
        vx: side * (110 + Math.random() * 45),
        vy: parent.dirY * (105 * this.difficulty.speedMult),
        dirY: parent.dirY,
        radius: 13,
        hp: Math.max(12, Math.round(16 * this.difficulty.hpMult)),
        maxHp: Math.max(12, Math.round(16 * this.difficulty.hpMult)),
        color: '#FFE600',
        spyOwnerId: null,
        spyColor: null,
        scoreValue: 65,
        shootTimer: 999,
        wobblePhase: Math.random() * Math.PI * 2,
        hitFlash: 0,
      });
    }
  }

  updateEnemies(dt, metrics, players) {
    const alive = [];

    for (const e of this.enemies) {
      if (e.hp <= 0) continue;

      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);

      const prevX = e.x;
      const prevCol = Math.floor(prevX / CELL_W);

      if (e.kind === 'boss') {
        // Boss sweeps back and forth across ALL connected screens!
        e.x += e.vx * dt;
        if (e.x < 56) {
          e.x = 56;
          e.vx = Math.abs(e.vx);
        } else if (e.x > metrics.worldW - 56) {
          e.x = metrics.worldW - 56;
          e.vx = -Math.abs(e.vx);
        }
        e.wobblePhase += dt * 1.6;
        if (metrics.layout === 'strip') {
          e.y = 104 + Math.sin(e.wobblePhase) * 26;
        } else {
          e.y = metrics.riftY + Math.sin(e.wobblePhase) * 44;
        }

        // Shift boss vulnerable color among active players every 7s
        e.colorShiftTimer -= dt;
        if (e.colorShiftTimer <= 0 && players.length > 0) {
          e.colorShiftTimer = 7.0;
          const nextOwner = players[Math.floor(Math.random() * players.length)];
          e.bossColorOwnerId = nextOwner.id;
          e.bossColorHex = nextOwner.color.hex;
          e.color = nextOwner.color.hex;
          this.pushEvent({
            kind: 'boss_color_shift',
            x: e.x,
            y: e.y,
            color: nextOwner.color.hex,
            ownerName: nextOwner.name,
          });
        }

        // Boss fires spread volleys toward players
        e.shootTimer -= dt;
        if (e.shootTimer <= 0) {
          e.shootTimer = Math.max(0.95, 2.0 - this.difficulty.playerCount * 0.08);
          this.fireBossVolley(e, metrics);
        }
      } else {
        e.wobblePhase += dt * 2.4;
        e.x += (e.vx + Math.sin(e.wobblePhase) * 18) * dt;
        e.y += e.vy * dt;

        // Bounce off outer edges of the entire squad world
        if (e.x < e.radius + 8) {
          e.x = e.radius + 8;
          e.vx = Math.abs(e.vx);
        } else if (e.x > metrics.worldW - e.radius - 8) {
          e.x = metrics.worldW - e.radius - 8;
          e.vx = -Math.abs(e.vx);
        }

        // Armored cruisers fire aimed orbs
        if (e.kind === 'armored') {
          e.shootTimer -= dt;
          if (e.shootTimer <= 0) {
            e.shootTimer = 2.6 + Math.random() * 1.0;
            this.fireEnemyShot(e, players);
          }
        }
      }

      // Emit portal ripple when an enemy crosses from one phone screen to the neighbor!
      const currCol = Math.floor(e.x / CELL_W);
      if (prevCol !== currCol && currCol >= 0 && currCol < metrics.cols) {
        this.pushEvent({
          kind: 'portal',
          x: Math.max(prevCol, currCol) * CELL_W,
          y: e.y,
          color: e.spyColor || e.color,
          axis: 'x',
        });
      }

      // Check player ship collision
      let breachedOrDead = false;
      for (const p of players) {
        if (p.invulnTimer > 0) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) <= e.radius + 18) {
          p.invulnTimer = 1.1;
          const dmg = e.kind === 'boss' ? 18 : 14;
          p.hp = Math.max(10, p.hp - dmg);
          this.teamHp = Math.max(0, this.teamHp - 6);
          this.pushEvent({ kind: 'player_hit', x: p.x, y: p.y, slot: p.slot });
          if (e.kind !== 'boss') {
            e.hp = 0;
            breachedOrDead = true;
            break;
          }
        }
      }
      if (breachedOrDead) continue;

      // Check Death Line breach
      const breachedBottom = e.y >= metrics.worldH - DEATH_LINE_MARGIN;
      const breachedTop = metrics.layout === 'facing' && e.y <= DEATH_LINE_MARGIN;
      if (e.kind !== 'boss' && (breachedBottom || breachedTop)) {
        const breachDmg =
          e.kind === 'armored'
            ? Math.round(this.difficulty.breachDamage * 1.5)
            : e.kind === 'shard'
              ? Math.round(this.difficulty.breachDamage * 0.5)
              : this.difficulty.breachDamage;
        this.teamHp = Math.max(0, this.teamHp - breachDmg);
        this.pushEvent({
          kind: 'core_breach',
          x: e.x,
          y: breachedBottom ? metrics.worldH - DEATH_LINE_MARGIN : DEATH_LINE_MARGIN,
          damage: breachDmg,
        });
        continue;
      }

      alive.push(e);
    }

    this.enemies = alive;
  }

  fireEnemyShot(enemy, players) {
    // Target nearest player
    let nearest = null;
    let bestDist = Infinity;
    for (const p of players) {
      const d = Math.hypot(p.x - enemy.x, p.y - enemy.y);
      if (d < bestDist) {
        bestDist = d;
        nearest = p;
      }
    }
    if (!nearest) return;
    const angle = Math.atan2(nearest.y - enemy.y, nearest.x - enemy.x);
    const speed = 220 * this.difficulty.speedMult;
    this.enemyBullets.push({
      id: uid(),
      x: enemy.x,
      y: enemy.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: 6,
      ttl: 4.0,
    });
  }

  fireBossVolley(boss, metrics) {
    const rays = metrics.layout === 'facing' ? 6 : 5;
    const speed = 210 * this.difficulty.speedMult;
    for (let i = 0; i < rays; i += 1) {
      const angle =
        metrics.layout === 'facing'
          ? (i / rays) * Math.PI * 2 + boss.wobblePhase * 0.4
          : Math.PI * 0.2 + (i / (rays - 1)) * Math.PI * 0.6;
      this.enemyBullets.push({
        id: uid(),
        x: boss.x,
        y: boss.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 7,
        ttl: 4.5,
      });
    }
  }

  updateEnemyBullets(dt, metrics, players) {
    const surviving = [];
    for (const eb of this.enemyBullets) {
      eb.x += eb.vx * dt;
      eb.y += eb.vy * dt;
      eb.ttl -= dt;

      if (eb.ttl <= 0 || eb.x < -20 || eb.x > metrics.worldW + 20 || eb.y < -20 || eb.y > metrics.worldH + 20) {
        continue;
      }

      let hit = false;
      for (const p of players) {
        if (p.invulnTimer > 0) continue;
        if (Math.hypot(eb.x - p.x, eb.y - p.y) <= eb.radius + 16) {
          p.invulnTimer = 0.8;
          this.teamHp = Math.max(0, this.teamHp - 5);
          this.pushEvent({ kind: 'player_hit', x: p.x, y: p.y, slot: p.slot });
          hit = true;
          break;
        }
      }
      if (!hit) surviving.push(eb);
    }
    this.enemyBullets = surviving;
  }

  buildSnapshot() {
    const metrics = this.getLayoutMetrics();
    const players = this.getActivePlayers();
    const slotById = new Map(players.map((p) => [p.id, p.slot + 1]));

    return {
      type: 'state',
      state: this.state,
      t: Math.round(this.elapsedSec * 1000),
      wave: this.wave,
      score: this.score,
      kills: this.kills,
      crossScreenKills: this.crossScreenKills,
      spyKills: this.spyKills,
      bossesDefeated: this.bossesDefeated,
      teamHp: this.teamHp,
      teamMaxHp: this.teamMaxHp,
      waveBannerTimer: Number(this.waveBannerTimer.toFixed(2)),
      enemiesLeft: this.waveEnemiesRemainingToSpawn + this.enemies.length,
      metrics,
      difficulty: {
        playerCount: this.difficulty.playerCount,
        tierId: this.difficulty.tier.id,
        tierLabel: this.difficulty.tier.vnLabel,
        hpMult: this.difficulty.hpMult,
        speedMult: this.difficulty.speedMult,
        spyChance: this.difficulty.spyChance,
        threatRating: this.difficulty.threatRating,
        isBossWave: this.waveIsBossWave,
      },
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        slot: p.slot,
        col: p.col,
        row: p.row,
        flipped: p.flipped,
        shipId: p.shipId,
        color: p.color.hex,
        colorLight: p.color.light,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        aimAngle: Math.round(p.aimAngle * 100) / 100,
        ammo: Math.round(p.ammo * 10) / 10,
        maxAmmo: p.maxAmmo,
        chargePct: Math.round(Math.min(1, p.chargeTime) * 100) / 100,
        invuln: p.invulnTimer > 0,
        kills: p.kills,
        crossKills: p.crossKills,
        spyKills: p.spyKills,
        bot: !!p.input.bot,
      })),
      bullets: this.bullets.map((b) => [
        b.id,
        Math.round(b.x),
        Math.round(b.y),
        Math.round(b.vx),
        Math.round(b.vy),
        b.radius,
        b.color,
        b.charged ? 1 : 0,
      ]),
      enemies: this.enemies.map((e) => ({
        id: e.id,
        kind: e.kind,
        x: Math.round(e.x),
        y: Math.round(e.y),
        vx: Math.round(e.vx),
        vy: Math.round(e.vy),
        r: e.radius,
        hp: Math.max(0, Math.round(e.hp)),
        maxHp: e.maxHp,
        color: e.spyColor || e.bossColorHex || e.color,
        spyOwnerId: e.spyOwnerId || null,
        spySlot: e.spyOwnerId ? slotById.get(e.spyOwnerId) || null : null,
        bossColorOwnerId: e.bossColorOwnerId || null,
        bossColorSlot: e.bossColorOwnerId ? slotById.get(e.bossColorOwnerId) || null : null,
        hitFlash: e.hitFlash > 0 ? 1 : 0,
      })),
      enemyBullets: this.enemyBullets.map((eb) => [
        eb.id,
        Math.round(eb.x),
        Math.round(eb.y),
        Math.round(eb.vx),
        Math.round(eb.vy),
        eb.radius,
      ]),
      events: this.drainEvents(),
    };
  }
}
