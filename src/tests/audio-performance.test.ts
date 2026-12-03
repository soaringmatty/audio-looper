import { it, expect, vi } from 'vitest';
import { PCMEngine } from '../../public/audio/pcm-engine.js';
import { AudioSession } from '../app/features/audio/audio-session';

const render = (e: PCMEngine, frame: number, size = 128, value = 0) => {
  const local = [new Float32Array(size), new Float32Array(size)];
  const audience = [new Float32Array(size), new Float32Array(size)];
  e.render([new Float32Array(size).fill(value)], local, frame, audience);
  return { local, audience };
};
const peak = (a: Float32Array) => Math.max(...a.map(Math.abs));

it('one PCM/FX engine isolates audience from monitoring/clicks, shares loops/mutes and sends captured wet input immediately', () => {
  const e = new PCMEngine(1000),
    reference = new PCMEngine(1000);
  for (const engine of [e, reference]) {
    engine.command({
      type: 'config',
      master: 1,
      monitorVolume: 1,
      performanceMaster: 1,
      performanceMicVolume: 1,
    });
    engine.command({ type: 'inputFx', fx: { preset: 'bass', amount: 0.8 } });
    engine.command({
      type: 'press',
      id: 0,
      buffers: [new Float32Array(3000), new Float32Array(3000)],
    });
  }
  expect(peak(render(e, 0, 128, 0.2).audience[0])).toBe(0); // default off
  render(reference, 0, 128, 0.2);
  e.command({ type: 'config', performance: true });
  reference.command({ type: 'config', monitor: true });
  const sent = render(e, 128, 128, 0.2),
    heard = render(reference, 128, 128, 0.2);
  expect(peak(sent.local[0])).toBe(0); // local monitor remains off
  expect(peak(sent.audience[0])).toBeGreaterThan(0);
  expect(Array.from(sent.audience[0])).toEqual(Array.from(heard.local[0]));
  expect(Array.from(e.tracks[0].buffer[0].slice(128, 256))).toEqual(Array.from(sent.audience[0]));
  expect(sent.audience[0][100]).not.toBeCloseTo(0.2); // wet, not dry
  e.command({ type: 'pause' });
  expect(peak(render(e, 256, 128, 0.2).audience[0])).toBeGreaterThan(0); // speaking while paused
  e.command({ type: 'config', performanceMic: false });
  expect(peak(render(e, 384, 128, 0.2).audience[0])).toBe(0);

  const loops = new PCMEngine(1000);
  Object.assign(loops.tracks[0], {
    state: 'playing',
    start: 0,
    length: 1000,
    volume: 1,
    buffer: [new Float32Array(1000).fill(0.2), new Float32Array(1000).fill(0.2)],
  });
  loops.command({
    type: 'config',
    master: 0.25,
    performance: true,
    performanceMic: false,
    performanceMaster: 0.5,
  });
  const mix = render(loops, 100);
  expect(mix.local[0][50]).toBeCloseTo(0.05);
  expect(mix.audience[0][50]).toBeCloseTo(0.1);
  loops.command({ type: 'mute', id: 0 });
  expect(peak(render(loops, 228).audience[0])).toBe(0);
  loops.mode = 'tempo';
  loops.origin = 0;
  loops.command({ type: 'metro' });
  const click = render(loops, 356, 200);
  expect(peak(click.local[0])).toBeGreaterThan(0);
  expect(peak(click.audience[0])).toBe(0);
  loops.command({ type: 'calibrate', method: 'loopback' });
  const calibration = render(loops, 556, 700, 0.2);
  expect(peak(calibration.local[0])).toBeGreaterThan(0);
  expect(peak(calibration.audience[0])).toBe(0);
  expect(loops.snapshot().performancePeak).toBeGreaterThanOrEqual(0);
});

