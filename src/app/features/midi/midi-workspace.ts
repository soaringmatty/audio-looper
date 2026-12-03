import { MidiTiming } from './midi-timing';
import { audibleNow, outputDelayMs } from '../../shared/audio-presentation';
import { focusPerformance } from '../../shared/ui/performance-focus';
import { Injectable, OnDestroy, signal, computed } from '@angular/core';

import { LoopEngine, Track } from './loop-engine';
import { MidiEditor } from './midi-editor';
import {
  exportMidiProject,
  parseMidiProject,
  restoreMidiProject,
  MidiProject,
  MAX_PROJECT_BYTES,
} from './midi-project';
import { MidiRouter, OutputProfile } from './midi-router';

import { Metronome } from './metronome';
import { PianoController, FULL_PIANO, octaveShortcut, defaultPianoStart } from './piano';
import { targetState, buttonLabel, countdown } from './feedback';
import { shortcut } from '../../shared/shortcuts';
import {
  PROGRAMS,
  PROGRAM_GROUP_NAMES,
  STANDARD_DRUM_KIT,
  instrumentName,
  isDrumProgram,
  DRUM_NAMES,
  outputChannel,
  CLP625_VOICES,
} from './programs';

import { SOUND_BANKS, SoundBankId } from './soundbanks';
import { suggestTempo, TempoCandidate } from '../../shared/tempo';

import {
  readRecordBars,
  saveRecordBars,
  normalizeRecordBars,
  formatBarCount,
} from '../../shared/record-length';
import {
  readWorkspacePreferences,
  saveWorkspacePreferences,
} from '../../shared/workspace-preferences';

@Injectable()
export class MidiWorkspace implements OnDestroy {
  private readonly revision = signal(0);
  // The engine stays mutable and clock-driven. Only its UI boundary is reactive.
  // A revision publishes the same workspace without cloning realtime objects.
  readonly view = computed(
    () => {
      this.revision();
      return this;
    },
    { equal: () => false },
  );
  refresh(): void {
    this.revision.update((value) => value + 1);
  }

