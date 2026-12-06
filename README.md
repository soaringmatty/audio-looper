# Audio Looper

A browser-based loopstation with five tracks, separate MIDI and audio modes, an on-screen piano and SoundFont playback. Audio processing, MIDI and loop recordings stay in the browser. No backend or audio upload is used by the app. Google Fonts are currently loaded externally.

Public site: **https://soaringmatty.github.io/audio-looper/**

## Requirements and local development

- Node.js 24.22.1 (see `.nvmrc`). Yarn 4.18.1 is included in `.yarn/releases`.
- Use a browser with Web Audio and, for hardware MIDI, Web MIDI support, such as a compatible Chrome/Edge version. Device access requires browser permission; use HTTPS or localhost.

```sh
node .yarn/releases/yarn-4.18.1.cjs install --immutable
node scripts/fetch-soundbanks.mjs
node .yarn/releases/yarn-4.18.1.cjs start
```

Open `http://localhost:4200`. Recordings are held in memory and are lost when the page is reloaded unless saved as a MIDI (.aloop) or Audio (.audioloop) project first. Unsaved performance clips are also held only in memory. Browser/device permissions and preferences are local to each origin; they are not transferred from another installation.

## Production deployment

1. In repository **Settings → Pages**, select **GitHub Actions** as the source. Leave **Custom domain** empty. The account-level Pages site must not supply an inherited custom domain either; the workflow rejects any non-default Pages origin.
2. In **Actions → Deploy GitHub Pages**, select **Run workflow** on `main`.
3. Wait for the build and deployment jobs to finish, then open the public site.

Deployment is deliberately manual. A push alone does not publish a new version. The workflow installs locked dependencies, downloads and verifies pinned soundbanks, builds with `/audio-looper/` as the base path, and publishes only `dist/audio-looper/browser`. No custom domain or `CNAME` is configured. The release check is a focused safety check, not a general security audit.

For a local production build:

```sh
node .yarn/releases/yarn-4.18.1.cjs build:pages
node scripts/check-release.mjs
```

Serve that output mounted at `/audio-looper/`; do not open `index.html` as a local file. For changes to runtime audio behavior, test the intended MIDI/audio device setup in addition to code tests. GitHub hosting does not eliminate local audio latency.

## MIDI workspace

Recording/overdub note releases across a loop seam stay attached to their original capture layer. Completed pedal takes are sealed with finite playback boundaries. Each new recording/overdub take snapshots the currently held pedal values at its start; subsequent pedal changes belong only to that open take and never rewrite a completed take. Pure playback does not record incoming pedal changes. Notes held for multiple cycles are bounded to one finite cycle; existing ambiguous saved continuous holds are not automatically rewritten. C/V/B are piano notes, not pedal shortcuts. The MIDI BPM spinner returns focus on mouse release after changing its value; clicking/typing in the number field retains input focus until Enter.

**Live / Editor** next to Save/Load switches the same five-track session without resetting or pausing playback. In a paused completed track, double-click to add notes. Drag an empty area for a marquee selection; Shift+marquee adds, Shift+click toggles individual notes. Drag a selected note to move the whole selection in time/pitch; one anchor is snapped and one shared delta/bound keeps relative offsets, intervals and durations. Arrows move the selection, Delete/Backspace deletes it, one undo per gesture. Edges/Shift+Left/Right resize single selected notes only. Empty click clears selection, Escape/cancel discards a drag. Wrapped segments remain one selection. No group resize, clipboard or pedal multiselect. Ctrl+Z / Ctrl+Shift+Z undo/redo; optional snap, zoom and internal scrolling, .aloop-v1 unchanged. The view switch shares MIDI/Audio segmented styling; track mute/delete actions have equal width and visible labels.

Editing currently requires a paused session with completed captures and no pending recording actions; use Stop to finish an open take. The roll shows played note length, not sustain-extended sounding duration. Independent note takes and unrelated controllers remain preserved. Inserted/changed notes have finite releases, including notes covering the whole cycle (release 0.001 ms before the seam); untouched recorded continuous ties remain held. Legacy saved holds cannot safely be classified as intentional versus accidental. Undo is editor-only, per track, in memory, and resets after capture/import/tempo changes replace the event data. Auto-Align provides exact nearest-grid quantization with preview and one undo step. Live editing is deferred; paused editing remains required. Audio editing and arrangement are not included.

