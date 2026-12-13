// Retro Pixel-Arcade 60fps Viewport-Sliced Canvas Renderer for DUAL Squad
// Palette sampled from "Arcade Themed Color Schemes!" (Skee-Ball, Waka Waka Waka, Vaporwave Sunset, Polybius, Game Over)

export const CELL_W = 400;
export const CELL_H = 680;
export const DEATH_LINE_MARGIN = 26;

// Compact 7x7 symmetrical pixel-arcade fighter matrices ('.' empty, '1' hull, '2' cockpit white, '3' accent)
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

// Classic 2-frame pixel Space Invader / Galaga enemies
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
    this.portals = [];
    this.floaters = [];
    this.shake = 0;

    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    // Retro 8-bit scrolling starfield
    const starColors = ['#00F0FF', '#FFE600', '#FF006E', '#FFFDF5'];
    this.stars = Array.from({ length: 42 }, (_, i) => ({
      x: (i * 97) % CELL_W,
      y: (i * 151) % CELL_H,
      size: i % 5 === 0 ? 3 : 2,
      speed: 22 + (i % 4) * 16,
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

  screenToLocalNormalized(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const lx = (px - this.offsetX) / (CELL_W * this.scale);
    const ly = (py - this.offsetY) / (CELL_H * this.scale);
    return {
      x: Math.max(0.05, Math.min(0.95, lx)),
      y: Math.max(0.32, Math.min(0.92, ly)),
    };
  }

  ingestState(state) {
    this.latestState = state;
    this.lastStateAt = performance.now();

    const me = state.players.find((p) => p.id === this.myPlayerId) || state.players[0];
    if (!me || !Array.isArray(state.events)) return;

    const myViewX = me.col * CELL_W;
    const myViewY = me.row * CELL_H;

    for (const ev of state.events) {
      const nearMyScreen =
        typeof ev.x !== 'number' ||
        (ev.x >= myViewX - 70 &&
          ev.x <= myViewX + CELL_W + 70 &&
          ev.y >= myViewY - 70 &&
          ev.y <= myViewY + CELL_H + 70);

      if (ev.kind === 'portal') {
        this.portals.push({
          x: ev.x,
          y: ev.y,
          color: ev.color || '#00F0FF',
          axis: ev.axis || 'x',
          life: 0.36,
          maxLife: 0.36,
        });
        if (nearMyScreen) this.sound.play('portal');
      } else if (ev.kind === 'enemy_kill' || ev.kind === 'boss_kill') {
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
            text: ev.crossScreen ? `+${ev.points} CHI VIỆN!` : `+${ev.points}`,
            color: ev.crossScreen ? '#00F0FF' : '#FFE600',
            life: 0.9,
            maxLife: 0.9,
          });
        }
        if (ev.kind === 'boss_kill') {
          this.shake = this.reducedMotion ? 0 : 12;
          this.sound.play('boss_kill');
        } else if (nearMyScreen) {
          this.shake = this.reducedMotion ? 0 : Math.max(this.shake, 3.5);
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
        if (nearMyScreen) this.sound.play('spy_deflect');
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

    // Deep Skee-Ball midnight arcade playfield
    ctx.fillStyle = '#0B0A1A';
    ctx.fillRect(0, 0, CELL_W, CELL_H);
    ctx.beginPath();
    ctx.rect(0, 0, CELL_W, CELL_H);
    ctx.clip();

    this.drawBackdrop(ctx, st, me);

    // World space transform for this phone's viewport
    ctx.save();
    if (me.flipped) {
      ctx.translate(CELL_W, CELL_H);
      ctx.rotate(Math.PI);
    }
    ctx.translate(-me.col * CELL_W, -me.row * CELL_H);

    this.drawBoundaries(ctx, st);
    this.drawAimGuide(ctx, me);

    // Player laser bolts (crisp arcade pixel plasma)
    for (const b of st.bullets) {
      const [, bx, by, bvx, bvy, br, bcol, charged] = b;
      const px = bx + bvx * interpDt;
      const py = by + bvy * interpDt;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.atan2(bvy, bvx) + Math.PI / 2);
      if (charged) {
        ctx.fillStyle = '#FFE600';
        ctx.globalAlpha = 0.32;
        ctx.fillRect(-br * 1.2, -br * 1.5, br * 2.4, br * 3);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = bcol;
      const bw = charged ? br * 1.4 : 5;
      const bh = charged ? br * 2.2 : 14;
      ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
      ctx.fillStyle = '#FFFDF5';
      ctx.fillRect(-bw / 4, -bh / 2 + 2, bw / 2, bh * 0.45);
      ctx.restore();
    }

    // Enemy plasma orbs (with velocity extrapolation)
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

    // Animated pixel-arcade enemies
    for (const e of st.enemies) {
      const ex = e.x + e.vx * interpDt;
      const ey = e.y + e.vy * interpDt;
      this.drawEnemy(ctx, e, ex, ey, me, animFrame);
    }

    // Animated pixel-arcade player starfighters
    for (const p of st.players) {
      this.drawShip(ctx, p, p.id === me.id, animFrame);
    }

    this.drawFx(ctx, me.flipped);
    ctx.restore();

    this.drawEdgeIndicators(ctx, st, me);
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

    this.portals = this.portals.filter((p) => {
      p.life -= dt;
      return p.life > 0;
    });

    this.floaters = this.floaters.filter((f) => {
      f.y -= 30 * dt;
      f.life -= dt;
      return f.life > 0;
    });
  }

  drawBackdrop(ctx, st, me) {
    ctx.save();
    // 8-bit scrolling starfield
    for (const s of this.stars) {
      ctx.fillStyle = s.color;
      ctx.globalAlpha = s.alpha;
      ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
    }
    ctx.globalAlpha = 1;

    // Subtle arcade slot watermark ("P1".."P10")
    ctx.fillStyle = 'rgba(0, 240, 255, 0.05)';
    ctx.font = '700 84px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`P${me.slot + 1}`, CELL_W / 2, CELL_H * 0.48);

    // Open-edge portal seams touching neighboring phones
    const hasLeft = st.metrics.cols > 1 && (me.flipped ? me.col < st.metrics.cols - 1 : me.col > 0);
    const hasRight = st.metrics.cols > 1 && (me.flipped ? me.col > 0 : me.col < st.metrics.cols - 1);
    const hasTopNeighbor = st.metrics.layout === 'facing';

    ctx.strokeStyle = 'rgba(0, 240, 255, 0.4)';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 10]);
    if (hasLeft) {
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.lineTo(2, CELL_H);
      ctx.stroke();
    }
    if (hasRight) {
      ctx.beginPath();
      ctx.moveTo(CELL_W - 2, 0);
      ctx.lineTo(CELL_W - 2, CELL_H);
      ctx.stroke();
    }
    if (hasTopNeighbor) {
      ctx.strokeStyle = 'rgba(255, 230, 0, 0.55)';
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(CELL_W, 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawBoundaries(ctx, st) {
    const m = st.metrics;
    ctx.save();

    // Game Over Red arcade defense line
    const bottomY = m.worldH - DEATH_LINE_MARGIN;
    ctx.strokeStyle = '#FF1E2D';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.moveTo(0, bottomY);
    ctx.lineTo(m.worldW, bottomY);
    ctx.stroke();

    if (m.layout === 'facing') {
      ctx.beginPath();
      ctx.moveTo(0, DEATH_LINE_MARGIN);
      ctx.lineTo(m.worldW, DEATH_LINE_MARGIN);
      ctx.stroke();

      // Waka Yellow Center Rift seam
      ctx.strokeStyle = '#FFE600';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.moveTo(0, m.riftY);
      ctx.lineTo(m.worldW, m.riftY);
      ctx.stroke();
    }

    ctx.restore();
  }

  drawAimGuide(ctx, me) {
    const angle = me.flipped
      ? Math.PI / 2 - me.aimAngle
      : -Math.PI / 2 + me.aimAngle;
    ctx.save();
    ctx.strokeStyle = me.color;
    ctx.globalAlpha = Math.abs(me.aimAngle) > 0.08 ? 0.5 : 0.18;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(me.x, me.y);
    ctx.lineTo(me.x + Math.cos(angle) * 270, me.y + Math.sin(angle) * 270);
    ctx.stroke();
    ctx.restore();
  }

  drawShip(ctx, p, isMe, animFrame) {
    ctx.save();
    ctx.translate(p.x, p.y);

    const rot = p.flipped ? Math.PI - p.aimAngle : p.aimAngle;
    ctx.rotate(rot);

    if (p.invuln && Math.floor(performance.now() / 65) % 2 === 0) {
      ctx.globalAlpha = 0.4;
    }

    // Charge power aura (Waka Yellow stepped square)
    if (p.chargePct > 0.05) {
      const sz = 44 + p.chargePct * 14;
      ctx.strokeStyle = '#FFE600';
      ctx.lineWidth = 2.5;
      ctx.globalAlpha = 0.7;
      ctx.strokeRect(-sz / 2, -sz / 2, sz, sz);
      ctx.globalAlpha = 1;
    }

    // Segmented pixel ammo bar directly beneath own fighter
    if (isMe) {
      const pct = Math.max(0, Math.min(1, p.ammo / Math.max(1, p.maxAmmo)));
      ctx.fillStyle = 'rgba(7, 6, 13, 0.85)';
      ctx.fillRect(-18, 22, 36, 5);
      ctx.fillStyle = pct > 0.3 ? p.color : '#FF1E2D';
      ctx.fillRect(-17, 23, Math.round(34 * pct), 3);
    }

    // Animated retro thruster flame
    const flameH = animFrame === 0 ? 8 : 13;
    ctx.fillStyle = animFrame === 0 ? '#FF7A00' : '#FFE600';
    ctx.fillRect(-4, 15, 8, flameH);

    // Pixel-art starfighter sprite
    const matrix = SHIP_SPRITES[p.shipId] || SHIP_SPRITES.square;
    drawPixelMatrix(ctx, matrix, 5, {
      1: p.color,
      2: '#FFFDF5',
      3: '#FFE600',
    });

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

      // Outer neon pixel lock frame showing vulnerable player color + slot #
      ctx.strokeStyle = primary;
      ctx.lineWidth = 3;
      ctx.strokeRect(-48, -32, 96, 64);

      // Boss HP bar + vulnerable player badge
      const bw = 96;
      const hpPct = Math.max(0, e.hp / Math.max(1, e.maxHp));
      ctx.save();
      if (me.flipped) ctx.rotate(Math.PI);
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
      ctx.restore();
    } else if (e.kind === 'spy') {
      // Classic Arcade Neon Phantom Spy + stepped target brackets + P# label (colorblind-safe!)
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

      ctx.save();
      if (me.flipped) ctx.rotate(Math.PI);
      ctx.fillStyle = e.spyOwnerId === me.id ? '#FFE600' : '#FFFDF5';
      ctx.font = '700 9px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      const label = e.spyOwnerId === me.id ? `BẮN! P${e.spySlot || ''}` : `P${e.spySlot || '?'}`;
      ctx.fillText(label, 0, -br - 5);
      ctx.restore();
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
      // Flashing arcade energy diamond shard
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

    // Mini arcade HP bar when damaged
    if (e.kind !== 'boss' && e.hp < e.maxHp) {
      const bw = e.r * 1.7;
      const pct = Math.max(0, e.hp / Math.max(1, e.maxHp));
      ctx.save();
      if (me.flipped) ctx.rotate(Math.PI);
      ctx.fillStyle = '#07060D';
      ctx.fillRect(-bw / 2, -e.r - 11, bw, 4);
      ctx.fillStyle = '#38FF7A';
      ctx.fillRect(-bw / 2, -e.r - 11, bw * pct, 4);
      ctx.restore();
    }

    ctx.restore();
  }

  drawFx(ctx, flipped) {
    // Stepped arcade shockwave squares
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

    // Neon bezel portal flashes
    for (const p of this.portals) {
      const alpha = p.life / p.maxLife;
      ctx.save();
      ctx.fillStyle = p.color;
      ctx.globalAlpha = alpha * 0.9;
      if (p.axis === 'x') {
        ctx.fillRect(p.x - 5, p.y - 28, 10, 56);
      } else {
        ctx.fillRect(p.x - 28, p.y - 5, 56, 10);
      }
      ctx.restore();
    }

    // Crisp pixel debris particles
    for (const p of this.particles) {
      ctx.save();
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillRect(Math.round(p.x - p.size / 2), Math.round(p.y - p.size / 2), p.size, p.size);
      ctx.restore();
    }

    // Arcade floating score/status callouts
    for (const f of this.floaters) {
      ctx.save();
      ctx.translate(f.x, f.y);
      if (flipped) ctx.rotate(Math.PI);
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

  drawEdgeIndicators(ctx, st, me) {
    const myViewX = me.col * CELL_W;
    const myViewY = me.row * CELL_H;

    for (const e of st.enemies) {
      const isMySpy = e.spyOwnerId === me.id;
      const isBoss = e.kind === 'boss';
      if (!isMySpy && !isBoss) continue;

      const insideX = e.x >= myViewX && e.x <= myViewX + CELL_W;
      const insideY = e.y >= myViewY && e.y <= myViewY + CELL_H;
      if (insideX && insideY) continue;

      let dx = e.x - (myViewX + CELL_W / 2);
      let dy = e.y - (myViewY + CELL_H / 2);
      if (me.flipped) {
        dx = -dx;
        dy = -dy;
      }

      const edgeX = dx < -CELL_W * 0.45 ? 18 : dx > CELL_W * 0.45 ? CELL_W - 18 : Math.max(24, Math.min(CELL_W - 24, CELL_W / 2 + dx));
      const edgeY = dy < -CELL_H * 0.45 ? 22 : Math.max(32, Math.min(CELL_H - 60, CELL_H / 2 + dy));

      ctx.save();
      ctx.translate(edgeX, edgeY);
      ctx.fillStyle = isBoss ? '#FFE600' : me.color;
      ctx.fillRect(-12, -12, 24, 24);
      ctx.strokeStyle = '#07060D';
      ctx.lineWidth = 2;
      ctx.strokeRect(-12, -12, 24, 24);
      ctx.fillStyle = '#07060D';
      ctx.font = '700 10px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isBoss ? 'B' : '!', 0, 1);
      ctx.restore();
    }
  }

  drawWaveBanner(ctx, st) {
    const alpha = Math.min(1, st.waveBannerTimer / 0.5);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#3B081B';
    ctx.fillRect(20, CELL_H * 0.34, CELL_W - 40, 88);
    ctx.strokeStyle = st.difficulty.isBossWave ? '#FFE600' : '#FF006E';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, CELL_H * 0.34, CELL_W - 40, 88);

    ctx.fillStyle = '#FFE600';
    ctx.font = '700 18px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      st.difficulty.isBossWave ? `BOSS WAVE ${st.wave}` : `STAGE ${st.wave}`,
      CELL_W / 2,
      CELL_H * 0.34 + 36
    );

    ctx.fillStyle = '#00F0FF';
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillText(
      `${st.difficulty.tierLabel} · HP ×${st.difficulty.hpMult}`,
      CELL_W / 2,
      CELL_H * 0.34 + 66
    );
    ctx.restore();
  }
}
