// Tilt-only mobile steering + always-on auto-fire (fixed 0° straight-ahead fire)
// Desktop WASD / Arrow keys remain active for simulator testing.

export class InputController {
  constructor({ onInput, soundEngine }) {
    this.onInput = onInput;
    this.sound = soundEngine;

    this.state = {
      targetX: 0.5,
      targetY: 0.8,
      aimAngle: 0,
      firing: true,
      charging: false,
      releaseCharge: false,
      bot: false,
    };

    this.tiltActive = false;
    this.baseGamma = null;
    this.baseBeta = null;
    this.smoothX = 0.5;
    this.smoothY = 0.8;
    this.keys = new Set();
    this.lastSentAt = 0;

    this._onOrientation = (e) => {
      if (!this.tiltActive || this.state.bot) return;
      if (typeof e.gamma !== 'number' || typeof e.beta !== 'number') return;

      // Normalize axes by screen orientation so tilting left always moves ship left
      const angle = window.screen?.orientation?.angle || 0;
      let gx = e.gamma;
      let gy = e.beta;
      if (angle === 90) {
        gx = e.beta;
        gy = -e.gamma;
      } else if (angle === 270 || angle === -90) {
        gx = -e.beta;
        gy = e.gamma;
      } else if (angle === 180) {
        gx = -e.gamma;
        gy = -e.beta;
      }

      // Auto-capture initial neutral holding angle on first reading
      if (this.baseGamma === null || this.baseBeta === null) {
        this.baseGamma = gx;
        this.baseBeta = gy;
      }

      const dx = gx - this.baseGamma;
      const dy = gy - this.baseBeta;
      const rawX = Math.max(0.06, Math.min(0.94, 0.5 + dx / 26));
      const rawY = Math.max(0.42, Math.min(0.92, 0.8 + dy / 34));

      // Gentle low-pass smoothing to remove hand micro-jitter
      this.smoothX += (rawX - this.smoothX) * 0.35;
      this.smoothY += (rawY - this.smoothY) * 0.35;

      this.state.targetX = this.smoothX;
      this.state.targetY = this.smoothY;
      this.state.aimAngle = 0;
      this.state.firing = true;
      this.emit(false);
    };

    this.bindKeyboard();
  }

  bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      this.keys.add(e.code);
      this.sound.unlock();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  async enableTilt() {
    if (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    ) {
      try {
        const resp = await DeviceOrientationEvent.requestPermission();
        if (resp !== 'granted') return false;
      } catch {
        return false;
      }
    }

    if (!this.tiltActive) {
      this.tiltActive = true;
      window.addEventListener('deviceorientation', this._onOrientation);
    }
    return true;
  }

  async calibrate() {
    const ok = await this.enableTilt();
    this.baseGamma = null;
    this.baseBeta = null;
    this.smoothX = 0.5;
    this.smoothY = 0.8;
    this.state.targetX = 0.5;
    this.state.targetY = 0.8;
    this.state.aimAngle = 0;
    this.state.firing = true;
    this.emit(true);
    return ok;
  }

  setBot(flag) {
    this.state.bot = !!flag;
    if (!this.state.bot) {
      this.state.firing = true;
      this.state.aimAngle = 0;
    }
    this.emit(true);
  }

  stepKeyboard(dt) {
    if (this.state.bot || this.keys.size === 0) return;
    let changed = false;
    const speed = 0.9 * dt;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) {
      this.state.targetX = Math.max(0.06, this.state.targetX - speed);
      changed = true;
    }
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) {
      this.state.targetX = Math.min(0.94, this.state.targetX + speed);
      changed = true;
    }
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) {
      this.state.targetY = Math.max(0.35, this.state.targetY - speed);
      changed = true;
    }
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) {
      this.state.targetY = Math.min(0.92, this.state.targetY + speed);
      changed = true;
    }
    if (changed) {
      this.state.aimAngle = 0;
      this.state.firing = true;
      this.emit(false);
    }
  }

  emit(force = false) {
    const now = performance.now();
    if (!force && now - this.lastSentAt < 33) return;
    this.lastSentAt = now;
    this.onInput({
      type: 'input',
      targetX: Number(this.state.targetX.toFixed(3)),
      targetY: Number(this.state.targetY.toFixed(3)),
      aimAngle: 0,
      firing: true,
      charging: false,
      releaseCharge: false,
      bot: this.state.bot,
    });
  }
}