  midi = new MidiRouter();
  engine = new LoopEngine(this.midi);
  readonly editor = new MidiEditor(this.engine);
  workspaceView: 'live' | 'editor' = 'live';
  setWorkspaceView(view: 'live' | 'editor'): void {
    // Pure view switch: never select/restart/finish/pause the engine here.
    this.workspaceView = view;
    this.refresh();
  }
  metro = new Metronome(() => this.midi.browser.context);
  piano = new PianoController((data) => this.midi.receive(data));
  get keys() {
    return this.piano.keys;
  }
  fullPiano = FULL_PIANO;
  targetState = targetState;
  buttonLabel = buttonLabel;
  countdown = countdown;
  get pianoVisible(): boolean {
    return this.midi.inputId === 'piano';
  }
  settingsOpen = false;
  timingOpen = false;
  resetOpen = false;
  pendingProject: MidiProject | null = null;
  projectBusy = false;
  private transportBusy = false;
  exportProject(): void {
    try {
      const data = exportMidiProject(this.engine, this.midi.browser.requestedBank);
      const serialized = JSON.stringify(data);
      parseMidiProject(serialized); // Never download a project our own importer would reject.
      const url = URL.createObjectURL(new Blob([serialized], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'midi-loop-' + new Date().toISOString().replace(/[:.]/g, '-') + '.aloop';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      this.warning = 'Projekt konnte nicht exportiert werden.';
    }
    this.refresh();
  }
  async importProject(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.projectBusy) return;
    this.projectBusy = true;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw Error('Projektdatei ist zu groß (maximal 16 MiB).');
      this.pendingProject = parseMidiProject(await file.text());
    } catch (error) {
      this.warning =
        error instanceof SyntaxError
          ? 'Keine gültige JSON-Projektdatei.'
          : String((error as Error).message);
    } finally {
      this.projectBusy = false;
      this.refresh();
    }
  }
  async confirmImportProject(): Promise<void> {
    const project = this.pendingProject;
    if (!project || this.projectBusy || this.transportBusy) return;
    this.projectBusy = true;
    try {
      if (this.midi.outputId === 'browser' && this.midi.browser.bankId !== project.soundBank)
        await this.midi.browser.selectBank(project.soundBank);
      this.release();
      const now = performance.now();
      this.metro.pause();
      restoreMidiProject(this.engine, project, now);
      this.midi.browser.requestedBank = project.soundBank;
      this.signature = `${project.beats}/${project.denominator}`;
      this.syncMetro();
      this.metro.align(now, now);
      this.tempoConfirmed = project.mode === 'tempo';
      this.tempoCandidates = [];
      this.tempoOpen = false;
      this.piano.startNote = this.engine.tracks[project.selected].pianoStart!;
      this.timing.cancel('Projekt geladen.');
      this.warning = '';
      this.pendingProject = null;
    } catch {
      this.warning = 'Projekt konnte nicht geladen werden. Soundbank und Ausgang prüfen.';
    } finally {
      this.projectBusy = false;
      this.refresh();
    }
  }
  async togglePause(): Promise<void> {
    if (this.transportBusy || this.projectBusy) return;
    this.transportBusy = true;
    try {
      if (this.engine.paused) {
        try {
          if (this.midi.outputId === 'browser')
            await this.midi.browser.enable(this.engine.tracks.map((t) => t.program));
          if (this.metro.enabled && this.metro.outputMode === 'laptop')
            await this.metro.context?.resume();
        } catch {
          this.warning = 'Audio konnte nicht fortgesetzt werden.';
          this.refresh();
          return;
        }
        const now = performance.now();
        const delta = now - this.engine.pausedAt!;
        this.release();
        this.metro.resume(delta, now);
        this.metro.setVolume();
        this.engine.resume(now);
      } else {
        this.release(); // Capture releases before freezing; held live notes must not hang.
        this.timing.cancel('Messung bei Pause abgebrochen.');
        this.engine.pause(performance.now());
        this.metro.pause();
      }
      this.refresh();
    } finally {
      this.transportBusy = false;
    }
  }
  stopTransport(): void {
    if (this.transportBusy || this.projectBusy) return;
    this.release();
    const now = performance.now();
    this.engine.finishCaptures(now);
    const project = exportMidiProject(this.engine, this.midi.browser.requestedBank);
    this.metro.pause();
    restoreMidiProject(this.engine, project, now);
    this.syncMetro();
    this.metro.align(now, now);
    this.timing.cancel('Messung bei Stop abgebrochen.');
    this.refresh();
  }
  get showTempoChoice(): boolean {
    return this.tempoCandidates.length > 0 && (!this.tempoConfirmed || this.tempoOpen);
  }
  toggleAllMuted(): void {
    this.engine.toggleAllMuted(this.now());
    this.refresh();
  }
  commonRing = false;
  signature = '4/4';
  settingsTab: 'settings' | 'midi' | 'tempo' | 'help' | 'diagnostics' = 'settings';
  clavinovaVoices = CLP625_VOICES;
  warning = '';
  readonly timing = new MidiTiming();
  useMeasuredMetronome = true;
  diagnosticBusy = false;
  clock = performance.now();
  programs = PROGRAMS.map((name, id) => ({
    id,
    name: `${String(id + 1).padStart(3, '0')} · ${name}`,
  }));
  private worker = new Worker('clock-worker.js');
  private animation = 0;
  programGroups = PROGRAM_GROUP_NAMES.map((name, id) => ({
    name,
    programs: this.programs.slice(id * 8, id * 8 + 8),
  }));
  drumKit = STANDARD_DRUM_KIT;
  instrumentName = instrumentName;
  outputChannel = outputChannel;
  get selectedInstrument(): string {
    return instrumentName(this.engine.tracks[this.engine.selected].program);
  }
  drumLabel(note: number): string {
    return isDrumProgram(this.engine.tracks[this.engine.selected].program)
      ? (DRUM_NAMES[note] ?? '')
      : '';
  }
  soundBanks = SOUND_BANKS;
  get audioState(): 'ready' | 'loading' | 'error' | 'idle' {
    return this.midi.browser.state;
  }
  get audioStatus(): string {
    return {
      ready: 'Audio bereit',
      loading: 'Soundbank lädt',
      error: 'Soundbank-Ladefehler',
      idle: 'Startet beim Spielen',
    }[this.audioState];
  }
  async setSoundBank(id: SoundBankId): Promise<void> {
    this.release();
    try {
      await this.midi.browser.selectBank(id);
      this.warning = '';
    } catch {
      this.warning = this.midi.browser.error;
    }
  }
  instrumentCommitted(id: number): void {
    focusPerformance();
  }
  instrumentGroups(id: number) {
    if (this.midi.clavinova) return [{ name: 'Yamaha CLP-625', programs: this.clavinovaVoices }];
    return this.midi.outputId === 'browser' || id === 4
      ? [
          ...this.programGroups,
          { name: 'Drum Kits', programs: [{ id: this.drumKit, name: 'Standard Drum Kit' }] },
        ]
      : this.programGroups;
  }
  resetVolume(t: Track): void {
    t.volume = 100;
    this.midi.configure(t.id);
  }

