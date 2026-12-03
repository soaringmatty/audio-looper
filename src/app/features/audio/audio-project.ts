import {
  AudioProject,
  validateAudioProject,
  MAX_PROJECT_BYTES,
} from '../../../../public/audio/audio-project.js';
export function downloadAudioFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob),
    link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function resampleAudioProject(p: AudioProject, rate: number): Promise<AudioProject> {
  if (p.engine.rate === rate) return p;
  const ratio = rate / p.engine.rate,
    e = p.engine;
  if (
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    e.tracks.reduce((bytes, t) => bytes + Math.round(t.length * ratio) * 8, 0) >
      MAX_PROJECT_BYTES - 65548
  )
    throw Error('Projekt ist für diese Sample-Rate zu groß oder nicht unterstützt.');
  // Staged import only: resampling never modifies the currently running engine.
  for (const t of e.tracks) {
    if (!t.length) continue;
    const count = Math.max(1, Math.round(t.length * ratio));
    const context = new OfflineAudioContext(2, count, rate),
      buffer = context.createBuffer(2, t.length, e.rate);
    buffer.copyToChannel(t.buffer[0] as Float32Array<ArrayBuffer>, 0);
    buffer.copyToChannel(t.buffer[1] as Float32Array<ArrayBuffer>, 1);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    const rendered = await context.startRendering();
    t.buffer = [rendered.getChannelData(0).slice(), rendered.getChannelData(1).slice()];
    t.length = count;
  }
  for (const t of e.tracks) {
    t.start = Math.round(t.start * ratio);
    if (t.barDuration !== null) t.barDuration *= ratio;
  }
  e.origin = e.origin === null ? null : Math.round(e.origin * ratio);
  e.reference = Math.round(e.reference * ratio);
  e.barDuration *= ratio;
  e.rate = rate;
  return validateAudioProject(p);
}
