// Retro Pixel-Arcade 60fps Shared-Screen Co-op Renderer (1–10 Players on 1 Unified Arena)
// Palette sampled from "Arcade Themed Color Schemes!" (Skee-Ball, Waka Waka Waka, Vaporwave Sunset, Polybius, Game Over)

export const CELL_W = 480;
export const CELL_H = 760;
export const DEATH_LINE_MARGIN = 26;

const SHIP_SPRITES = {
  square: [
    '..1.1..',
    '.11111.',
    '1122211',
    '1122211',
    '1111111',
    '1.111.1',
    '3..3..3',
  ],
  triangle: [
    '...1...',
    '..121..',
    '..121..',
    '.11111.',
    '.11111.',
    '11.1.11',
    '1..3..1',
  ],
  circle: [
    '..111..',
    '.11211.',
    '1122211',
    '1111111',
    '1111111',
    '.11311.',
    '..3.3..',
  ],
  chevron: [
    '...1...',
    '..121..',
    '.11211.',
    '1111111',
    '11.1.11',
    '1..3..1',
    '...3...',
  ],
  cross: [
    '..111..',
    '..121..',
    '1112111',
    '1111111',
    '1.111.1',
    '..131..',
    '..3.3..',
  ],
  hexagon: [
    '.11111.',
    '1122211',
    '1122211',
    '1111111',
    '1111111',
    '.11311.',
    '..333..',
  ],
  kite: [
    '...1...',
    '..121..',
    '.11211.',
    '1111111',
    '.11111.',
    '..131..',
    '...3...',
  ],
  star: [
    '...1...',
    '..121..',
    '1112111',
    '.11111.',
    '.11111.',
    '11.3.11',
    '1..3..1',
  ],
};

const ENEMY_SPRITES = {
  grunt: [
    [
      '..1...1..',
      '...1.1...',
      '..11111..',
      '.1121211.',
      '111111111',
      '1.11111.1',
      '1.1...1.1',
    ],
    [
      '..1...1..',
      '1..1.1..1',
      '1.11111.1',
      '111212111',
      '.1111111.',
      '..1...1..',
      '.1.....1.',
    ],
  ],
  splitter: [
    [
      '...111...',
      '..11311..',
      '.1133311.',
      '111232111',
      '.1133311.',
      '..1...1..',
      '.1.....1.',
    ],
    [
      '..11.11..',
      '.1133311.',
      '113333311',
      '112333211',
      '.11.3.11.',
      '.1.....1.',
      '1.......1',
    ],
  ],
  armored: [
    [
      '.1111111.',
      '111333111',
      '112111211',
      '111131111',
      '111111111',
      '.1111111.',
      '..1.3.1..',
    ],
    [
      '.1111111.',
      '113333311',
      '112131211',
      '111131111',
      '111111111',
      '.11.1.11.',
      '.1..3..1.',
    ],
  ],
  spy: [
    [
      '..11111..',
      '.1111111.',
      '112212211',
      '112312311',
      '111111111',
      '111111111',
      '1.11.11.1',
    ],
    [
      '..11111..',
      '.1111111.',
      '112212211',
      '113213211',
      '111111111',
      '111111111',
      '.11.1.11.',
    ],
  ],
  boss: [
    [
      '....11111....',
      '..111111111..',
      '.11133333111.',
      '1112233322111',
      '1111133311111',
      '11.1111111.11',
      '1..11.1.11..1',
      '....1...1....',
    ],
    [
      '....11111....',
      '..111111111..',
      '.11333333311.',
      '1112233322111',
      '1111133311111',
      '1.111111111.1',
      '..11..1..11..',
      '...1.....1...',
    ],
  ],
};

function drawPixelMatrix(ctx, matrix, pixelSize, colors) {
  const rows = matrix.length;
  const cols = matrix[0].length;
  const ox = -(cols * pixelSize) / 2;
  const oy = -(rows * pixelSize) / 2;
  for (let r = 0; r < rows; r += 1) {
    const line = matrix[r];
    for (let c = 0; c < cols; c += 1) {
      const ch = line[c];
      if (ch === '.') continue;
      ctx.fillStyle = colors[ch] || colors['1'];
      ctx.fillRect(
        Math.round(ox + c * pixelSize),
        Math.round(oy + r * pixelSize),
        Math.ceil(pixelSize),
        Math.ceil(pixelSize)
      );
    }
  }
}