Sustain and Sostenuto have slim 22px lanes below the notes. Soft and Hold 2 appear automatically when recorded, or can be revealed in Info. Double-click an empty lane to insert an On interval (127); Delete/Backspace, Down or Auswahl löschen sets the selected interval to Off (0). Up sets it to On. Drag to move, drag edges to resize; Left/Right moves, Shift+Left/Right changes duration. Recorded intermediate values remain intact, including during time edits; dashed intervals and tooltips expose them without a permanent value field. Lanes show the effective curve across overdub layers. Moving/extending overwrites the destination; original source states resume outside edited windows. Notes and pedals share undo/redo and .aloop-v1 storage, coupled horizontal scrolling and zoom; wrapped intervals remain one selection. Lanes control loop playback, not independently held live pedals. Missing CC67 recordings are not reconstructed when assigned to loop control. Sound/half-pedal support depends on the synth/device.

The default grid is 1/8; changing it does not automatically quantize existing notes. Toolbar groups separate editing, grid/Auto-Align and view controls. The compact header keeps instrument/status visible; Info opens help without reducing note height. Locked playback/capture reasons remain visible. The editor uses available viewport height; very small windows scroll at its safe content minimum rather than clipping controls.

Auto-Align snaps each selected note start exactly to the nearest local tempo-grid point (1/4–1/32), with no additional millisecond/percentage cap. With a selection it affects only those notes, otherwise the whole track. Free takes require the existing tempo division first. Different pitches may become simultaneous chords; this deliberately changes microtiming/groove and articulation. Durations stay unchanged by default; optional ends snap original release times too. Real same-pitch conflicts, zero/invalid durations, equidistant ambiguous targets, continuous holds and pedal-boundary crossings are skipped with reasons. Finite seam notes are handled cyclically. Amber suggestions/dashed originals remain preview-only until Übernehmen; Escape/Abbrechen discard and one undo restores the entire correction. Pedals/pitch/attack velocity/track phase/loop length stay unchanged. This is grid quantization, not musical-intent recognition.


Live tracks shrink to their content minimum before scrolling; external-input tracks stop growing at470px, action buttons retain10px bottom spacing, and Live/Editor compacts before adding a session action row. Neutral anthracite surfaces with cyan selection, compact Routing/Metronome/Session cards, visible queued unmute and readable Full-HD controls. Session contains save/load, pause/resume, Stop, all mute/active and reset. Stop preserves captures and returns to the import start anchor. The input-dependent browser piano is 200 CSS-px high and supports mouse glissando.

Routing → Kalibrieren opens the six-tap timing dialog; offset remains visible in Routing. Measurement includes playing behavior, not isolated hardware latency. MIDI settings/reset/import overlays share the design; Audio uses the same theme with its own four-card layout. Custom tempo division has been removed from both modes.

Closing MIDI settings returns focus to the performance surface after render. Opening calibration from diagnostics retains modal focus; closing it falls back to the performance surface if the original button no longer exists. Hardware/sound acceptance remains separate.

## v0.17.1: Audio calibration and clean startup

- Audio tap calibration uses six bar-start repetitions after one count-in bar at120BPM/4/4 (about14seconds). The calibration dialog shows the existing live input level and clipping indication, without activating an extra input stream.
- Reload always starts with Kein Effekt (Clean). Confirmed Audio global reset also selects Clean and clears effect tails immediately. Per-preset parameters remain saved; explicitly loading an Audio project restores its saved effect. Existing recorded PCM is unchanged.
- Internal/audience output percentages remain visible while separate Clipping warnings stay readable for one second after the last detected peak. No gain, routing or limiter changes.

## v0.17.0: Audio sessions and performance

- Audio now shares the MIDI theme and file-action icons, with pause/resume, Stop, all-track mutes and global input FX. Track selection or queued recording does not stop another take; actual capture start transfers ownership. Audio track levels default to100% and allow0–150%.
- One-click FX buttons grouped by sound and voice/space, with physical Numpad shortcuts:0 Clean,7/8/9 Kick/Snare/Hi-Hat,4/5/6 Bass/Crunch/Robot,1/2/3 Hall/Chorus/Echo,Decimal HardTune. Info opens persistent per-effect settings and a local monitoring test. HardTune is experimental monophonic pitch correction, not a promise of professional AutoTune quality.
- P/Pause toggles MIDI transport and Shift+A toggles all MIDI track mutes, respecting the existing queue policy and input guards.

