// @vitest-environment happy-dom
import '@angular/compiler';
import { expect, it } from 'vitest';
import { PCMEngine, loopPosition } from '../../public/audio/pcm-engine.js';
import { AudioWorkspace } from '../app/features/audio/audio-workspace';

const engine = () => {
  const e: any = new PCMEngine(1000);
  Object.assign(e, {
    frame: 23000,
    deviceFrame: 23000,
    origin: 0,
    reference: 8000,
    mode: 'tempo',
    master: 1,
  });
  Object.assign(e.tracks[1], {
    state: 'playing',
    start: 12000,
    length: 8000,
    volume: 1,
    buffer: [new Float32Array(8000).fill(0.5), new Float32Array(8000).fill(0.5)],
  });
  return e;
};
const render = (e: any, raw: number, size: number) => {
  const out = [new Float32Array(size), new Float32Array(size)];
  e.render([], out, raw);
  return out;
};
const progress = (e: any, commonRing = false, context?: unknown) =>
  AudioWorkspace.prototype.progress.call(
    { s: e.snapshot(), commonRing, audio: { context } } as any,
    e.snapshot().tracks[1],
  );

it('Audio progress shares cyclic playback phase before old track starts, across pause/Stop and with the exact common bar', () => {
  const e = engine();
  expect(progress(e)).toBe(37.5);
  e.command({ type: 'pause' });
  render(e, 23000, 60000);
  expect(progress(e, false, { state: 'running', baseLatency: 0.1, outputLatency: 0.063 })).toBe(
    37.5,
  );
  e.command({ type: 'resume' });
  expect(progress(e)).toBe(37.5);
  e.command({ type: 'stop' });
  expect(e.frame).toBe(0);
  expect(progress(e)).toBe(50);
  expect(loopPosition(e.frame, e.tracks[1].start, e.tracks[1].length)).toBe(4000);
  e.command({ type: 'resume' });
  const out = render(e, 83000, 1);
  expect(out[0][0]).toBeCloseTo(0.5);
  expect(progress(e)).toBeCloseTo((4001 / 8000) * 100);
  e.confirmedBar = 1997.5;
  e.frame = 3000;
  expect(progress(e, true)).toBeCloseTo((loopPosition(3000, 0, 1997.5) / 1997.5) * 100);
  expect(loopPosition(12000, 12000, 8000)).toBe(0);
  expect(loopPosition(0, 12000, 0)).toBe(0);
  const t = e.snapshot().tracks[1];
  Object.assign(t, { state: 'recording', start: 5000, autoEnd: 7000 });
  expect(
    AudioWorkspace.prototype.progress.call(
      { s: e.snapshot(), audio: {}, commonRing: false } as any,
      t,
    ),
  ).toBe(0);
});

it('Audio unmute uses the common next bar across pause/Stop, cyclic free-loop fallback, exact timing and group cancellation', () => {
  const e = engine(),
    t = e.tracks[1];
  t.muted = true;
  e.command({ type: 'mute', id: 1 });
  expect(t.unmuteAt).toBe(24000);
  e.command({ type: 'pause' });
  render(e, 23000, 60000);
  expect(e.frame).toBe(23000);
  expect(t.unmuteAt).toBe(24000);
  e.command({ type: 'resume' });
  render(e, 83000, 1000);
  expect(t.muted).toBe(true);
  render(e, 84000, 1);
  expect(t.muted).toBe(false);
  e.command({ type: 'stop' });
  expect(t.length).toBe(8000);
  expect(t.start).toBe(12000);
  e.command({ type: 'resume' });
  render(e, 84001, 500);
  t.muted = true;
  e.command({ type: 'mute', id: 1 });
  expect(t.unmuteAt).toBe(2000);
  expect(t.unmuteAt - e.frame).toBe(1500);
  e.command({ type: 'mute', id: 1 });
  expect(t.unmuteAt).toBeUndefined();
  e.command({ type: 'mute', id: 1, unmuteMode: 'immediate' });
  expect(t.muted).toBe(false);
  Object.assign(e.tracks[2], {
    state: 'playing',
    start: 36000,
    length: 16000,
    buffer: [new Float32Array(16000), new Float32Array(16000)],
  });
  e.tracks.forEach((track: any) => {
    track.muted = true;
  });
  e.command({ type: 'allMute' });
  expect(t.unmuteAt).toBe(2000);
  expect(e.tracks[2].unmuteAt).toBe(2000);
  e.command({ type: 'allMute' });
  expect(e.tracks.every((track: any) => track.muted && track.unmuteAt === undefined)).toBe(true);
  e.confirmedBar = 1997.5;
  e.command({ type: 'mute', id: 1 });
  expect(t.unmuteAt).toBe(1998);
  t.unmuteAt = undefined;
  e.frame = 1998;
  // A rounded fractional boundary must not accidentally queue one full extra bar.
  e.command({ type: 'mute', id: 1 });
  expect(t.unmuteAt).toBeUndefined();
  expect(t.muted).toBe(false);
  t.muted = true;
  e.frame = 1999;
  e.command({ type: 'mute', id: 1 });
  expect(t.unmuteAt).toBe(3995);
  e.mode = 'free';
  e.metro = false;
  e.frame = 0;
  t.unmuteAt = undefined;
  t.muted = true;
  e.command({ type: 'mute', id: 1 });
  expect(t.unmuteAt).toBe(4000); // not original start12000
  t.unmuteAt = undefined;
  e.frame = 4000;
  e.command({ type: 'mute', id: 1 });
  expect(t.muted).toBe(false);
  expect(t.unmuteAt).toBeUndefined();
  expect(e.boundary(0, 12000, 8000)).toBe(12000); // first-recording forward guard is untouched
});
