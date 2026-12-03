import { it, expect, vi } from 'vitest';
import { AudioSession } from '../app/features/audio/audio-session';
import { PCMEngine } from '../../public/audio/pcm-engine.js';

it('device access is temporary; selection precedes activation, warnings recover and global FX survive selection/reload', async () => {
  let granted = false;
  const storage = new Map<string, string>([
    [
      'audio-input-fx-v1',
      JSON.stringify([
        { preset: 'bass', amount: 0.8, presets: { bass: { preset: 'bass', amount: 0.8 } } },
        { preset: 'space' },
      ]),
    ],
  ]);
  const tracks: any[] = [];
  const devices = [
    { kind: 'audioinput', deviceId: 'mic', groupId: 'm', label: 'Mic' },
    { kind: 'audioinput', deviceId: 'piano', groupId: 'p', label: 'Piano' },
    { kind: 'audiooutput', deviceId: 'out', groupId: 'o', label: 'Output' },
  ];
  const gum = vi.fn(async () => {
    granted = true;
    const track = {
      label: 'Mic',
      stop: vi.fn(),
      getSettings: () => ({ deviceId: 'piano', channelCount: 2, sampleRate: 1000 }),
    };
    tracks.push(track);
    return { active: true, getTracks: () => [track], getAudioTracks: () => [track] };
  });
  let contexts = 0;
  const engine = new PCMEngine(1000);
  class Context {
    constructor() {
      contexts++;
    }
    state = 'running';
    sampleRate = 1000;
    destination = {};
    audioWorklet = { addModule: async () => {} };
    onstatechange?: () => void;
    resume = async () => {
      this.state = 'running';
      this.onstatechange?.();
    };
    close = async () => {};
    setSinkId = async () => {};
    createMediaStreamSource = () => ({ connect() {}, disconnect() {} });
  }
  class Worklet {
    port = {
      onmessage: null as any,
      postMessage: (c: any) => {
        engine.command(c);
        this.port.onmessage?.({ data: { type: 'state', state: engine.snapshot(), ack: c.ack } });
      },
    };
    connect() {}
    disconnect() {}
  }
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: gum,
      enumerateDevices: async () =>
        granted ? devices : [{ kind: 'audioinput', deviceId: '', label: '' }],
      addEventListener() {},
      removeEventListener() {},
    },
  });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('document', { baseURI: 'https://test.local/' });
  vi.stubGlobal('AudioContext', Context);
  vi.stubGlobal('AudioWorkletNode', Worklet);
  let session = new AudioSession();
  try {
    await session.requestDeviceAccess();
    expect(gum).toHaveBeenCalledTimes(1);
    expect(tracks[0].stop).toHaveBeenCalledOnce();
    expect(contexts).toBe(0);
    expect(session.inputs.map((d) => d.deviceId)).toEqual(['mic', 'piano']);
    await session.changeInput('piano');
    await session.changeOutput('out');
    expect(contexts).toBe(0);
    expect(session.inputFx.preset).toBe('bass');
    session.updateInputFx({ preset: 'space', amount: 0.63 });
    await session.selectTrack(1);
    expect(session.inputFx).toMatchObject({ preset: 'space', amount: 0.63 });
    await session.initialize();
    const context = session.context as unknown as Context;
    context.state = 'suspended';
    context.onstatechange?.();
    expect(session.error).toContain('unterbrochen');
    context.state = 'running';
    context.onstatechange?.();
    expect(session.ready).toBe(true);
    expect(session.error).toBe('');
    session.error = 'Keep real error';
    context.onstatechange?.();
    expect(session.error).toBe('Keep real error');
    session.dispose();
    session = new AudioSession();
    expect(session.inputFx).toMatchObject({ preset: 'space', amount: 0.63 });
    session.updateInputFx({ preset: 'bass' });
    expect(session.inputFx.amount).toBe(0.8);
    gum.mockRejectedValueOnce(Object.assign(Error('denied'), { name: 'NotAllowedError' }));
    await session.requestDeviceAccess();
    expect(session.error).toContain('nicht erlaubt');
    expect(session.discovering).toBe(false);
  } finally {
    session.dispose();
    vi.unstubAllGlobals();
  }
});

it('PCM pause/stop keep device input live, capture only non-paused samples including drain, queue group unmute and retain global FX tails', () => {
  const e = new PCMEngine(1000);
  const tick = (start: number, n: number, value: number) => {
    const out = [new Float32Array(n), new Float32Array(n)];
    e.render([new Float32Array(n).fill(value)], out, start);
    return out[0];
  };
  e.command({ type: 'config', compensationMs: 10, monitor: true, monitorVolume: 1, master: 1 });
  e.command({ type: 'press', id: 0, buffers: [new Float32Array(2000), new Float32Array(2000)] });
  tick(0, 110, 0.1);
  e.command({ type: 'pause' });
  expect(e.snapshot().paused).toBe(true);
  expect(tick(110, 10, 0.2)[0]).toBeCloseTo(0.2);
  tick(120, 30, 0.9);
  expect(e.frame).toBe(110);
  expect(e.tracks[0].written).toBe(110);
  expect(e.tracks[0].buffer[0][109]).toBeCloseTo(0.2);
  e.command({ type: 'press', id: 0 }); // resumes, does not finish the recording
  expect(e.tracks[0].state).toBe('recording');
  tick(150, 10, 0.8);
  tick(160, 20, 0.3);
  expect(e.tracks[0].buffer[0][110]).toBeCloseTo(0.3);
  e.command({ type: 'stop' });
  expect(e.frame).toBe(0);
  expect(e.tracks[0]).toMatchObject({ state: 'playing', length: 140, pending: null });
  tick(180, 10, 0.4);
  tick(190, 20, 0.9);
  expect(e.tracks[0].buffer[0][139]).toBeCloseTo(0.4);
  expect(e.tracks[0].capture).toBe(null);
  expect(e.tracks[0].buffer[0][140]).toBe(0);
  e.command({ type: 'resume' });
  tick(210, 50, 0);
  expect(e.frame).toBe(50);
  Object.assign(e.tracks[1], {
    state: 'playing',
    start: 0,
    length: 200,
    buffer: [new Float32Array(200), new Float32Array(200)],
  });
  e.command({ type: 'allMute' });
  expect(e.tracks.every((t: any) => t.muted)).toBe(true);
  e.command({ type: 'allMute' });
  expect(e.tracks[0].unmuteAt).toBe(140);
  expect(e.tracks[1].unmuteAt).toBe(200);
  tick(260, 100, 0);
  expect(e.tracks[0].muted).toBe(false);
  expect(e.tracks[1].muted).toBe(true);
  e.command({ type: 'allMute' });
  expect(e.tracks.every((t: any) => t.muted && t.unmuteAt === undefined)).toBe(true);
  e.command({ type: 'allMute', unmuteMode: 'immediate' });
  expect(e.tracks.every((t: any) => !t.muted)).toBe(true);
  const fx = new PCMEngine(8000);
  fx.command({ type: 'config', monitor: true, monitorVolume: 1, master: 1 });
  fx.command({ type: 'inputFx', fx: { preset: 'space', amount: 1 } });
  fx.render(
    [new Float32Array(2000).fill(0.1)],
    [new Float32Array(2000), new Float32Array(2000)],
    0,
  );
  fx.command({ type: 'config', selected: 1 });
  const out = [new Float32Array(1000), new Float32Array(1000)];
  fx.render([new Float32Array(1000)], out, 2000);
  expect(Math.max(...out[0].map(Math.abs))).toBeGreaterThan(0);
});