## Optionaler Performance-Modus

- Unter **Einstellungen → Audio → Performance-Modus** einschalten; standardmäßig aus. Zusätzliche Controls erscheinen nur bei aktiviertem Modus.
- **Intern:** direktes Headset, Loops und Metronom; Live-Mithören unabhängig und standardmäßig aus. **Publikum:** separat gewählter Ausgang, Loops und aktueller Live-Eingang mit globalen Input FX, ohne Metronom oder Kalibrierimpulse. Beide Ausgänge haben eigene Pegel; Live-Eingang fürs Publikum separat schalt-/regelbar. Pause/Stop halten Loops an, nicht den Live-Eingang; zum Stummschalten den Publikumseingang oder Discord-Mute verwenden.
- Für Discord: Publikum auf **CABLE Input**, Discord-Eingang **CABLE Output**, Discord-Ausgang echtes Headset. Kein zusätzlicher trockener Mikrofon-Passthrough aus einem Mixer und kein Kabel-/Discord-Mix als Looper-Eingang. Beim Schließen der App wieder das echte Mikrofon in Discord wählen. VB-CABLE bleibt extern nötig, Voicemeeter ist für diesen Weg nicht erforderlich.
- Eine PCM-/FX-Engine, direkter interner Ausgang, separater MediaStream-/Audioelement-Sendepfad. Ausgangswahl benötigt Browser-Support für beide setSinkId-APIs. Auswahl vor Audioaktivierung startet nichts; Ausgangs-/Moduswechsel während Capture/Nachlauf/Kalibrierung gesperrt. Sendepfad erst nach erfolgreicher Gerätewahl und Wiedergabefreigabe aktiv; Fehler/Geräteverlust stoppen ihn ohne Systemausgang-Fallback. Bei Bedarf „Neu verbinden“ verwenden. Modus, Publikumsgerät und Pegel werden lokal unter audio-performance-v1 gemerkt; der eigentliche Audio-Signalweg startet erst per Nutzeraktion.
- Fürs Einspielen den internen Headset-Weg kalibrieren. Die externe Kette entfällt nur im lokalen Hörweg; Kabel-/Discord-Latenz und mögliche Live-/Loop-Abweichungen beim Publikum bleiben praktisch zu prüfen. Kein Latenz- oder Hardwareversprechen.

## Audio-Modus · 0.9.0
### Audio-Projekte und Performance-Mitschnitt

