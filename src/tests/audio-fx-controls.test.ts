// @vitest-environment happy-dom
import '@angular/compiler';
import { it, expect, vi } from 'vitest';
import { AudioWorkspace } from '../app/features/audio/audio-workspace';
import { AudioSession } from '../app/features/audio/audio-session';
import { FX_KEYS, inputFxShortcut } from '../app/features/audio/audio-fx-controls';
import { shortcut } from '../app/shared/shortcuts';
import { INPUT_FX_PRESETS, normalizeInputFx } from '../../public/audio/input-fx.js';

function fixture() {
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: async () => [],
      addEventListener() {},
      removeEventListener() {},
    },
  });
  localStorage.clear();
  document.body.innerHTML = '<main data-performance tabindex="-1"></main>';
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  vi.spyOn(AudioSession.prototype, 'requestDeviceAccess').mockResolvedValue();
  return new AudioWorkspace();
}
function key(
  w: AudioWorkspace,
  code: string,
  key = code,
  options: KeyboardEventInit = {},
  target: HTMLElement = document.body,
) {
  const e = new KeyboardEvent('keydown', {
    code,
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  target.dispatchEvent(e);
  w.key(e);
  return e;
}

it('Audio reserves physical Numpad for FX with all guards, keeps top-row/shared MIDI mappings and drops retired profiles safely', () => {
  const w = fixture();
  const preset = vi.spyOn(w, 'preset');
  const select = vi.spyOn(w, 'select').mockResolvedValue();
  const command = vi.spyOn(w, 'command').mockResolvedValue();
  try {
    expect(INPUT_FX_PRESETS).toHaveLength(11);
    for (const id of ['telephone', 'punch', 'wah', 'wobble'])
      expect(normalizeInputFx({ preset: id }).preset).toBe('clean');
    expect(w.fxGroups.map((g) => g.presets.length)).toEqual([5, 5]);
    for (const [code, id] of Object.entries(FX_KEYS)) {
      const event = key(w, code, code === 'Numpad1' ? 'End' : code);
      expect(w.audio.inputFx.preset).toBe(id);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(select).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
    const input = document.createElement('input');
    document.body.append(input);
    const before = preset.mock.calls.length;
    key(w, 'Numpad7', '7', {}, input);
    for (const options of [
      { repeat: true },
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { shiftKey: true },
    ])
      key(w, 'Numpad1', '1', options);
    for (const property of [
      'settingsOpen',
      'calibrationOpen',
      'fxDetailsOpen',
      'resetOpen',
    ] as const) {
      w[property] = true;
      key(w, 'Numpad7', '7');
      w[property] = false;
    }
    w.working = true;
    key(w, 'Numpad7', '7');
    w.working = false;
    expect(preset.mock.calls.length).toBe(before);
    expect(select).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
    key(w, 'Digit2', '2');
    expect(select).toHaveBeenCalledWith(1);
    key(w, 'Digit3', '#', { shiftKey: true });
    expect(command).toHaveBeenCalledWith('mute', 2);
    expect(
      shortcut(
        { code: 'Numpad1', key: '1', repeat: false, ctrlKey: false, altKey: false, metaKey: false },
        false,
        false,
      ),
    ).toEqual({ kind: 'select', id: 0 });
    expect(
      inputFxShortcut(
        {
          code: 'constructor',
          repeat: false,
          ctrlKey: false,
          altKey: false,
          metaKey: false,
          shiftKey: false,
        },
        false,
      ),
    ).toBeNull();
  } finally {
    w.ngOnDestroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('dialog testing only toggles local monitoring, restores safely, respects visibility shutdown and cancels late activation on close', async () => {
  const w = fixture();
  await w.audio.refreshDevices(); // settle constructor discovery before observing preview-only commands
  const initialize = vi.spyOn(w.audio, 'initialize').mockResolvedValue();
  vi.spyOn(w.audio, 'ready', 'get').mockReturnValue(true);
  const config = vi.spyOn(w.audio, 'config').mockImplementation(() => {});
  const trigger = vi.spyOn(w, 'trigger').mockResolvedValue();
  try {
    w.openFx();
    await w.toggleFxTest();
    expect(w.audio.monitor).toBe(true);
    w.closeFx();
    expect(w.audio.monitor).toBe(false);
    w.audio.monitor = true;
    w.openFx();
    await w.toggleFxTest();
    expect(w.audio.monitor).toBe(false);
    w.closeFx();
    expect(w.audio.monitor).toBe(true);
    w.openFx();
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    w.closeFx();
    expect(w.audio.monitor).toBe(false);
    let resolve!: () => void;
    initialize.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          resolve = r;
        }),
    );
    w.openFx();
    const pending = w.toggleFxTest();
    expect(w.fxTestBusy).toBe(true);
    w.closeFx();
    resolve();
    await pending;
    expect(w.audio.monitor).toBe(false);
    expect(w.fxTestBusy).toBe(false);
    initialize.mockRejectedValueOnce(Error('Permission denied'));
    w.openFx();
    await w.toggleFxTest();
    expect(w.audio.error).toContain('denied');
    w.closeFx();
    expect(w.audio.monitor).toBe(false);
    expect(trigger).not.toHaveBeenCalled();
    expect(config.mock.calls.every(([c]) => Object.keys(c).every((k) => k === 'monitor'))).toBe(
      true,
    );
  } finally {
    w.ngOnDestroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