it('optional routing selects sink before playback, preserves local graph/correction, locks captures and fails closed on loss/error/disposal', async () => {
  const storage = new Map<string, string>(),
    log: any[] = [],
    players: Player[] = [];
  let devices = [
    { kind: 'audioinput', deviceId: 'mic', groupId: 'm', label: 'Mic' },
    { kind: 'audiooutput', deviceId: 'out', groupId: 'o', label: 'Headset' },
    { kind: 'audiooutput', deviceId: 'cable', groupId: 'c', label: 'CABLE Input' },
  ];
  let deviceChange = () => {},
    fail = false,
    contexts = 0;
  const engine = new PCMEngine(1000);
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  class Context {
    constructor() {
      contexts++;
    }
    state = 'running';
    sampleRate = 1000;
    destination = { local: true };
    audioWorklet = { addModule: async () => {} };
    resume = async () => {};
    close = vi.fn(async () => {});
    async setSinkId(id: string) {
      log.push(['localSink', id]);
    }
    createMediaStreamSource = () => source;
    createMediaStreamDestination = () => ({
      stream: { getTracks: () => [{ stop: () => log.push('trackStop') }] },
    });
  }
  class Player {
    constructor() {
      players.push(this);
    }
    srcObject: unknown = null;
    onerror: (() => void) | null = null;
    onpause: (() => void) | null = null;
    onended: (() => void) | null = null;
    setSinkId = async (id: string) => {
      log.push(['sink', id, this.srcObject]);
      if (fail) throw Error('sink rejected');
    };
    play = async () => {
      log.push(['play', !!this.srcObject]);
    };
    pause = vi.fn(() => log.push('pause'));
  }
  class Media {
    setSinkId() {}
  }
  class Worklet {
    constructor(_c: unknown, _name: string, options: any) {
      expect(options.outputChannelCount).toEqual([2, 2]);
    }
    port = {
      onmessage: null as any,
      postMessage: (c: any) => {
        log.push(c);
        engine.command(c);
        this.port.onmessage?.({ data: { type: 'state', state: engine.snapshot(), ack: c.ack } });
      },
    };
    connect = vi.fn((target: any, output: number) => {
      log.push(['connect', target.local ? 'local' : 'audience', output]);
    });
    disconnect = vi.fn();
  }
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: async () => devices,
      getUserMedia: async () => ({
        active: true,
        getTracks: () => [],
        getAudioTracks: () => [{ label: 'Mic', getSettings: () => ({ deviceId: 'mic' }) }],
      }),
      addEventListener: (_: string, cb: () => void) => {
        deviceChange = cb;
      },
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
  vi.stubGlobal('Audio', Player);
  vi.stubGlobal('HTMLMediaElement', Media);
  const session = new AudioSession();
  try {
    await session.refreshDevices();
    expect(session.performanceMode).toBe(false);
    await session.changePerformanceMode(true);
    await session.changePerformanceOutput('cable');
    expect(contexts).toBe(0);
    expect(players).toHaveLength(0);
    await session.initialize();
    expect(session.ready && session.performanceReady).toBe(true);
    expect(log.filter(Array.isArray)).toEqual([
      ['connect', 'local', 0],
      ['localSink', 'out'],
      ['sink', 'cable', null],
      ['connect', 'audience', 1],
      ['play', true],
    ]);
    const context = session.context;
    const recorded = [new Float32Array(1000).fill(0.2), new Float32Array(1000).fill(0.2)];
    Object.assign(engine.tracks[0], { state: 'playing', start: 0, length: 1000, buffer: recorded });
    session.state = engine.snapshot();
    session.setCorrection(123);
    await session.changePerformanceMode(false);
    expect(players[0].pause).toHaveBeenCalledOnce();
    expect(session.context).toBe(context);
    expect(session.compensationMs).toBe(123);
    expect(source.disconnect).not.toHaveBeenCalled();
    expect(engine.tracks[0].buffer).toBe(recorded);
    expect(engine.snapshot().tracks[0]).toMatchObject({ state: 'playing', length: 1000 });
    await session.changePerformanceMode(true);
    session.state.captureBusy = true;
    await session.changePerformanceMode(false);
    await session.changePerformanceOutput('out');
    await session.changeOutput('cable');
    expect(session.performanceMode).toBe(true);
    expect(session.performanceOutputId).toBe('cable');
    expect(session.outputId).toBe('out');
    session.state.captureBusy = false;
    await session.changePerformanceOutput('out');
    expect(session.performanceReady).toBe(false);
    expect(session.performanceError).toContain('getrennt');
    fail = true;
    await session.changePerformanceOutput('cable');
    expect(session.performanceReady).toBe(false);
    expect(session.performanceError).toBe('sink rejected');
    expect(players.at(-1)?.srcObject).toBe(null);
    fail = false;
    await session.reconnectPerformance();
    players.at(-1)?.onerror?.();
    expect(session.performanceReady).toBe(false);
    expect(session.performanceError).toContain('unterbrochen');
    await session.reconnectPerformance();
    devices = devices.filter((d) => d.deviceId !== 'cable');
    deviceChange();
    await vi.waitFor(() => expect(session.performanceError).toContain('getrennt'));
    expect(session.performanceReady).toBe(false);
    expect(session.performanceOutputId).toBe('cable'); // never fallback
    expect(session.ready).toBe(true);
    const restored = new AudioSession();
    expect(restored.performanceMode).toBe(true);
    expect(restored.performanceOutputId).toBe('cable');
    expect(restored.context).toBeUndefined();
    restored.dispose();
    session.dispose();
    expect(session.performanceReady).toBe(false);
    expect(players.every((p) => p.srcObject === null)).toBe(true);
  } finally {
    session.dispose();
    vi.unstubAllGlobals();
  }
});
