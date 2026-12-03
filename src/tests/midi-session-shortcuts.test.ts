// @vitest-environment happy-dom
import '@angular/compiler';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LoopEngine } from '../app/features/midi/loop-engine';
import { MidiWorkspace } from '../app/features/midi/midi-workspace';
import { MidiRouter } from '../app/features/midi/midi-router';
import { PianoRoll } from '../app/features/midi/piano-roll';
import { shortcut } from '../app/shared/shortcuts';

let vm: MidiWorkspace;
let now = 500;
const disposers: (() => void)[] = [];
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'Worker',
    class {
      terminate() {}
    },
  );
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(MidiRouter.prototype, 'prepareAudio').mockResolvedValue();
  vi.spyOn(MidiRouter.prototype, 'connect').mockResolvedValue();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  now = 500;
  vm = new MidiWorkspace();
  vm.midi.outputId = '';
  vm.metro.outputMode = 'midi';
});
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose());
  vm.ngOnDestroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function dispatch(target: HTMLElement, code: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    code,
    key: code === 'Pause' ? 'Pause' : code.slice(3).toLowerCase(),
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}
function listen(target: EventTarget, handler: (event: KeyboardEvent) => void) {
  const listener = handler as EventListener;
  target.addEventListener('keydown', listener);
  disposers.push(() => target.removeEventListener('keydown', listener));
}

it('group unmute queues own boundaries, cancels remaining/prepared queues, respects immediate mode and freezes with pause', () => {
  const sink = { send: vi.fn(), reset: vi.fn(), resetTrack: vi.fn(), resumeTrack: vi.fn() };
  const engine = new LoopEngine(sink);
  engine.origin = 0;
  engine.reference = 1000;
  Object.assign(engine.tracks[0], { state: 'playing', start: 0, length: 1000 });
  Object.assign(engine.tracks[1], { state: 'playing', start: -1750, length: 4000 });
  engine.toggleAllMuted(100);
  expect(engine.allMuted).toBe(true);
  engine.toggleAllMuted(200);
  expect(engine.tracks.slice(0, 2).map((t) => [t.muted, t.unmuteAt])).toEqual([
    [true, 1000],
    [true, 2250],
  ]);
  expect(engine.tracks.slice(2).every((t) => !t.muted && t.unmuteAt === undefined)).toBe(true);
  expect(engine.unmuteQueued).toBe(true);
  engine.tick(999, 999);
  expect(engine.tracks[0].muted).toBe(true);
  engine.tick(1000, 1000);
  expect(engine.tracks[0].muted).toBe(false);
  expect(engine.tracks[1].muted).toBe(true);
  // Preview the longer loop's boundary, then cancel it before it becomes audible.
  engine.tick(2240, 2260);
  expect(sink.resumeTrack).toHaveBeenCalledWith(1, 2250);
  engine.toggleAllMuted(2245);
  expect(engine.allMuted).toBe(true);
  expect(engine.unmuteQueued).toBe(false);
  expect(sink.resetTrack).toHaveBeenCalledWith(1, 2245);
  engine.tick(2250, 2250);
  expect(engine.allMuted).toBe(true);
  engine.toggleAllMuted(2300);
  engine.pause(2400);
  const queued = engine.tracks[0].unmuteAt!;
  engine.tick(10000);
  expect(engine.tracks[0]).toMatchObject({ muted: true, unmuteAt: queued });
  engine.resume(12400);
  expect(engine.tracks[0].unmuteAt).toBe(queued + 10000);
  engine.tick(queued + 10000, queued + 10000);
  expect(engine.tracks[0].muted).toBe(false);
  expect(engine.tracks[0].start).toBe(10000);
  expect(engine.tracks[1].start).toBe(8250);
  engine.toggleAllMuted(14000);
  engine.unmuteMode = 'immediate';
  engine.toggleAllMuted(14001);
  expect(engine.tracks.every((t) => !t.muted && t.unmuteAt === undefined)).toBe(true);
  // Exact own loop boundary activates immediately; empty tracks never get a queue.
  engine.toggleAllMuted(14999);
  engine.unmuteMode = 'cycle';
  engine.toggleAllMuted(15000);
  expect(engine.tracks[0]).toMatchObject({ muted: false, unmuteAt: undefined });
});