export class GameRenderer {
  constructor(canvas, soundEngine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sound = soundEngine;
    this.myPlayerId = null;
    this.latestState = null;
    this.lastStateAt = 0;

    this.particles = [];
    this.rings = [];
    this.floaters = [];
    this.shake = 0;

    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const starColors = ['#00F0FF', '#FFE600', '#FF006E', '#FFFDF5'];
    this.stars = Array.from({ length: 48 }, (_, i) => ({
      x: (i * 113) % CELL_W,
      y: (i * 167) % CELL_H,
      size: i % 5 === 0 ? 3 : 2,
      speed: 24 + (i % 4) * 16,
      color: starColors[i % starColors.length],
      alpha: 0.22 + (i % 3) * 0.14,
    }));

    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
  }

  setPlayerId(id) {
    this.myPlayerId = id;
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.viewPixelW = w;
    this.viewPixelH = h;
    this.scale = Math.min(w / CELL_W, h / CELL_H);
    this.offsetX = (w - CELL_W * this.scale) / 2;
    this.offsetY = (h - CELL_H * this.scale) / 2;
  }

  ingestState(state) {
    this.latestState = state;
    this.lastStateAt = performance.now();

    const me = state.players.find((p) => p.id === this.myPlayerId) || state.players[0];
    if (!me || !Array.isArray(state.events)) return;

    for (const ev of state.events) {
      if (ev.kind === 'enemy_kill' || ev.kind === 'boss_kill') {
        const count = ev.kind === 'boss_kill' ? 34 : 12;
        this.spawnBurst(ev.x, ev.y, ev.color || '#FFE600', count);
        this.rings.push({
          x: ev.x,
          y: ev.y,
          r: 8,
          maxR: ev.kind === 'boss_kill' ? 140 : 48,
          color: ev.color || '#FFE600',
          life: ev.kind === 'boss_kill' ? 0.55 : 0.28,
          maxLife: ev.kind === 'boss_kill' ? 0.55 : 0.28,
        });
        if (ev.points) {
          this.floaters.push({
            x: ev.x,
            y: ev.y,
            text: ev.assist ? `+${ev.points} YỂM TRỢ!` : `+${ev.points}`,
            color: ev.assist ? '#00F0FF' : '#FFE600',
            life: 0.9,
            maxLife: 0.9,
          });
        }
        if (ev.kind === 'boss_kill') {
          this.shake = this.reducedMotion ? 0 : 12;
          this.sound.play('boss_kill');
        } else {
          this.shake = this.reducedMotion ? 0 : Math.max(this.shake, 3);
          this.sound.play('enemy_kill');
        }
      } else if (ev.kind === 'explosion') {
        this.rings.push({
          x: ev.x,
          y: ev.y,
          r: 10,
          maxR: ev.radius || 52,
          color: ev.color || '#FFE600',
          life: 0.25,
          maxLife: 0.25,
        });
      } else if (ev.kind === 'spy_deflect') {
        this.spawnBurst(ev.x, ev.y, ev.color || '#FF006E', 6);
        this.floaters.push({
          x: ev.x,
          y: ev.y - 12,
          text: 'SAI MÀU!',
          color: ev.color || '#FFE600',
          life: 0.65,
          maxLife: 0.65,
        });
        this.sound.play('spy_deflect');
      } else if (ev.kind === 'core_breach') {
        this.shake = this.reducedMotion ? 0 : Math.max(this.shake, 9);
        this.rings.push({
          x: ev.x,
          y: ev.y,
          r: 12,
          maxR: 90,
          color: '#FF1E2D',
          life: 0.4,
          maxLife: 0.4,
        });
        this.sound.play('core_breach');
        if (navigator.vibrate) navigator.vibrate(60);
      } else if (ev.kind === 'player_hit') {
        if (ev.slot === me.slot) {
          this.shake = this.reducedMotion ? 0 : Math.max(this.shake, 7);
          this.sound.play('player_hit');
          if (navigator.vibrate) navigator.vibrate(40);
        }
      } else if (ev.kind === 'shot' || ev.kind === 'charge_shot') {
        if (ev.slot === me.slot) this.sound.play(ev.kind);
      } else if (ev.kind === 'boss_spawn') {
        this.shake = this.reducedMotion ? 0 : 8;
        this.sound.play('boss_spawn');
      } else if (ev.kind === 'wave_start') {
        this.sound.play('wave_start');
      } else if (ev.kind === 'game_over') {
        this.sound.play('game_over');
      }
    }
  }

