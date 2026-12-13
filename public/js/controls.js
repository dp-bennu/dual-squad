// Mobile-first dual controls:
// 1. Direct Touch / Drag on Canvas + Auto-fire / Tap / Hold-to-Charge + Cross-Screen Aim Slider
// 2. Optional Accelerometer / Gyroscope Tilt Steering (classic DUAL feel)
// 3. Desktop Keyboard & Mouse support (for testing and simulator)

export class InputController {
  constructor({ canvas, renderer, aimSlider, aimReadout, fireBtn, chargeBtn, onInput, soundEngine }) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.aimSlider = aimSlider;
    this.aimReadout = aimReadout;
    this.fireBtn = fireBtn;
    this.chargeBtn = chargeBtn;
    this.onInput = onInput;
    this.sound = soundEngine;

    this.state = {
      targetX: 0.5,
      targetY: 0.8,
      aimAngle: 0,
      firing: false,
      charging: false,
      releaseCharge: false,
      bot: false,
    };

    this.tiltEnabled = false;
    this.pointerActive = false;
    this.keys = new Set();
    this.lastSentAt = 0;

    this.bindEvents();
  }

  bindEvents() {
    // Pointer (Touch + Mouse) direct steering on canvas
    this.canvas.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      if (this.state.bot) return;
      this.pointerActive = true;
      this.canvas.setPointerCapture(e.pointerId);
      const pos = this.renderer.screenToLocalNormalized(e.clientX, e.clientY);
      this.state.targetX = pos.x;
      this.state.targetY = pos.y;
      this.state.firing = true;
      this.fireBtn?.classList.add('active');
      this.emit(true);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.pointerActive || this.state.bot) return;
      const pos = this.renderer.screenToLocalNormalized(e.clientX, e.clientY);
      this.state.targetX = pos.x;
      this.state.targetY = pos.y;
      this.emit(false);
    });

    const endPointer = () => {
      if (!this.pointerActive) return;
      this.pointerActive = false;
      this.state.firing = false;
      this.fireBtn?.classList.remove('active');
      this.emit(true);
    };
    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);

    // Aim angle slider (for shooting diagonally across left/right phone screens!)
    if (this.aimSlider) {
      this.aimSlider.addEventListener('input', () => {
        const deg = Number(this.aimSlider.value) || 0;
        this.state.aimAngle = (deg * Math.PI) / 180;
        if (this.aimReadout) {
          this.aimReadout.textContent = deg === 0 ? '0° (THẲNG)' : `${deg > 0 ? '+' : ''}${deg}°`;
        }
        this.emit(false);
      });
      // Double-tap slider to recenter 0°
      this.aimSlider.addEventListener('dblclick', () => {
        this.aimSlider.value = '0';
        this.state.aimAngle = 0;
        if (this.aimReadout) this.aimReadout.textContent = '0° (THẲNG)';
        this.emit(true);
      });
    }

    // Dedicated FIRE button (great when using Tilt mode or 2-hand phone grip)
    if (this.fireBtn) {
      this.fireBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.sound.unlock();
        this.state.firing = true;
        this.fireBtn.classList.add('active');
        this.emit(true);
      });
      const releaseFire = () => {
        this.state.firing = false;
        this.fireBtn.classList.remove('active');
        this.emit(true);
      };
      this.fireBtn.addEventListener('pointerup', releaseFire);
      this.fireBtn.addEventListener('pointercancel', releaseFire);
      this.fireBtn.addEventListener('pointerleave', releaseFire);
    }

    // Dedicated CHARGE shot button (hold to charge, release to blast)
    if (this.chargeBtn) {
      this.chargeBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.sound.unlock();
        this.state.charging = true;
        this.chargeBtn.classList.add('active');
        this.emit(true);
      });
      const releaseCharge = () => {
        if (!this.state.charging) return;
        this.state.charging = false;
        this.state.releaseCharge = true;
        this.chargeBtn.classList.remove('active');
        this.emit(true);
        this.state.releaseCharge = false;
      };
      this.chargeBtn.addEventListener('pointerup', releaseCharge);
      this.chargeBtn.addEventListener('pointercancel', releaseCharge);
    }

    // Desktop keyboard support (WASD / Arrows + Q/E aim + Space fire + Shift charge)
    window.addEventListener('keydown', (e) => {
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      this.keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        this.sound.unlock();
        this.state.firing = true;
        this.emit(true);
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.state.charging = true;
        this.emit(true);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') {
        this.state.firing = false;
        this.emit(true);
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        if (this.state.charging) {
          this.state.charging = false;
          this.state.releaseCharge = true;
          this.emit(true);
          this.state.releaseCharge = false;
        }
      }
    });

    // Optional Gyroscope/Accelerometer handler
    this._onOrientation = (e) => {
      if (!this.tiltEnabled || this.state.bot) return;
      const gamma = typeof e.gamma === 'number' ? e.gamma : 0; // left/right tilt (-45..45)
      const beta = typeof e.beta === 'number' ? e.beta : 40; // front/back tilt
      const nx = Math.max(0.06, Math.min(0.94, 0.5 + gamma / 48));
      const ny = Math.max(0.42, Math.min(0.9, 0.78 + (beta - 42) / 90));
      this.state.targetX = nx;
      this.state.targetY = ny;
      this.emit(false);
    };
  }

  async toggleTilt() {
    if (this.tiltEnabled) {
      this.tiltEnabled = false;
      window.removeEventListener('deviceorientation', this._onOrientation);
      return false;
    }

    // iOS 13+ requires explicit permission prompt inside click handler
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

    this.tiltEnabled = true;
    window.addEventListener('deviceorientation', this._onOrientation);
    return true;
  }

  setBot(flag) {
    this.state.bot = !!flag;
    this.emit(true);
  }

  stepKeyboard(dt) {
    if (this.state.bot || this.keys.size === 0) return;
    let changed = false;
    const speed = 0.85 * dt;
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
    if (this.keys.has('KeyQ')) {
      this.state.aimAngle = Math.max(-1.05, this.state.aimAngle - 1.8 * dt);
      changed = true;
    }
    if (this.keys.has('KeyE')) {
      this.state.aimAngle = Math.min(1.05, this.state.aimAngle + 1.8 * dt);
      changed = true;
    }
    if (changed) {
      if (this.aimSlider) {
        const deg = Math.round((this.state.aimAngle * 180) / Math.PI);
        this.aimSlider.value = String(deg);
        if (this.aimReadout) {
          this.aimReadout.textContent = deg === 0 ? '0° (THẲNG)' : `${deg > 0 ? '+' : ''}${deg}°`;
        }
      }
      this.emit(false);
    }
  }

  emit(force = false) {
    const now = performance.now();
    if (!force && now - this.lastSentAt < 33) return; // cap at ~30 Hz
    this.lastSentAt = now;
    this.onInput({
      type: 'input',
      targetX: Number(this.state.targetX.toFixed(3)),
      targetY: Number(this.state.targetY.toFixed(3)),
      aimAngle: Number(this.state.aimAngle.toFixed(3)),
      firing: this.state.firing,
      charging: this.state.charging,
      releaseCharge: this.state.releaseCharge,
      bot: this.state.bot,
    });
  }
}
