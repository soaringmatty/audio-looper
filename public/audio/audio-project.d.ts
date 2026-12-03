export interface AudioProjectTrack {
  start: number;
  length: number;
  volume: number;
  muted: boolean;
  fixedBars: number | null;
  barDuration: number | null;
  buffer: [Float32Array, Float32Array];
}
export interface AudioProject {
  version: 1;
  engine: {
    rate: number;
    origin: number | null;
    reference: number;
    mode: 'free' | 'tempo';
    bpm: number;
    beats: number;
    denominator: number;
    barDuration: number;
    selected: number;
    tracks: AudioProjectTrack[];
  };
  ui: Record<string, any>;
}
export const MAX_PROJECT_BYTES: number;
export function validateAudioProject(p: unknown): AudioProject;
export function encodeAudioProject(p: AudioProject): Blob;
export function decodeAudioProject(buffer: ArrayBuffer): AudioProject;