- **Session → Speichern/Laden:** `.audioloop` enthält alle PCM-Loops samt Overdubs, relativen Phasen, Tempo/Takt, Track-Pegeln/Mutes, Taktvorgaben und aktuellen globalen FX. Zum Speichern/Laden pausieren und Aufnahme, Vormerkung sowie Nachlauf beenden; während eines Mitschnitts gesperrt. Laden prüft die Datei vollständig und fragt vor Ersetzen nach. Andere Sample-Rate wird offline umgerechnet. Start immer pausiert, ohne Metronom, Live-Mithören oder Publikumssendung; Geräte, Berechtigungen und Kalibrierung bleiben lokal. Verlustloses Float32-Binärformat, maximal512MiB; ohne gespeicherte Datei gehen RAM-Loops beim Reload weiterhin verloren.
- **Mitschnitt starten/stoppen:** unabhängig von Loop-Play/Pause/Stop, auch ohne Publikumsausgang. Nimmt denselben virtuellen Mix wie der Performance-/Publikumsausgang auf: globale FX, Track-Mutes/-Pegel, Live-Eingang nach Live-Sendeschalter/-Pegel und Publikums-Gesamtlautstärke. Keine separate Recorder-Checkbox; interner Ausgangspegel und lokales Mithören beeinflussen den Mitschnitt nicht. Die Loops werden nur im Performance-/Mitschnitt-Mix um die eingestellte Aufnahmekorrektur verzögert (0–1000 ms). Interne Wiedergabe, Metronom, Mikrofon-Live-Send und gespeichertes PCM bleiben unverändert. Auch Loop-Pause/Stop, Track-Mutes und Trackpegel sind dort entsprechend später hörbar; Live-Sprache läuft weiter. Das kann einen passenden konstanten Versatz ausgleichen, senkt aber keine Eingangslatenz und gleicht schwankende oder zusätzliche FX-Latenz nicht automatisch aus. Korrektur möglichst pausiert einstellen; keine automatische Mikrofon-Stummschaltung während Aufnahme/Overdub. Kein Metronom/Kalibrierimpuls. Auch ohne angeschlossenen Publikumsausgang nutzbar, Recordingstart aktiviert dessen Hardwareausgabe nicht; bei ausgeschaltetem Performance-Live-Send ist kein Mikrofonzugriff nötig. Nach Stop über **Audio speichern** herunterladen, anschließend für einen neuen Mitschnitt **Mitschnitt verwerfen**. Der Download allein leert den Clip nicht.
- Browser-MediaRecorder bevorzugt WebM/Opus, unterstützt je Browser alternativ Ogg/Opus oder M4A/AAC. Kein WAV-/Einzelspur-Export. Nach30Minuten oder64MiB komprimierter Daten automatisch abschließen (bis zu einem letzten Browser-Chunk mehr). Unterbrechungen beenden den Mitschnitt und halten den vorhandenen Teil nach Möglichkeit zum Sichern bereit. Aufnahme läuft im parallelen Zweig, ohne zusätzliche Pufferung im lokalen Live-Ausgabeweg. Ungespeicherte Clips liegen nur imRAM; kein zuverlässiges Hintergrund-/Langzeit-/Hardware-Latenzversprechen.


- Vier Desktop-Cards: Ein-/Ausgabe mit Geräten untereinander und schmalen Pegelcontrols rechts, Metronom, globale Eingangseffekte und Session. Eine Kalibrieraktion mit passivem Versatz. Neutrale Info-Popovers; Reset direkt unter den Session-Aktionen ohne Trennlinie. Progress verwendet dieselbe zyklische Position wie die Wiedergabe, auch nach Stop vor dem ursprünglichen Start späterer Spuren.
- Session: P/Pause hält Loopzeit, Capture und Vormerkungen an; Eingangspegel und aktiviertes Mithören bleiben live. Aufnahme-Hauptbutton setzt pausiert zunächst nur fort. Stop schließt Takes einschließlich kompensiertem Nachlauf ab, verwirft Vormerkungen und pausiert am Session-Anfang ohne Löschen. Shift+A schaltet normale Track-Mutes: sofort stumm, aktiv am nächsten gemeinsamen Taktanfang (ohne bestätigtes Raster am eigenen zyklischen Loop-Anfang) oder Sofort laut Einstellung; erneuter Druck bei Queue = alle stumm. Gesamtreset bleibt bestätigt.

