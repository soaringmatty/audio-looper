import { it, expect } from 'vitest';
import { InputFX, normalizeInputFx, nearestTuneNote } from '../../public/audio/input-fx.js';
import { PCMEngine } from '../../public/audio/pcm-engine.js';

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
function feed(fx: InputFX, frequency: number, seconds = 0.25, rate = 48000) {
  const output = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < output.length; i++) {
    const x = 0.12 * Math.sin((2 * Math.PI * frequency * i) / rate);
    fx.process(x, x);
    output[i] = fx.left;
  }
  return output;
}
function peak(samples: Float32Array, near: number, rate = 48000) {
  let power = 0,
    result = 0;
  for (let f = near - 5; f <= near + 5; f += 0.25) {
    let re = 0,
      im = 0;
    for (let i = Math.floor(samples.length / 2); i < samples.length; i++) {
      const phase = (2 * Math.PI * f * i) / rate;
      re += samples[i] * Math.cos(phase);
      im += samples[i] * Math.sin(phase);
    }
    if (re * re + im * im > power) {
      power = re * re + im * im;
      result = f;
    }
  }
  return result;
}

it('HardTune defaults fully wet, quantizes selected scales across glides and transposes actual output with zero-retune target steps', () => {
  expect(normalizeInputFx({ preset: 'tune' })).toMatchObject({
    amount: 1,
    tuneKey: 0,
    tuneScale: 'major',
    tuneRetuneMs: 0,
  });
  expect(normalizeInputFx({ preset: 'echo' }).amount).toBe(0.65);
  expect(normalizeInputFx({ tuneKey: 80, tuneScale: 'bad', tuneRetuneMs: Infinity })).toMatchObject(
    { tuneKey: 11, tuneScale: 'major', tuneRetuneMs: 0 },
  );
  for (const key of [0, 3, 11])
    for (const scale of ['major', 'minor', 'chromatic'] as const) {
      const allowed = scale === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
      for (let n = 48; n <= 78; n += 0.13) {
        const target = nearestTuneNote(n, key, scale);
        if (scale !== 'chromatic') expect(allowed).toContain((((target - key) % 12) + 12) % 12);
        expect(Math.abs(target - n)).toBeLessThanOrEqual(scale === 'chromatic' ? 0.501 : 1.001);
      }
    }
  const fx = new InputFX(48000) as any;
  fx.set({ preset: 'tune' });
  // Near C# but away from the exact C/D tie: C major must pull it to C, not C#.
  const out = feed(fx, hz(60.8), 0.6);
  expect(fx.pitch.frequency).toBeCloseTo(hz(60.8), 0);
  expect(fx.pitch.targetNote).toBe(60);
  expect(fx.mix).toBe(1);
  expect(fx.pitchRatio).toBeCloseTo(hz(60) / fx.pitch.frequency, 8);
  expect(Math.abs(peak(out, hz(60)) - hz(60))).toBeLessThan(2);
  const targets = new Set<number>();
  let phase = 0;
  for (let i = 0; i < 48000; i++) {
    phase += (2 * Math.PI * hz(60.1 + (3.7 * i) / 48000)) / 48000;
    fx.process(0.1 * Math.sin(phase), 0.1 * Math.sin(phase));
    if (i > 6000 && i % 192 === 0) {
      targets.add(fx.pitch.targetNote);
      expect(fx.pitchRatio).toBe(fx.pitch.ratio);
    }
  }
  expect([...targets].sort()).toEqual([60, 62, 64]);
  fx.set({ preset: 'tune', tuneKey: 0, tuneScale: 'minor', tuneRetuneMs: 25 });
  feed(fx, hz(63), 0.3);
  expect(fx.pitch.targetNote).toBe(63);
  expect(fx.retune).toBeLessThan(1);
  fx.set({ preset: 'tune', tuneScale: 'chromatic' });
  feed(fx, hz(61), 0.3);
  expect(fx.pitch.targetNote).toBe(61);
  expect(fx.pitch.samples.length).toBe(512);
});

