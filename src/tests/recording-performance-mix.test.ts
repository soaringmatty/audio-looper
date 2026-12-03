import { it, expect } from 'vitest';
import { PCMEngine } from '../../public/audio/pcm-engine.js';
it('encoder takes exactly the clipped virtual performance mix across FX, gains, mutes, pause/Stop and disconnected audience without altering PCM', () => {
  const e = new PCMEngine(48000) as any;
  const wave = Float32Array.from({ length: 4096 }, (_, i) => 0.2 * Math.sin(i / 18));
  Object.assign(e.tracks[0], {
    state: 'playing',
    buffer: [wave, wave.slice()],
    length: 4096,
    start: 0,
    written: 4096,
    volume: 1.5,
  });
  e.origin = 0;
  e.reference = 4096;
  e.command({
    type: 'config',
    recording: true,
    performance: true,
    performanceMic: true,
    performanceMicVolume: 0.37,
    performanceMaster: 0.62,
    master: 0.13,
    monitor: true,
    monitorVolume: 0.91,
  });
  const stored = wave.slice();
  function render() {
    const local = [new Float32Array(128), new Float32Array(128)],
      audience = [new Float32Array(128), new Float32Array(128)],
      record = [new Float32Array(128), new Float32Array(128)];
    e.render(
      [Float32Array.from({ length: 128 }, (_, i) => 0.14 * Math.sin((e.deviceFrame + i) / 24))],
      local,
      e.deviceFrame,
      audience,
      record,
    );
    if (e.performance && e.recording) {
      expect(record).toEqual(audience);
    }
    return { local, audience, record };
  }
  for (const preset of ['clean', 'chorus', 'tune', 'echo']) {
    e.command({ type: 'inputFx', fx: { preset, amount: 1 } });
    for (let i = 0; i < 24; i++) render();
  }
  e.command({ type: 'config', performanceMic: false });
  render();
  e.command({ type: 'allMute' });
  expect(render().record[0].every((v: number) => v === 0)).toBe(true);
  e.command({
    type: 'config',
    performanceMic: true,
    performanceMicVolume: 0.8,
    performanceMaster: 0.41,
  });
  render();
  e.command({ type: 'pause' });
  render();
  e.command({ type: 'stop' });
  render();
  e.command({ type: 'inputFx', fx: { preset: 'clean' } });
  for (let i = 0; i < 32; i++) render();
  e.command({ type: 'config', performance: false });
  const off = render();
  expect(off.audience[0].every((v: number) => v === 0)).toBe(true);
  expect(off.record[0].some((v: number) => v !== 0)).toBe(true);
  for (let i = 0; i < 128; i++)
    expect(off.record[0][i]).toBeCloseTo(
      0.14 * Math.sin((e.deviceFrame - 128 + i) / 24) * 0.8 * 0.41,
      6,
    );
  e.command({ type: 'config', performanceMaster: 0 });
  expect(render().record[0].every((v: number) => v === 0)).toBe(true);
  expect(e.tracks[0].buffer[0]).toEqual(stored);
  e.command({ type: 'config', performance: true, performanceMaster: 1, performanceMicVolume: 1 });
  e.command({ type: 'resume' });
  e.tracks[0].muted = false;
  e.tracks[0].buffer[0].fill(5);
  e.tracks[0].buffer[1].fill(5);
  const clipped = render();
  expect(Math.max(...clipped.record[0])).toBe(1);
  e.command({ type: 'config', recording: false });
  expect(render().record[0].every((v: number) => v === 0)).toBe(true);
});
