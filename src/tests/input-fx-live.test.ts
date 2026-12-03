import { it, expect } from 'vitest';
import { InputFX, INPUT_FX_PRESETS } from '../../public/audio/input-fx.js';
import { PCMEngine } from '../../public/audio/pcm-engine.js';

it('remaining live presets stay finite/bounded and immediate; Chorus is stereo, Pitch Snap detects and corrects a detuned voice without a 200ms buffer', () => {
  const rate = 48000;
  expect(INPUT_FX_PRESETS).toHaveLength(11);
  for (const preset of INPUT_FX_PRESETS.filter((p) =>
    ['kick', 'snare', 'hihat', 'crunch', 'robot', 'chorus', 'tune'].includes(p.id),
  )) {
    const fx = new InputFX(rate);
    fx.set({ preset: preset.id, amount: 1, tone: 0.5 });
    let difference = 0,
      stereo = 0,
      first = -1;
    for (let i = 0; i < rate / 2; i++) {
      const x =
        i < rate / 3
          ? 0.12 *
            (Math.sin((2 * Math.PI * 226 * i) / rate) +
              0.2 * Math.sin((2 * Math.PI * 5000 * i) / rate))
          : 0;
      fx.process(x, x);
      if (first < 0 && Math.abs(fx.left) > 1e-5) first = i;
      difference += (fx.left - x) ** 2;
      stereo += (fx.left - fx.right) ** 2;
      if (!Number.isFinite(fx.left) || !Number.isFinite(fx.right) || Math.abs(fx.left) > 4)
        throw Error(`Unsafe ${preset.id} output at ${i}`);
    }
    expect(first, preset.id).toBeGreaterThanOrEqual(0);
    expect(first, preset.id).toBeLessThan(128);
    expect(difference, preset.id).toBeGreaterThan(0.01);
    if (preset.id === 'chorus') expect(stereo).toBeGreaterThan(0.1);
  }
  const fx = new InputFX(rate);
  fx.set({ preset: 'tune', amount: 1, tone: 1 });
  const result = new Float32Array(rate);
  const start = performance.now();
  for (let i = 0; i < rate; i++) {
    fx.process(
      0.1 * Math.sin((2 * Math.PI * 226 * i) / rate),
      0.1 * Math.sin((2 * Math.PI * 226 * i) / rate),
    );
    result[i] = fx.left;
  }
  const elapsed = performance.now() - start;
  expect((fx as any).pitch.frequency).toBeCloseTo(226, 0);
  expect((fx as any).pitchRatio).toBeCloseTo(220 / 226, 3);
  let best = 0,
    frequency = 0;
  for (let hz = 216; hz <= 230; hz += 0.5) {
    let re = 0,
      im = 0;
    for (let i = rate / 2; i < rate; i++) {
      const phase = (2 * Math.PI * hz * i) / rate;
      re += result[i] * Math.cos(phase);
      im += result[i] * Math.sin(phase);
    }
    if (re * re + im * im > best) {
      best = re * re + im * im;
      frequency = hz;
    }
  }
  expect(Math.abs(frequency - 220)).toBeLessThan(2);
  expect(((fx as any).tuneWindow / rate) * 1000).toBe(20);
  expect(elapsed).toBeLessThan(500); // headroom smoke check, not a hardware/real-time guarantee
  console.log(
    JSON.stringify({
      pitchDetected: (fx as any).pitch.frequency,
      correctedPeak: frequency,
      processingMsPerAudioSecond: Math.round(elapsed),
      wetDelayMs: [4, 24],
      analysisMs: [32, 40],
    }),
  );
});

it('new Chorus/Pitch Snap use the same wet signal for capture, local monitor and audience without changing saved loops', () => {
  for (const preset of ['chorus', 'tune']) {
    const e = new PCMEngine(48000);
    e.command({
      type: 'config',
      monitor: true,
      monitorVolume: 1,
      master: 1,
      performance: true,
      performanceMicVolume: 1,
      performanceMaster: 1,
      afterRecord: 'play',
    });
    e.command({ type: 'inputFx', fx: { preset, amount: 1 } });
    e.command({
      type: 'press',
      id: 0,
      buffers: [new Float32Array(48000), new Float32Array(48000)],
    });
    for (let frame = 0; frame < 4096; frame += 128) {
      const input = Float32Array.from(
        { length: 128 },
        (_, i) => 0.1 * Math.sin((2 * Math.PI * 226 * (frame + i)) / 48000),
      );
      const local = [new Float32Array(128), new Float32Array(128)];
      const audience = [new Float32Array(128), new Float32Array(128)];
      e.render([input], local, frame, audience);
      expect(local[0]).toEqual(e.tracks[0].buffer[0].slice(frame, frame + 128));
      expect(audience[0]).toEqual(local[0]);
    }
    e.command({ type: 'stop' });
    const saved = e.tracks[0].buffer[0].slice();
    e.command({ type: 'inputFx', fx: { preset: 'clean' } });
    e.render([], [new Float32Array(256), new Float32Array(256)], 4096);
    expect(e.tracks[0].buffer[0]).toEqual(saved);
  }
});
