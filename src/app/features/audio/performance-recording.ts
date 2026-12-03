// Encodes only a parallel mix output; never buffers or rewires live output.
export class PerformanceRecording {
  active = false;
  stopping = false;
  blob: Blob | null = null;
  error = '';
  seconds = 0;
  private recorder?: MediaRecorder;
  private chunks: Blob[] = [];
  private destination?: MediaStreamAudioDestinationNode;
  private node?: AudioWorkletNode;
  private timer?: ReturnType<typeof setInterval>;
  private began = 0;
  private stopResolve?: () => void;
  private stopped?: Promise<void>;
  constructor(
    private changed: () => void,
    private config: (values: Record<string, unknown>) => void,
  ) {}
  get supported(): boolean {
    return (
      typeof MediaRecorder !== 'undefined' &&
      ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].some((t) =>
        MediaRecorder.isTypeSupported(t),
      )
    );
  }
  start(context: AudioContext, node: AudioWorkletNode): void {
    if (this.active || this.stopping || this.blob)
      throw Error('Vorherigen Mitschnitt erst speichern und verwerfen.');
    const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(
      (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t),
    );
    if (!mimeType) throw Error('Dieser Browser unterstützt keinen Audio-Mitschnitt.');
    this.error = '';
    this.seconds = 0;
    this.chunks = [];
    this.destination = context.createMediaStreamDestination();
    this.node = node;
    try {
      const recorder = (this.recorder = new MediaRecorder(this.destination.stream, {
        mimeType,
        audioBitsPerSecond: 128000,
      }));
      this.stopped = new Promise((resolve) => (this.stopResolve = resolve));
      let bytes = 0;
      recorder.ondataavailable = (e) => {
        if (e.data.size) {
          this.chunks.push(e.data);
          bytes += e.data.size;
        }
        if (bytes >= 64 * 1024 * 1024 && !this.stopping) {
          this.error = 'Speichergrenze erreicht (64 MiB). Mitschnitt sichern.';
          void this.stop();
        }
      };
      recorder.onerror = () => {
        this.error = 'Mitschnitt unterbrochen. Vorhandenen Teil sichern.';
        void this.stop();
      };
      recorder.onstop = () => {
        this.blob = this.chunks.length ? new Blob(this.chunks, { type: recorder.mimeType }) : null;
        this.chunks = [];
        this.cleanup();
        this.active = false;
        this.stopping = false;
        this.stopResolve?.();
        this.changed();
      };
      node.connect(this.destination, 2, 0);
      recorder.start(1000);
      this.active = true;
      this.began = Date.now();
      this.config({ recording: true });
      this.timer = setInterval(() => {
        this.seconds = Math.floor((Date.now() - this.began) / 1000);
        if (this.seconds >= 1800) {
          this.error = 'Zeitgrenze erreicht (30 Minuten). Mitschnitt sichern.';
          void this.stop();
        }
        this.changed();
      }, 1000);
    } catch (e) {
      this.cleanup();
      this.recorder = undefined;
      throw e;
    }
    this.changed();
  }
  async stop(reason = ''): Promise<void> {
    if (reason) this.error = reason;
    if (this.stopping) return this.stopped;
    if (!this.active) return;
    this.stopping = true;
    this.config({ recording: false });
    if (this.recorder?.state !== 'inactive') this.recorder!.stop();
    this.changed();
    return this.stopped;
  }
  discard(): void {
    if (!this.active && !this.stopping) {
      this.blob = null;
      this.error = '';
      this.seconds = 0;
      this.changed();
    }
  }
  private cleanup(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.config({ recording: false });
    try {
      if (this.destination) this.node?.disconnect(this.destination, 2, 0);
    } catch {}
    this.destination?.stream.getTracks().forEach((t) => t.stop());
    this.destination = undefined;
    this.node = undefined;
  }
}