  private returnFocus?: HTMLElement;
  tempoOpen = false;
  tempoCandidates: TempoCandidate[] = [];
  tempoConfirmed = false;
  tempoBars = 4;
  tempoSignature = '4/4';
  tempoIndex = -1;
  private waitingNotes = new Map<string, { note: number; track: number }>();
  private pianoPointers = new Map<number, number | null>();
  pianoKeyboardFocus = false;
  get tempoBpm(): number {
    const [beats, denominator] = this.tempoSignature.split('/').map(Number);
    return this.engine.reference
      ? (60000 * this.tempoBars * beats * 4) / denominator / this.engine.reference
      : 0;
  }
  get tempoChoiceLocked(): boolean {
    return this.engine.tracks.some((t) => t.state === 'recording' || t.state === 'armed');
  }
  get canConfirmTempo(): boolean {
    return (
      !!this.engine.reference &&
      Number.isInteger(this.tempoBars) &&
      this.tempoBars >= 1 &&
      this.tempoBars <= 64 &&
      Number.isFinite(this.tempoBpm) &&
      this.tempoBpm >= 30 &&
      this.tempoBpm <= 300 &&
      !this.engine.tracks.some((t) => t.state === 'recording' || t.state === 'armed')
    );
  }
  get displayBpm(): number {
    return Math.round(this.engine.bpm * 100) / 100;
  }
  changeTempo(value: number | string): void {
    const bpm = Number(value);
    const previousBpm = this.engine.bpm;
    const now = this.now();
    // Finish the old lookahead once, including an early laptop click. No MIDI
    // queue clear or re-articulation of held notes is needed at the changeover.
    const pivot = Math.max(
      now,
      this.metro.enabled ? this.metro.cursor : now,
      ...this.engine.tracks.map((t) => t.cursor),
    );
    const appliedAt = this.engine.setTempo(bpm, now, pivot);
    if (appliedAt === undefined) {
      this.refresh();
      return;
    }
    this.metro.tick(now, appliedAt);
    this.timing.cancel('Messung bei Tempoänderung abgebrochen.');
    this.metro.setTempo(bpm, appliedAt);
    this.tempoCandidates = this.tempoCandidates.map((candidate) => ({
      ...candidate,
      bpm: (candidate.bpm * bpm) / previousBpm,
    }));
    this.savePreferences();
    this.refresh();
  }
  get metroPercent(): number {
    return Math.round(this.metro.volume * 100);
  }
  set metroPercent(value: number) {
    this.metro.volume = Math.max(0, Math.min(100, +value)) / 100;
  }
  constructor() {
    readRecordBars('midi').forEach((bars, i) => (this.engine.tracks[i].fixedBars = bars));
    const preferences = readWorkspacePreferences('midi');
    if (preferences.bpm !== undefined) this.engine.bpm = preferences.bpm;
    if (preferences.signature) {
      this.signature = preferences.signature;
      [this.engine.beats, this.engine.denominator] = this.signature.split('/').map(Number);
    }
    if (preferences.metroVolume !== undefined) this.metro.volume = preferences.metroVolume;
    if (preferences.metronomeOutput) this.metro.outputMode = preferences.metronomeOutput;
    this.metro.onMidiBeat = (accent, at, volume) => this.midi.sendMetronome(accent, at, volume);
    this.metro.onMidiStop = () => this.midi.stopMetronome();
    if (preferences.useMeasuredMetronome !== undefined)
      this.useMeasuredMetronome = preferences.useMeasuredMetronome;
    if (preferences.unmuteMode) this.engine.unmuteMode = preferences.unmuteMode;
    if (preferences.afterRecord) this.engine.afterRecord = preferences.afterRecord;
    if (preferences.commonRing !== undefined) this.commonRing = preferences.commonRing;
    if (preferences.startToleranceMs !== undefined)
      this.engine.startToleranceMs = preferences.startToleranceMs;
    this.syncMetro();
    this.midi.engine = this.engine;
    this.midi.onChange = () => {
      if (
        this.metro.outputMode === 'midi' &&
        this.metro.enabled &&
        (this.midi.outputId === 'browser' || !this.midi.outputReady)
      ) {
        this.metro.enabled = false;
        this.metro.onMidiStop();
        this.warning =
          'MIDI-Klick beendet: Kein verbundener MIDI-Ausgang. Bei Bedarf auf Laptop-Klick umstellen.';
      }
      this.timing.setRoute(this.timingRoute());
      this.syncMetronomeAdvance();

      this.refresh();
    };
    this.midi.onLoopPedal = () => {
      if (!this.settingsOpen && !this.timingOpen && !this.resetOpen && !this.pendingProject)
        void this.trigger(this.engine.selected);
    };
    this.midi.onInstrumentChange = (id, program) => this.program(this.engine.tracks[id], program);
    void this.midi.prepareAudio();
    void this.midi.connect();
    this.engine.onFirstFreeLoop = (t) => {
      this.tempoCandidates = suggestTempo(t.length, t.events, this.engine.bpm);
      this.tempoConfirmed = false;
      this.chooseTempo(0);
      this.tempoIndex = -1;
      this.refresh();
    };
    this.midi.onNoteInput = (at) => {
      this.timing.setRoute(this.timingRoute());
      if (!this.metro.enabled || this.engine.busy) this.timing.cancel();
      if (this.timing.input(at)) this.syncMetronomeAdvance();
      this.refresh();
    };
    this.worker.onmessage = () => {
      const now = performance.now();
      if (this.engine.paused) return;
      if (this.engine.busy && now - this.engine.lastTick > 250) {
        this.engine.invalidate(now);
        this.warning = 'Timing-Unterbrechung erkannt. App im Vordergrund lassen.';
      }
      this.engine.tick(now);
      this.syncMetronomeAdvance();
      this.metro.tick(now);
    };
    const frame = () => {
      this.clock = this.now();
      this.refresh();
      this.animation = requestAnimationFrame(frame);
    };
    frame();
    window.addEventListener('blur', this.release);
    window.addEventListener('pagehide', this.pagehide);
    document.addEventListener('visibilitychange', this.visibility);
    document.addEventListener('focusin', this.focusin);
  }
  private dismissedWarning = '';
  get performanceWarning(): string {
    const message =
      this.warning ||
      (this.midi.outputId === 'browser' ? this.midi.browser.error : '') ||
      (this.midi.midiState === 'error' ||
      /fehlgeschlagen|nicht verfügbar|getrennt|keine eindeutige/i.test(this.midi.message)
        ? this.midi.message
        : '');
    return message === this.dismissedWarning ? '' : message;
  }
  dismissWarning(): void {
    this.dismissedWarning = this.performanceWarning;
    this.warning = '';
  }
  openDiagnostics(): void {
    this.midi.trace.record('diagnostics-open-before', { snapshot: this.midi.snapshot() });
    this.midi.trace.checkpoint('diagnostics-open');
    this.openSettings();
    this.settingsTab = 'diagnostics';
  }
  async exportTrace(mark = true): Promise<void> {
    if (this.diagnosticBusy) return;
    this.diagnosticBusy = true;
    try {
      if (mark) {
        this.midi.trace.record('user-reports-stuck-note', { snapshot: this.midi.snapshot() });
        await this.midi.trace.save('incident', 'user-reports-stuck-note');
      }
      const data = await this.midi.trace.exportData();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download =
        'audio-looper-midi-trace-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      this.warning = 'Diagnose-Export fehlgeschlagen. Erneut versuchen.';
    } finally {
      this.diagnosticBusy = false;
      this.refresh();
    }
  }
  openTimingDialog(): void {
    this.release();
    this.timing.setRoute(this.timingRoute());
    this.settingsOpen = false;
    this.timingOpen = true;
  }
  closeTimingDialog(): void {
    this.timing.cancel();
    this.syncMetronomeAdvance();
    this.release();
    this.timingOpen = false;
    this.refresh();
  }
  async startTiming(): Promise<void> {
    if (this.engine.busy) {
      this.timing.message = 'Messung nur bei leeren Spuren starten.';
      return;
    }
    if (!this.metro.enabled) await this.toggleMetro();
    if (!this.metro.enabled) return;
    this.timing.setRoute(this.timingRoute());
    this.syncMetronomeAdvance();
    this.timing.start(
      this.metro.origin,
      ((60000 / this.metro.bpm) * 4) / this.metro.denominator,
      this.now(),
      this.metro.outputMode === 'midi' || this.metro.compensateOutput
        ? 0
        : (outputDelayMs(this.metro.context) ?? 0),
      this.metro.compensateOutput ? this.metro.advanceMs : undefined,
    );
    if (this.settingsOpen) this.closeSettings();
    this.refresh();
  }
  now(): number {
    return this.engine.pausedAt ?? performance.now();
  }
  syncMetronomeAdvance(): void {
    this.metro.compensateOutput =
      this.metro.outputMode === 'laptop' && this.midi.outputId !== 'browser';
    this.metro.setAdvanceOverride(
      this.timing.activeAdvanceMs ??
        (this.useMeasuredMetronome ? this.timing.calibration?.advanceMs : undefined),
    );
  }
  setMeasuredMetronome(enabled: boolean): void {
    this.timing.cancel('Messung bei Änderung der Klickkorrektur abgebrochen.');
    this.useMeasuredMetronome = enabled;
    this.syncMetronomeAdvance();
    this.savePreferences();
  }
  setMetronomeOutput(mode: 'laptop' | 'midi'): void {
    if (mode !== 'laptop' && mode !== 'midi') return;
    this.timing.cancel('Messung bei Metronom-Ausgangswechsel abgebrochen.');
    this.metro.setOutput(mode, this.now());
    this.timing.setRoute(this.timingRoute());
    this.syncMetronomeAdvance();
    this.savePreferences();
  }
  private timingRoute(): string {
    return `${this.midi.inputId}|${this.midi.outputId}${this.metro.outputMode === 'midi' ? '|click:midi' : ''}`;
  }
  resetMetronomeCalibration(): void {
    this.timing.resetCalibration();
    this.syncMetronomeAdvance();
  }
  release = (): void => {
    this.pianoPointers.clear();
    this.waitingNotes.clear();
    this.piano.release();
    this.midi.releaseInput();
    this.engine.clearInputHistory();
  };
  select(id: number): void {
    if (this.engine.selected !== id) {
      this.engine.tracks[this.engine.selected].octave = this.piano.octave;
      this.engine.tracks[this.engine.selected].pianoStart = this.piano.startNote;
      this.engine.select(id, this.now());
      this.release();
      this.piano.startNote =
        this.engine.tracks[id].pianoStart ?? (this.engine.tracks[id].octave + 1) * 12;
    }
  }
  trackReady(id: number): boolean {
    return this.midi.outputId !== 'browser' || this.midi.browser.trackReady(id);
  }
  activateAudio(): void {
    if (this.midi.outputId === 'browser' && !this.midi.browser.ready) void this.midi.enableAudio();
  }
  async trigger(id: number): Promise<void> {
    if (this.engine.paused) {
      await this.togglePause();
      return;
    }
    this.timing.cancel('Messung bei Aufnahmebedienung abgebrochen.');
    this.select(id);
    if (this.midi.outputId === 'browser' && !this.midi.browser.ready) {
      try {
        await this.midi.browser.wake();
      } catch {
        this.warning = 'Audio konnte nicht gestartet werden.';
        return;
      }
    }
    if (!this.trackReady(id)) {
      this.warning = 'Instrument wird vorbereitet. Bitte gleich noch einmal starten.';
      return;
    }
    if (!this.engine.busy) {
      if (this.metro.enabled) this.engine.useMetronome(this.metro.origin);
      else this.engine.useFree();
    }
    this.warning = '';
    this.engine.press(id, this.now());
  }
  press(e: PointerEvent, id: number): void {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus();
    this.trigger(id);
  }
  buttonKey(e: KeyboardEvent, id: number): void {
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this.trigger(e.code === 'Space' ? this.engine.selected : id);
    }
  }
  sessionKey(e: KeyboardEvent): boolean {
    // Opt-in MIDI commands: the shared parser is also used by Audio.
    if (
      e.defaultPrevented ||
      e.repeat ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      this.resetOpen ||
      this.pendingProject ||
      this.projectBusy ||
      this.settingsOpen ||
      this.timingOpen ||
      (e.target as HTMLElement).closest(
        'input,select,textarea,[contenteditable]:not([contenteditable="false"]),[role="combobox"],[role="listbox"],[role="slider"],[role="menu"],[role="tablist"],.roll-help',
      )
    )
      return false;
    const allMute = e.code === 'KeyA' && e.shiftKey;
    const pause = !e.shiftKey && (e.code === 'KeyP' || e.code === 'Pause');
    if (!allMute && !pause) return false;
    e.preventDefault();
    if (allMute) this.toggleAllMuted();
    else void this.togglePause();
    return true;
  }
  key = (e: KeyboardEvent): void => {
    // Performance keys are not focus navigation. Only Tab may expose the
    // outline around the whole piano; playing or selecting tracks must not.
    this.pianoKeyboardFocus = e.key === 'Tab';
    if (this.resetOpen || this.pendingProject) return;
    const target = e.target as HTMLElement;
    if (e.key === 'Escape' && this.tempoOpen && !this.settingsOpen && !this.timingOpen) {
      e.preventDefault();
      this.tempoOpen = false;
      return;
    }
    if (this.settingsOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeSettings();
      }
      if (e.key === 'Tab') this.trapTab(e);
      return;
    }
    if (this.sessionKey(e)) return;
    if (this.workspaceView === 'editor' && !this.timingOpen) {
      // Editor commands are local. Never interpret Delete as clearing a track,
      // or a piano-roll key press as a new live note / recording shortcut.
      if (
        (e.ctrlKey || e.metaKey) &&
        ['z', 'y'].includes(e.key.toLowerCase()) &&
        !target.closest('input,select,textarea')
      ) {
        e.preventDefault();
        if (!e.repeat) {
          if (e.shiftKey || e.key.toLowerCase() === 'y') this.editor.redo();
          else this.editor.undo();
        }
      } else if (e.code === 'Space' && !target.closest('input,select,textarea,button')) {
        e.preventDefault();
        if (!e.repeat) void this.togglePause();
      }
      return;
    }
    const editing = !!target.closest('input,select,textarea,[contenteditable="true"]');
    const pianoNavigation = !target.closest(
      '[role="combobox"],[role="listbox"],[role="slider"],[role="menu"],[role="tablist"]',
    );
    if (
      this.pianoVisible &&
      !editing &&
      pianoNavigation &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)
    ) {
      e.preventDefault();
      if (e.repeat) return;
      const delta = octaveShortcut(e);
      if (delta) {
        e.preventDefault();
        this.shiftOctave(delta);
        return;
      }
      if (['ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
        this.shiftPiano(e.code === 'ArrowLeft' ? -1 : 1);
        return;
      }
    }
    if (
      this.pianoVisible &&
      this.midi.inputId === 'piano' &&
      !editing &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.shiftKey
    ) {
      const key = this.keys.find((k) => k.code === e.code);
      if (key) {
        e.preventDefault();
        if (!e.repeat) this.playNote(e.code, this.piano.note(key.offset));
        return;
      }
    }
    // A calibration dialog permits piano notes, not transport/record shortcuts.
    if (this.timingOpen) return;
    // Space is a performance shortcut throughout the workspace. Enter still
    // activates focused controls; piano buttons handle their own Space locally.
    const action = shortcut(
      e,
      editing,
      (e.code === 'Enter' || e.code === 'NumpadEnter') &&
        !!target.closest('button:not(.track-select)'),
    );
    if (!action) return;
    e.preventDefault();
    if (action.kind === 'select') this.select(action.id);
    else if (action.kind === 'main') this.trigger(this.engine.selected);
    else if (action.kind === 'metro') void this.toggleMetro();
    else if (action.kind === 'muteTrack') this.mute(action.id);
    else if (action.kind === 'mute') this.mute(this.engine.selected);
    else this.clear(this.engine.selected);
  };
  keyup = (e: KeyboardEvent): void => {
    this.waitingNotes.delete(e.code);
    this.piano.up(e.code);
  };
  private playNote(source: string, note: number): void {
    if (this.trackReady(this.engine.selected)) {
      this.piano.downNote(source, note);
      return;
    }
    if (this.midi.outputId !== 'browser') return;
    const request = { note, track: this.engine.selected };
    this.waitingNotes.set(source, request);
    void this.midi.enableAudio().then(() => {
      if (this.waitingNotes.get(source) !== request) return;
      this.waitingNotes.delete(source);
      if (this.engine.selected === request.track && this.trackReady(request.track))
        this.piano.downNote(source, note);
    });
  }
  focusin = (e: FocusEvent): void => {
    if ((e.target as HTMLElement).closest('input,select,textarea,[contenteditable="true"]'))
      this.release();
  };
  pagehide = (): void => {
    this.release();
    this.midi.reset(this.now());
  };
  visibility = (): void => {
    this.timing.cancel('Messung bei Tabwechsel abgebrochen.');
    this.release();
    if (document.hidden) {
      this.midi.reset(this.now());
      if (this.engine.busy) this.warning = 'Hintergrundbetrieb: Timing nicht garantiert.';
    } else {
      if (this.warning === 'Hintergrundbetrieb: Timing nicht garantiert.') this.warning = '';
      this.engine.invalidate(this.now());
    }
  };
  pianoDown(e: PointerEvent, note: number): void {
    if (e.button !== 0) return;
    e.preventDefault();
    this.activateAudio();
    if (this.midi.inputId !== 'piano') return;
    const surface = document.getElementById('piano-surface');
    this.pianoKeyboardFocus = false;
    surface?.focus({ preventScroll: true });
    surface?.setPointerCapture(e.pointerId);
    this.pianoPointers.set(e.pointerId, note);
    this.playNote(`pointer:${e.pointerId}`, note);
  }
  pianoMove(e: PointerEvent): void {
    // Touch keeps its existing per-finger hold. Mouse capture stays on the
    // surface so release outside it is reliable; hit-test the actual key.
    if (e.pointerType !== 'mouse' || !this.pianoPointers.has(e.pointerId)) return;
    if (!(e.buttons & 1)) {
      this.pianoUp(e);
      return;
    }
    const key = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.piano-key');
    const note = key?.closest('#piano-surface') ? Number(key.dataset.note) : null;
    if (this.pianoPointers.get(e.pointerId) === note) return;
    const source = `pointer:${e.pointerId}`;
    this.waitingNotes.delete(source);
    this.piano.up(source);
    this.pianoPointers.set(e.pointerId, note);
    if (note !== null && this.midi.inputId === 'piano') this.playNote(source, note);
  }
  pianoUp(e: PointerEvent): void {
    this.pianoPointers.delete(e.pointerId);
    this.waitingNotes.delete(`pointer:${e.pointerId}`);
    this.piano.up(`pointer:${e.pointerId}`);
  }
  shiftOctave(delta: number): void {
    if (!this.piano.canShiftWhite(delta * 7)) return;
    this.shiftPiano(delta * 7);
  }
  shiftPiano(delta: number): void {
    this.pianoPointers.clear();
    this.waitingNotes.clear();
    this.piano.shiftWhite(delta);
    this.engine.tracks[this.engine.selected].octave = this.piano.octave;
    this.engine.tracks[this.engine.selected].pianoStart = this.piano.startNote;
  }
  pianoKeyboard(e: KeyboardEvent, note: number, down: boolean): void {
    if (e.code !== 'Enter' && e.code !== 'Space') return;
    e.preventDefault();
    e.stopPropagation();
    const source = `accessible:${e.code}:${note}`;
    if (down && !e.repeat && this.midi.inputId === 'piano') this.playNote(source, note);
    else if (!down) {
      this.waitingNotes.delete(source);
      this.piano.up(source);
    }
  }
  setInput(id: string): void {
    this.timing.cancel('Messung bei Eingangswechsel abgebrochen.');
    this.release();
    this.activateAudio();
    void this.midi.selectInput(id);
  }
  setOutput(id: string): void {
    this.timing.cancel('Messung bei Ausgangswechsel abgebrochen.');
    this.release();
    void this.midi.selectOutput(id);
  }
  setProfile(profile: OutputProfile): void {
    this.release();
    this.midi.setProfile(profile);
  }
  monitor(value: boolean): void {
    this.release();
    this.midi.monitor = value;
  }
  program(t: Track, value: number): void {
    if (this.midi.clavinova && !t.length) return;
    this.release();
    this.activateAudio();
    t.program = +value;
    this.engine.invalidateTrack(t.id, this.now());
  }
  clear(id: number): void {
    this.release();
    this.engine.clear(id, this.now());
    if (!this.engine.busy) {
      this.tempoCandidates = [];
      this.tempoConfirmed = false;
      this.tempoOpen = false;
    }
  }
  resetAllTracks(): void {
    this.resetOpen = true;
    this.refresh();
  }
  confirmResetAllTracks(): void {
    if (!this.resetOpen) return;
    this.resetOpen = false;
    for (const t of this.engine.tracks) {
      this.clear(t.id);
      this.setRecordBars(t, null);
      this.resetVolume(t);
      t.pianoStart = defaultPianoStart(isDrumProgram(t.program));
      t.octave = Math.floor(t.pianoStart / 12) - 1;
    }
    this.piano.startNote = this.engine.tracks[this.engine.selected].pianoStart!;
    this.refresh();
  }
  mute(id: number): void {
    this.engine.mute(id, this.now());
  }
  unmuteHint(t: Track): string {
    return t.unmuteAt === undefined
      ? ''
      : `Aktiv in ${Math.max(0, (t.unmuteAt - this.now()) / 1000).toFixed(1)} s`;
  }
  settings(): void {
    this.timing.cancel('Messung bei Tempoänderung abgebrochen.');
    this.engine.bpm = Math.max(30, Math.min(300, Number(this.engine.bpm) || 120));
    this.syncMetro();
    this.savePreferences();
    this.metro.cursor = this.now();
  }
  savePreferences(): void {
    saveWorkspacePreferences('midi', {
      bpm: this.engine.bpm,
      signature: this.signature,
      metroVolume: this.metro.volume,
      afterRecord: this.engine.afterRecord,
      commonRing: this.commonRing,
      startToleranceMs: this.engine.startToleranceMs,
      unmuteMode: this.engine.unmuteMode,
      useMeasuredMetronome: this.useMeasuredMetronome,
      metronomeOutput: this.metro.outputMode,
    });
  }
  setSignature(s: string): void {
    this.signature = s;
    [this.engine.beats, this.engine.denominator] = s.split('/').map(Number);
    this.settings();
  }
  syncMetro(): void {
    this.metro.bpm = this.engine.bpm;
    this.metro.beats = this.engine.beats;
    this.metro.denominator = this.engine.denominator;
  }
  async toggleMetro(): Promise<void> {
    if (
      !this.metro.enabled &&
      this.metro.outputMode === 'midi' &&
      (this.midi.outputId === 'browser' || !this.midi.outputReady)
    ) {
      this.warning =
        'Für den MIDI-Klick einen verbundenen MIDI-Ausgang wählen oder auf Laptop-Klick umstellen.';
      return;
    }
    if (
      !this.metro.enabled &&
      this.engine.busy &&
      this.engine.mode === 'free' &&
      !this.tempoConfirmed
    ) {
      if (!this.engine.reference) {
        this.warning = 'Freie Erstaufnahme zuerst abschließen, danach Tempo-Vorschlag bestätigen.';
        return;
      }
      this.warning = 'Zuerst eine Einteilung in der Tempo-Auswahl wählen.';
      return;
    }
    this.timing.cancel('Messung bei Metronomwechsel abgebrochen.');
    if (this.engine.paused) {
      try {
        await this.metro.toggle(this.now(), this.engine.origin ?? this.now());
      } catch {
        this.warning = 'Metronom: Audiofreigabe prüfen.';
      }
      this.refresh();
      return;
    }
    if (this.metro.outputMode === 'laptop') this.activateAudio();
    this.syncMetronomeAdvance();
    try {
      this.syncMetro();
      const now = this.now();
      if (!this.metro.enabled && this.engine.busy) this.metro.align(this.engine.origin ?? now, now);
      await this.metro.toggle(now, this.engine.origin ?? now, !this.engine.busy);
    } catch {
      this.warning = 'Metronom: Audiofreigabe prüfen.';
    }
  }
  applyTempoChoice(index: number): void {
    if (!this.tempoCandidates[index]) return;
    this.chooseTempo(index);
    void this.confirmTempo();
  }
  setRecordBars(t: Track, value: unknown): void {
    if (t.state !== 'empty') return;
    t.fixedBars = normalizeRecordBars(value);
    saveRecordBars(
      'midi',
      this.engine.tracks.map((t) => t.fixedBars),
    );
  }
  barCount(t: Track): string {
    return t.state === 'recording' || t.state === 'armed'
      ? t.fixedBars
        ? String(t.fixedBars)
        : ''
      : formatBarCount(t.length, t.barDuration);
  }
  autoRemaining(t: Track): number {
    return Math.max(0, ((t.autoEnd ?? this.clock) - this.clock) / 1000);
  }
  chooseTempo(index: number): void {
    this.tempoIndex = Number(index);
    const c = this.tempoCandidates[this.tempoIndex];
    if (c) {
      this.tempoBars = c.bars;
      this.tempoSignature = `${c.beats}/${c.denominator}`;
    }
  }
  async confirmTempo(): Promise<void> {
    const bpm = this.tempoBpm;
    if (
      !this.canConfirmTempo ||
      !Number.isFinite(bpm) ||
      bpm < 30 ||
      bpm > 300 ||
      !Number.isInteger(this.tempoBars) ||
      this.tempoBars < 1 ||
      this.tempoBars > 64
    )
      return;
    this.engine.bpm = bpm;
    [this.engine.beats, this.engine.denominator] = this.tempoSignature.split('/').map(Number);
    this.signature = this.tempoSignature;
    this.tempoConfirmed = true;
    this.engine.mode = 'tempo';
    this.syncMetro();
    this.metro.align(this.engine.origin ?? this.now(), this.now());
    for (const t of this.engine.tracks) if (t.length) t.barDuration = this.engine.bar;
    this.warning = '';
    this.savePreferences();
    this.tempoOpen = false;
    if (this.settingsOpen) this.closeSettings();
    focusPerformance();
    this.refresh();
  }
  panic(): void {
    this.midi.trace.record('panic-before', { snapshot: this.midi.snapshot() });
    this.midi.trace.checkpoint('panic', true);
    this.release();
    this.midi.reset(this.now());
    for (const t of this.engine.tracks) t.cursor = this.now();
    this.warning = 'Hängende Noten beendet. Kommende Loop-Noten spielen weiter.';
  }
  openSettings(tab: 'settings' | 'midi' | 'tempo' | 'help' = 'settings'): void {
    this.release();
    this.settingsTab = tab;
    this.timing.setRoute(this.timingRoute());
    this.returnFocus = document.activeElement as HTMLElement;
    this.settingsOpen = true;
    setTimeout(() => document.querySelector<HTMLButtonElement>('#close-settings')?.focus());
  }
  closeSettings(): void {
    this.settingsOpen = false;
  }
  private trapTab(e: KeyboardEvent): void {
    const elements = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.settings-panel button,.settings-panel select,.settings-panel input,.settings-panel a',
      ),
    ).filter((el) => !(el as HTMLButtonElement).disabled);
    const index = elements.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && index <= 0) {
      e.preventDefault();
      elements.at(-1)?.focus();
    } else if (!e.shiftKey && index === elements.length - 1) {
      e.preventDefault();
      elements[0]?.focus();
    }
  }
  label(t: Track): string {
    return {
      empty: 'Aufnehmen',
      armed: 'Start geplant',
      recording: 'Aufnahme',
      playing: 'Wiedergabe',
      overdub: 'Overdub',
    }[t.state];
  }
  remaining(t: Track): number {
    return Math.max(0, ((t.pending?.at ?? this.clock) - this.clock) / 1000);
  }
  pending(t: Track): string {
    if (t.autoEnd !== undefined)
      return `Danach ${t.autoAction === 'dub' ? 'Overdub' : 'Wiedergabe'}`;
    if (!t.pending) return '';
    return {
      start: '→ Aufnahme ab nächster Grenze',
      finish: 'Ende vorgemerkt',
      dub: '→ Overdub am Loop-Anfang',
      play: '→ Wiedergabe am Loop-Anfang',
    }[t.pending.action];
  }
  progress(t: Track): number {
    const clock = Math.max(
      t.start,
      !this.engine.paused && this.midi.outputId === 'browser'
        ? audibleNow(this.midi.browser.context, this.clock)
        : this.clock,
    );
    if (t.state === 'recording' && t.autoEnd !== undefined)
      return Math.max(0, Math.min(100, ((clock - t.start) / (t.autoEnd - t.start)) * 100));
    if (t.state === 'armed' && this.engine.grid) {
      return this.engine.phase(t, clock, true) * 100;
    }
    return this.engine.phase(t, clock, this.commonRing) * 100;
  }
  duration(t: Track): string {
    const ms = t.length || (t.state === 'recording' ? Math.max(0, this.clock - t.start) : 0);
    return ms ? `${(ms / 1000).toFixed(2)} s` : '—';
  }
  ngOnDestroy(): void {
    this.release();
    this.worker.terminate();
    cancelAnimationFrame(this.animation);
    this.midi.reset(this.now());
    this.midi.trace.dispose();
    void this.midi.browser.dispose();
    if (this.metro.context !== this.midi.browser.context) void this.metro.context?.close();
    window.removeEventListener('blur', this.release);
    window.removeEventListener('pagehide', this.pagehide);
    document.removeEventListener('visibilitychange', this.visibility);
    document.removeEventListener('focusin', this.focusin);
  }
}
