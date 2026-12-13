// Lightweight procedural Web Audio synthesizer inspired by DUAL's crisp retro-minimal soundscape

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(flag) {
    this.muted = !!flag;
  }

  tone({ freq = 440, endFreq = null, duration = 0.08, type = 'triangle', gain = 0.09, delay = 0 }) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const vol = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    vol.gain.setValueAtTime(gain, now);
    vol.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(vol);
    vol.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  play(kind) {
    if (this.muted) return;
    switch (kind) {
      case 'shot':
        this.tone({ freq: 620, endFreq: 210, duration: 0.065, type: 'triangle', gain: 0.06 });
        break;
      case 'charge_shot':
        this.tone({ freq: 420, endFreq: 110, duration: 0.16, type: 'sawtooth', gain: 0.1 });
        this.tone({ freq: 880, endFreq: 320, duration: 0.14, type: 'sine', gain: 0.07 });
        break;
      case 'hit':
        this.tone({ freq: 300, endFreq: 180, duration: 0.04, type: 'square', gain: 0.04 });
        break;
      case 'crit_hit':
        this.tone({ freq: 840, endFreq: 520, duration: 0.07, type: 'triangle', gain: 0.08 });
        break;
      case 'spy_deflect':
        this.tone({ freq: 980, endFreq: 1120, duration: 0.07, type: 'square', gain: 0.06 });
        break;
      case 'portal':
        this.tone({ freq: 520, endFreq: 760, duration: 0.06, type: 'sine', gain: 0.045 });
        break;
      case 'enemy_kill':
        this.tone({ freq: 260, endFreq: 70, duration: 0.12, type: 'sawtooth', gain: 0.08 });
        break;
      case 'boss_kill':
        this.tone({ freq: 220, endFreq: 45, duration: 0.42, type: 'sawtooth', gain: 0.14 });
        this.tone({ freq: 440, endFreq: 880, duration: 0.3, type: 'triangle', gain: 0.09, delay: 0.12 });
        break;
      case 'boss_spawn':
        this.tone({ freq: 140, endFreq: 95, duration: 0.25, type: 'sawtooth', gain: 0.11 });
        this.tone({ freq: 140, endFreq: 95, duration: 0.25, type: 'sawtooth', gain: 0.11, delay: 0.28 });
        break;
      case 'core_breach':
        this.tone({ freq: 160, endFreq: 55, duration: 0.24, type: 'sawtooth', gain: 0.13 });
        break;
      case 'player_hit':
        this.tone({ freq: 190, endFreq: 80, duration: 0.15, type: 'square', gain: 0.1 });
        break;
      case 'wave_start':
        this.tone({ freq: 392, endFreq: 392, duration: 0.09, type: 'triangle', gain: 0.07 });
        this.tone({ freq: 523.25, endFreq: 523.25, duration: 0.12, type: 'triangle', gain: 0.08, delay: 0.09 });
        this.tone({ freq: 659.25, endFreq: 659.25, duration: 0.18, type: 'triangle', gain: 0.09, delay: 0.19 });
        break;
      case 'game_over':
        this.tone({ freq: 330, endFreq: 220, duration: 0.2, type: 'sawtooth', gain: 0.1 });
        this.tone({ freq: 220, endFreq: 110, duration: 0.35, type: 'sawtooth', gain: 0.1, delay: 0.22 });
        break;
      default:
        break;
    }
  }
}
