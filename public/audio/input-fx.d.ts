export type InputFxPreset =
  | 'clean'
  | 'bass'
  | 'space'
  | 'echo'
  | 'kick'
  | 'snare'
  | 'hihat'
  | 'crunch'
  | 'robot'
  | 'chorus'
  | 'tune';
export interface InputFxSettings {
  preset: InputFxPreset;
  amount: number;
  bypass: boolean;
  tone: number;
  room: number;
  echoMs: number;
  division: 'quarter' | 'eighth' | 'dotted';
  feedback: number;
  tuneKey: number;
  tuneScale: 'major' | 'minor' | 'chromatic';
  tuneRetuneMs: number;
}
export const INPUT_FX_PRESETS: { id: InputFxPreset; name: string; description: string }[];
export const DEFAULT_INPUT_FX: InputFxSettings;
export function normalizeInputFx(value?: Partial<InputFxSettings> | unknown): InputFxSettings;
export function nearestTuneNote(
  note: number,
  key?: number,
  scale?: InputFxSettings['tuneScale'],
): number;
export class InputFX {
  constructor(rate: number);
  config: InputFxSettings;
  left: number;
  right: number;
  set(config: Partial<InputFxSettings>): void;
  setTiming(bpm: number, synced: boolean): void;
  process(left: number, right: number): void;
  reset(): void;
}
