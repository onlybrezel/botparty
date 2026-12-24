import { ArenaItem, type ArenaItemValue } from '@botparty/shared/arena';

/** All sounds are made in the browser, nothing is downloaded. */
export class ArenaSound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private motor: { low: OscillatorNode; high: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private jet: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  constructor(private muted: boolean) {}

  /** Browsers only allow sound after a click. */
  start(): void {
    if (this.context) {
      void this.context.resume();
      return;
    }
    const context = new AudioContext();
    this.context = context;
    const compressor = context.createDynamicsCompressor();
    compressor.connect(context.destination);
    this.master = context.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(compressor);

    this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;

    const gain = context.createGain();
    gain.gain.value = 0;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 400;
    filter.connect(gain).connect(this.master);
    const oscillator = (type: OscillatorType) => {
      const node = context.createOscillator();
      node.type = type;
      node.connect(filter);
      node.start();
      return node;
    };
    this.motor = { low: oscillator('sawtooth'), high: oscillator('square'), filter, gain };

    const hiss = context.createBufferSource();
    hiss.buffer = this.noise;
    hiss.loop = true;
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 900;
    band.Q.value = 0.5;
    this.jet = context.createGain();
    this.jet.gain.value = 0;
    hiss.connect(band).connect(this.jet).connect(this.master);
    hiss.start();
  }

  mute(muted: boolean): void {
    this.muted = muted;
    if (this.context) this.master?.gain.setTargetAtTime(muted ? 0 : 0.55, this.context.currentTime, 0.02);
  }

  drive(active: boolean, speed: number, boosting: boolean): void {
    if (!this.context || !this.motor || !this.jet) return;
    const now = this.context.currentTime;
    const pitch = 48 + speed * 5.5;
    this.motor.low.frequency.setTargetAtTime(pitch, now, 0.06);
    this.motor.high.frequency.setTargetAtTime(pitch * 3.02, now, 0.06);
    this.motor.filter.frequency.setTargetAtTime(220 + speed * 32, now, 0.06);
    this.motor.gain.gain.setTargetAtTime(active ? 0.055 + speed * 0.0018 : 0, now, 0.08);
    this.jet.gain.setTargetAtTime(active && boosting ? 0.32 : 0, now, 0.05);
  }

  hit(power: number, distance: number): void {
    const volume = Math.min(1, power / 30) / (1 + distance / 14);
    this.tone('sine', 190, 60, 0.18, volume * 0.9);
    this.burst(1400, 0.06, volume * 0.5);
  }

  beep(last: boolean): void {
    this.tone('triangle', last ? 880 : 440, last ? 880 : 440, last ? 0.4 : 0.14, 0.3);
  }

  wreck(distance: number): void {
    const volume = 1 / (1 + distance / 22);
    this.burst(500, 0.5, volume);
    this.tone('square', 160, 38, 0.4, volume * 0.4);
    [820, 1340, 610].forEach((note, index) => this.tone('triangle', note, note * 0.7, 0.18, volume * 0.22, 0.05 + index * 0.07));
  }

  pickup(): void {
    [659, 880, 1319].forEach((note, index) => this.tone('triangle', note, note, 0.16, 0.2, index * 0.06));
  }

  item(item: ArenaItemValue, distance: number): void {
    const volume = 0.6 / (1 + distance / 24);
    if (item === ArenaItem.Magnet) this.tone('sawtooth', 90, 340, 0.5, volume * 0.5);
    if (item === ArenaItem.Glove) {
      this.tone('sine', 320, 70, 0.22, volume * 1.4);
      this.burst(2200, 0.1, volume);
    }
    if (item === ArenaItem.Ice) [2093, 1568, 2637, 3136].forEach((note, index) => this.tone('sine', note, note * 0.98, 0.5, volume * 0.35, index * 0.05));
    if (item === ArenaItem.Giant) [110, 165, 220, 330].forEach((note, index) => this.tone('square', note, note * 1.3, 0.16, volume * 0.35, index * 0.09));
  }

  /** The rows of small robots. */
  cheer(): void {
    if (!this.context || !this.master || !this.noise) return;
    const start = this.context.currentTime + 0.1;
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const band = this.context.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.1;
    band.frequency.setValueAtTime(700, start);
    band.frequency.linearRampToValueAtTime(1250, start + 0.6);
    band.frequency.linearRampToValueAtTime(800, start + 2.8);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.3, start + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 3);
    source.connect(band).connect(gain).connect(this.master);
    source.start(start);
    source.stop(start + 3);
  }

  goal(): void {
    this.cheer();
    this.burst(220, 1.1, 0.9);
    this.tone('sine', 110, 32, 0.8, 0.9);
    [261.6, 329.6, 392, 523.3].forEach((note, index) => this.tone('sawtooth', note, note, 1.3, 0.09, 0.1 + index * 0.09));
  }

  dispose(): void {
    void this.context?.close();
    this.context = null;
  }

  private tone(type: OscillatorType, from: number, to: number, length: number, volume: number, wait = 0): void {
    if (!this.context || !this.master) return;
    const start = this.context.currentTime + wait;
    const node = this.context.createOscillator();
    const gain = this.context.createGain();
    node.type = type;
    node.frequency.setValueAtTime(from, start);
    node.frequency.exponentialRampToValueAtTime(to, start + length);
    gain.gain.setValueAtTime(Math.max(0.0001, volume), start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    node.connect(gain).connect(this.master);
    node.start(start);
    node.stop(start + length);
  }

  private burst(frequency: number, length: number, volume: number): void {
    if (!this.context || !this.master || !this.noise) return;
    const start = this.context.currentTime;
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = frequency;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, volume), start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(start, Math.random());
    source.stop(start + length);
  }
}
