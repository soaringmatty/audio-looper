import { InputFxPreset } from '../../../../public/audio/input-fx.js';
export const FX_GROUPS: { label: string; ids: InputFxPreset[] }[] = [
  { label: 'Soundeffekte', ids: ['kick', 'snare', 'hihat', 'bass', 'crunch'] },
  { label: 'Stimme & Raum', ids: ['space', 'chorus', 'echo', 'robot', 'tune'] },
];
export const FX_KEY_LABELS: Record<InputFxPreset, string> = {
  clean: '0',
  kick: '7',
  snare: '8',
  hihat: '9',
  bass: '4',
  crunch: '5',
  robot: '6',
  space: '1',
  chorus: '2',
  echo: '3',
  tune: ',',
};
export const FX_KEYS: Readonly<Record<string, InputFxPreset>> = Object.freeze({
  Numpad0: 'clean',
  Numpad7: 'kick',
  Numpad8: 'snare',
  Numpad9: 'hihat',
  Numpad4: 'bass',
  Numpad5: 'crunch',
  Numpad6: 'robot',
  Numpad1: 'space',
  Numpad2: 'chorus',
  Numpad3: 'echo',
  NumpadDecimal: 'tune',
  NumpadComma: 'tune',
});
export function inputFxShortcut(
  e: Pick<KeyboardEvent, 'code' | 'repeat' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>,
  editing: boolean,
): InputFxPreset | null {
  if (editing || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return null;
  return Object.hasOwn(FX_KEYS, e.code) ? FX_KEYS[e.code] : null;
}
