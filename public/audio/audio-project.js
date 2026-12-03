// Versioned lossless Float32 archive. No devices, permissions or executable payloads.
import { INPUT_FX_PRESETS } from './input-fx.js';
export const MAX_PROJECT_BYTES = 512 * 1024 * 1024;
const MAGIC = 'ALOAUD01';
const fail = () => {
  throw Error('Ungültige oder nicht unterstützte Audio-Projektdatei.');
};
const number = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
export function validateAudioProject(p) {
  if (!p || p.version !== 1 || !p.engine || !p.ui || typeof p.ui !== 'object') fail();
  const e = p.engine;
  if (
    !Number.isInteger(e.rate) ||
    !number(e.rate, 8000, 192000) ||
    !Array.isArray(e.tracks) ||
    e.tracks.length !== 5
  )
    fail();
  if (
    !number(e.reference, 0, e.rate * 120) ||
    !Number.isInteger(e.reference) ||
    !(e.origin === null || Number.isSafeInteger(e.origin)) ||
    !['free', 'tempo'].includes(e.mode) ||
    !number(e.bpm, 30, 300) ||
    !Number.isInteger(e.beats) ||
    !number(e.beats, 1, 12) ||
    ![2, 4, 8, 16].includes(e.denominator) ||
    !number(e.barDuration, 1, e.rate * 120) ||
    !Number.isInteger(e.selected) ||
    !number(e.selected, 0, 4)
  )
    fail();
  let bytes = 0;
  for (const t of e.tracks) {
    if (
      !t ||
      !Number.isSafeInteger(t.start) ||
      !Number.isInteger(t.length) ||
      !number(t.length, 0, e.rate * 120) ||
      !number(t.volume, 0, 1.5) ||
      typeof t.muted !== 'boolean' ||
      !(t.fixedBars === null || (Number.isInteger(t.fixedBars) && number(t.fixedBars, 1, 64))) ||
      !(t.barDuration === null || number(t.barDuration, 1, e.rate * 120)) ||
      !Array.isArray(t.buffer) ||
      t.buffer.length !== 2
    )
      fail();
    for (const channel of t.buffer) {
      if (!(channel instanceof Float32Array) || channel.length !== t.length) fail();
      bytes += channel.byteLength;
      for (const sample of channel) if (!Number.isFinite(sample)) fail();
    }
  }
  if (bytes > MAX_PROJECT_BYTES - 65548 || (e.reference > 0 && !e.tracks.some((t) => t.length > 0)))
    fail();
  const u = p.ui;
  if (
    !number(u.master, 0, 1) ||
    !number(u.metroVolume, 0, 0.5) ||
    !number(u.monitorVolume, 0, 1) ||
    !['dub', 'play'].includes(u.afterRecord) ||
    !['cycle', 'immediate'].includes(u.unmuteMode) ||
    typeof u.commonRing !== 'boolean' ||
    !Array.isArray(u.recordBars) ||
    u.recordBars.length !== 5 ||
    !u.recordBars.every((v) => v === null || (Number.isInteger(v) && number(v, 1, 64))) ||
    !u.inputFx ||
    typeof u.inputFx !== 'object' ||
    !INPUT_FX_PRESETS.some((fx) => fx.id === u.inputFx.preset)
  )
    fail();
  return p;
}
export function encodeAudioProject(project) {
  validateAudioProject(project);
  const e = project.engine;
  const metadata = {
    version: 1,
    ui: project.ui,
    engine: { ...e, tracks: e.tracks.map(({ buffer, ...t }) => t) },
  };
  const json = new TextEncoder().encode(JSON.stringify(metadata));
  if (json.length > 65536) fail();
  const header = new Uint8Array(12);
  header.set(new TextEncoder().encode(MAGIC));
  new DataView(header.buffer).setUint32(8, json.length, true);
  // Explicit little-endian samples for a portable archive.
  const parts = [header, json];
  for (const t of e.tracks)
    for (const channel of t.buffer) {
      const bytes = new Uint8Array(channel.byteLength),
        view = new DataView(bytes.buffer);
      for (let i = 0; i < channel.length; i++) view.setFloat32(i * 4, channel[i], true);
      parts.push(bytes);
    }
  return new Blob(parts, { type: 'application/octet-stream' });
}
export function decodeAudioProject(buffer) {
  if (
    !(buffer instanceof ArrayBuffer) ||
    buffer.byteLength < 12 ||
    buffer.byteLength > MAX_PROJECT_BYTES
  )
    fail();
  const view = new DataView(buffer),
    bytes = new Uint8Array(buffer);
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== MAGIC) fail();
  const size = view.getUint32(8, true);
  if (size > 65536 || 12 + size > buffer.byteLength) fail();
  let p;
  try {
    p = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(12, 12 + size)));
  } catch {
    fail();
  }
  if (p?.version !== 1 || !Array.isArray(p.engine?.tracks) || p.engine.tracks.length !== 5) fail();
  let expected = 12 + size;
  for (const t of p.engine.tracks) {
    if (!Number.isInteger(t?.length) || !number(t.length, 0, 192000 * 120)) fail();
    expected += t.length * 8;
  }
  if (expected !== buffer.byteLength) fail();
  let offset = 12 + size;
  for (const t of p.engine.tracks)
    t.buffer = Array.from({ length: 2 }, () => {
      const data = new Float32Array(t.length);
      for (let i = 0; i < data.length; i++) {
        data[i] = view.getFloat32(offset, true);
        offset += 4;
      }
      return data;
    });
  return validateAudioProject(p);
}