it('live Shift+A uses group action; P and Pause freeze/resume transport without recording or changing plain piano A', async () => {
  listen(window, vm.key);
  const trigger = vi.spyOn(vm, 'trigger').mockResolvedValue();
  const play = vi.spyOn(vm as any, 'playNote').mockImplementation(() => {});
  vm.midi.inputId = 'piano';
  vm.piano.startNote = 60; // At default H3, A is intentionally a gap, not a black key.
  Object.assign(vm.engine.tracks[0], { state: 'playing', start: 0, length: 1000, pianoStart: 60 });
  vm.engine.origin = 0;
  expect(dispatch(document.body, 'KeyA', { shiftKey: true }).defaultPrevented).toBe(true);
  expect(vm.engine.allMuted).toBe(true);
  expect(play).not.toHaveBeenCalled();
  dispatch(document.body, 'KeyA', { shiftKey: true });
  expect(vm.engine.tracks[0]).toMatchObject({ muted: true, unmuteAt: 1000 });
  dispatch(document.body, 'KeyA');
  expect(play).toHaveBeenCalledTimes(1);
  const originalStart = vm.engine.tracks[0].start;
  expect(dispatch(document.body, 'KeyP').defaultPrevented).toBe(true);
  await Promise.resolve();
  expect(vm.engine.paused).toBe(true);
  expect(vm.metro.paused).toBe(true);
  now = 1500;
  expect(dispatch(document.body, 'Pause').defaultPrevented).toBe(true);
  await Promise.resolve();
  expect(vm.engine.paused).toBe(false);
  expect(vm.metro.paused).toBe(false);
  expect(vm.engine.tracks[0].start).toBe(originalStart + 1000);
  expect(vm.engine.tracks[0].unmuteAt).toBe(2000);
  expect(trigger).not.toHaveBeenCalled();
  dispatch(document.body, 'Space', { key: ' ' });
  expect(trigger).toHaveBeenCalledTimes(1);
});

it('editor-local and workspace session shortcuts agree; inputs, dialogs, modifiers, repeats and Audio parser are protected', async () => {
  vm.workspaceView = 'editor';
  listen(window, vm.key);
  const roll = document.createElement('div');
  document.body.append(roll);
  // Exercise the actual local key handler without rendering/initializing an audio device.
  const controller = Object.assign(Object.create(PianoRoll.prototype), {
    workspace: vm,
    alignment: () => null,
    notes: () => [],
    pedalSelection: () => null,
  }) as PianoRoll;
  listen(roll, (e) => controller.key(e));
  const all = vi.spyOn(vm, 'toggleAllMuted');
  const pause = vi.spyOn(vm, 'togglePause');
  const clear = vi.spyOn(vm, 'clear');
  const trigger = vi.spyOn(vm, 'trigger');
  dispatch(roll, 'KeyA', { shiftKey: true });
  expect(all).toHaveBeenCalledTimes(1); // Local stopPropagation prevents a double window action.
  dispatch(roll, 'Pause');
  await Promise.resolve();
  expect(vm.engine.paused).toBe(true);
  dispatch(document.body, 'KeyP');
  await Promise.resolve();
  expect(vm.engine.paused).toBe(false);
  dispatch(roll, 'KeyP');
  await Promise.resolve();
  expect(vm.engine.paused).toBe(true);
  expect(pause).toHaveBeenCalledTimes(3);
  for (const init of [{ repeat: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    dispatch(roll, 'KeyP', init);
    dispatch(roll, 'KeyA', { shiftKey: true, ...init });
  }
  dispatch(roll, 'KeyP', { shiftKey: true });
  for (const tag of ['input', 'select', 'textarea', 'button', 'div']) {
    const input = document.createElement(tag);
    if (tag === 'button') input.setAttribute('role', 'combobox');
    if (tag === 'div') input.setAttribute('contenteditable', '');
    roll.append(input);
    dispatch(input, 'KeyP');
    dispatch(input, 'KeyA', { shiftKey: true });
  }
  for (const property of ['resetOpen', 'settingsOpen', 'timingOpen', 'projectBusy'] as const) {
    vm[property] = true;
    dispatch(roll, 'KeyP');
    dispatch(document.body, 'KeyA', { shiftKey: true });
    vm[property] = false;
  }
  vm.pendingProject = {} as NonNullable<typeof vm.pendingProject>;
  dispatch(roll, 'Pause');
  vm.pendingProject = null;
  const help = document.createElement('div');
  help.className = 'roll-help';
  roll.append(help);
  dispatch(help, 'KeyP');
  expect(all).toHaveBeenCalledTimes(1);
  expect(pause).toHaveBeenCalledTimes(3);
  expect(clear).not.toHaveBeenCalled();
  expect(trigger).not.toHaveBeenCalled();
  // These keys must not enter the Audio workspace's legacy clear fallback.
  for (const [code, shiftKey] of [
    ['KeyA', true],
    ['KeyP', false],
    ['Pause', false],
  ] as const)
    expect(shortcut(new KeyboardEvent('keydown', { code, shiftKey }), false, false)).toBeNull();
});
