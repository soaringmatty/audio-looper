import { it, expect, vi } from 'vitest';
import { PCMEngine } from '../../public/audio/pcm-engine.js';
import { PerformanceRecording } from '../app/features/audio/performance-recording';
it('independent recorder mix excludes click/calibration, keeps live FX through loop pause/stop and finalizes bounded browser recordings without touching live output', async () => {
  const e = new PCMEngine(8000);
  e.command({
    type: 'config',
    monitor: false,
    master: 1,
    recording: true,
    performanceMic: true,
    performanceMicVolume: 1,
    performanceMaster: 1,
    afterRecord: 'play',
  });
  const render = (input = 0.1) => {
    const local = [new Float32Array(128), new Float32Array(128)],
      audience = [new Float32Array(128), new Float32Array(128)],
      record = [new Float32Array(128), new Float32Array(128)];
    e.render([new Float32Array(128).fill(input)], local, (e as any).deviceFrame, audience, record);
    return { local, audience, record };
  };
  e.command({ type: 'metro' });
  let b = render();
  expect(b.record[0][40]).toBeCloseTo(0.1);
  expect(b.audience[0].every((x) => x === 0)).toBe(true);
  expect(b.local[0].some((x) => Math.abs(x) > 0.01)).toBe(true);
  e.command({ type: 'press', id: 0, buffers: [new Float32Array(4000), new Float32Array(4000)] });
  render();
  e.command({ type: 'stop' });
  render();
  e.command({ type: 'pause' });
  b = render(0.2);
  expect(b.record[0][90]).toBeCloseTo(0.2);
  expect(b.local[0].every((x) => x === 0)).toBe(true);
  e.command({ type: 'stop' });
  b = render(0.15);
  expect(b.record[0][90]).toBeCloseTo(0.15);
  e.command({ type: 'config', performanceMic: false });
  expect(render().record[0].every((x) => x === 0)).toBe(true);
  e.command({ type: 'calibrate', method: 'loopback' });
  expect(render().record[0].every((x) => x === 0)).toBe(true);
  e.command({ type: 'cancelCalibration' });
  e.command({ type: 'config', recording: false });
  expect(render().record[0].every((x) => x === 0)).toBe(true);
  const configs: any[] = [],
    disconnect = vi.fn(),
    trackStop = vi.fn(),
    changed = vi.fn();
  let mock: any;
  class FakeRecorder {
    static isTypeSupported(t: string) {
      return t.includes('webm');
    }
    mimeType = 'audio/webm;codecs=opus';
    state = 'inactive';
    onstop: any;
    onerror: any;
    ondataavailable: any;
    constructor() {
      mock = this;
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob(['synthetic']) });
        this.onstop();
      });
    }
  }
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.useFakeTimers();
  const recorder = new PerformanceRecording(changed, (c) => configs.push(c));
  const node = { connect: vi.fn(), disconnect } as any,
    context = {
      createMediaStreamDestination: () => ({ stream: { getTracks: () => [{ stop: trackStop }] } }),
    } as any;
  try {
    recorder.start(context, node);
    expect(node.connect).toHaveBeenCalledWith(expect.anything(), 2, 0);
    expect(recorder.active).toBe(true);
    expect(() => recorder.start(context, node)).toThrow();
    await recorder.stop();
    expect(recorder.blob?.size).toBeGreaterThan(0);
    expect(trackStop).toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(expect.anything(), 2, 0);
    expect(configs.at(-1)).toEqual({ recording: false });
    expect(() => recorder.start(context, node)).toThrow();
    recorder.discard();
    recorder.start(context, node);
    await vi.advanceTimersByTimeAsync(1800000);
    expect(recorder.active).toBe(false);
    expect(recorder.error).toContain('Zeitgrenze');
    expect(recorder.blob).not.toBeNull();
    recorder.discard();
    recorder.start(context, node);
    mock.onerror();
    await Promise.resolve();
    expect(recorder.error).toContain('unterbrochen');
    expect(recorder.blob).not.toBeNull();
    recorder.discard();
    recorder.start(context, node);
    const chunk = new Blob(['x']);
    Object.defineProperty(chunk, 'size', { value: 64 * 1024 * 1024 });
    mock.ondataavailable({ data: chunk });
    await Promise.resolve();
    expect(recorder.error).toContain('Speichergrenze');
    expect(recorder.active).toBe(false);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