- Header → Audio: echte Audioeingänge aufnehmen, fünf PCM-Loops, additive Overdubs, Mute/Lautstärke/Löschen. Bis 120 Sekunden pro Spur; nur eine Spur nimmt gleichzeitig neuen Eingang auf. Ein tatsächlicher Aufnahme-/Overdub-Start schließt den vorherigen Take ab, erhält dessen Korrektur-Nachlauf und lässt fremde Loops unverändert laufen. Auswahl/Queue allein beenden weder Erstaufnahme noch Overdub; auch Auto-Overdub läuft bis zum tatsächlichen neuen Start weiter. Neueste Startvormerkung ersetzt ältere; ein expliziter Start hat Vorrang vor Auto-Overdub an derselben Grenze. Kein gleichzeitiger MIDI-/Audio-Mix.
- Beim Audio-Einstieg Gerätefreigabe anfragen; den dafür vorübergehend geöffneten Mikrofonstream anschließend schließen. Geräte vor Audioaktivierung auswählen. „Audio aktivieren“, Aufnahme oder Play öffnet den eigentlichen Signalweg; kein automatischer Aufnahme-/Transport-/Mithörstart. USB-Kopfhörer und Lautsprecher sind normale Audioausgänge. Live-Mithören fügt den aktuellen Eingang am selben Ausgang hinzu; gegen Rückkopplung standardmäßig aus. Ausgangswechsel/Tabwechsel deaktivieren es wieder. Audioausgangswahl mit `AudioContext.setSinkId`, ansonsten sichtbarer Systemausgang-Fallback.
- Stereo oder Mono links/rechts/Mix, Eingangspegel/Clipping, eigener Monitoring-Pegel und Master. Optionaler CC67-MIDI-Pedaleingang ohne Synth/MIDI-Notenaufnahme.
- Eigener AudioWorklet mit gemeinsamer Sample-Clock für Aufnahme, Loop-Mix und Metronom. Metronom vor Erstaufnahme bestimmt Taktgrenzen; freie Erstaufnahme bestimmt Referenz. Folge-Loops mit passenden Längen; sofortiges Overdub-Ende mit Aufnahme-Nachlauf. 2-ms-Rand-Fades gegen Knackser, kein Stretching oder Hallfahnen-Rekonstruktionsversprechen.
- Einspiel-Korrektur 0–1000 ms für neue Aufnahmen. Auf der Hauptseite „Mit Metronom kalibrieren“: Kopfhörer bestätigen, ein Takt Einzählen bei 120 BPM / 4/4, dann sechs kurze Klänge an den Taktanfängen. Ausreißer/uneindeutige oder stark schwankende Ergebnisse ablehnen; Treffer/Streuung anzeigen und Wert erst nach Bestätigung übernehmen. Enthält persönlichen Spielversatz, keine reine Hardwaremessung. Kabel-Loopback bleibt ausdrücklich Expertenoption. Speicherung pro tatsächlich aufgelöstem Ein-/Ausgang/Kanalmodus/Sample-Rate; Gerätepräferenz und letzter Kanalmodus werden in audio-route-v1 gespeichert und beim Reload wieder geladen. Korrektur beschleunigt nicht das Live-Mithören.
- Geräte-/Kanalwahl zwischen Aufnahmen erlaubt; laufende Overdubs vor Signalwegwechsel beenden und ihren Nachlauf abwarten, Wiedergabe-Loops behalten Phase/Daten. Eingang und Kanalmodus pro Spur merken. Manuelle Korrektur nur während Aufnahme/Overdub, Vormerkung oder Nachlauf gesperrt; laufende Takes behalten ihre eigene Korrektur. Tempo-Vorschläge nach freier Audioaufnahme basieren nur auf Dauer, nicht Beat-Erkennung. Kein Hintergrund-/Bluetooth-/Hardware-Latenzversprechen; sehr kurze Loops relativ zur Korrektur können beim ersten Übergang unvollständig sein.
- Implementierung: src/audio-app.ts/.html, src/audio-session.ts, src/mode-switch.ts, src/audio-workspace.css, public/audio/pcm-engine.js und pcm-processor.js. Keine neue Dependency, kein zusätzlicher dauerhafter Server.
- Geprüft: drei Focused Tests in src/tests/audio-mode.test.ts, Angular-Templates, tatsächlicher Worklet mit synthetischem Eingang im isolierten Browser, Moduswechsel und Desktop-Layout 1440 × 900. Keine echten Audioaufnahmen oder praktische Latenzabnahme. Vollständig neu laden.



## v0.14.0

- Save/load MIDI sessions as versioned `.aloop` files: five tracks, completed note/pedal layers, instruments, volumes, mutes, keyboard ranges and shared timing. Saving during recording/overdub leaves the active take out without stopping it. No standard MIDI/audio export.
- Import validates before replacement confirmation (16 MiB / 200,000 events); cancel or invalid files preserve the session. Load paused at a shared loop zero, otherwise at the longest loop's beginning with relative phases preserved. Ports, permissions and calibrations are not imported.
- Pause/resume freezes MIDI transport, capture and metronome; live playing remains audible but unrecorded while paused. Resume chases held loop voices. All mute sets individual track mutes; tracks can be enabled separately, or all immediately with All active. These controls are in the Session card.
- Track changes immediately finish the previous overdub in MIDI/audio without restarting loops. Browser drums are available on every track; loop mute does not mute live monitoring. External GM drums still share channel 10; devices without queue-clear retain their existing output limitation.
- German physical keyboard: `< Y X C V B N M , . -` always play eleven white notes; matching black notes use A through Ö with dynamic gaps. Left/right shifts one white note, up/down one octave. Each track remembers its range. Defaults and confirmed global reset start at B3 (German H3), or B1 for drums, so Y plays C4/C2. Single-track clear and reset cancellation preserve ranges.
- MIDI circles retain their original size with symmetric spacing and no small status row. Content-sized workspace rows prevent metronome/track overlap.