  spawnBurst(x, y, color, count) {
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 190;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: i % 2 === 0 ? 5 : 3,
        color: i % 4 === 0 ? '#FFE600' : color,
        life: 0.24 + Math.random() * 0.26,
        maxLife: 0.5,
      });
    }
  }

  renderFrame(dt) {
    const ctx = this.ctx;
    const w = this.viewPixelW || this.canvas.clientWidth;
    const h = this.viewPixelH || this.canvas.clientHeight;

    ctx.fillStyle = '#07060D';
    ctx.fillRect(0, 0, w, h);

    if (!this.latestState) return;
    const st = this.latestState;
    const me = st.players.find((p) => p.id === this.myPlayerId) || st.players[0];
    if (!me) return;

    this.updateFx(dt);
    const interpDt = Math.min(0.06, (performance.now() - this.lastStateAt) / 1000);
    const animFrame = this.reducedMotion ? 0 : Math.floor(performance.now() / 240) % 2;

    ctx.save();
    const shakeX = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;
    const shakeY = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;

    ctx.translate(this.offsetX + shakeX, this.offsetY + shakeY);
    ctx.scale(this.scale, this.scale);

    // Unified Skee-Ball midnight arcade arena
    ctx.fillStyle = '#0B0A1A';
    ctx.fillRect(0, 0, CELL_W, CELL_H);
    ctx.beginPath();
    ctx.rect(0, 0, CELL_W, CELL_H);
    ctx.clip();

    // Arena frame outline
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, CELL_W - 2, CELL_H - 2);

    const isVersus = st.mode === 'versus';
    this.drawBackdrop(ctx, st);
    this.drawBoundaries(ctx, st);

    // All squad laser bolts (teammates slightly softer so your own stream stays clear)
    for (const b of st.bullets) {
      const [, bx, by, bvx, bvy, br, bcol, ownerId] = b;
      const px = bx + bvx * interpDt;
      const py = by + bvy * interpDt;
      const isMine = ownerId === me.id;
      ctx.save();
      ctx.translate(px, py);
      ctx.globalAlpha = isMine ? 1 : 0.62;
      ctx.fillStyle = bcol;
      const bw = Math.max(4, br);
      const bh = 14;
      ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
      ctx.fillStyle = '#FFFDF5';
      ctx.fillRect(-bw / 4, -bh / 2 + 2, bw / 2, bh * 0.45);
      ctx.restore();
    }

    // Enemy plasma orbs
    for (const eb of st.enemyBullets) {
      const [, ex, ey, evx, evy, er] = eb;
      const px = ex + (evx || 0) * interpDt;
      const py = ey + (evy || 0) * interpDt;
      const sz = (er || 6) * 1.8;
      ctx.save();
      ctx.fillStyle = '#FF1E2D';
      ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
      ctx.fillStyle = '#FFE600';
      ctx.fillRect(px - sz / 4, py - sz / 4, sz / 2, sz / 2);
      ctx.restore();
    }

    // Shared enemies
    for (const e of st.enemies) {
      const ex = e.x + e.vx * interpDt;
      const ey = e.y + e.vy * interpDt;
      this.drawEnemy(ctx, e, ex, ey, me, animFrame);
    }

    // Draw other players first, then YOUR ship on top so you never lose sight of yourself!
    for (const p of st.players) {
      if (p.id !== me.id) this.drawShip(ctx, p, false, animFrame, isVersus);
    }
    this.drawShip(ctx, me, true, animFrame, isVersus);

    this.drawFx(ctx);

    if (st.waveBannerTimer > 0) {
      this.drawWaveBanner(ctx, st);
    }

    ctx.restore();
  }

  updateFx(dt) {
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 28);

    if (!this.reducedMotion) {
      for (const s of this.stars) {
        s.y += s.speed * dt;
        if (s.y > CELL_H) s.y -= CELL_H;
      }
    }

    this.particles = this.particles.filter((p) => {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.93;
      p.vy *= 0.93;
      p.life -= dt;
      return p.life > 0;
    });

    this.rings = this.rings.filter((r) => {
      r.life -= dt;
      return r.life > 0;
    });

    this.floaters = this.floaters.filter((f) => {
      f.y -= 30 * dt;
      f.life -= dt;
      return f.life > 0;
    });
  }

  drawBackdrop(ctx, st) {
    ctx.save();
    for (const s of this.stars) {
      ctx.fillStyle = s.color;
      ctx.globalAlpha = s.alpha;
      ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
    }
    ctx.globalAlpha = 1;

    // Subtle squad count watermark
    ctx.fillStyle = st.mode === 'versus' ? 'rgba(255, 0, 110, 0.06)' : 'rgba(0, 240, 255, 0.045)';
    ctx.font = '700 48px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      st.mode === 'versus' ? 'PVP VERSUS' : `${st.players.length}P CO-OP`,
      CELL_W / 2,
      CELL_H * 0.46
    );
    ctx.restore();
  }

  drawBoundaries(ctx, st) {
    ctx.save();
    if (st?.mode === 'versus') {
      const midY = CELL_H / 2;
      ctx.strokeStyle = '#FF006E';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(CELL_W, midY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255, 0, 110, 0.7)';
      ctx.font = '700 9px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('PHE ĐỎ ▲', CELL_W / 2, midY - 10);
      ctx.fillStyle = 'rgba(0, 240, 255, 0.7)';
      ctx.fillText('PHE XANH ▼', CELL_W / 2, midY + 18);
      ctx.restore();
      return;
    }

    const bottomY = CELL_H - DEATH_LINE_MARGIN;
    ctx.strokeStyle = '#FF1E2D';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.moveTo(0, bottomY);
    ctx.lineTo(CELL_W, bottomY);
    ctx.stroke();
    ctx.restore();
  }

  drawShip(ctx, p, isMe, animFrame, isVersus = false) {
    ctx.save();
    ctx.translate(p.x, p.y);

    if (p.respawnTimer > 0) {
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(-16, -16, 32, 32);
      ctx.setLineDash([]);
      ctx.fillStyle = '#FFE600';
      ctx.font = '700 8px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${p.respawnTimer}s`, 0, 4);
      ctx.restore();
      return;
    }

    if (p.invuln && Math.floor(performance.now() / 65) % 2 === 0) {
      ctx.globalAlpha = 0.4;
    }

    // Crisp arcade highlight corner brackets around YOUR ship so you spot yourself instantly
    if (isMe) {
      const b = 23;
      const arm = 7;
      ctx.strokeStyle = '#FFE600';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-b, -b + arm); ctx.lineTo(-b, -b); ctx.lineTo(-b + arm, -b);
      ctx.moveTo(b - arm, -b); ctx.lineTo(b, -b); ctx.lineTo(b, -b + arm);
      ctx.moveTo(-b, b - arm); ctx.lineTo(-b, b); ctx.lineTo(-b + arm, b);
      ctx.moveTo(b - arm, b); ctx.lineTo(b, b); ctx.lineTo(b, b - arm);
      ctx.stroke();
    }

    // Rotate Team B ship downward in Versus mode
    ctx.save();
    if (isVersus && p.team === 'B') {
      ctx.rotate(Math.PI);
    }

    // Animated retro thruster flame
    const flameH = animFrame === 0 ? 8 : 13;
    ctx.fillStyle = animFrame === 0 ? '#FF7A00' : '#FFE600';
    ctx.fillRect(-4, 15, 8, flameH);

    // Pixel-art starfighter sprite
    const matrix = SHIP_SPRITES[p.shipId] || SHIP_SPRITES.square;
    drawPixelMatrix(ctx, matrix, 4.8, {
      1: p.color,
      2: '#FFFDF5',
      3: '#FFE600',
    });
    ctx.restore();

    // Hold-to-charge special aura (3 tiers)
    if (p.chargePct > 0) {
      const auraColor =
        p.chargePct >= 0.85 ? '#FF006E' : p.chargePct >= 0.5 ? '#FFE600' : '#00F0FF';
      const auraR = 24 + p.chargePct * 12 + (animFrame === 0 ? 0 : 2);
      ctx.strokeStyle = auraColor;
      ctx.lineWidth = p.chargePct >= 0.85 ? 3 : 2;
      ctx.strokeRect(-auraR, -auraR, auraR * 2, auraR * 2);
      if (isMe) {
        ctx.fillStyle = auraColor;
        ctx.font = '700 8px "Press Start 2P", monospace';
        ctx.textAlign = 'center';
        const tag =
          p.chargePct >= 0.85 ? 'ĐẠI PHÁO!' : p.chargePct >= 0.5 ? 'SIÊU ĐẠN' : 'TỤ LỰC';
        ctx.fillText(tag, 0, -auraR - 6);
      }
    }

    // Per-ship HP bar in Versus mode
    if (isVersus) {
      const hpPct = Math.max(0, Math.min(1, (p.hp ?? 100) / Math.max(1, p.maxHp ?? 100)));
      ctx.fillStyle = 'rgba(7, 6, 13, 0.85)';
      ctx.fillRect(-18, -26, 36, 5);
      ctx.fillStyle = p.team === 'B' ? '#FF1E2D' : '#38FF7A';
      ctx.fillRect(-17, -25, Math.round(34 * hpPct), 3);
    }

    // Player tag + own ammo / reload gauge
    if (isMe) {
      const pct = Math.max(0, Math.min(1, p.ammo / Math.max(1, p.maxAmmo)));
      ctx.fillStyle = 'rgba(7, 6, 13, 0.85)';
      ctx.fillRect(-18, 26, 36, 4);
      ctx.fillStyle = p.reloading ? '#FF7A00' : pct > 0.3 ? p.color : '#FF1E2D';
      ctx.fillRect(-17, 27, Math.round(34 * pct), 2);
      ctx.fillStyle = p.reloading ? '#FF7A00' : '#FFE600';
      ctx.font = '700 8px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(p.reloading ? 'NẠP ĐẠN' : `P${p.slot + 1}`, 0, 40);
    } else {
      ctx.fillStyle = p.color;
      ctx.globalAlpha = 0.9;
      ctx.font = '700 8px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`P${p.slot + 1}`, 0, 32);
    }

    ctx.restore();
  }

  drawEnemy(ctx, e, x, y, me, animFrame) {
    ctx.save();
    ctx.translate(x, y);

    const flash = e.hitFlash > 0;
    const primary = flash ? '#FFFDF5' : e.color;

    if (e.kind === 'boss') {
      const matrix = ENEMY_SPRITES.boss[animFrame];
      drawPixelMatrix(ctx, matrix, 7, {
        1: flash ? '#FFFDF5' : '#252157',
        2: '#FFE600',
        3: primary,
      });

      ctx.strokeStyle = primary;
      ctx.lineWidth = 3;
      ctx.strokeRect(-48, -32, 96, 64);

      const bw = 96;
      const hpPct = Math.max(0, e.hp / Math.max(1, e.maxHp));
      ctx.fillStyle = '#07060D';
      ctx.fillRect(-bw / 2, -46, bw, 9);
      ctx.strokeStyle = '#FFFDF5';
      ctx.lineWidth = 1;
      ctx.strokeRect(-bw / 2, -46, bw, 9);
      ctx.fillStyle = e.color;
      ctx.fillRect(-bw / 2 + 1, -45, Math.max(0, (bw - 2) * hpPct), 7);
      if (e.bossColorSlot) {
        ctx.fillStyle = '#FFE600';
        ctx.font = '700 10px "Press Start 2P", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`BOSS [P${e.bossColorSlot}]`, 0, -52);
      }
    } else if (e.kind === 'spy') {
      const matrix = ENEMY_SPRITES.spy[animFrame];
      drawPixelMatrix(ctx, matrix, 4.4, {
        1: primary,
        2: '#FFFDF5',
        3: '#07060D',
      });

      const br = e.r + 4;
      ctx.strokeStyle = primary;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-br, -br, br * 2, br * 2);
      ctx.setLineDash([]);

      ctx.fillStyle = e.spyOwnerId === me.id ? '#FFE600' : '#FFFDF5';
      ctx.font = '700 9px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      const label = e.spyOwnerId === me.id ? `BẮN! P${e.spySlot || ''}` : `P${e.spySlot || '?'}`;
      ctx.fillText(label, 0, -br - 5);
    } else if (e.kind === 'splitter') {
      const matrix = ENEMY_SPRITES.splitter[animFrame];
      drawPixelMatrix(ctx, matrix, 4.6, {
        1: primary,
        2: '#07060D',
        3: '#FFE600',
      });
    } else if (e.kind === 'armored') {
      const matrix = ENEMY_SPRITES.armored[animFrame];
      drawPixelMatrix(ctx, matrix, 5.2, {
        1: primary,
        2: '#07060D',
        3: '#FFE600',
      });
    } else if (e.kind === 'shard') {
      ctx.fillStyle = flash ? '#FFFDF5' : '#FF7A00';
      ctx.fillRect(-10, -10, 20, 20);
      ctx.fillStyle = '#FFE600';
      ctx.fillRect(-5, -5, 10, 10);
    } else {
      const matrix = ENEMY_SPRITES.grunt[animFrame];
      drawPixelMatrix(ctx, matrix, 4.2, {
        1: primary,
        2: '#FF006E',
      });
    }

    if (e.kind !== 'boss' && e.hp < e.maxHp) {
      const bw = e.r * 1.7;
      const pct = Math.max(0, e.hp / Math.max(1, e.maxHp));
      ctx.fillStyle = '#07060D';
      ctx.fillRect(-bw / 2, -e.r - 11, bw, 4);
      ctx.fillStyle = '#38FF7A';
      ctx.fillRect(-bw / 2, -e.r - 11, bw * pct, 4);
    }

    ctx.restore();
  }

  drawFx(ctx) {
    for (const r of this.rings) {
      const t = 1 - r.life / r.maxLife;
      const radius = r.r + (r.maxR - r.r) * t;
      ctx.save();
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = (1 - t) * 0.75;
      ctx.lineWidth = 3 * (1 - t) + 1;
      ctx.strokeRect(r.x - radius, r.y - radius, radius * 2, radius * 2);
      ctx.restore();
    }

    for (const p of this.particles) {
      ctx.save();
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillRect(Math.round(p.x - p.size / 2), Math.round(p.y - p.size / 2), p.size, p.size);
      ctx.restore();
    }

    for (const f of this.floaters) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.fillStyle = '#07060D';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(f.text, 1, 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
  }

  drawWaveBanner(ctx, st) {
    const alpha = Math.min(1, st.waveBannerTimer / 0.5);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#3B081B';
    ctx.fillRect(24, CELL_H * 0.34, CELL_W - 48, 90);
    ctx.strokeStyle = st.difficulty.isBossWave ? '#FFE600' : '#FF006E';
    ctx.lineWidth = 3;
    ctx.strokeRect(24, CELL_H * 0.34, CELL_W - 48, 90);

    ctx.fillStyle = '#FFE600';
    ctx.font = '700 20px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      st.difficulty.isBossWave ? `BOSS WAVE ${st.wave}` : `STAGE ${st.wave}`,
      CELL_W / 2,
      CELL_H * 0.34 + 38
    );

    ctx.fillStyle = '#00F0FF';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText(
      `${st.difficulty.tierLabel} · HP ×${st.difficulty.hpMult}`,
      CELL_W / 2,
      CELL_H * 0.34 + 68
    );
    ctx.restore();
  }
}