it('tracks harmonic/noisy voiced signals down to70Hz, releases unvoiced/silence safely and shares wet capture/monitor/audience within bounded processing', () => {
  const measurements = [];
  for (const rate of [44100, 48000])
    for (const frequency of [75, 110, 180, 260, 440, 800]) {
      const fx = new InputFX(rate) as any;
      fx.set({ preset: 'tune' });
      let seed = 123,
        detected = 0,
        total = 0;
      const start = performance.now();
      for (let i = 0; i < rate / 3; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const p = (2 * Math.PI * frequency * i) / rate;
        // Strong harmonics, amplitude modulation, vibrato-free fundamental and low broadband noise.
        const x =
          (0.05 * Math.sin(p) + 0.09 * Math.sin(2 * p) + 0.035 * Math.sin(3 * p)) *
            (0.8 + 0.2 * Math.sin((2 * Math.PI * 5 * i) / rate)) +
          (seed / 2 ** 32 - 0.5) * 0.008;
        fx.process(x, x);
        if (i > rate / 10) {
          total++;
          if (Math.abs(fx.pitch.frequency / frequency - 1) < 0.02) detected++;
        }
        if (!Number.isFinite(fx.left) || Math.abs(fx.left) > 1) throw Error('Unsafe voiced output');
      }
      expect(detected / total, `${rate}/${frequency}`).toBeGreaterThan(0.9);
      const elapsed = performance.now() - start;
      expect(elapsed).toBeLessThan(200); // smoke headroom, not actual hardware latency/underrun guarantee
      measurements.push({ rate, frequency, ms: Math.round(elapsed), detected: detected / total });
      for (let i = 0; i < rate / 5; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const x = (seed / 2 ** 32 - 0.5) * 0.15;
        fx.process(x, x);
      }
      expect(fx.pitch.frequency).toBe(0);
      for (let i = 0; i < rate / 5; i++) fx.process(0, 0);
      expect(Math.abs(fx.left)).toBeLessThan(1e-10);
      expect(fx.pitch.frequency).toBe(0);
      feed(fx, frequency, 0.2, rate);
      expect(Math.abs(fx.pitch.frequency / frequency - 1)).toBeLessThan(0.02);
    }
  const e = new PCMEngine(48000);
  e.command({
    type: 'config',
    master: 1,
    monitor: true,
    monitorVolume: 1,
    performance: true,
    performanceMaster: 1,
    performanceMicVolume: 1,
    afterRecord: 'play',
  });
  e.command({
    type: 'inputFx',
    fx: { preset: 'tune', tuneKey: 2, tuneScale: 'minor', tuneRetuneMs: 0 },
  });
  e.command({ type: 'press', id: 0, buffers: [new Float32Array(24000), new Float32Array(24000)] });
  for (let frame = 0; frame < 8192; frame += 128) {
    const input = Float32Array.from(
      { length: 128 },
      (_, i) => 0.1 * Math.sin((2 * Math.PI * 280 * (frame + i)) / 48000),
    );
    const local = [new Float32Array(128), new Float32Array(128)],
      audience = [new Float32Array(128), new Float32Array(128)];
    e.render([input], local, frame, audience);
    expect(local[0]).toEqual(e.tracks[0].buffer[0].slice(frame, frame + 128));
    expect(audience[0]).toEqual(local[0]);
  }
  e.command({ type: 'stop' });
  const saved = e.tracks[0].buffer[0].slice();
  e.command({ type: 'inputFx', fx: { preset: 'tune', tuneScale: 'major', tuneKey: 7 } });
  e.render([], [new Float32Array(256), new Float32Array(256)], 8192);
  expect(e.tracks[0].buffer[0]).toEqual(saved);
  console.log(JSON.stringify({ hardTuneMeasurements: measurements }));
});
