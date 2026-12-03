import { expect, it, vi } from 'vitest';
import { PCMEngine } from '../../public/audio/pcm-engine.js';
import { AudioSession } from '../app/features/audio/audio-session';

function press(e: PCMEngine, id: number, fixedBars: number | null = null) {
  e.command({
    type: 'press',
    id,
    fixedBars,
    ...(e.tracks[id].state === 'empty'
      ? { buffers: [new Float32Array(4000), new Float32Array(4000)] }
      : {}),
  });
}
function runTo(e: PCMEngine, end: number, value = 0) {
  while (e.frame < end) {
    const size = Math.min(37, end - e.frame);
    e.render(
      [new Float32Array(size).fill(value)],
      [new Float32Array(size), new Float32Array(size)],
      e.frame,
    );
    expect(e.tracks.filter((t) => t.capture?.end === Infinity)).toHaveLength(
      e.tracks.some((t) => t.state === 'recording' || t.state === 'overdub') ? 1 : 0,
    );
  }
}

it('same-route session selection keeps the first take intact until a valid new recording claims it, including corrected tail', async () => {
  vi.stubGlobal('navigator', {
    mediaDevices: {
      addEventListener() {},
      removeEventListener() {},
      enumerateDevices: async () => [],
    },
  });
  vi.stubGlobal('localStorage', { getItem: () => null });
  const e = new PCMEngine(1000);
  e.command({ type: 'config', compensationMs: 10, afterRecord: 'play' });
  press(e, 0);
  runTo(e, 200, 0.1);
  const s = new AudioSession();
  s.state = e.snapshot();
  s.node = {
    disconnect() {},
    port: {
      postMessage(c: unknown) {
        e.command(c);
        s.state = e.snapshot();
      },
    },
  } as unknown as AudioWorkletNode;
  try {
    expect(s.routeLocked).toBe(true); // device changes remain blocked
    expect(await s.selectTrack(1)).toBe(true); // same signal path, no device operation
    expect(e.tracks[0].state).toBe('recording');
    runTo(e, 220, 0.2);
    expect(e.tracks[0].buffer[0][209]).toBeCloseTo(0.2);
    e.command({ type: 'press', id: 1 }); // missing storage must not terminate the old take
    expect(e.tracks[0].state).toBe('recording');
    expect(e.snapshot().error).toContain('Aufnahmespeicher');
    press(e, 1);
    expect(e.tracks[0]).toMatchObject({ state: 'playing', length: 220, pending: null });
    expect(e.tracks[0].capture.end).toBe(220);
    expect(e.reference).toBe(220);
    runTo(e, 230, 0.3);
    runTo(e, 250, 0.8);
    expect(e.tracks[0].capture).toBeNull();
    expect(e.tracks[0].buffer[0][219]).toBeCloseTo(0.3);
    expect(e.tracks[0].buffer[0][220]).toBe(0);
    expect(e.tracks[1].buffer[0][0]).toBeCloseTo(0.8);
    expect(e.tracks[1].state).toBe('recording');
    s.state = e.snapshot();
    s.trackInputs[2] = 'different-device';
    expect(await s.selectTrack(2)).toBe(false);
    expect(e.snapshot().selected).toBe(1);
  } finally {
    s.dispose();
    vi.unstubAllGlobals();
  }
});

