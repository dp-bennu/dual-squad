import { computeWaveDifficulty } from './scaling.js';
import { getShipSpec } from './ships.js';

export const CELL_W = 480;
export const CELL_H = 760;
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
    this.room = room;
    this.mode = room?.mode === 'versus' ? 'versus' : 'coop';
    this.state = 'lobby'; // 'lobby' | 'playing' | 'gameover'
    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.assistKills = 0;
    this.spyKills = 0;
    this.bossesDefeated = 0;
    this.elapsedSec = 0;

    this.difficulty = computeWaveDifficulty(1, 1);
    this.teamMaxHp = this.difficulty.teamMaxHp;
    this.teamHp = this.teamMaxHp;
    this.teamAMaxHp = 100;
    this.teamAHp = 100;
    this.teamBMaxHp = 100;
    this.teamBHp = 100;
    this.winnerTeam = null;

    this.bullets = [];
    this.enemies = [];
    this.enemyBullets = [];
    this.events = [];

    this.waveEnemiesRemainingToSpawn = 0;
    this.waveIsBossWave = false;
    this.spawnTimer = 0;
    this.waveBannerTimer = 0;
    this.waveClearDelay = 0;
    this.bossSpawnedThisWave = false;
    this.lastActiveCount = 0;
  }

  getLayoutMetrics() {
    return {
      layout: 'shared',
      cols: 1,
      rows: 1,
      worldW: CELL_W,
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
    const isVersus = this.room?.mode === 'versus';
    players.forEach((p, idx) => {
      p.slot = idx;
      p.team = isVersus && idx % 2 === 1 ? 'B' : 'A';
      p.row = 0;
      p.col = 0;
      p.flipped = false;
      p.viewX = 0;
      p.viewY = 0;
    });
    return this.getLayoutMetrics();
  }

  startMatch() {
    const players = this.getActivePlayers();
    if (players.length === 0) return false;

    this.mode = this.room?.mode === 'versus' ? 'versus' : 'coop';
    this.assignSlotGeometry();
    this.state = 'playing';
    this.wave = 1;
    this.score = 0;
    this.kills = 0;
    this.assistKills = 0;
    this.spyKills = 0;
    this.bossesDefeated = 0;
    this.elapsedSec = 0;
    this.winnerTeam = null;

    this.bullets = [];
    this.enemies = [];
    this.enemyBullets = [];
    this.events = [];

    this.lastActiveCount = players.length;
    this.difficulty = computeWaveDifficulty(players.length, 1);
    this.teamMaxHp = this.difficulty.teamMaxHp;
    this.teamHp = this.teamMaxHp;

    const teamACount = Math.max(1, players.filter((p) => p.team === 'A').length);
    const teamBCount = Math.max(1, players.filter((p) => p.team === 'B').length);
    this.teamAMaxHp = teamACount * 200;
    this.teamAHp = this.teamAMaxHp;
    this.teamBMaxHp = teamBCount * 200;
    this.teamBHp = this.teamBMaxHp;

    let idxA = 0;
    let idxB = 0;
    players.forEach((p, idx) => {
      const spec = getShipSpec(p.shipId);
      p.maxHp = spec.health;
      p.hp = spec.health;
      p.ammo = spec.maxAmmo;
      p.maxAmmo = spec.maxAmmo;
      p.fireTimer = 0;
      p.chargeTime = 0;
      p.reloading = false;
      p.respawnTimer = 0;
      p.invulnTimer = 1.5;
      p.kills = 0;
      p.assistKills = 0;
      p.spyKills = 0;
      p.damageDealt = 0;

      let startNormX;
      let startNormY;
      if (this.mode === 'versus') {
        if (p.team === 'B') {
          startNormX = (idxB + 1) / (teamBCount + 1);
          startNormY = 0.18;
          idxB += 1;
        } else {
          startNormX = (idxA + 1) / (teamACount + 1);
          startNormY = 0.82;
          idxA += 1;
        }
      } else {
        startNormX = (idx + 1) / (players.length + 1);
        startNormY = players.length > 5 && idx % 2 === 1 ? 0.72 : 0.82;
      }

      p.input.targetX = startNormX;
      p.input.targetY = startNormY;
      p.input.firing = true;
      p.aimAngle = 0;
      const worldPos = this.localToWorld(p, startNormX, startNormY);
      p.x = worldPos.x;
      p.y = worldPos.y;
    });

    if (this.mode === 'coop') {
      this.beginWave(1);
    } else {
      this.waveBannerTimer = 2.0;
    }
    return true;
  }

  localToWorld(player, localX, localY) {
    const lx = Math.max(0.05, Math.min(0.95, localX));
    let ly;
    if (this.mode === 'versus') {
      ly =
        player?.team === 'B'
          ? Math.max(0.08, Math.min(0.45, localY))
          : Math.max(0.55, Math.min(0.92, localY));
    } else {
      ly = Math.max(0.36, Math.min(0.92, localY));
    }
    return {
      x: lx * CELL_W,
      y: ly * CELL_H,
    };
  }

  beginWave(waveNum) {
    const active = this.getActivePlayers();
    const count = Math.max(1, active.length);
    this.wave = waveNum;
    this.lastActiveCount = count;
    this.difficulty = computeWaveDifficulty(count, waveNum);

    const prevMax = this.teamMaxHp;
    this.teamMaxHp = this.difficulty.teamMaxHp;
    if (prevMax > 0 && this.teamMaxHp !== prevMax) {
      const ratio = this.teamHp / prevMax;
      this.teamHp = Math.min(this.teamMaxHp, Math.max(1, Math.round(ratio * this.teamMaxHp)));
    }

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

  recalibrateForSquadChange() {
    if (this.state !== 'playing') return;
    const active = this.getActivePlayers();
    if (active.length === 0) {
      this.state = 'gameover';
      return;
    }

    this.assignSlotGeometry();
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

    for (const p of players) {
      if (p.respawnTimer > 0) {
        p.respawnTimer = Math.max(0, p.respawnTimer - dt);
        if (p.respawnTimer === 0) {
          const spec = getShipSpec(p.shipId);
          p.hp = spec.health;
          p.maxHp = spec.health;
          p.ammo = spec.maxAmmo;
          p.reloading = false;
          p.invulnTimer = 1.6;
        }
        continue;
      }
      if (p.input.bot) {
        if (this.mode === 'versus') {
          this.runVersusBotAI(p, players);
        } else {
          this.runBotAI(p, players);
        }
      }
      this.updatePlayer(p, dt);
    }

    if (this.mode === 'versus') {
      this.updateVersusBullets(dt, metrics, players);
      if (this.teamAHp <= 0 || this.teamBHp <= 0) {
        this.teamAHp = Math.max(0, this.teamAHp);
        this.teamBHp = Math.max(0, this.teamBHp);
        this.winnerTeam = this.teamAHp > this.teamBHp ? 'A' : 'B';
        this.state = 'gameover';
        this.pushEvent({ kind: 'game_over', wave: this.wave, score: this.score });
      }
      return;
    }

    this.updateSpawning(dt, metrics, players);
    this.updateBullets(dt, metrics, players);
    this.updateEnemies(dt, metrics, players);
    this.updateEnemyBullets(dt, metrics, players);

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

  runVersusBotAI(player, players) {
    const foes = players.filter((o) => o.team !== player.team && o.respawnTimer <= 0);
    let target = null;
    let bestDist = Infinity;
    for (const f of foes) {
      const d = Math.abs(f.x - player.x) + Math.abs(f.y - player.y) * 0.25;
      if (d < bestDist) {
        bestDist = d;
        target = f;
      }
    }
    const dodge = Math.sin(this.elapsedSec * 2.4 + player.slot * 1.7) * 0.08;
    if (target) {
      player.input.targetX = Math.max(0.08, Math.min(0.92, target.x / CELL_W + dodge));
    } else {
      player.input.targetX = 0.5 + dodge;
    }
    player.input.targetY = player.team === 'B' ? 0.18 : 0.82;
    player.input.aimAngle = 0;
    player.input.firing = true;
    player.input.charging = false;
  }

  runBotAI(player, players) {
    // Spread bots across the shared screen while prioritizing own Color-Locked Spies & Bosses
    let target = null;
    let bestScore = -Infinity;
    const homeX = ((player.slot + 1) / (players.length + 1)) * CELL_W;

    for (const e of this.enemies) {
      if (e.y > player.y + 10) continue;
      if (e.spyOwnerId && e.spyOwnerId !== player.id) continue;

      const dist = Math.hypot(e.x - player.x, e.y - player.y) + 1;
      const homeBias = 1 / (1 + Math.abs(e.x - homeX) / 240);
      let priority = (1000 / dist) * (0.65 + 0.35 * homeBias);
      if (e.spyOwnerId === player.id) priority *= 5.0;
      if (e.kind === 'boss') {
        priority *= e.bossColorOwnerId === player.id ? 3.8 : 1.4;
      }

      if (priority > bestScore) {
        bestScore = priority;
        target = e;
      }
    }

    if (target) {
      player.input.targetX = Math.max(0.06, Math.min(0.94, target.x / CELL_W));
      player.input.targetY = 0.78 + (player.slot % 2) * 0.06;
    } else {
      player.input.targetX = Math.max(
        0.08,
        Math.min(0.92, homeX / CELL_W + Math.sin(this.elapsedSec * 1.4 + player.slot) * 0.12)
      );
      player.input.targetY = 0.8;
    }
    player.input.aimAngle = 0;
    player.input.firing = true;
    player.input.charging = false;
  }

  updatePlayer(p, dt) {
    const spec = getShipSpec(p.shipId);

    p.ammo = Math.min(p.maxAmmo, p.ammo + spec.refillRate * dt);
    if (p.fireTimer > 0) p.fireTimer = Math.max(0, p.fireTimer - dt);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);

    const targetWorld = this.localToWorld(p, p.input.targetX, p.input.targetY);
    const dx = targetWorld.x - p.x;
    const dy = targetWorld.y - p.y;
    const dist = Math.hypot(dx, dy);
    const maxStep = spec.speed * dt * 1.15;
    if (dist > 1) {
      const move = Math.min(dist, maxStep);
      p.x += (dx / dist) * move;
      p.y += (dy / dist) * move;
    }

    p.x = Math.max(24, Math.min(CELL_W - 24, p.x));
    if (this.mode === 'versus') {
      p.y =
        p.team === 'B'
          ? Math.max(46, Math.min(CELL_H * 0.45, p.y))
          : Math.max(CELL_H * 0.55, Math.min(CELL_H - 46, p.y));
    } else {
      p.y = Math.max(CELL_H * 0.36, Math.min(CELL_H - 46, p.y));
    }
    p.aimAngle = 0;

    if (p.ammo >= p.maxAmmo) {
      p.reloading = false;
    } else if (p.ammo < 1) {
      p.reloading = true;
    }

    if (p.input.charging && p.ammo >= 1) {
      p.chargeTime = Math.min(1.8, p.chargeTime + dt);
    }

    if (p.input.releaseCharge) {
      p.input.releaseCharge = false;
      if (p.chargeTime >= 0.35 && p.ammo >= CHARGE_AMMO_COST) {
        this.fireBullet(p, spec, Math.min(1, p.chargeTime / 1.6));
      } else if (!p.reloading && p.fireTimer <= 0 && p.ammo >= 1) {
        this.fireBullet(p, spec, 0);
      }
      p.chargeTime = 0;
    } else if (p.input.firing && !p.reloading && p.fireTimer <= 0) {
      // Merged Fire + Charge: keep firing normal shots while charging, reserving CHARGE_AMMO_COST for release
      const minAmmoNeeded = p.input.charging ? CHARGE_AMMO_COST + 1 : 1;
      if (p.ammo >= minAmmoNeeded) {
        this.fireBullet(p, spec, 0);
      }
    }
  }

  fireBullet(player, spec, chargePct) {
    const isCharged = chargePct >= 0.21;
    const chargeTier = !isCharged ? 0 : chargePct >= 0.85 ? 3 : chargePct >= 0.5 ? 2 : 1;
    const ammoCost =
      chargeTier === 3
        ? Math.min(player.ammo, CHARGE_AMMO_COST * 1.5)
        : chargeTier === 2
          ? Math.min(player.ammo, CHARGE_AMMO_COST * 1.25)
          : isCharged
            ? CHARGE_AMMO_COST
            : 1;
    if (player.ammo < ammoCost) return;

    player.ammo -= ammoCost;
    if (player.ammo < 1) {
      player.reloading = true;
    }
    player.fireTimer = spec.fireCooldown * (isCharged ? 1.35 : 1);

    const baseAngle = this.mode === 'versus' && player.team === 'B' ? Math.PI / 2 : -Math.PI / 2;
    const count =
      chargeTier === 3
        ? Math.max(spec.spread, 5)
        : chargeTier === 2
          ? Math.max(spec.spread, 3)
          : spec.spread;
    const spreadStep = count >= 5 ? 0.14 : count === 3 ? 0.18 : count === 2 ? 0.08 : 0;

    for (let i = 0; i < count; i += 1) {
      const offsetIdx = i - (count - 1) / 2;
      const angle = baseAngle + offsetIdx * spreadStep;
      const speed = spec.bulletSpeed * (isCharged ? 1.12 + chargeTier * 0.04 : 1);
      const damage =
        spec.damage *
        (isCharged ? 1 + (spec.chargeMult - 1) * (0.45 + chargePct * 0.9) : 1);

      this.bullets.push({
        id: uid(),
        ownerId: player.id,
        ownerSlot: player.slot,
        team: player.team || 'A',
        color: chargeTier === 3 ? '#FFE600' : player.color.hex,
        x: player.x + Math.cos(angle) * 20,
        y: player.y + Math.sin(angle) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: isCharged ? 8 + chargeTier * 2.5 : 5,
        damage,
        pierce: isCharged ? spec.pierce + chargeTier : spec.pierce,
        splashRadius: isCharged ? Math.max(spec.splashRadius, 24 + chargeTier * 18) : spec.splashRadius,
        charged: isCharged,
        healsCoreOnKill: isCharged ? spec.healsCoreOnChargeKill || 0 : 0,
        hitIds: new Set(),
        ttl: 3.0,
      });
    }

    this.pushEvent({
      kind: isCharged ? 'charge_shot' : 'shot',
      x: player.x,
      y: player.y,
      color: chargeTier === 3 ? '#FFE600' : player.color.hex,
      slot: player.slot,
    });
  }

  updateSpawning(dt, metrics, players) {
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

    const x = 42 + Math.random() * (metrics.worldW - 84);
    const y = -26;
    const vx =
      Math.random() < 0.45
        ? (Math.random() < 0.5 ? -1 : 1) * (28 + Math.random() * 52) * d.speedMult
        : (Math.random() - 0.5) * 24;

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
      const chosen = players[Math.floor(Math.random() * players.length)];
      spyOwnerId = chosen.id;
      spyColor = chosen.color.hex;
      color = chosen.color.hex;
      baseHp = 38;
      baseSpeed = 70;
      radius = 21;
      scoreValue = 250;
    }

    const maxHp = Math.round(baseHp * d.hpMult);
    const vy = baseSpeed * d.speedMult;

    this.enemies.push({
      id: uid(),
      kind,
      x,
      y,
      vx,
      vy,
      dirY: 1,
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
    const startY = 106;

    this.enemies.push({
      id: uid(),
      kind: 'boss',
      x: startX,
      y: startY,
      vx: (100 + d.playerCount * 10) * (Math.random() < 0.5 ? 1 : -1),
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

      let consumed = false;

      for (const e of this.enemies) {
        if (e.hp <= 0 || b.hitIds.has(e.id)) continue;
        const hitR = e.radius + b.radius;
        if (distPointToSegmentSq(e.x, e.y, prevX, prevY, b.x, b.y) <= hitR * hitR) {
          b.hitIds.add(e.id);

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
          this.applyDamageToEnemy(e, dmg, shooter, b, crit, players);

          if (b.splashRadius > 0) {
            for (const other of this.enemies) {
              if (other.id === e.id || other.hp <= 0) continue;
              if (other.spyOwnerId && other.spyOwnerId !== b.ownerId) continue;
              if (Math.hypot(other.x - b.x, other.y - b.y) <= b.splashRadius + other.radius) {
                this.applyDamageToEnemy(other, dmg * 0.55, shooter, b, false, players);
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

  updateVersusBullets(dt, metrics, players) {
    const playerById = new Map(players.map((p) => [p.id, p]));
    const surviving = [];

    for (const b of this.bullets) {
      const prevX = b.x;
      const prevY = b.y;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.ttl -= dt;

      if (b.ttl <= 0 || b.x < -30 || b.x > metrics.worldW + 30 || b.y < -30 || b.y > metrics.worldH + 30) {
        continue;
      }

      let consumed = false;
      for (const target of players) {
        if (target.team === b.team || target.respawnTimer > 0 || target.invulnTimer > 0) continue;
        if (b.hitIds.has(target.id)) continue;

        const hitR = 20 + b.radius;
        if (distPointToSegmentSq(target.x, target.y, prevX, prevY, b.x, b.y) <= hitR * hitR) {
          b.hitIds.add(target.id);
          const shooter = playerById.get(b.ownerId);
          target.hp -= b.damage;
          if (shooter) shooter.damageDealt += Math.round(b.damage);

          if (target.hp <= 0) {
            target.hp = 0;
            target.respawnTimer = 1.8;
            if (target.team === 'A') {
              this.teamAHp = Math.max(0, this.teamAHp - 100);
            } else {
              this.teamBHp = Math.max(0, this.teamBHp - 100);
            }
            if (shooter) {
              shooter.kills += 1;
              this.kills += 1;
              this.score += 500;
            }
            this.pushEvent({
              kind: 'enemy_kill',
              x: target.x,
              y: target.y,
              color: target.color.hex,
              points: 500,
              assist: false,
            });
          } else {
            this.pushEvent({
              kind: b.charged ? 'crit_hit' : 'hit',
              x: target.x,
              y: target.y,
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

    this.bullets = surviving;
  }

  applyDamageToEnemy(enemy, dmg, shooter, bullet, crit, players) {
    enemy.hp -= dmg;
    enemy.hitFlash = 0.12;
    if (shooter) shooter.damageDealt += Math.round(dmg);

    if (enemy.hp <= 0) {
      // Credit a team-cover Assist when killing an enemy threatening a teammate closer than you
      let isAssist = false;
      if (shooter && players.length >= 2) {
        let closestId = shooter.id;
        let closestDist = Math.hypot(enemy.x - shooter.x, enemy.y - shooter.y);
        for (const p of players) {
          const d = Math.hypot(enemy.x - p.x, enemy.y - p.y);
          if (d < closestDist - 24) {
            closestDist = d;
            closestId = p.id;
          }
        }
        isAssist = closestId !== shooter.id;
      }

      const bonus = isAssist ? 1.25 : 1.0;
      const pts = Math.round(enemy.scoreValue * this.difficulty.scoreMult * bonus);
      this.score += pts;
      this.kills += 1;

      if (shooter) {
        shooter.kills += 1;
        if (isAssist) {
          shooter.assistKills += 1;
          this.assistKills += 1;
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

      if (enemy.kind === 'splitter') {
        this.spawnSplitterShards(enemy);
      }

      this.pushEvent({
        kind: enemy.kind === 'boss' ? 'boss_kill' : 'enemy_kill',
        x: enemy.x,
        y: enemy.y,
        color: enemy.spyColor || enemy.color,
        points: pts,
        assist: isAssist,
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
        vx: side * (95 + Math.random() * 40),
        vy: 105 * this.difficulty.speedMult,
        dirY: 1,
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

      if (e.kind === 'boss') {
        e.x += e.vx * dt;
        if (e.x < 56) {
          e.x = 56;
          e.vx = Math.abs(e.vx);
        } else if (e.x > metrics.worldW - 56) {
          e.x = metrics.worldW - 56;
          e.vx = -Math.abs(e.vx);
        }
        e.wobblePhase += dt * 1.6;
        e.y = 110 + Math.sin(e.wobblePhase) * 26;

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

        e.shootTimer -= dt;
        if (e.shootTimer <= 0) {
          e.shootTimer = Math.max(0.95, 2.0 - this.difficulty.playerCount * 0.08);
          this.fireBossVolley(e);
        }
      } else {
        e.wobblePhase += dt * 2.4;
        e.x += (e.vx + Math.sin(e.wobblePhase) * 18) * dt;
        e.y += e.vy * dt;

        if (e.x < e.radius + 8) {
          e.x = e.radius + 8;
          e.vx = Math.abs(e.vx);
        } else if (e.x > metrics.worldW - e.radius - 8) {
          e.x = metrics.worldW - e.radius - 8;
          e.vx = -Math.abs(e.vx);
        }

        if (e.kind === 'armored') {
          e.shootTimer -= dt;
          if (e.shootTimer <= 0) {
            e.shootTimer = 2.6 + Math.random() * 1.0;
            this.fireEnemyShot(e, players);
          }
        }
      }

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

      if (e.kind !== 'boss' && e.y >= metrics.worldH - DEATH_LINE_MARGIN) {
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
          y: metrics.worldH - DEATH_LINE_MARGIN,
          damage: breachDmg,
        });
        continue;
      }

      alive.push(e);
    }

    this.enemies = alive;
  }

  fireEnemyShot(enemy, players) {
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

  fireBossVolley(boss) {
    const rays = 5;
    const speed = 210 * this.difficulty.speedMult;
    for (let i = 0; i < rays; i += 1) {
      const angle = Math.PI * 0.2 + (i / (rays - 1)) * Math.PI * 0.6;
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
      mode: this.mode,
      state: this.state,
      t: Math.round(this.elapsedSec * 1000),
      wave: this.wave,
      score: this.score,
      kills: this.kills,
      assistKills: this.assistKills,
      spyKills: this.spyKills,
      bossesDefeated: this.bossesDefeated,
      teamHp: this.teamHp,
      teamMaxHp: this.teamMaxHp,
      teamAHp: this.teamAHp,
      teamAMaxHp: this.teamAMaxHp,
      teamBHp: this.teamBHp,
      teamBMaxHp: this.teamBMaxHp,
      winnerTeam: this.winnerTeam,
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
        team: p.team || 'A',
        shipId: p.shipId,
        color: p.color.hex,
        colorLight: p.color.light,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        hp: Math.max(0, Math.round(p.hp)),
        maxHp: p.maxHp,
        ammo: Math.round(p.ammo * 10) / 10,
        maxAmmo: p.maxAmmo,
        reloading: !!p.reloading,
        respawnTimer: Number((p.respawnTimer || 0).toFixed(1)),
        chargePct: p.input.charging ? Number(Math.min(1, p.chargeTime / 1.6).toFixed(2)) : 0,
        invuln: p.invulnTimer > 0,
        kills: p.kills,
        assistKills: p.assistKills,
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
        b.ownerId,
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
