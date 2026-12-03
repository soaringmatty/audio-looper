import { it, expect } from 'vitest';
import { PCMEngine } from '../../public/audio/pcm-engine.js';
function fixture(rate = 8000) {
  const e = new PCMEngine(rate) as any,
    wave = new Float32Array(rate / 2);
  for (let i = 128; i < 192; i++) wave[i] = 0.2;
  for (let i = 1600; i < 1664 && i < wave.length; i++) wave[i] = -0.15;
  Object.assign(e.tracks[0], {
    state: 'playing',
    buffer: [wave, wave.slice()],
    start: 0,
    length: wave.length,
    volume: 1,
    written: wave.length,
  });
  e.origin = 0;
  e.reference = wave.length;
  e.command({
    type: 'config',
    performance: true,
    recording: true,
    master: 1,
    performanceMaster: 1,
    performanceMic: true,
    performanceMicVolume: 1,
  });
  return { e, wave };
}
it('250ms late microphone aligns with delayed audience loops, while internal playback/PCM and zero-correction output remain unchanged', () => {
  const { e, wave } = fixture(),
    { e: uncompensated } = fixture();
  const delay = 2000,
    size = 8192,
    live = new Float32Array(size);
  for (let i = delay; i < size; i++) live[i] = wave[(i - delay) % wave.length];
  e.command({ type: 'config', compensationMs: 250 });
  const local = [new Float32Array(size), new Float32Array(size)],
    audience = [new Float32Array(size), new Float32Array(size)],
    record = [new Float32Array(size), new Float32Array(size)];
  const rawLocal = [new Float32Array(size), new Float32Array(size)],
    rawAudience = [new Float32Array(size), new Float32Array(size)];
  e.render([live], local, 0, audience, record);
  uncompensated.render([live], rawLocal, 0, rawAudience);
  expect(local).toEqual(rawLocal);
  expect(record).toEqual(audience);
  expect(e.tracks[0].buffer[0]).toEqual(wave);
  expect(local[0][128]).toBeCloseTo(0.2);
  expect(audience[0][128]).toBe(0);
  expect(rawAudience[0][128]).toBeCloseTo(0.2);
  expect(audience[0][2128]).toBeCloseTo(0.4);
  for (let i = 0; i < size; i++)
    expect(audience[0][i]).toBeCloseTo((i < delay ? 0 : local[0][i - delay]) + live[i], 6);
  expect(e.performanceLoops[0].length).toBe(8001);
  const { e: zero } = fixture();
  const out = [new Float32Array(256), new Float32Array(256)],
    send = [new Float32Array(256), new Float32Array(256)];
  zero.command({ type: 'config', performanceMic: false });
  zero.render([], out, 0, send);
  expect(out).toEqual(send);
});
it('device-clock delay survives pause/Stop with bounded tails, excludes click/calibration, keeps recorder parity without hardware and clears reset/import history', () => {
  const { e } = fixture();
  e.command({ type: 'config', performanceMic: false, compensationMs: 100 });
  const render = (n: number, input = 0) => {
    const a = [new Float32Array(n), new Float32Array(n)],
      p = [new Float32Array(n), new Float32Array(n)],
      r = [new Float32Array(n), new Float32Array(n)];
    e.render([new Float32Array(n).fill(input)], a, e.deviceFrame, p, r);
    if (e.performance) expect(r).toEqual(p);
    return { a, p, r };
  };
  const before = render(256);
  expect(before.a[0].some((x: number) => x !== 0)).toBe(true);
  expect(before.p[0].every((x: number) => x === 0)).toBe(true);
  e.command({ type: 'pause' });
  const paused = render(900);
  expect(paused.a[0].every((x: number) => x === 0)).toBe(true);
  expect(paused.p[0][672]).toBeCloseTo(0.2);
  expect(paused.p[0].slice(800).every((x: number) => x === 0)).toBe(true);
  e.command({ type: 'resume' });
  render(1400);
  e.command({ type: 'stop' });
  const stopped = render(900);
  expect(stopped.a[0].every((x: number) => x === 0)).toBe(true);
  expect(stopped.p[0].some((x: number) => x !== 0)).toBe(true);
  expect(stopped.p[0].slice(800).every((x: number) => x === 0)).toBe(true);
  e.command({ type: 'config', performanceMic: true });
  expect(render(32, 0.125).p[0][0]).toBeCloseTo(0.125);
  e.command({ type: 'config', performance: false });
  const recorderOnly = render(32, 0.125);
  expect(recorderOnly.p[0].every((x: number) => x === 0)).toBe(true);
  expect(recorderOnly.r[0][0]).toBeCloseTo(0.125);
  e.command({ type: 'config', performance: true });
  e.command({ type: 'config', compensationMs: 1000 });
  render(16000);
  e.command({ type: 'resume' });
  e.command({ type: 'tempo', bpm: 120, beats: 4, denominator: 4, bars: 1 });
  e.command({ type: 'metro' });
  e.tracks[0].muted = true;
  e.command({ type: 'config', performanceMic: false });
  render(16000);
  const click = render(8000);
  expect(click.a[0].some((x: number) => x !== 0)).toBe(true);
  expect(click.p[0].every((x: number) => x === 0)).toBe(true);
  e.command({ type: 'calibrate', method: 'loopback' });
  const calibration = render(900);
  expect(calibration.p[0].every((x: number) => x === 0)).toBe(true);
  e.command({ type: 'cancelCalibration' });
  e.command({ type: 'config', recording: false });
  e.command({ type: 'stop' });
  const project = {
    version: 1,
    engine: e.exportProject(),
    ui: {
      master: 1,
      metroVolume: 0.4,
      monitorVolume: 0.7,
      afterRecord: 'play',
      unmuteMode: 'cycle',
      commonRing: false,
      recordBars: Array(5).fill(null),
      inputFx: { preset: 'clean' },
    },
  };
  e.performanceLoops[0].fill(0.9);
  e.importProject(project);
  expect(e.performanceLoops[0].every((x: number) => x === 0)).toBe(true);
  e.performanceLoops[0].fill(0.9);
  e.command({ type: 'clear', id: 0 });
  expect(e.performanceLoops[0].every((x: number) => x === 0)).toBe(true);
});
