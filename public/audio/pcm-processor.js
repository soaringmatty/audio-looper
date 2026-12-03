import { PCMEngine } from './pcm-engine.js';
class PCMLooperProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.engine = new PCMEngine(sampleRate);
    this.nextReport = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'exportProject') {
        try {
          const engine = this.engine.exportProject();
          this.port.postMessage(
            { type: 'project', request: data.request, engine },
            engine.tracks.flatMap((t) => t.buffer.map((c) => c.buffer)),
          );
        } catch (e) {
          this.port.postMessage({ type: 'project', request: data.request, error: e.message });
        }
        return;
      }
      try {
        this.engine.command(data);
      } catch (e) {
        this.engine.error = e.message;
      }
      this.port.postMessage({ type: 'state', state: this.engine.snapshot(), ack: data.ack });
    };
  }
  process(inputs, outputs) {
    this.engine.render(inputs[0] ?? [], outputs[0], currentFrame, outputs[1], outputs[2]);
    const c = this.engine.calibration;
    if (c?.done) {
      this.engine.calibration = null;
      this.port.postMessage(
        {
          type: 'calibration',
          method: c.method,
          samples: c.samples,
          starts: c.starts,
          rate: sampleRate,
        },
        [c.samples.buffer],
      );
    }
    if (currentFrame >= this.nextReport) {
      this.nextReport = currentFrame + sampleRate / 30;
      this.port.postMessage({ type: 'state', state: this.engine.snapshot() });
    }
    return true;
  }
}
registerProcessor('pcm-looper', PCMLooperProcessor);
