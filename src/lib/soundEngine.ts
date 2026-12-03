class SoundEngine {
  private ctx: AudioContext | null = null;
  private tensionTimer: number | null = null;
  private tensionStep = 0;
  public muted = false;

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) this.stopTensionLoop();
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.08, delay = 0) {
    try {
      const ctx = this.ensureCtx();
      if (!ctx) return;
      const t = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(vol, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch {
      // Ignore audio errors if browser blocks autoplay
    }
  }

  dealTick() { this.playTone(520 + Math.random() * 140, 0.05, 'triangle', 0.045); }

  dealBurst(count = 12) {
    for (let i = 0; i < count; i++) {
      this.playTone(500 + Math.random() * 160, 0.05, 'triangle', 0.04, i * 0.055);
    }
  }

  tap() { this.playTone(620, 0.06, 'sine', 0.04); }

  callOpponent() {
    this.playTone(440, 0.1, 'triangle', 0.07, 0);
    this.playTone(587.33, 0.14, 'triangle', 0.07, 0.08);
  }

  ask() { this.callOpponent(); }

  callTeammate() {
    this.playTone(293.66, 0.15, 'sawtooth', 0.05, 0);
    this.playTone(349.23, 0.15, 'sawtooth', 0.055, 0.1);
    this.playTone(440, 0.25, 'triangle', 0.08, 0.2);
  }

  intraAsk() { this.callTeammate(); }

  // Distinct attention chime played ONLY for the player being called
  targetedCallAlert() {
    this.playTone(880, 0.12, 'sine', 0.11, 0);
    this.playTone(1174.66, 0.12, 'sine', 0.12, 0.11);
    this.playTone(1318.51, 0.24, 'triangle', 0.12, 0.22);
    this.playTone(1318.51, 0.22, 'sine', 0.1, 0.42);
  }

  startTensionLoop() {
    if (this.tensionTimer) return;
    const notes = [146.83, 155.56, 146.83, 164.81];
    this.tensionStep = 0;
    this.tensionTimer = window.setInterval(() => {
      if (this.muted) return;
      const n = notes[this.tensionStep % notes.length];
      this.playTone(n, 0.22, 'triangle', 0.032, 0);
      this.tensionStep++;
    }, 420);
  }

  stopTensionLoop() {
    if (this.tensionTimer) {
      clearInterval(this.tensionTimer);
      this.tensionTimer = null;
    }
  }

  happyCard() {
    this.playTone(523.25, 0.11, 'triangle', 0.08, 0);
    this.playTone(659.25, 0.11, 'triangle', 0.085, 0.09);
    this.playTone(783.99, 0.18, 'triangle', 0.095, 0.18);
  }

  collected() { this.happyCard(); }
  tick() { this.happyCard(); }

  fail() {
    this.playTone(240, 0.16, 'sawtooth', 0.05, 0);
    this.playTone(185, 0.22, 'sawtooth', 0.05, 0.11);
  }

  missed() { this.fail(); }

  sadPathos() {
    this.stopTensionLoop();
    this.playTone(392.0, 0.28, 'sine', 0.08, 0);
    this.playTone(349.23, 0.28, 'sine', 0.075, 0.26);
    this.playTone(311.13, 0.32, 'sine', 0.075, 0.52);
    this.playTone(261.63, 0.65, 'triangle', 0.085, 0.8);
  }

  sadWrong() { this.sadPathos(); }

  victoryCelebrate() {
    this.stopTensionLoop();
    const seq = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    const durs = [0.12, 0.12, 0.12, 0.22, 0.12, 0.45];
    let t = 0;
    seq.forEach((f, i) => {
      this.playTone(f, durs[i], 'triangle', 0.1, t);
      t += durs[i] * 0.9;
    });
  }

  victory() { this.victoryCelebrate(); }

  trumpetVictory() {
    const notes = [392.0, 523.25, 523.25, 659.25, 783.99, 1046.5];
    const delays = [0, 0.12, 0.24, 0.36, 0.5, 0.68];
    const durs = [0.12, 0.12, 0.12, 0.14, 0.18, 0.5];
    notes.forEach((f, i) => {
      this.playTone(f, durs[i], 'sawtooth', 0.055, delays[i]);
      this.playTone(f * 0.5, durs[i], 'triangle', 0.06, delays[i]);
    });
  }

  joyfulTrumpet() { this.trumpetVictory(); }
}

export const sound = new SoundEngine();

