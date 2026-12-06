// Audio-clock transport and bounded PCM buffers. No UI timers or encoded blobs.
import { InputFX, normalizeInputFx } from './input-fx.js';
import { validateAudioProject } from './audio-project.js';
export const MAX_SECONDS = 120;
const mod = (n, d) => ((n % d) + d) % d;
// Playback is cyclic even before a track's original recording start after Stop.
export const loopPosition = (frame, start, length) => (length > 0 ? mod(frame - start, length) : 0);
export function calibrationPulse() {
  const pulse = new Float32Array(256);
  let seed = 12345;
  for (let i = 0; i < pulse.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pulse[i] = ((seed / 4294967296) * 2 - 1) * Math.sin((Math.PI * i) / 255) * 0.2;
  }
  return pulse;
}
export function measureLatency(samples, starts, rate) {
  const pulse = calibrationPulse(),
    results = [];
  const pulseEnergy = pulse.reduce((sum, v) => sum + v * v, 0);
  for (const start of starts) {
    let best = 0,
      lag = 0;
    for (let d = 0; d <= rate * 0.5 && start + d + pulse.length <= samples.length; d++) {
      let dot = 0,
        energy = 0;
      for (let i = 0; i < pulse.length; i++) {
        const v = samples[start + d + i];
        dot += v * pulse[i];
        energy += v * v;
      }
      const score = Math.abs(dot) / Math.sqrt(Math.max(1e-12, energy * pulseEnergy));
      if (score > best) {
        best = score;
        lag = d;
      }
    }
    if (best < 0.6) return null;
    results.push(lag);
  }
  if (Math.max(...results) - Math.min(...results) > rate * 0.003) return null;
  return (results.sort((a, b) => a - b)[1] / rate) * 1000;
}
export class PCMEngine {
  constructor(rate = 48000) {
    this.rate = rate;
    this.frame = 0;
    this.deviceFrame = 0;
    this.transportOffset = 0;
    this.paused = false;
    this.selected = 0;
    this.origin = null;
    this.reference = 0;
    this.mode = 'free';
    this.bpm = 120;
    this.beats = 4;
    this.denominator = 4;
    this.metro = false;
    this.metroOrigin = 0;
    this.metroEstablished = false;
    this.metroVolume = 0.4;
    this.monitor = false;
    this.monitorVolume = 0.7;
    this.master = 0.8;
    this.performance = false;
    this.performanceMic = true;
    this.performanceMicVolume = 0.7;
    this.performanceMaster = 0.8;
    this.performancePeak = 0;
    this.recording = false;
    // Only loop playback is delayed for the shared audience/encoder bus.
    // Bounded to the same one-second range as local capture correction.
    this.performanceLoops = [
      new Float32Array(Math.ceil(rate) + 1),
      new Float32Array(Math.ceil(rate) + 1),
    ];
    this.compensation = 0;
    this.afterRecord = 'dub';
    this.channels = 'stereo';
    this.error = '';
    this.inputPeak = 0;
    this.outputPeak = 0;
    this.clickAt = -1e9;
    this.clickBeat = -1;
    this.calibration = null;
    this.captureOwnerHistory = new Uint8Array(Math.ceil(rate) + 1).fill(255);
    this.timeHistory = new Float64Array(this.captureOwnerHistory.length).fill(-Infinity);
    this.captureHistory = new Uint8Array(this.captureOwnerHistory.length);
    this.inputEffect = new InputFX(rate);
    this.fxPeak = 0;
    this.tracks = Array.from({ length: 5 }, (_, id) => ({
      id,
      state: 'empty',
      pending: null,
      start: 0,
      length: 0,
      muted: false,
      volume: 1,
      buffer: null,
      capture: null,
      written: 0,
    }));
  }
  get busy() {
    return this.tracks.some((t) => t.state !== 'empty');
  }
  get captureBusy() {
    return this.tracks.some(
      (t) => t.state === 'recording' || t.state === 'armed' || t.capture || t.pending,
    );
  }
  get bar() {
    return Math.max(
      1,
      Math.round((((this.rate * 60) / this.bpm) * this.beats * 4) / this.denominator),
    );
  }
  boundary(now, origin, unit) {
    return origin + Math.max(0, Math.ceil((now - origin) / unit)) * unit;
  }
  config(c) {
    if (c.selected !== undefined) this.select(c.selected);
    for (const key of [
      'monitor',
      'monitorVolume',
      'master',
      'metroVolume',
      'afterRecord',
      'performance',
      'performanceMic',
      'performanceMicVolume',
      'performanceMaster',
      'recording',
    ])
      if (c[key] !== undefined) this[key] = c[key];
    if (!this.busy && !this.calibration) {
      for (const key of ['bpm', 'beats', 'denominator'])
        if (c[key] !== undefined) this[key] = c[key];
    }
    // New settings only affect future takes; active windows keep their own correction/channels.
    if (!this.calibration) {
      if (c.channels !== undefined) this.channels = c.channels;
      if (c.compensationMs !== undefined && Number.isFinite(c.compensationMs))
        this.compensation = Math.round(
          (Math.max(0, Math.min(1000, c.compensationMs)) * this.rate) / 1000,
        );
    }
  }
  select(id) {
    if (id === this.selected || !this.tracks[id]) return;
    // Selection/arming never ends a take. Only an actual new capture claims ownership.
    this.selected = id;
  }
  command(c) {
    this.error = '';
    if (c.type === 'importProject') {
      this.importProject(c.project);
      return;
    }
    if (c.type === 'config') return this.config(c);
    if (['pause', 'resume', 'stop', 'allMute'].includes(c.type) && this.calibration) {
      this.error = 'Transport während der Kalibrierung nicht verfügbar.';
      return;
    }
    if (c.type === 'pause') {
      this.paused = true;
      return;
    }
    if (c.type === 'resume') {
      this.paused = false;
      return;
    }
    if (c.type === 'stop') {
      for (const t of this.tracks) {
        if (t.state === 'armed') {
          Object.assign(t, { state: 'empty', buffer: null, capture: null });
        } else this.closeCapture(t, this.frame);
        if (t.capture) {
          t.capture.end = Math.min(t.capture.end, this.frame);
          // Device time continues while transport is paused or rewound.
          t.capture.drainUntil = this.deviceFrame + t.capture.compensation;
        }
        t.pending = null;
        t.unmuteAt = undefined;
        t.autoEnd = undefined;
        t.autoAction = undefined;
        t.plannedLength = undefined;
      }
      if (!this.busy) {
        this.origin = null;
        this.reference = 0;
        this.confirmedBar = undefined;
        this.mode = 'free';
      }
      this.frame = this.origin ?? 0;
      if (this.origin === null) this.metroOrigin = 0;
      this.transportOffset = this.deviceFrame - this.frame;
      this.paused = true;
      this.clickBeat = -1;
      this.clickAt = -1e9;
      return;
    }
    if (c.type === 'allMute') {
      const mute = this.tracks.some((t) => t.unmuteAt !== undefined || !t.muted);
      for (const t of this.tracks) {
        if (mute) {
          t.muted = true;
          t.unmuteAt = undefined;
        } else if (t.muted) this.command({ type: 'mute', id: t.id, unmuteMode: c.unmuteMode });
      }
      return;
    }
    if (c.type === 'cancelCalibration') {
      this.calibration = null;
      this.inputEffect.reset();
      return;
    }
    if (c.type === 'inputFx') {
      if (this.calibration) {
        this.error = 'Input FX sind während der Kalibrierung überbrückt.';
        return;
      }
      if (c.reset) this.inputEffect.reset();
      this.inputEffect.set(normalizeInputFx(c.fx));
      return;
    }
    if (c.type === 'resetInputFx') {
      if (!this.captureBusy) this.inputEffect.reset();
      return;
    }
    if (c.type === 'prepareRoute') {
      if (this.tracks.some((t) => t.state === 'recording' || t.state === 'armed')) {
        this.error = 'Erst die laufende/vorgemerkte Erstaufnahme abschließen.';
        return;
      }
      for (const t of this.tracks) {
        if (t.state === 'overdub') this.closeCapture(t, this.frame);
        if (t.pending?.action === 'dub') t.pending = null;
      }
      this.monitor = false;
      return;
    }
    if (c.type === 'metro') {
      if (!this.metro && this.busy && this.mode === 'free') {
        this.error = 'Zuerst die Tempo-Einteilung bestätigen.';
        return;
      }
      if (!this.metro && (!this.busy || !this.metroEstablished)) {
        this.metroOrigin = this.busy ? this.origin : this.frame;
        this.metroEstablished = true;
        this.clickBeat = -1;
        this.clickAt = -1e9;
      }
      this.metro = !this.metro;
      return;
    }
    if (c.type === 'tempo') {
      if (
        !this.reference ||
        this.tracks.some((t) => t.state === 'recording' || t.state === 'armed')
      )
        return;
      this.bpm = c.bpm;
      this.beats = c.beats;
      this.denominator = c.denominator;
      // Preserve the exact free-loop duration, including non-integer frames/bar.
      this.confirmedBar = this.reference / c.bars;
      this.mode = 'tempo';
      this.metroOrigin = this.origin;
      this.metroEstablished = true;
      for (const track of this.tracks) if (track.length) track.barDuration = this.confirmedBar;
      return;
    }
    if (c.type === 'calibrate') {
      if (this.captureBusy) {
        this.error = 'Aufnahme/Overdub und Nachlauf zuerst beenden.';
        return;
      }
      const method = c.method === 'tap' ? 'tap' : 'loopback',
        beat = this.rate * 0.5;
      const starts =
        method === 'tap'
          ? Array.from({ length: 6 }, (_, i) => Math.round(this.rate * 0.25 + beat * 4 * (i + 1)))
          : [0.2, 0.9, 1.6].map((v) => Math.round(v * this.rate));
      const count =
        method === 'tap' ? starts.at(-1) + Math.ceil(this.rate * 1.1) : Math.ceil(this.rate * 2.5);
      this.monitor = false;
      this.clearPerformanceLoops();
      this.inputEffect.reset();
      this.calibration = {
        method,
        start: this.deviceFrame,
        samples: new Float32Array(count),
        starts,
        pulse: calibrationPulse(),
        done: false,
      };
      return;
    }
    const t = this.tracks[c.id];
    if (!t || this.calibration) return;
    if (c.type === 'volume') {
      if (Number.isFinite(c.value)) t.volume = Math.max(0, Math.min(1.5, c.value));
      return;
    }
    if (c.type === 'mute') {
      if (t.unmuteAt !== undefined) {
        t.unmuteAt = undefined;
        return;
      }
      if (t.muted && t.length && c.unmuteMode !== 'immediate') {
        const timed = this.mode === 'tempo' || this.metro;
        const unit = timed ? (this.confirmedBar ?? this.bar) : t.length;
        const origin = timed ? (this.origin ?? this.metroOrigin) : t.start;
        // Unlike first-recording boundaries, playback may wrap before its old start.
        // Match the sample-rounded metronome boundary for fractional confirmed bars.
        const cycle = Math.ceil((this.frame - origin - 0.5) / unit);
        const at = Math.round(origin + cycle * unit);
        if (at > this.frame) {
          t.unmuteAt = at;
          return;
        }
      }
      t.muted = !t.muted;
      return;
    }
    if (c.type === 'clear') {
      Object.assign(t, {
        state: 'empty',
        pending: null,
        unmuteAt: undefined,
        length: 0,
        start: 0,
        buffer: null,
        capture: null,
        written: 0,
        fixedBars: null,
        autoEnd: undefined,
        autoAction: undefined,
        plannedLength: undefined,
        barDuration: undefined,
      });
      if (!this.busy) {
        this.origin = null;
        this.reference = 0;
        this.confirmedBar = undefined;
        this.mode = 'free';
        this.clearPerformanceLoops();
      }
      return;
    }
    if (c.type !== 'press') return;
    if (this.paused) {
      this.paused = false;
      return;
    }
    this.select(t.id);
    const now = this.frame;
    if (t.state === 'empty') {
      if (!c.buffers || c.buffers.length !== 2) {
        this.error = 'Aufnahmespeicher fehlt.';
        return;
      }
      const fixed = Number.isInteger(c.fixedBars) && c.fixedBars >= 1 && c.fixedBars <= 64,
        first = !this.busy;
      const bar = this.mode === 'tempo' ? (this.confirmedBar ?? this.bar) : this.bar;
      const planned = fixed ? Math.round(c.fixedBars * bar) : undefined;
      if (planned > c.buffers[0].length) {
        this.error = 'Die feste Taktzahl überschreitet 120 Sekunden. Weniger Takte wählen.';
        return;
      }
      t.buffer = c.buffers;
      t.fixedBars = fixed ? c.fixedBars : null;
      t.plannedLength = planned;
      t.barDuration = fixed || this.mode === 'tempo' ? bar : undefined;
      if (!this.busy) {
        this.mode = this.metro || fixed ? 'tempo' : 'free';
        this.confirmedBar = undefined;
        this.origin = this.metro ? this.metroOrigin : now;
        if (fixed) t.barDuration = this.bar;
      }
      const grid = this.mode === 'tempo' ? (this.confirmedBar ?? this.bar) : this.reference;
      if (first && fixed && !this.metro) this.begin(t, now);
      else if (grid) {
        t.state = 'armed';
        this.queueCapture(t, Math.round(this.boundary(now, this.origin, grid)), 'start');
      } else this.begin(t, now);
    } else if (t.state === 'armed') {
      t.state = 'empty';
      t.pending = null;
      t.buffer = null;
      if (!this.busy) {
        this.origin = null;
        this.reference = 0;
      }
    } else if (t.state === 'recording') {
      if (t.autoEnd !== undefined) {
        t.autoAction = t.autoAction === 'dub' ? 'play' : 'dub';
        return;
      }
      if (t.pending) {
        t.pending.action = t.pending.action === 'dub' ? 'play' : 'dub';
        return;
      }
      if (now - t.start < this.rate * 0.1) return;
      let end;
      if (this.mode === 'free' && !this.reference) {
        this.reference = now - t.start;
        end = now;
      } else if (this.mode === 'tempo') {
        const bar = this.confirmedBar ?? this.bar;
        end = Math.max(t.start + Math.round(bar), Math.round(this.boundary(now, this.origin, bar)));
      } else {
        const duration = now - t.start;
        const candidates = [1 / 8, 1 / 4, 1 / 2, 1, 2, 3, 4, 5, 6, 7, 8].map((v) =>
          Math.round(v * this.reference),
        );
        end =
          t.start +
          (duration > 8 * this.reference
            ? Math.round(duration / this.reference) * this.reference
            : candidates.reduce((a, b) =>
                Math.abs(a - duration) <= Math.abs(b - duration) ? a : b,
              ));
      }
      if (end - t.start > t.buffer[0].length) {
        this.error = 'Maximale Loop-Länge: 120 Sekunden. Aufnahme wird begrenzt.';
        end = t.start + t.buffer[0].length;
      }
      if (end <= now) this.finish(t, end, this.afterRecord);
      else t.pending = { at: end, action: this.afterRecord };
    } else if (t.state === 'overdub') {
      if (t.pending?.action === 'play') t.pending = null;
      else {
        const phase = mod(now - t.start, t.length);
        if (phase >= t.length / 2) t.pending = { at: now + t.length - phase, action: 'play' };
        else this.closeCapture(t, now);
      }
    } else if (t.pending) t.pending = null;
    else
      this.queueCapture(
        t,
        this.boundary(
          Math.max(
            now,
            t.capture && Number.isFinite(t.capture.end)
              ? t.capture.end + t.capture.compensation
              : now,
          ),
          t.start,
          t.length,
        ),
        'dub',
      );
  }
  cancelCaptureStart(t) {
    if (t.state === 'armed') {
      t.state = 'empty';
      t.buffer = null;
      t.pending = null;
      t.plannedLength = undefined;
    } else if (t.state === 'playing' && t.pending?.action === 'dub') t.pending = null;
  }
  queueCapture(t, at, action) {
    // Latest explicit request owns the start queue; keep the current take until that boundary.
    for (const other of this.tracks) if (other !== t) this.cancelCaptureStart(other);
    t.pending = { at, action };
  }
  closeCapture(t, at) {
    if (t.state === 'recording') {
      if (at > t.start) this.finish(t, at, 'play');
      else Object.assign(t, { state: 'empty', buffer: null, capture: null, written: 0 });
    } else if (t.state === 'overdub') t.state = 'playing';
    else return;
    t.pending = null;
    t.autoEnd = undefined;
    t.autoAction = undefined;
    t.plannedLength = undefined;
    // Preserve only input whose original musical time precedes the handover.
    if (t.capture) t.capture.end = Math.min(t.capture.end, at);
  }
  claimCapture(t, at, continuing = false) {
    for (const other of this.tracks) {
      if (other === t) continue;
      if (!continuing) this.cancelCaptureStart(other);
      this.closeCapture(other, at);
    }
  }
  beginOverdub(t, at, continuing = false) {
    this.claimCapture(t, at, continuing);
    t.state = 'overdub';
    t.pending = null;
    if (!continuing) {
      t.capture = {
        start: at,
        end: Infinity,
        compensation: this.compensation,
        channels: this.channels,
      };
      t.correctionMs = (this.compensation / this.rate) * 1000;
      t.recordedChannels = this.channels;
    }
  }
  begin(t, at) {
    this.claimCapture(t, at);
    t.state = 'recording';
    t.pending = null;
    t.start = at;
    t.written = 0;
    t.capture = {
      start: at,
      end: Infinity,
      compensation: this.compensation,
      channels: this.channels,
    };
    t.correctionMs = (this.compensation / this.rate) * 1000;
    t.recordedChannels = this.channels;
    t.autoEnd = t.plannedLength ? at + t.plannedLength : undefined;
    t.autoAction = this.afterRecord;
    if (this.mode === 'tempo') t.barDuration = this.confirmedBar ?? this.bar;
  }
  finish(t, end, action) {
    // Recording -> automatic overdub is continuous ownership, not a new explicit request.
    // Keep another track's future queue, and continue capturing until it actually starts.
    t.length = Math.max(1, end - t.start);
    t.state = 'playing';
    t.pending = null;
    if (!this.reference) this.reference = t.length;
    t.autoEnd = undefined;
    t.plannedLength = undefined;
    if (action === 'play' && t.capture) t.capture.end = end;
    // A late, shortened free take is cropped, not replayed at phase zero.
    if (action === 'dub')
      for (let n = t.length; n < t.written; n++)
        for (let ch = 0; ch < 2; ch++) t.buffer[ch][n % t.length] += t.buffer[ch][n];
    if (action === 'dub') this.beginOverdub(t, end, true);
  }
  advanceCaptures(now) {
    // Resolve every transition before recording/mixing any track at this sample.
    // Explicit starts win over automatic recording -> overdub at the same boundary.
    let next = null;
    for (const t of this.tracks) {
      if (
        t.pending &&
        t.pending.at <= now &&
        ((t.state === 'armed' && t.pending.action === 'start') ||
          (t.state === 'playing' && t.pending.action === 'dub')) &&
        (!next || t.id === this.selected || (next.id !== this.selected && t.id > next.id))
      )
        next = t;
    }
    if (next) {
      const at = next.pending.at;
      if (next.state === 'armed') this.begin(next, at);
      else this.beginOverdub(next, at);
    }
    for (const t of this.tracks) {
      if (t.pending && t.pending.at <= now) {
        const p = t.pending;
        t.pending = null;
        if (t.state === 'recording') this.finish(t, p.at, p.action);
        else if (p.action === 'play') this.closeCapture(t, p.at);
      }
      if (t.state === 'recording' && t.autoEnd !== undefined && t.autoEnd <= now)
        this.finish(t, t.autoEnd, t.autoAction ?? this.afterRecord);
      if (t.state === 'recording' && now >= t.start + t.buffer[0].length) {
        this.finish(t, t.start + t.buffer[0].length, 'play');
        this.error = '120 Sekunden erreicht; Aufnahme abgeschlossen.';
      }
    }
  }
  render(input, output, frame, audience = [], recording = []) {
    const size = output[0].length;
    this.deviceFrame = frame;
    if (!this.paused) this.frame = frame - this.transportOffset;
    let peakIn = 0,
      peakOut = 0,
      peakFx = 0,
      peakAudience = 0;
    this.inputEffect.setTiming(this.bpm, this.mode === 'tempo' || this.metro);
    const left = input[0],
      right = input[1] ?? left;
    for (let i = 0; i < size; i++) {
      const deviceNow = frame + i;
      const now = this.paused ? this.frame : deviceNow - this.transportOffset;
      this.deviceFrame = deviceNow;
      if (!this.paused) this.frame = now;
      if (!this.paused && !this.calibration) this.advanceCaptures(now);
      const history = deviceNow % this.captureOwnerHistory.length;
      let owner = 255;
      for (const t of this.tracks) if (t.capture?.end === Infinity) owner = t.id;
      this.captureOwnerHistory[history] = owner;
      this.timeHistory[history] = now;
      this.captureHistory[history] = this.paused || this.calibration ? 0 : 1;
      const rawL = left?.[i] ?? 0,
        rawR = right?.[i] ?? 0;
      let l = rawL,
        r = rawR;
      if (this.channels === 'left') r = l;
      else if (this.channels === 'right') l = r;
      else if (this.channels === 'mono') l = r = (l + r) * 0.5;
      peakIn = Math.max(peakIn, Math.abs(l), Math.abs(r));
      let loopL = 0,
        loopR = 0;
      let outL = 0,
        outR = 0,
        sendL = 0,
        sendR = 0;
      if (this.calibration) {
        const c = this.calibration,
          pos = deviceNow - c.start;
        if (pos < c.samples.length) {
          c.samples[pos] = (l + r) * 0.5;
          outL = outR = 0;
          if (c.method === 'tap') {
            const elapsed = pos - this.rate * 0.25,
              beat = this.rate * 0.5,
              n = Math.floor(elapsed / beat),
              age = (elapsed - n * beat) / this.rate;
            if (n >= 0 && n <= c.starts.length * 4 && age < 0.035)
              outL = outR =
                Math.sin(2 * Math.PI * (n % 4 === 0 ? 1300 : 850) * age) *
                Math.exp(-age * 150) *
                0.22;
          } else
            for (const start of c.starts)
              if (pos >= start && pos < start + c.pulse.length) outL = outR = c.pulse[pos - start];
        } else c.done = true;
      } else {
        const fx = this.inputEffect;
        fx.process(l, r);
        if (this.performanceMic) {
          sendL = fx.left * this.performanceMicVolume;
          sendR = fx.right * this.performanceMicVolume;
        }
        peakFx = Math.max(peakFx, Math.abs(fx.left), Math.abs(fx.right));
        if (this.monitor) {
          outL += fx.left * this.monitorVolume;
          outR += fx.right * this.monitorVolume;
        }
        for (const t of this.tracks) {
          if (!this.paused && t.unmuteAt !== undefined && t.unmuteAt <= now) {
            t.unmuteAt = undefined;
            t.muted = false;
          }
          const capture = t.capture;
          const sourceFrame = deviceNow - (capture?.compensation ?? this.compensation);
          const sourceIndex = mod(sourceFrame, this.captureOwnerHistory.length);
          const logical = this.timeHistory[sourceIndex];
          const inputTrack = this.captureOwnerHistory[sourceIndex];
          const receiving =
            capture &&
            sourceFrame >= 0 &&
            this.captureHistory[sourceIndex] &&
            inputTrack === t.id &&
            logical >= capture.start &&
            logical < capture.end &&
            (capture.drainUntil === undefined || deviceNow < capture.drainUntil);
          if (!this.paused && t.length && !t.muted) {
            const pos = loopPosition(now, t.start, t.length);
            const fade = Math.max(1, Math.min(Math.round(this.rate * 0.002), t.length / 4));
            const gain = Math.min(1, pos / fade, (t.length - 1 - pos) / fade) * t.volume;
            outL += t.buffer[0][pos] * gain;
            outR += t.buffer[1][pos] * gain;
            loopL += t.buffer[0][pos] * gain;
            loopR += t.buffer[1][pos] * gain;
          }
          if (receiving) {
            const offset = logical - t.start;
            const index = t.length ? mod(offset, t.length) : offset;
            if (index >= 0 && index < t.buffer[0].length) {
              t.buffer[0][index] += fx.left;
              t.buffer[1][index] += fx.right;
              if (!t.length) t.written = Math.max(t.written, index + 1);
            }
          }
          if (
            capture &&
            (capture.drainUntil !== undefined
              ? deviceNow >= capture.drainUntil
              : logical >= capture.end)
          )
            t.capture = null;
        }
        if (this.metro && !this.paused) {
          const bar = this.confirmedBar ?? this.bar,
            beat = bar / this.beats;
          const n = Math.floor((now - this.metroOrigin) / beat);
          const at = Math.round(this.metroOrigin + n * beat);
          if (n >= 0 && n !== this.clickBeat && now >= at) {
            this.clickBeat = n;
            this.clickAt = at;
          }
          const age = (now - this.clickAt) / this.rate;
          if (age >= 0 && age < 0.035) {
            const sound =
              Math.sin(2 * Math.PI * (mod(n, this.beats) === 0 ? 1300 : 850) * age) *
              Math.exp(-age * 150) *
              this.metroVolume;
            outL += sound;
            outR += sound;
          }
        }
      }
      outL *= this.master;
      outR *= this.master;
      peakOut = Math.max(peakOut, Math.abs(outL), Math.abs(outR));
      output[0][i] = Math.max(-1, Math.min(1, outL));
      output[1][i] = Math.max(-1, Math.min(1, outR));
      // Device-clock history keeps the internal transport/monitor/capture path untouched.
      // Pause, Stop, mutes and gain changes reach the audience with the same loop delay.
      const loopHistory = this.performanceLoops,
        historySize = loopHistory[0].length;
      const write = deviceNow % historySize,
        read = mod(deviceNow - this.compensation, historySize);
      loopHistory[0][write] = loopL;
      loopHistory[1][write] = loopR;
      sendL += this.compensation ? loopHistory[0][read] : loopL;
      sendR += this.compensation ? loopHistory[1][read] : loopR;
      // One virtual audience mix; hardware and encoder only gate the same clipped samples.
      sendL = Math.max(-1, Math.min(1, sendL * this.performanceMaster));
      sendR = Math.max(-1, Math.min(1, sendR * this.performanceMaster));
      if (this.performance) peakAudience = Math.max(peakAudience, Math.abs(sendL), Math.abs(sendR));
      if (audience[0]) audience[0][i] = this.performance ? sendL : 0;
      if (audience[1]) audience[1][i] = this.performance ? sendR : 0;
      if (recording[0]) recording[0][i] = this.recording ? sendL : 0;
      if (recording[1]) recording[1][i] = this.recording ? sendR : 0;
    }
    this.deviceFrame = frame + size;
    if (this.paused) this.transportOffset = this.deviceFrame - this.frame;
    else this.frame = this.deviceFrame - this.transportOffset;
    this.inputPeak = Math.max(peakIn, this.inputPeak * 0.9);
    this.outputPeak = Math.max(peakOut, this.outputPeak * 0.9);
    this.fxPeak = Math.max(peakFx, this.fxPeak * 0.9);
    this.performancePeak = Math.max(peakAudience, this.performancePeak * 0.9);
  }
  clearPerformanceLoops() {
    for (const channel of this.performanceLoops) channel.fill(0);
  }
  exportProject() {
    if (
      !this.paused ||
      this.captureBusy ||
      this.calibration ||
      this.recording ||
      this.tracks.some((t) => t.unmuteAt !== undefined)
    )
      throw Error('Projektdateien benötigen Pause ohne Aufnahme, Vormerkung oder Nachlauf.');
    return {
      rate: this.rate,
      origin: this.origin === null ? null : this.origin - this.frame,
      reference: this.reference,
      mode: this.mode,
      bpm: this.bpm,
      beats: this.beats,
      denominator: this.denominator,
      barDuration: this.confirmedBar ?? this.bar,
      selected: this.selected,
      tracks: this.tracks.map((t) => ({
        start: t.start - this.frame,
        length: t.length,
        volume: t.volume,
        muted: t.muted,
        fixedBars: t.fixedBars ?? null,
        barDuration: t.barDuration ?? null,
        buffer: t.length
          ? [t.buffer[0].slice(0, t.length), t.buffer[1].slice(0, t.length)]
          : [new Float32Array(), new Float32Array()],
      })),
    };
  }
  importProject(project) {
    if ((this.busy && !this.paused) || this.captureBusy || this.calibration || this.recording)
      throw Error('Vor dem Laden pausieren und Aufnahme/Nachlauf beenden.');
    const p = validateAudioProject(project),
      e = p.engine;
    if (e.rate !== this.rate) throw Error('Projekt-Samplerate wurde nicht angepasst.');
    // Build the complete replacement before touching the existing session.
    const tracks = e.tracks.map((t, id) => ({
      id,
      start: t.start,
      length: t.length,
      volume: t.volume,
      muted: t.muted,
      fixedBars: t.fixedBars,
      barDuration: t.barDuration ?? undefined,
      state: t.length ? 'playing' : 'empty',
      pending: null,
      capture: null,
      written: t.length,
      buffer: t.length ? t.buffer : null,
    }));
    this.tracks = tracks;
    this.origin = e.origin;
    this.reference = e.reference;
    this.mode = e.mode;
    this.bpm = e.bpm;
    this.beats = e.beats;
    this.denominator = e.denominator;
    this.selected = e.selected;
    this.confirmedBar = e.mode === 'tempo' ? e.barDuration : undefined;
    this.frame = 0;
    this.transportOffset = this.deviceFrame;
    this.paused = true;
    this.metro = false;
    this.metroOrigin = e.origin ?? 0;
    this.metroEstablished = e.mode === 'tempo';
    this.monitor = false;
    this.performance = false;
    this.inputEffect.reset();
    this.clearPerformanceLoops();
    this.captureOwnerHistory.fill(255);
    this.captureHistory.fill(0);
    this.timeHistory.fill(-Infinity);
    this.clickAt = -1e9;
    this.clickBeat = -1;
    this.error = '';
  }
  snapshot() {
    return {
      frame: this.frame,
      paused: this.paused,
      rate: this.rate,
      selected: this.selected,
      origin: this.origin,
      reference: this.reference,
      mode: this.mode,
      metro: this.metro,
      bpm: this.bpm,
      beats: this.beats,
      denominator: this.denominator,
      barDuration: this.confirmedBar ?? this.bar,
      busy: this.busy,
      error: this.error,
      inputPeak: this.inputPeak,
      outputPeak: this.outputPeak,
      fxPeak: this.fxPeak,
      performancePeak: this.performancePeak,
      calibrating: !!this.calibration,
      captureBusy: this.captureBusy,
      calibrationInfo: this.calibration
        ? {
            method: this.calibration.method,
            elapsed: (this.deviceFrame - this.calibration.start) / this.rate,
            total: this.calibration.samples.length / this.rate,
            bar: Math.max(
              0,
              Math.min(
                this.calibration.starts.length,
                Math.floor(((this.deviceFrame - this.calibration.start) / this.rate - 0.25) / 2),
              ),
            ),
          }
        : null,
      tracks: this.tracks.map(({ buffer, capture, ...t }) => ({
        ...t,
        draining: !!capture && Number.isFinite(capture.end),
      })),
    };
  }
}
