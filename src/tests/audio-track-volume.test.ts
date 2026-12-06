// @vitest-environment happy-dom
import '@angular/compiler';
import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PCMEngine } from '../../public/audio/pcm-engine.js';
import { AudioWorkspace } from '../app/features/audio/audio-workspace';
import { AudioSession } from '../app/features/audio/audio-session';
import { encodeAudioProject, decodeAudioProject } from '../../public/audio/audio-project.js';

it('starts all five tracks at unity and resets individual/all gains to 100% before and after audio activation', async () => {
  localStorage.clear();
  const access = vi.spyOn(AudioSession.prototype, 'requestDeviceAccess').mockResolvedValue();
  const w = new AudioWorkspace();
  try {
    expect(w.s.tracks.map((t) => t.volume)).toEqual([1, 1, 1, 1, 1]);
    const t = w.s.tracks[0];
    w.volume(t, 1.5);
    expect(t.volume).toBe(1.5);
    w.volume(t, NaN);
    expect(t.volume).toBe(1.5);
    w.resetVolume(t);
    expect(t.volume).toBe(1);
    for (const t of w.s.tracks) w.volume(t, 1.5);
    w.resetOpen = true;
    await w.confirmResetAllTracks();
    expect(w.s.tracks.every((t) => t.volume === 1)).toBe(true);
    const send = vi.spyOn(w.audio, 'send').mockResolvedValue();
    w.audio.node = { port: { postMessage: vi.fn() } } as unknown as AudioWorkletNode;
    w.volume(t, 2);
    expect(send).toHaveBeenLastCalledWith({ type: 'volume', id: 0, value: 1.5 });
    w.resetVolume(t);
    expect(send).toHaveBeenLastCalledWith({ type: 'volume', id: 0, value: 1 });
    send.mockClear();
    w.resetOpen = true;
    await w.confirmResetAllTracks();
    expect(send.mock.calls.map(([c]) => c)).toEqual(
      w.s.tracks.map((t) => ({ type: 'volume', id: t.id, value: 1 })),
    );
    const template = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../app/features/audio/audio-track.html'),
      'utf8',
    );
    expect(template).toMatch(/min="0"\s+max="1\.5"\s+step="0\.01"/);
  } finally {
    w.audio.node = undefined;
    w.ngOnDestroy();
    access.mockRestore();
  }
});

it('applies genuine 150% track gain to local, audience and recorder mixes without modifying PCM; mute and bounds remain effective', () => {
  const e = new PCMEngine(8000);
  const buffer = [new Float32Array(8000).fill(0.2), new Float32Array(8000).fill(0.2)];
  Object.assign(e.tracks[0], { state: 'playing', start: 0, length: 8000, buffer });
  e.command({
    type: 'config',
    master: 1,
    performance: true,
    performanceMaster: 1,
    performanceMic: false,
    recording: true,
    recordingMic: false,
  });
  const render = () => {
    const buses = Array.from({ length: 3 }, () => [new Float32Array(128), new Float32Array(128)]);
    e.render([], buses[0], 100, buses[1], buses[2]);
    return buses.map((b) => b[0][64]);
  };
  for (const gain of [1, 1.5, 0]) {
    e.command({ type: 'volume', id: 0, value: gain });
    for (const sample of render()) expect(sample).toBeCloseTo(0.2 * gain);
  }
  e.command({ type: 'volume', id: 0, value: 2 });
  expect(e.tracks[0].volume).toBe(1.5);
  e.command({ type: 'volume', id: 0, value: NaN });
  expect(e.tracks[0].volume).toBe(1.5);
  e.command({ type: 'mute', id: 0 });
  expect(render()).toEqual([0, 0, 0]);
  expect(buffer[0].every((s) => s === Math.fround(0.2))).toBe(true);
  e.command({ type: 'volume', id: 0, value: -1 });
  expect(e.tracks[0].volume).toBe(0);
});

it('roundtrips amplified and existing project gains unchanged and rejects gains outside 0–150%', async () => {
  const e = new PCMEngine(8000);
  e.command({ type: 'pause' });
  e.command({ type: 'volume', id: 0, value: 1.5 });
  e.command({ type: 'volume', id: 1, value: 0.37 });
  const p = {
    version: 1 as const,
    engine: e.exportProject(),
    ui: {
      master: 0.8,
      monitorVolume: 0.7,
      metroVolume: 0.4,
      afterRecord: 'play' as const,
      unmuteMode: 'cycle' as const,
      commonRing: false,
      recordBars: [null, null, null, null, null],
      inputFx: { preset: 'clean' as const, amount: 0 },
    },
  };
  const restored = decodeAudioProject(await encodeAudioProject(p).arrayBuffer());
  const target = new PCMEngine(8000);
  target.importProject(restored);
  expect(target.tracks.map((t) => t.volume)).toEqual([1.5, 0.37, 1, 1, 1]);
  for (const volume of [-0.01, 1.51, NaN, Infinity]) {
    p.engine.tracks[0].volume = volume;
    expect(() => encodeAudioProject(p)).toThrow();
  }
});
