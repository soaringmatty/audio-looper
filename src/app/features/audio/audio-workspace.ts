import { focusPerformance } from '../../shared/ui/performance-focus';
import { audibleNow } from '../../shared/audio-presentation';
import { Injectable, OnDestroy, signal, computed } from '@angular/core';

import { AudioSession } from './audio-session';
import {
  AudioProject,
  MAX_PROJECT_BYTES,
  encodeAudioProject,
  decodeAudioProject,
} from '../../../../public/audio/audio-project.js';
import { downloadAudioFile, resampleAudioProject } from './audio-project';
import { AudioTrackState, loopPosition } from '../../../../public/audio/pcm-engine.js';

import { shortcut } from '../../shared/shortcuts';
import { FX_GROUPS, FX_KEYS, FX_KEY_LABELS, inputFxShortcut } from './audio-fx-controls';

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
import { suggestTempo, TempoCandidate } from '../../shared/tempo';
import { INPUT_FX_PRESETS, InputFxPreset } from '../../../../public/audio/input-fx.js';
@Injectable()
export class AudioWorkspace implements OnDestroy {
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

  audio = new AudioSession();
  settingsOpen = false;
  resetOpen = false;
  settingsTab = 'audio';
  working = false;
  pendingProject: AudioProject | null = null;
  get projectLocked(): boolean {
    return (
      this.working ||
      this.audio.recording.active ||
      this.audio.recording.stopping ||
      this.audio.connecting ||
      this.calibrationOpen ||
      this.s.captureBusy ||
      this.s.tracks.some((t) => t.unmuteAt !== undefined) ||
      (this.s.busy && !this.s.paused)
    );
  }
  async saveProject(): Promise<void> {
    if (this.projectLocked) return;
    this.working = true;
    this.refresh();
    try {
      const engine = await this.audio.exportProjectEngine();
      const [beats, denominator] = this.signature.split('/').map(Number);
      if (!this.audio.node)
        Object.assign(engine, { bpm: this.bpm, beats, denominator, selected: this.selected });
      const project: AudioProject = {
        version: 1,
        engine,
        ui: {
          master: this.audio.master,
          monitorVolume: this.audio.monitorVolume,
          metroVolume: this.metroVolume,
          afterRecord: this.afterRecord,
          unmuteMode: this.unmuteMode,
          commonRing: this.commonRing,
          recordBars: this.recordBars,
          inputFx: this.audio.inputFx,
        },
      };
      downloadAudioFile(encodeAudioProject(project), 'Audio-Looper.audioloop');
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    } finally {
      this.working = false;
      this.refresh();
    }
  }
  async togglePerformanceRecording(): Promise<void> {
    if (this.audio.recording.active) {
      await this.audio.recording.stop();
      this.refresh();
      return;
    }
    if (
      this.working ||
      this.calibrationOpen ||
      this.audio.calibrationActive ||
      this.audio.recording.stopping
    )
      return;
    this.working = true;
    this.refresh();
    try {
      await this.audio.initialize(!this.audio.performanceMic, false);
      this.settings();
      this.audio.recording.start(this.audio.context!, this.audio.node!);
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    } finally {
      this.working = false;
      this.refresh();
    }
  }
  savePerformanceRecording(): void {
    const blob = this.audio.recording.blob;
    if (!blob) return;
    const extension = blob.type.includes('ogg')
      ? 'ogg'
      : blob.type.includes('mp4')
        ? 'm4a'
        : 'webm';
    downloadAudioFile(blob, `Audio-Performance.${extension}`);
  }
  async chooseProject(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = '';
    if (!file || this.projectLocked) return;
    this.working = true;
    this.refresh();
    try {
      if (file.size > MAX_PROJECT_BYTES) throw Error('Audio-Projekt ist größer als 512 MiB.');
      this.pendingProject = decodeAudioProject(await file.arrayBuffer());
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    } finally {
      this.working = false;
      this.refresh();
    }
  }
  async confirmLoadProject(): Promise<void> {
    const p = this.pendingProject;
    if (!p || this.projectLocked) return;
    this.pendingProject = null;
    this.working = true;
    this.refresh();
    try {
      // Create output engine without microphone or audience start; preserve old PCM until commit.
      await this.audio.initialize(true);
      await resampleAudioProject(p, this.audio.context!.sampleRate);
      await this.audio.loadProject(p);
      const u = p.ui;
      this.bpm = p.engine.bpm;
      this.signature = `${p.engine.beats}/${p.engine.denominator}`;
      this.selected = p.engine.selected;
      this.audio.master = u.master;
      this.audio.monitorVolume = u.monitorVolume;
      this.metroVolume = u.metroVolume;
      this.afterRecord = u.afterRecord;
      this.unmuteMode = u.unmuteMode;
      this.commonRing = u.commonRing;
      this.recordBars = u.recordBars.slice();
      this.audio.updateInputFx(u.inputFx);
      this.settings();
      saveRecordBars('audio', this.recordBars);
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    } finally {
      this.working = false;
      this.refresh();
      focusPerformance();
    }
  }
  calibrationOpen = false;
  calibrationReady = false;
  private calibrationFocus?: HTMLElement;
  fxDetailsOpen = false;
  fxPresets = INPUT_FX_PRESETS;
  readonly tuneKeys = [
    'C',
    'C♯ / D♭',
    'D',
    'D♯ / E♭',
    'E',
    'F',
    'F♯ / G♭',
    'G',
    'G♯ / A♭',
    'A',
    'B♭ / A♯',
    'H / B',
  ];
  readonly fxGroups = FX_GROUPS.map((group) => ({
    label: group.label,
    presets: group.ids.map((id) => INPUT_FX_PRESETS.find((p) => p.id === id)!),
  }));
  readonly fxKeyLabels = FX_KEY_LABELS;
  fxTestBusy = false;
  private fxPreviewRun = 0;
  private fxMonitorBefore = false;
  private fxMonitorEpoch = 0;
  private fxMonitorTouched = false;
  private fxFocus?: HTMLElement;
  selected = 0;
  bpm = 120;
  signature = '4/4';
  metroVolume = 0.4;
  unmuteMode: 'cycle' | 'immediate' = 'cycle';
  afterRecord: 'dub' | 'play' = 'dub';
  commonRing = false;
  tempoBars = 4;
  tempoSignature = '4/4';
  recordBars = readRecordBars('audio');
  tempoOpen = false;
  tempoIndex = -1;
  candidates: TempoCandidate[] = [];
  private reference = 0;
  private focus?: HTMLElement;
  midiAccess?: MIDIAccess;
  midiInputs: MIDIInput[] = [];
  midiInput = '';
  pedalEnabled = true;
  private held = new Set<string>();
  private pedalDown = false;
  internalClipping = false;
  audienceClipping = false;
  private clippingTimers: Partial<
    Record<'internalClipping' | 'audienceClipping', ReturnType<typeof setTimeout>>
  > = {};
  private holdClipping(key: 'internalClipping' | 'audienceClipping', peak: number): void {
    if (peak < 1) return;
    this[key] = true;
    clearTimeout(this.clippingTimers[key]);
    this.clippingTimers[key] = setTimeout(() => {
      this[key] = false;
      delete this.clippingTimers[key];
      this.refresh();
    }, 1000);
  }
  midiStatus = 'Optional: MIDI-Pedal verbinden';
  constructor() {
    const { master, monitorVolume, ...preferences } = readWorkspacePreferences('audio');
    Object.assign(this, preferences);
    if (master !== undefined) this.audio.master = master;
    if (monitorVolume !== undefined) this.audio.monitorVolume = monitorVolume;
    this.audio.onChange = () => {
      const s = this.audio.state;
      this.holdClipping('internalClipping', s.outputPeak);
      this.holdClipping('audienceClipping', s.performancePeak);
      if (s.reference !== this.reference) {
        this.reference = s.reference;
        this.candidates =
          s.reference && s.mode === 'free'
            ? suggestTempo((s.reference / s.rate) * 1000, [], this.bpm)
            : [];
        this.tempoOpen = false;
        this.tempoIndex = -1;
        if (this.candidates.length) {
          this.tempoBars = this.candidates[0].bars;
          this.tempoSignature = `${this.candidates[0].beats}/${this.candidates[0].denominator}`;
        }
      }
      this.refresh();
    };
    window.addEventListener('pagehide', this.pagehide);
    window.addEventListener('beforeunload', this.beforeUnload);
    document.addEventListener('visibilitychange', this.visibility);
    void this.audio.requestDeviceAccess();
  }
  get s() {
    return this.audio.state;
  }
  get displayBpm() {
    return Math.round(this.bpm * 100) / 100;
  }
  set displayBpm(value: number) {
    this.bpm = value;
  }
  get metroPercent(): number {
    return Math.round(this.metroVolume * 200);
  }
  set metroPercent(value: number) {
    this.metroVolume = Math.max(0, Math.min(100, +value)) / 200;
  }
  get locked() {
    return this.s.busy || this.s.calibrating || this.working || this.audio.connecting;
  }
  get routeLocked() {
    return this.audio.routeLocked || this.working;
  }
  get fxLocked() {
    return (
      this.working || this.audio.connecting || this.calibrationOpen || this.audio.calibrationActive
    );
  }
  get fxDescription() {
    return this.fxPresets.find((p) => p.id === this.audio.inputFx.preset)?.description ?? '';
  }
  get toneLabel() {
    return {
      clean: '',
      bass: 'Bass: rund ↔ präsent',
      space: 'Hall: dunkel ↔ hell',
      echo: 'Wiederholungen: dunkel ↔ hell',
      kick: 'Kick: tief ↔ präsent',
      snare: 'Snare: dunkel ↔ knackig',
      hihat: 'Hi-Hat: weich ↔ hell',
      crunch: 'Auflösung: grob ↔ fein',
      robot: 'Robot-Frequenz: tief ↔ hoch',
      chorus: 'Chorus: langsam ↔ schnell',
      tune: 'Tonhöhenkorrektur: weich ↔ hart',
    }[this.audio.inputFx.preset];
  }
  get echoSynced() {
    return this.s.mode === 'tempo' || this.s.metro;
  }
  get echoTimeMs() {
    const factor =
      this.audio.inputFx.division === 'eighth'
        ? 0.5
        : this.audio.inputFx.division === 'dotted'
          ? 0.75
          : 1;
    return this.echoSynced ? (60000 / this.s.bpm) * factor : this.audio.inputFx.echoMs;
  }
  preset(preset: InputFxPreset): void {
    if (this.fxLocked) return;
    this.audio.updateInputFx({ preset });
  }
  openFx(): void {
    if (this.fxLocked || this.fxDetailsOpen) return;
    this.fxPreviewRun++;
    this.fxMonitorBefore = this.audio.monitor;
    this.fxMonitorEpoch = this.audio.monitorSafetyEpoch;
    this.fxMonitorTouched = false;
    this.fxFocus = document.activeElement as HTMLElement;
    this.fxDetailsOpen = true;
    setTimeout(() => document.getElementById('close-input-fx')?.focus());
  }
  closeFx(): void {
    if (!this.fxDetailsOpen) return;
    this.fxPreviewRun++;
    if (this.fxMonitorTouched) {
      this.audio.monitor =
        this.fxMonitorBefore &&
        this.fxMonitorEpoch === this.audio.monitorSafetyEpoch &&
        this.audio.ready &&
        !document.hidden;
      this.audio.config({ monitor: this.audio.monitor });
    }
    this.fxTestBusy = false;
    this.fxDetailsOpen = false;
    focusPerformance();
  }
  async toggleFxTest(): Promise<void> {
    if (!this.fxDetailsOpen || this.fxTestBusy || this.fxLocked) return;
    const run = this.fxPreviewRun,
      enabled = !this.audio.monitor;
    this.fxTestBusy = true;
    this.fxMonitorTouched = true;
    try {
      if (enabled) await this.audio.initialize();
      if (run !== this.fxPreviewRun || !this.fxDetailsOpen) return;
      if (enabled && (!this.audio.ready || document.hidden))
        throw Error('Audio zuerst aktivieren und im Vordergrund testen.');
      this.audio.monitor = enabled;
      this.audio.config({ monitor: enabled });
    } catch (e) {
      if (run === this.fxPreviewRun) this.audio.error = String((e as Error).message ?? e);
    } finally {
      if (run === this.fxPreviewRun) this.fxTestBusy = false;
      this.refresh();
    }
  }
  get tempoBpm() {
    const [b, d] = this.tempoSignature.split('/').map(Number);
    return this.s.reference
      ? (60 * this.s.rate * this.tempoBars * b * 4) / d / this.s.reference
      : 0;
  }
  get tempoChoiceLocked() {
    return (
      this.s.calibrating ||
      this.working ||
      this.audio.connecting ||
      this.s.tracks.some((t) => t.state === 'recording' || t.state === 'armed')
    );
  }
  get canConfirm() {
    return (
      !!this.s.reference &&
      !this.s.calibrating &&
      !this.working &&
      !this.audio.connecting &&
      Number.isInteger(this.tempoBars) &&
      this.tempoBars >= 1 &&
      this.tempoBars <= 64 &&
      this.tempoBpm >= 30 &&
      this.tempoBpm <= 300 &&
      !this.s.tracks.some((t) => t.state === 'recording' || t.state === 'armed')
    );
  }
  async select(id: number): Promise<void> {
    if (this.working || this.calibrationOpen) return;
    this.working = true;
    try {
      if (await this.audio.selectTrack(id)) this.selected = id;
    } finally {
      this.working = false;
      this.refresh();
    }
  }
  async trigger(id: number): Promise<void> {
    if (this.working || this.audio.connecting || this.calibrationOpen) return;
    this.working = true;
    try {
      if (!(await this.audio.selectTrack(id))) return;
      this.selected = id;
      await this.audio.initialize();
      this.settings();
      await this.audio.press(id, this.recordBars[id]);
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    } finally {
      this.working = false;
      this.refresh();
    }
  }
  async command(type: string, id?: number): Promise<void> {
    this.audio.error = '';
    if (type === 'mute' && id !== undefined && !this.audio.node) {
      this.s.tracks[id].muted = !this.s.tracks[id].muted;
      this.refresh();
      return;
    }
    if (type === 'clear' && id !== undefined && this.s.tracks[id].state === 'empty') {
      this.refresh();
      return;
    }
    try {
      await this.audio.send({
        type,
        id,
        ...(['mute', 'allMute'].includes(type) ? { unmuteMode: this.unmuteMode } : {}),
      });
    } catch (e) {
      this.audio.error = String(e);
    }
    this.refresh();
  }
  get allMuted(): boolean {
    return this.s.tracks.every((t) => t.muted);
  }
  get unmuteQueued(): boolean {
    return this.s.tracks.some((t) => t.unmuteAt !== undefined);
  }
  get transportLocked(): boolean {
    return this.working || this.audio.connecting || this.audio.discovering || this.calibrationOpen;
  }
  async togglePause(): Promise<void> {
    if (this.transportLocked) return;
    this.working = true;
    try {
      const activate = !this.audio.playbackReady;
      await this.audio.initialize(!!this.audio.node && !this.audio.stream?.active);
      this.settings();
      await this.audio.send({ type: activate || this.s.paused ? 'resume' : 'pause' });
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    } finally {
      this.working = false;
      this.refresh();
    }
  }
  async stopTransport(): Promise<void> {
    if (this.transportLocked || !this.audio.node) return;
    this.working = true;
    try {
      await this.audio.initialize();
      await this.audio.send({ type: 'stop' });
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    } finally {
      this.working = false;
      this.refresh();
    }
  }
  async toggleAllMuted(): Promise<void> {
    if (this.transportLocked) return;
    if (!this.audio.node) {
      const mute = this.unmuteQueued || !this.allMuted;
      this.s.tracks.forEach((t) => {
        t.muted = mute;
        t.unmuteAt = undefined;
      });
      this.refresh();
    } else await this.command('allMute');
  }
  async toggleMonitor(): Promise<void> {
    try {
      if (this.audio.monitor && !this.audio.ready) {
        // Open the requested output before sending live input to it.
        this.audio.monitor = false;
        await this.audio.initialize();
        if (!this.audio.ready) throw Error('Audio zuerst aktivieren.');
        this.audio.monitor = true;
      }
      this.settings();
    } catch (e) {
      this.audio.monitor = false;
      this.audio.error = String((e as Error).message ?? e);
    }
    this.refresh();
  }
  resetAllTracks(): void {
    this.resetOpen = true;
    this.refresh();
  }
  async confirmResetAllTracks(): Promise<void> {
    if (!this.resetOpen) return;
    this.resetOpen = false;
    this.audio.error = '';
    try {
      for (const t of this.s.tracks) {
        if (t.state !== 'empty') await this.audio.send({ type: 'clear', id: t.id });
        if (this.audio.node) await this.audio.send({ type: 'volume', id: t.id, value: 1 });
        t.volume = 1;
      }
      this.recordBars.fill(null);
      saveRecordBars('audio', this.recordBars);
      this.audio.updateInputFx({ preset: 'clean' }, true);
    } catch (e) {
      this.audio.error = String(e);
    }
    this.refresh();
  }
  async toggleMetro(): Promise<void> {
    if (this.s.busy && this.s.mode === 'free' && !this.s.metro) {
      this.audio.error = this.s.reference
        ? 'Zuerst eine Einteilung in der Tempo-Auswahl wählen.'
        : 'Freie Erstaufnahme zuerst abschließen.';
      return;
    }
    try {
      await this.audio.initialize();
      this.settings();
      await this.audio.send({ type: 'metro' });
    } catch (e) {
      this.audio.error = String((e as Error).message ?? e);
    }
    this.refresh();
  }
  settings(): void {
    this.bpm = Math.max(30, Math.min(300, Number(this.bpm) || 120));
    const [beats, denominator] = this.signature.split('/').map(Number);
    this.savePreferences();
    this.audio.config({
      bpm: this.bpm,
      beats,
      denominator,
      metroVolume: this.metroVolume,
      afterRecord: this.afterRecord,
      monitor: this.audio.monitor,
      monitorVolume: this.audio.monitorVolume,
      master: this.audio.master,
      channels: this.audio.channels,
      selected: this.selected,
    });
  }
  savePreferences(): void {
    saveWorkspacePreferences('audio', {
      bpm: this.bpm,
      signature: this.signature,
      metroVolume: this.metroVolume,
      master: this.audio.master,
      monitorVolume: this.audio.monitorVolume,
      afterRecord: this.afterRecord,
      commonRing: this.commonRing,
      unmuteMode: this.unmuteMode,
    });
  }
  async channelChange(value: string): Promise<void> {
    await this.audio.changeChannels(value);
  }
  async confirmTempo(): Promise<void> {
    if (!this.canConfirm) return;
    const [beats, denominator] = this.tempoSignature.split('/').map(Number);
    try {
      const bpm = this.tempoBpm;
      await this.audio.send({ type: 'tempo', bpm, beats, denominator, bars: this.tempoBars });
      this.bpm = bpm;
      this.signature = this.tempoSignature;
      this.audio.error = '';
      this.savePreferences();
      this.tempoOpen = false;
      if (this.settingsOpen) this.closeSettings();
    } catch (e) {
      this.audio.error = String(e);
    }
    this.refresh();
  }
  applyTempoChoice(index: number): void {
    if (!this.candidates[index]) return;
    this.chooseTempo(index);
    void this.confirmTempo();
  }
  setRecordBars(t: AudioTrackState, value: unknown): void {
    if (t.state !== 'empty') return;
    this.recordBars[t.id] = normalizeRecordBars(value);
    saveRecordBars('audio', this.recordBars);
  }
  barCount(t: AudioTrackState): string {
    return t.state === 'recording' || t.state === 'armed'
      ? t.fixedBars
        ? String(t.fixedBars)
        : ''
      : formatBarCount(t.length, t.barDuration);
  }
  unmuteRemaining(t: AudioTrackState): number {
    return Math.max(0, ((t.unmuteAt ?? this.s.frame) - this.s.frame) / this.s.rate);
  }
  autoRemaining(t: AudioTrackState): number {
    return Math.max(0, ((t.autoEnd ?? this.s.frame) - this.s.frame) / this.s.rate);
  }
  selectCard(event: MouseEvent, id: number): void {
    if (
      !(event.target as HTMLElement).closest('button,input,select,label,a') &&
      id !== this.selected
    )
      void this.select(id);
  }
  chooseTempo(index: number): void {
    this.tempoIndex = +index;
    const c = this.candidates[this.tempoIndex];
    if (c) {
      this.tempoBars = c.bars;
      this.tempoSignature = `${c.beats}/${c.denominator}`;
    }
  }
  target(t: AudioTrackState): string {
    return t.pending
      ? t.pending.action === 'start'
        ? 'recording'
        : t.pending.action === 'dub'
          ? 'overdub'
          : 'playing'
      : t.state;
  }
  label(t: AudioTrackState): string {
    if (t.state === 'overdub' && t.pending?.action === 'play') return 'Overdub → Wiedergabe';
    return (
      {
        empty: 'Aufnehmen',
        armed: 'Aufnahme',
        recording: 'Aufnahme',
        playing: 'Wiedergabe',
        overdub: 'Overdub',
      } as Record<string, string>
    )[this.target(t)];
  }
  remaining(t: AudioTrackState): number {
    return Math.max(0, ((t.pending?.at ?? this.s.frame) - this.s.frame) / this.s.rate);
  }
  progress(t: AudioTrackState): number {
    const now = performance.now();
    const frame =
      this.s.frame -
      (this.s.paused ? 0 : ((now - audibleNow(this.audio.context, now)) * this.s.rate) / 1000);
    if (t.state === 'recording' && t.autoEnd !== undefined)
      return Math.max(0, Math.min(100, ((frame - t.start) / (t.autoEnd - t.start)) * 100));
    const len = this.commonRing
      ? this.s.mode === 'tempo'
        ? this.s.barDuration
        : this.s.reference
      : t.length;
    const start = this.commonRing ? (this.s.origin ?? t.start) : t.start;
    return len ? (loopPosition(frame, start, len) / len) * 100 : 0;
  }
  duration(t: AudioTrackState): string {
    const frames = t.length || (t.state === 'recording' ? this.s.frame - t.start : 0);
    return frames ? `${(frames / this.s.rate).toFixed(2)} s` : '—';
  }
  hint(t: AudioTrackState): string {
    if (t.unmuteAt !== undefined)
      return `Aktiv in ${Math.max(0, (t.unmuteAt - this.s.frame) / this.s.rate).toFixed(1)} s`;
    return t.autoEnd !== undefined
      ? `Danach ${t.autoAction === 'dub' ? 'Overdub' : 'Wiedergabe'}`
      : t.pending
        ? `${t.state === 'overdub' && t.pending.action === 'play' ? 'Ende am Loop-Ende' : 'Vorgemerkt'} · in ${this.remaining(t).toFixed(1)} s`
        : t.draining
          ? 'Aufnahme-Nachlauf wird übernommen'
          : t.state === 'overdub' && this.selected !== t.id
            ? 'Eingang auf anderer Spur'
            : '';
  }
  peak(value: number): string {
    return value > 0 ? `${Math.max(-60, 20 * Math.log10(value)).toFixed(0)} dBFS` : '−∞ dBFS';
  }
  resetVolume(t: AudioTrackState): void {
    this.volume(t, 1);
  }
  volume(t: AudioTrackState, value: number): void {
    if (!Number.isFinite(+value)) return;
    value = Math.max(0, Math.min(1.5, +value));
    if (!this.audio.node) {
      t.volume = +value;
      this.refresh();
      return;
    }
    void this.audio.send({ type: 'volume', id: t.id, value: +value }).catch((e) => {
      this.audio.error = String(e);
    });
  }
  openSettings(tab = 'audio'): void {
    this.settingsTab = tab;
    this.focus = document.activeElement as HTMLElement;
    this.settingsOpen = true;
    setTimeout(() => document.getElementById('close-audio-settings')?.focus());
  }
  closeSettings(): void {
    this.settingsOpen = false;
    focusPerformance();
  }
  openCalibration(method: 'tap' | 'loopback' = 'tap'): void {
    this.calibrationFocus = this.settingsOpen
      ? (document.getElementById('main-calibrate') ?? undefined)
      : (document.activeElement as HTMLElement);
    this.settingsOpen = false;
    this.calibrationReady = false;
    this.audio.calibration = {
      phase: 'idle',
      method,
      message: '',
      suggested: this.audio.compensationMs,
    };
    this.calibrationOpen = true;
    setTimeout(() => document.getElementById('close-calibration')?.focus());
  }
  async closeCalibration(): Promise<void> {
    await this.audio.cancelCalibration();
    this.calibrationOpen = false;
    focusPerformance();
    this.refresh();
  }
  async startCalibration(): Promise<void> {
    await this.audio.startCalibration(this.audio.calibration.method);
    this.refresh();
  }
  acceptCalibration(): void {
    this.audio.acceptCalibration();
    void this.closeCalibration();
  }
  async connectMidi(): Promise<void> {
    try {
      if (!navigator.requestMIDIAccess) throw Error('Web MIDI nicht verfügbar.');
      this.midiAccess ??= await navigator.requestMIDIAccess();
      this.midiAccess.onstatechange = () => {
        this.midiInputs = [...this.midiAccess!.inputs.values()];
        this.bindMidi();
        this.refresh();
      };
      this.midiInputs = [...this.midiAccess.inputs.values()];
      this.midiInput = this.midiInputs[0]?.id ?? '';
      this.bindMidi();
      this.midiStatus = this.midiInputs.length ? 'MIDI-Pedal bereit' : 'Kein MIDI-Eingang gefunden';
    } catch (e) {
      this.midiStatus = String((e as Error).message ?? e);
    }
    this.refresh();
  }
  bindMidi(): void {
    this.held.clear();
    this.pedalDown = false;
    for (const input of this.midiInputs)
      input.onmidimessage = input.id === this.midiInput ? this.pedal : null;
  }
  private pedal = (event: MIDIMessageEvent): void => {
    const data = event.data;
    if (!data || !this.pedalEnabled || (data[0] & 240) !== 176 || data[1] !== 67) return;
    const key = String(data[0] & 15);
    if (data[2] >= 64) this.held.add(key);
    else if (data[2] <= 32) this.held.delete(key);
    const down = this.held.size > 0;
    if (
      down &&
      !this.pedalDown &&
      !this.settingsOpen &&
      !this.calibrationOpen &&
      !this.fxDetailsOpen &&
      !this.resetOpen &&
      !this.pendingProject
    )
      void this.trigger(this.selected);
    this.pedalDown = down;
  };
  key = (e: KeyboardEvent): void => {
    if (this.working || this.resetOpen || this.pendingProject) return;
    if (
      e.key === 'Escape' &&
      this.tempoOpen &&
      !this.settingsOpen &&
      !this.calibrationOpen &&
      !this.fxDetailsOpen
    ) {
      e.preventDefault();
      this.tempoOpen = false;
      return;
    }
    if (this.settingsOpen || this.calibrationOpen || this.fxDetailsOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.fxDetailsOpen) this.closeFx();
        else if (this.calibrationOpen) void this.closeCalibration();
        else this.closeSettings();
      }
      if (e.key === 'Tab') {
        const root = this.fxDetailsOpen
          ? '.fx-detail-panel'
          : this.calibrationOpen
            ? '.calibration-panel'
            : '.settings-panel';
        const items = [
          ...document.querySelectorAll<HTMLElement>(
            `${root} button,${root} input,${root} select,${root} summary,${root} a[href]`,
          ),
        ].filter((el) => !(el as HTMLInputElement).disabled && el.getClientRects().length > 0);
        const i = items.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && i <= 0) {
          e.preventDefault();
          items.at(-1)?.focus();
        } else if (!e.shiftKey && i === items.length - 1) {
          e.preventDefault();
          items[0]?.focus();
        }
      }
      return;
    }
    const target = e.target as HTMLElement;
    if (Object.hasOwn(FX_KEYS, e.code)) {
      const preset = inputFxShortcut(
        e,
        !!target.closest('input,select,textarea,[contenteditable="true"],[role="dialog"]'),
      );
      if (preset && !this.fxLocked) {
        e.preventDefault();
        this.preset(preset);
      }
      // Audio Numpad never falls through to shared track selection/mute, even when blocked.
      return;
    }
    if (
      !e.repeat &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !target.closest('input,select,textarea,[contenteditable="true"],[role="dialog"]')
    ) {
      if (!e.shiftKey && (e.code === 'KeyP' || e.code === 'Pause')) {
        e.preventDefault();
        void this.togglePause();
        return;
      }
      if (e.shiftKey && e.code === 'KeyA') {
        e.preventDefault();
        void this.toggleAllMuted();
        return;
      }
    }
    const action = shortcut(
      e,
      !!target.closest('input,select,textarea,[contenteditable="true"]'),
      (e.code === 'Enter' || e.code === 'NumpadEnter') && !!target.closest('button'),
    );
    if (!action) return;
    e.preventDefault();
    if (action.kind === 'select') this.select(action.id);
    else if (action.kind === 'main') void this.trigger(this.selected);
    else if (action.kind === 'metro') void this.toggleMetro();
    else if (action.kind === 'muteTrack') void this.command('mute', action.id);
    else if (action.kind === 'mute') void this.command('mute', this.selected);
    else void this.command('clear', this.selected);
  };
  buttonKey(e: KeyboardEvent, id: number): void {
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void this.trigger(e.code === 'Space' ? this.selected : id);
    }
  }
  private visibility = (): void => {
    this.held.clear();
    this.pedalDown = false;
    if (document.hidden) {
      this.audio.monitor = false;
      this.audio.monitorSafetyEpoch++;
      this.audio.config({ monitor: false });
      if (this.audio.calibrationActive)
        void this.audio.cancelCalibration(
          'Messung abgebrochen: Tab war im Hintergrund. Im Vordergrund erneut starten.',
        );
    }
  };
  private pagehide = (): void => {
    this.audio.dispose();
  };
  private beforeUnload = (event: BeforeUnloadEvent): void => {
    if (this.audio.recording.active || this.audio.recording.stopping || this.audio.recording.blob) {
      event.preventDefault();
      event.returnValue = '';
    }
  };
  ngOnDestroy(): void {
    this.audio.onChange = () => {};
    for (const timer of Object.values(this.clippingTimers)) clearTimeout(timer);
    this.fxPreviewRun++;
    this.audio.dispose();
    window.removeEventListener('pagehide', this.pagehide);
    window.removeEventListener('beforeunload', this.beforeUnload);
    document.removeEventListener('visibilitychange', this.visibility);
    for (const input of this.midiInputs) input.onmidimessage = null;
    if (this.midiAccess) this.midiAccess.onstatechange = null;
  }
}
