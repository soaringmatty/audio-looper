import { it, expect } from 'vitest';
import { PCMEngine, loopPosition } from '../../public/audio/pcm-engine.js';
import {
  encodeAudioProject,
  decodeAudioProject,
  validateAudioProject,
  AudioProject,
} from '../../public/audio/audio-project.js';
function project(): AudioProject {
  const e = new PCMEngine(8000) as any;
  e.command({ type: 'config', afterRecord: 'play' });
  e.command({ type: 'press', id: 0, buffers: [new Float32Array(16000), new Float32Array(16000)] });
  e.render(
    [Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i / 12) * 0.1)],
    [new Float32Array(2048), new Float32Array(2048)],
    0,
  );
  e.command({ type: 'stop' });
  e.render([], [new Float32Array(128), new Float32Array(128)], 2048);
  e.frame = 900;
  e.deviceFrame = 1000;
  e.tracks[0].start = -123;
  e.tracks[0].volume = 0.37;
  e.tracks[1].muted = true;
  e.tracks[0].buffer[0][120] = 0.1234567;
  return {
    version: 1,
    engine: e.exportProject(),
    ui: {
      master: 0.8,
      monitorVolume: 0.7,
      metroVolume: 0.4,
      afterRecord: 'play',
      unmuteMode: 'cycle',
      commonRing: true,
      recordBars: [2, null, null, null, null],
      inputFx: { preset: 'tune', amount: 1, tuneKey: 2, tuneScale: 'minor', tuneRetuneMs: 0 },
    },
  };
}
it('lossless audio archive roundtrips PCM/mix/relative phases and validates before atomic paused restore; malformed/running/capture imports preserve old session', async () => {
  const p = project(),
    blob = encodeAudioProject(p),
    restored = decodeAudioProject(await blob.arrayBuffer());
  expect(restored).toEqual(p);
  const e = new PCMEngine(8000) as any;
  e.importProject(restored);
  expect(e.paused).toBe(true);
  expect(e.monitor).toBe(false);
  expect(e.performance).toBe(false);
  expect(e.metro).toBe(false);
  expect(e.tracks[0].buffer[0]).toEqual(p.engine.tracks[0].buffer[0]);
  expect(loopPosition(0, e.tracks[0].start, e.tracks[0].length)).toBe(
    loopPosition(900, -123, e.tracks[0].length),
  );
  expect(e.tracks[0].volume).toBe(0.37);
  expect(e.tracks[1].muted).toBe(true);
  const before = e.tracks;
  const bad = structuredClone(p);
  bad.engine.tracks[0].buffer[0][0] = NaN;
  expect(() => e.importProject(bad)).toThrow();
  expect(e.tracks).toBe(before);
  expect(() => decodeAudioProject(new ArrayBuffer(30))).toThrow();
  const bytes = await blob.arrayBuffer();
  expect(() => decodeAudioProject(bytes.slice(0, -1))).toThrow();
  const foreign = structuredClone(p);
  foreign.engine.rate = 48000;
  expect(() => e.importProject(foreign)).toThrow();
  expect(e.tracks).toBe(before);
  e.command({ type: 'resume' });
  expect(() => e.exportProject()).toThrow();
  expect(() => e.importProject(p)).toThrow();
  expect(e.tracks).toBe(before);
  e.command({ type: 'pause' });
  e.tracks[0].capture = { start: 0, end: 100, compensation: 0 };
  expect(() => e.exportProject()).toThrow();
  expect(() => e.importProject(p)).toThrow();
  e.tracks[0].capture = null;
  const injected = structuredClone(p) as any;
  injected.engine.tracks[0].autoEnd = 1;
  injected.engine.tracks[0].pending = { action: 'dub', at: 0 };
  e.importProject(injected);
  expect(e.tracks[0].autoEnd).toBeUndefined();
  expect(e.tracks[0].pending).toBeNull();
  const invalid = structuredClone(p);
  invalid.ui.master = 2;
  expect(() => validateAudioProject(invalid)).toThrow();
});