it('explicit boundary starts win over automatic overdub independent of track order; unopposed automatic overdub stays seamless', () => {
  for (const [oldId, nextId] of [
    [0, 4],
    [4, 0],
  ]) {
    const e = new PCMEngine(1000);
    e.command({ type: 'config', bpm: 120, beats: 1, afterRecord: 'dub' });
    press(e, oldId, 1); // 500 frames
    runTo(e, 100, 0.1);
    press(e, nextId, 2);
    expect(e.tracks[nextId].pending.at).toBe(500);
    expect(e.tracks[oldId].state).toBe('recording');
    runTo(e, 501, 0.2);
    expect(e.tracks[oldId]).toMatchObject({ state: 'playing', length: 500, pending: null });
    expect(e.tracks[nextId]).toMatchObject({ state: 'recording', start: 500, autoEnd: 1500 });
    expect(e.tracks[nextId].buffer[0][0]).toBeCloseTo(0.2);
    expect(e.tracks[oldId].buffer[0][0]).toBeCloseTo(0.1); // not overdubbed at frame 500
  }
  const e = new PCMEngine(1000);
  e.command({ type: 'config', bpm: 120, beats: 1, afterRecord: 'dub' });
  press(e, 4, 1);
  runTo(e, 501, 0.1);
  expect(e.tracks[4]).toMatchObject({ state: 'overdub', length: 500 });
  expect(e.tracks[4].capture.start).toBe(0);
  expect(e.tracks[4].buffer[0][0]).toBeCloseTo(0.2);

  // A later explicit start must survive an earlier automatic end on another track.
  const later = new PCMEngine(1000);
  later.command({ type: 'config', bpm: 120, beats: 1, afterRecord: 'dub' });
  press(later, 0, 1);
  runTo(later, 100, 0.1);
  press(later, 1);
  later.tracks[1].pending.at = 1000; // valid later-grid request, not a new live capture
  runTo(later, 501, 0.1);
  expect(later.tracks[0].state).toBe('overdub');
  expect(later.tracks[1].pending.at).toBe(1000);
  runTo(later, 1001, 0.2);
  expect(later.tracks[0].state).toBe('playing');
  expect(later.tracks[1].state).toBe('recording');
});

it('latest queue replaces stale starts without ending the current overdub before actual start; corrected tails, pause and Stop remain safe', () => {
  const e = new PCMEngine(1000);
  e.command({ type: 'config', afterRecord: 'play', compensationMs: 10 });
  press(e, 0);
  runTo(e, 200, 0.1);
  press(e, 0);
  runTo(e, 220, 0.1);
  press(e, 1);
  expect(e.tracks[1].pending.at).toBe(400);
  press(e, 2);
  expect(e.tracks[1]).toMatchObject({ state: 'empty', pending: null, buffer: null });
  runTo(e, 401, 0.2);
  expect(e.tracks[2].state).toBe('recording');
  press(e, 0);
  expect(e.tracks[0].pending.at).toBe(600);
  runTo(e, 601, 0.2);
  expect(e.tracks[2]).toMatchObject({ state: 'playing', start: 400, length: 200 });
  expect(e.tracks[2].capture.end).toBe(600);
  expect(e.tracks[0].state).toBe('overdub');
  press(e, 4); // selection + queued first recording must leave the overdub running
  expect(e.tracks[4].pending.at).toBe(800);
  expect(e.tracks[0].state).toBe('overdub');
  expect(e.tracks[0].capture.end).toBe(Infinity);
  runTo(e, 611, 0.4);
  runTo(e, 640, 0.9);
  expect(e.tracks[2].buffer[0][199]).toBeCloseTo(0.4);
  expect(e.tracks[0].buffer[0][0]).toBeCloseTo(0.5);
  expect(e.tracks[0].buffer[0][1]).toBeCloseTo(1);
  runTo(e, 800, 0.2);
  expect(e.tracks[0].state).toBe('overdub');
  expect(e.tracks[4].state).toBe('armed');
  runTo(e, 801, 0.2);
  expect(e.tracks[0].state).toBe('playing');
  expect(e.tracks[0].capture.end).toBe(800);
  expect(e.tracks[4].state).toBe('recording');
  runTo(e, 811, 0.3);
  const sealed = Array.from(e.tracks[0].buffer[0].slice(0, 200));
  runTo(e, 820, 0.9);
  expect(Array.from(e.tracks[0].buffer[0].slice(0, 200))).toEqual(sealed);
  e.command({ type: 'pause' });
  e.render([new Float32Array(10).fill(0.3)], [new Float32Array(10), new Float32Array(10)], 820);
  const before = Array.from(e.tracks[4].buffer[0].slice(0, 20));
  e.render([new Float32Array(20).fill(0.9)], [new Float32Array(20), new Float32Array(20)], 830);
  expect(Array.from(e.tracks[4].buffer[0].slice(0, 20))).toEqual(before);
  e.command({ type: 'stop' });
  expect(e.snapshot().paused).toBe(true);
  expect(e.tracks[4].state).toBe('playing');
  e.render([new Float32Array(20).fill(0.9)], [new Float32Array(20), new Float32Array(20)], 850);
  expect(e.tracks.every((t) => !t.capture && !t.pending)).toBe(true);
  expect(Array.from(e.tracks[4].buffer[0].slice(0, 20))).toEqual(before);
});
