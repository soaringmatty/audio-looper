// Original, bounded-memory stereo input effects. No lookahead or external dependencies.
export const INPUT_FX_PRESETS = [
  { id: 'clean', name: 'Kein Effekt', description: 'Unveränderter Eingang.' },
  {
    id: 'bass',
    name: 'Bass',
    description:
      'Eine Oktave tiefer, rund gefiltert und leicht gesättigt. Für gesungene Basslinien und stimmhafte Beatbox.',
  },
  {
    id: 'space',
    name: 'Hall',
    description: 'Stereo-Hall für räumliche Klavier-, Stimmen- und Beatbox-Layer.',
  },
  {
    id: 'echo',
    name: 'Echo',
    description: 'Gedämpfte Wiederholungen: im bestätigten Tempo synchron, sonst Millisekunden.',
  },
  {
    id: 'kick',
    name: 'Kick',
    description: 'Tiefe, gesättigte B/P-Beatbox. Klangfarbe regelt den Punch.',
  },
  {
    id: 'snare',
    name: 'Snare',
    description: 'Mittiger, knackiger Pf/K-Sound. Kein automatischer Drum-Ersatz.',
  },
  { id: 'hihat', name: 'Hi-Hat', description: 'Helle, kurze Ts/Sch-Beatbox mit Gate.' },
  {
    id: 'crunch',
    name: 'Crunch',
    description: 'Bitcrusher und reduzierte Abtastrate für digitale Percussion.',
  },
  {
    id: 'robot',
    name: 'Robot',
    description: 'Metallische Ringmodulation; keine Tonhöhenerkennung nötig.',
  },
  {
    id: 'chorus',
    name: 'Chorus',
    description:
      'Breite, leicht verstimmte Stimme. Direkter Anteil plus 7–19 ms verzögerte Stimmen.',
  },
  {
    id: 'tune',
    name: 'HardTune',
    description:
      'Hörbar eingerastete Tonhöhen für einstimmige Stimme. Grundton und Dur/Moll passend zur Musik wählen; chromatisch erlaubt alle Halbtöne. Kein Formanterhalt.',
  },
];
export const DEFAULT_INPUT_FX = {
  preset: 'clean',
  amount: 0.65,
  bypass: false,
  tone: 0.5,
  room: 0.55,
  echoMs: 300,
  division: 'quarter',
  feedback: 0.35,
  tuneKey: 0,
  tuneScale: 'major',
  tuneRetuneMs: 0,
};
const clamp = (v, min, max, fallback) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
export function normalizeInputFx(value = {}) {
  value = value && typeof value === 'object' ? value : {};
  return {
    preset: INPUT_FX_PRESETS.some((p) => p.id === value.preset) ? value.preset : 'clean',
    amount: clamp(value.amount, 0, 1, value.preset === 'tune' ? 1 : 0.65),
    bypass: false,
    tone: clamp(value.tone, 0, 1, 0.5),
    room: clamp(value.room, 0, 1, 0.55),
    echoMs: clamp(value.echoMs, 80, 1200, 300),
    division: ['quarter', 'eighth', 'dotted'].includes(value.division) ? value.division : 'quarter',
    feedback: clamp(value.feedback, 0, 0.7, 0.35),
    tuneKey: Math.round(clamp(value.tuneKey, 0, 11, 0)),
    tuneScale: ['major', 'minor', 'chromatic'].includes(value.tuneScale)
      ? value.tuneScale
      : 'major',
    tuneRetuneMs: clamp(value.tuneRetuneMs, 0, 50, 0),
  };
}
class Biquad {
  constructor() {
    this.z1 = [0, 0];
    this.z2 = [0, 0];
    this.b0 = 1;
    this.b1 = this.b2 = this.a1 = this.a2 = 0;
  }
  reset() {
    this.z1.fill(0);
    this.z2.fill(0);
  }
  set(type, freq, q, gain, rate) {
    const w = (2 * Math.PI * Math.min(rate * 0.45, Math.max(5, freq))) / rate,
      c = Math.cos(w),
      s = Math.sin(w),
      alpha = s / (2 * q),
      A = 10 ** (gain / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lowpass') {
      b0 = (1 - c) / 2;
      b1 = 1 - c;
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * c;
      a2 = 1 - alpha;
    } else if (type === 'highpass') {
      b0 = (1 + c) / 2;
      b1 = -(1 + c);
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * c;
      a2 = 1 - alpha;
    } else if (type === 'peak') {
      b0 = 1 + alpha * A;
      b1 = -2 * c;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * c;
      a2 = 1 - alpha / A;
    } else {
      const k = (2 * Math.sqrt(A) * s) / Math.sqrt(2);
      b0 = A * (A + 1 - (A - 1) * c + k);
      b1 = 2 * A * (A - 1 - (A + 1) * c);
      b2 = A * (A + 1 - (A - 1) * c - k);
      a0 = A + 1 + (A - 1) * c + k;
      a1 = -2 * (A - 1 + (A + 1) * c);
      a2 = A + 1 + (A - 1) * c - k;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }
  step(x, ch) {
    const y = this.b0 * x + this.z1[ch];
    this.z1[ch] = this.b1 * x - this.a1 * y + this.z2[ch];
    this.z2[ch] = this.b2 * x - this.a2 * y;
    return y;
  }
}
const TUNE_SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
export function nearestTuneNote(note, key = 0, scale = 'chromatic') {
  if (scale === 'chromatic') return Math.round(note);
  let best = Math.round(note),
    distance = Infinity;
  for (let n = Math.floor(note) - 2; n <= Math.ceil(note) + 2; n++) {
    if (!TUNE_SCALES[scale].includes((((n - key) % 12) + 12) % 12)) continue;
    if (Math.abs(n - note) < distance) {
      best = n;
      distance = Math.abs(n - note);
    }
  }
  return best;
}
// Bounded, decimated cumulative normalized difference tracker (YIN-style).
// Analysis observes past input only; it never delays the dry/live route.
class PitchTracker {
  constructor(rate) {
    this.decimation = Math.max(1, Math.floor(rate / 8000));
    this.rate = rate / this.decimation;
    this.samples = new Float32Array(512);
    this.scores = new Float32Array(160);
    this.key = 0;
    this.scale = 'major';
    this.reset();
  }
  reset() {
    this.samples.fill(0);
    this.pos = this.count = this.hop = this.sum = this.fill = 0;
    this.frequency = 0;
    this.ratio = 1;
    this.dc = 0;
    this.targetNote = null;
  }
  process(x) {
    this.sum += x;
    if (++this.count < this.decimation) return;
    const sample = this.sum / this.count;
    this.dc += 0.01 * (sample - this.dc);
    this.samples[this.pos] = sample - this.dc;
    this.pos = (this.pos + 1) & 511;
    this.count = this.sum = 0;
    this.fill = Math.min(512, this.fill + 1);
    const window = 192,
      max = Math.min(158, Math.ceil(this.rate / 70));
    if (++this.hop < 32 || this.fill < window + max + 1) return;
    this.hop = 0;
    const min = Math.max(2, Math.floor(this.rate / 1000));
    const start = this.pos - window - max - 1;
    let energy = 0;
    for (let i = 0; i < window; i++) energy += this.samples[(start + i) & 511] ** 2;
    this.frequency = 0;
    this.ratio = 1;
    if (energy < 0.0001) {
      this.targetNote = null;
      return;
    }
    let cumulative = 0;
    for (let lag = 1; lag <= max + 1; lag++) {
      let difference = 0;
      for (let i = 0; i < window; i++) {
        const a = this.samples[(start + i) & 511];
        const b = this.samples[(start + i + lag) & 511];
        difference += (a - b) ** 2;
      }
      cumulative += difference;
      this.scores[lag] = (difference * lag) / Math.max(1e-12, cumulative);
    }
    // First sufficiently periodic local minimum avoids octave-down multiples.
    for (let lag = min; lag <= max; lag++) {
      const a = this.scores[lag - 1],
        b = this.scores[lag],
        c = this.scores[lag + 1];
      if (b > 0.2 || b > a || b > c) continue;
      const offset = Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / (a - 2 * b + c || 1)));
      this.frequency = this.rate / (lag + offset);
      const note = 69 + 12 * Math.log2(this.frequency / 440);
      const nearest = nearestTuneNote(note, this.key, this.scale);
      // Small target-note hysteresis prevents noisy boundary chatter, not pitch glides.
      if (
        this.targetNote === null ||
        Math.abs(note - this.targetNote) > Math.abs(note - nearest) + 0.12
      )
        this.targetNote = nearest;
      this.ratio = 2 ** ((this.targetNote - note) / 12);
      break;
    }
  }
}
export class InputFX {
  constructor(rate) {
    this.rate = rate;
    this.config = normalizeInputFx();
    this.pending = null;
    this.mix = 0;
    this.target = 0;
    this.fadeStep = 1 / Math.max(1, rate * 0.015);
    this.filters = [new Biquad(), new Biquad(), new Biquad()];
    this.envelope = [0, 0];
    this.echo = [new Float32Array(Math.ceil(rate * 2.1)), new Float32Array(Math.ceil(rate * 2.1))];
    this.echoPos = 0;
    this.echoLow = [0, 0];
    // Two complementary moving delay heads read at half speed (-12 semitones).
    // Delays span 4–44 ms; this is the wet effect's grain delay, not a route correction.
    this.octaveWindow = Math.max(2, Math.round(rate * 0.04));
    this.octaveBase = Math.max(2, Math.round(rate * 0.004));
    this.octave = [
      new Float32Array(this.octaveWindow + this.octaveBase + 4),
      new Float32Array(this.octaveWindow + this.octaveBase + 4),
    ];
    this.octavePos = 0;
    this.octavePhase = 0;
    this.tuneWindow = Math.max(2, Math.round(rate * 0.02));
    this.pitch = new PitchTracker(rate);
    this.pitchRatio = 1;
    this.tuneWet = 0;
    this.modPhase = this.crushCount = 0;
    this.crushHeld = [0, 0];
    this.combs = Array.from({ length: 2 }, (_, ch) =>
      [0.0297, 0.0371, 0.0411, 0.0437].map((t, i) => ({
        buffer: new Float32Array(Math.max(2, Math.round((t + ch * 0.0017 + i * 0.00013) * rate))),
        pos: 0,
        low: 0,
      })),
    );
    this.allpass = Array.from({ length: 2 }, (_, ch) =>
      [0.005, 0.0017].map((t) => ({
        buffer: new Float32Array(Math.max(2, Math.round((t + ch * 0.0003) * rate))),
        pos: 0,
      })),
    );
    this.left = this.right = 0;
    this.bpm = 120;
    this.synced = false;
    this.apply(this.config);
  }
  reset() {
    for (const f of this.filters) f.reset();
    this.envelope.fill(0);
    this.echo.forEach((b) => b.fill(0));
    this.echoLow.fill(0);
    this.echoPos = 0;
    this.octave.forEach((b) => b.fill(0));
    this.octavePos = 0;
    this.octavePhase = 0;
    this.pitch.reset();
    this.pitchRatio = 1;
    this.tuneWet = 0;
    this.modPhase = this.crushCount = 0;
    this.crushHeld.fill(0);
    for (const channel of this.combs)
      for (const c of channel) {
        c.buffer.fill(0);
        c.pos = 0;
        c.low = 0;
      }
    for (const channel of this.allpass)
      for (const a of channel) {
        a.buffer.fill(0);
        a.pos = 0;
      }
    this.mix = 0;
    this.left = this.right = 0;
  }
  set(value) {
    const config = normalizeInputFx(value);
    if (config.preset !== this.config.preset && this.mix > 0) {
      this.pending = config;
      this.target = 0;
      return;
    }
    this.pending = null;
    const changed = config.preset !== this.config.preset;
    if (changed) this.reset();
    this.apply(config);
  }
  apply(config) {
    this.config = config;
    this.target = config.preset === 'clean' ? 0 : config.amount;
    const f = this.filters,
      r = this.rate;
    if (config.preset === 'bass') {
      f[0].set('highpass', 28, 0.707, 0, r);
      f[1].set('shelf', 150, 0.707, 5, r);
      f[2].set('lowpass', 120 + config.tone * 1080, 0.707, 0, r);
    } else if (config.preset === 'kick') {
      f[0].set('highpass', 30, 0.707, 0, r);
      f[1].set('peak', 80 + config.tone * 100, 1, 7, r);
      f[2].set('lowpass', 450 + config.tone * 1300, 0.707, 0, r);
    } else if (config.preset === 'snare') {
      f[0].set('highpass', 180, 0.707, 0, r);
      f[1].set('peak', 1400 + config.tone * 3000, 0.8, 5, r);
      f[2].set('lowpass', 4500 + config.tone * 6500, 0.707, 0, r);
    } else if (config.preset === 'hihat') {
      f[0].set('highpass', 2200 + config.tone * 5000, 0.707, 0, r);
      f[1].set('highpass', 1800, 0.707, 0, r);
    }
    this.crushHold = Math.max(1, Math.round(r / (1500 + config.tone * 12500)));
    this.crushSteps = 2 ** (3 + Math.round(config.tone * 9));
    this.retune =
      config.tuneRetuneMs === 0 ? 1 : 1 - Math.exp(-1 / ((r * config.tuneRetuneMs) / 1000));
    if (this.pitch.key !== config.tuneKey || this.pitch.scale !== config.tuneScale)
      this.pitch.targetNote = null;
    this.pitch.key = config.tuneKey;
    this.pitch.scale = config.tuneScale;
    this.damp = 1 - Math.exp((-2 * Math.PI * (1000 + config.tone * 6500)) / r);
    this.setTiming(this.bpm, this.synced, true);
  }
  setTiming(bpm, synced, force = false) {
    if (!force && this.bpm === bpm && this.synced === synced) return;
    this.bpm = bpm;
    this.synced = synced;
    this.modHz =
      this.config.preset === 'robot' ? 60 + this.config.tone * 940 : 0.2 + this.config.tone * 2;
    const factor =
      this.config.division === 'eighth' ? 0.5 : this.config.division === 'dotted' ? 0.75 : 1;
    this.delay = Math.max(
      1,
      Math.min(
        this.echo[0].length - 1,
        Math.round(
          this.rate * (synced ? (60 / Math.max(30, bpm)) * factor : this.config.echoMs / 1000),
        ),
      ),
    );
  }
  readDelay(buffer, delay) {
    const length = buffer.length,
      pos = (this.octavePos - delay + length) % length,
      i = Math.floor(pos),
      fraction = pos - i;
    return buffer[i] + (buffer[(i + 1) % length] - buffer[i]) * fraction;
  }
  readOctave(buffer, phase, window = this.octaveWindow) {
    return this.readDelay(buffer, this.octaveBase + phase * window);
  }
  channel(x, ch) {
    const preset = this.config.preset,
      f = this.filters;
    if (preset === 'bass') {
      const buffer = this.octave[ch];
      buffer[this.octavePos] = x;
      const p = this.octavePhase,
        q = (p + 0.5) % 1,
        weight = 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
      const sub = this.readOctave(buffer, p) * weight + this.readOctave(buffer, q) * (1 - weight);
      const y = f[2].step(f[1].step(f[0].step(sub, ch), ch), ch);
      return Math.tanh(y * 1.8) * 0.7 + x * 0.12;
    }
    if (preset === 'kick' || preset === 'snare') {
      const y = f[2].step(f[1].step(f[0].step(x, ch), ch), ch);
      return Math.tanh(y * (preset === 'kick' ? 2.2 : 1.8)) * 0.8;
    }
    if (preset === 'hihat') {
      const y = f[1].step(f[0].step(x, ch), ch);
      const env = (this.envelope[ch] = Math.max(
        Math.abs(y),
        this.envelope[ch] * Math.exp(-1 / (this.rate * 0.025)),
      ));
      return Math.tanh(y * 2) * Math.min(1, env / 0.01) * 0.8;
    }
    if (preset === 'crunch') {
      if (this.crushCount === 0)
        this.crushHeld[ch] = Math.round(Math.tanh(x * 3) * this.crushSteps) / this.crushSteps;
      return this.crushHeld[ch] * 0.8;
    }
    if (preset === 'robot') return x * Math.sin(2 * Math.PI * this.modPhase) * 1.4;
    if (preset === 'chorus' || preset === 'tune') {
      const buffer = this.octave[ch];
      buffer[this.octavePos] = x;
      if (preset === 'chorus') {
        const delay =
          this.rate * (0.013 + 0.006 * Math.sin(2 * Math.PI * (this.modPhase + ch * 0.25)));
        return x * 0.7 + this.readDelay(buffer, delay) * 0.55;
      }
      const p = this.octavePhase,
        q = (p + 0.5) % 1;
      const weight = 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
      const shifted =
        this.readOctave(buffer, p, this.tuneWindow) * weight +
        this.readOctave(buffer, q, this.tuneWindow) * (1 - weight);
      return x + (shifted - x) * this.tuneWet;
    }
    if (preset === 'echo') {
      const buffer = this.echo[ch],
        pos = (this.echoPos - this.delay + buffer.length) % buffer.length;
      const wet = (this.echoLow[ch] += this.damp * (buffer[pos] - this.echoLow[ch]));
      buffer[this.echoPos] = x + wet * this.config.feedback;
      return x + wet * 0.65;
    }
    if (preset === 'space') {
      let sum = 0;
      for (const c of this.combs[ch]) {
        const y = c.buffer[c.pos];
        c.low += this.damp * (y - c.low);
        c.buffer[c.pos] = x * 0.3 + c.low * (0.6 + this.config.room * 0.28);
        c.pos = (c.pos + 1) % c.buffer.length;
        sum += y;
      }
      sum *= 0.5;
      for (const a of this.allpass[ch]) {
        const delayed = a.buffer[a.pos],
          y = delayed - sum * 0.5;
        a.buffer[a.pos] = sum + delayed * 0.5;
        a.pos = (a.pos + 1) % a.buffer.length;
        sum = y;
      }
      return x * 0.8 + sum * 0.9;
    }
    return x;
  }
  process(left, right) {
    if (this.pending && this.mix <= 0) {
      const next = this.pending;
      this.pending = null;
      this.reset();
      this.apply(next);
    }
    this.mix += Math.max(-this.fadeStep, Math.min(this.fadeStep, this.target - this.mix));
    if (this.config.preset === 'clean') {
      this.left = left;
      this.right = right;
      return;
    }
    const preset = this.config.preset;
    if (preset === 'tune') {
      this.pitch.process((left + right) * 0.5);
      this.pitchRatio += this.retune * (this.pitch.ratio - this.pitchRatio);
      this.tuneWet +=
        (1 - Math.exp(-1 / (this.rate * 0.003))) * ((this.pitch.frequency ? 1 : 0) - this.tuneWet);
    }
    const l = this.channel(left, 0),
      r = this.channel(right, 1);
    if (preset === 'bass' || preset === 'chorus' || preset === 'tune') {
      this.octavePos = (this.octavePos + 1) % this.octave[0].length;
      this.octavePhase =
        (this.octavePhase +
          1 +
          (preset === 'bass'
            ? 0.5 / this.octaveWindow
            : preset === 'tune'
              ? (1 - this.pitchRatio) / this.tuneWindow
              : 0)) %
        1;
    }
    this.modPhase = (this.modPhase + this.modHz / this.rate) % 1;
    this.crushCount = (this.crushCount + 1) % this.crushHold;
    this.echoPos = (this.echoPos + 1) % this.echo[0].length;
    this.left = left + (l - left) * this.mix;
    this.right = right + (r - right) * this.mix;
    if (!Number.isFinite(this.left) || !Number.isFinite(this.right)) {
      this.reset();
      this.left = left;
      this.right = right;
    }
  }
}