Release preparation: three focused synthetic cases passed (project export/import guards, MIDI/PCM track switching and keyboard mapping/reset); three other cases intentionally skipped. Both production builds passed: 699.65 kB initial, 49.65 kB above the unchanged warning budget. Release file check passed for 19 files. No broad regression or hardware/sound acceptance.

See [CHANGELOG.md](CHANGELOG.md). Synthetic checks do not replace hardware/sound acceptance; no broad regression was run. Audio save/load and pause were added in v0.17.0.

## v0.13.1

MIDI metronome layout fixes: visible time signature, compact output selector, aligned controls, single-line volume label and responsive timing-check separation. Layout checked at 1280, 960 and 390 px; no audio or scheduling changes. See [CHANGELOG.md](CHANGELOG.md).

## v0.13.0

Non-blocking reset confirmation, global volume reset, direct track mute shortcuts, main-page metronome output and live MIDI BPM changes. See [CHANGELOG.md](CHANGELOG.md). Run the three focused checks with `node .yarn/releases/yarn-4.18.1.cjs test:performance`. Free loops require a confirmed tempo division; recording, overdub and pending transport actions lock BPM. Audio loops are not stretched. A tempo change takes effect after the already scheduled output window, including compensated speaker clicks.

## Controls

- `1`–`5`: select track; `Space`/`Enter`: record/play/overdub action.
- `Shift+1`–`Shift+5`: mute/unmute that track without selection changes; `Shift+M`: selected track; `Delete`: clear recording.
- `T`: metronome; left/right: one white key; up/down: piano octave.
- Fixed bar counts survive clearing a single track. The field's × or confirmed global reset clears the preset.
- The six-tap timing dialog opened from Routing can calibrate laptop metronome clicks when using an external MIDI output. It does not accelerate live audio playback or move recorded notes. Measured compensation can be disabled/reset in settings.

## MIDI performance and metronome output

- Known recording ends, overdub cycles and queued unmute prepare their first playback ahead of the boundary without ending capture early. Spontaneous free recording stops cannot be predicted. Unchanged instruments are not reselected at every transition.
- Choose speaker or MIDI click directly in the metronome controls. MIDI click uses reserved channel 11 with vibraphone, accented downbeats and the existing volume control. No visible track or click recording; CLP-625 receive mode must be ALL. This is not remote control of Yamaha's built-in metronome.
- MIDI click bypasses laptop audio and its latency correction. The laptop calibration stays saved for switching back. Output choice persists without metronome autostart; device loss never silently falls back to laptop sound.
- A queued recording's progress ring shows one bar when tempo is established, independently of the reference loop length.
- Three focused synthetic tests: `node .yarn/releases/yarn-4.18.1.cjs exec ng test --watch=false --include=tests/midi-performance-start.test.ts`. Hardware sound/timing acceptance remains necessary; no broad regression test. Outputs without native MIDI queue cancellation still use release fallbacks rather than guaranteed physical cancellation.

## Third-party assets and licensing

- SpessaSynth lib/core: Apache-2.0, license copies in `public/audio`. `scripts/prepare-audio.mjs` generates the processor with a marked MessagePort adapter for cancellable MIDI scheduling.
- GeneralUser GS 2.0.3: its own license, included in `public/soundfonts/GeneralUser-LICENSE.txt`. That license discusses uncertainty about some sample origins; review it for your use case.
- FluidR3 GM: license copy in `public/soundfonts/FluidR3-COPYING.txt`.
- Soundbank source URLs, exact sizes and SHA-256 hashes are pinned in `public/soundfonts/sources.json`. SF2 binaries are downloaded during deployment, not stored in Git.

No project-source license has been selected yet. Public visibility alone is not an open-source license grant. Third-party components retain their respective licenses.
