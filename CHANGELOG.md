# Changelog

## v0.17.1 — 2026-12-06

- Show live input level in Audio calibration; start clean on reload and confirmed global reset while retaining per-preset parameters and explicit project FX restore. Reset effect tails immediately. Keep output percentages visible with separate one-second clipping indicators for internal and audience outputs.

- Reduce Audio tap calibration from eight to six bar-start repetitions, matching MIDI. Update instructions, progress and result counts; preserve the six-valid-hit quality threshold and cable-loopback behavior.

## v0.17.0 — 2026-12-03

- Align audience and performance-recording loop playback with the existing capture-correction delay (0–1000ms) while keeping internal playback, microphone live send and stored PCM unchanged. Bounded device-clock loop-only ring buffer; pause/Stop/mute tails follow the delayed audience timeline, calibration/import/reset clear history. Both audience and encoder retain the same mix; no automatic microphone mute or new delay setting.
- Share existing MIDI save/load icons with Audio via ProjectFileIcon; preserve identical Session button dimensions and styling. Explain the alignment and its limits in Audio settings.

- Record the exact virtual Performance mix instead of a separate microphone/internal-master mix. Share FX, track mutes/gains, live-send switch/gain, audience master and clipping between audience and encoder; remove recorder Live-Eingang checkbox/config. Recorder-only start does not activate audience hardware, and muted live-send needs no microphone. Transport independence and encoder limits unchanged.

- Set all Audio tracks to 100% by default and on volume/full reset; extend track sliders and actual PCM gain to 0–150%. Preserve saved project levels and allow amplified gains in Audio archives. MIDI and output master gains unchanged.
- Add lossless Audio project save/load (.audioloop): versioned bounded Float32 binary archive, complete loops/overdubs, relative phases, timing, mix and active FX settings. Validate before confirmed atomic restore, resample offline when needed; load paused without imported devices, calibration, monitoring or audience activation. Playback-only engine initialization does not request a microphone.
- Add independent Audio performance recording with a third parallel Worklet output and browser MediaRecorder: loops plus optional post-FX live input, master gain, no click/calibration. Loop pause/play/Stop never stops the recorder. Prefer WebM/Opus, supported Ogg/MP4 fallback; explicit stop/save/discard,30min/64MiB safety limits, interruption handling and unsaved-clip navigation guards. No individual-track export, new dependency or release.

- Replace experimental Pitch Snap with HardTune (stable tune ID): fully wet default, key and major/natural-minor/chromatic scale,0–50ms retune with immediate0ms mode, bounded normalized-difference voice tracking and target hysteresis. Add persistent Info-dialog controls, upgrade old Pitch Snap preferences to100%/C-major/0ms, preserve other presets and baked PCM. No dependency additions; monophonic experimental grain pitch shifting, not guaranteed professional AutoTune/formant preservation or hardware latency.

- Cap uniform Audio FX buttons at124px, fitting the longest label plus key badge without stretching; keep three desktop columns and38px height. Limit the desktop FX card to its required width and return surplus space to other setup cards.

- Keep Audio FX in three columns on desktop/laptop; redistribute setup-card width from routing toward FX instead of shrinking the controls. Preserve38px buttons, neutral badges and responsive narrow-screen fallback.

- Match Audio FX buttons to Session controls: uniform38px height,15px text and7px10px padding, equal responsive grid widths including Clean, neutral anthracite key badges. Preserve effects, DSP and keyboard behavior.

- Optimize Audio FX for live use: one-click buttons in Soundeffekte/Stimme & Raum, separate Clean, physical Numpad labels/shortcuts (0 Clean;7/8/9 Kick/Snare/Hi-Hat;4/5/6 Bass/Crunch/Robot;1/2/3 Hall/Chorus/Echo;Decimal Pitch Snap). Keep top-row track and MIDI mappings. Move amount/description into Info-icon settings; add local monitoring test with safe restoration and cancellation of late activation. Remove Telefon/Punch/Auto-Wah/Wobble from catalog, types and DSP; old profiles normalize to Clean, recorded PCM unchanged. Existing eleven presets remain exclusive, not stacked.

- Add nine live input presets without dependencies: Kick, Snare, Hi-Hat, Crunch, Robot, Auto-Wah, tempo-aware Wobble, stereo Chorus and experimental chromatic Pitch Snap for monophonic vocals. Compact 15-preset selector, global per-preset controls, shared recording/monitor/audience DSP. Document7–19ms Chorus voices and4–24ms Pitch Snap wet windows with roughly32–40ms past-signal analysis, not a guaranteed measured hardware latency or professional/formant-preserving autotuner.
- Refine Audio capture handover: selection and queueing never close the current recording/overdub. Keep automatic recording-to-overdub continuous while a later explicit start is queued; hand over only at its actual boundary. Supersedes the earlier immediate-overdub-end-on-selection Audio policy; MIDI unchanged.

- Centralize Audio capture ownership across first recordings, queued overdubs and automatic transitions. Starting a new take closes other takes with their compensated tails intact; newest start requests replace stale queues and explicit starts win over auto-overdub at a shared boundary. Track selection no longer redirects an ongoing first recording. Preserve immediate selection-end for overdub via the common close path, and allow same-route track selection during first recordings without permitting device changes. MIDI, input FX and output routing unchanged.

- Add opt-in Audio Performance mode (off by default): direct internal loops/metronome output plus independently selected audience output with shared loops and post-FX live input, no click/calibration leakage. Separate output/live-send gains, capture-safe output changes, explicit sink-before-play activation, fail-closed bridge cleanup and local preferences. Preserve normal one-output UI, PCM takes and MIDI. Remove redundant Audio-Loops and selected-output captions; retain Pausiert. Discord can use CABLE Input/Output without Voicemeeter while the app is active; switch back to the real microphone when closing it.

- Fix Audio progress rings and excessive unmute waits after Stop when old track starts lie after the rewound transport. Share cyclic playback position with the UI; schedule Audio activation at the next common bar when timing is established, otherwise at the next cyclic track boundary. Preserve Immediate, recording/overdub boundary guards and MIDI behavior. Use exact confirmed bar duration and sample-rounded boundaries. Restyle Audio Info popovers and place Reset directly below Session actions without a separator.

- Add an Audio Session card with genuine pause/resume, non-destructive Stop, per-track queued All mute/active and guarded P/Pause/Shift+A shortcuts. Keep device time/monitoring running while transport time is frozen; retain pre-pause/Stop compensated capture tails and exclude paused input. Request temporary microphone/device permission on Audio entry without starting the transport, allow device preselection, recover stale suspension warnings, stack routing devices with compact adjacent levels, keep one calibration action and remove track device labels. Make input effects global, including continuous DSP tails and v2 preset persistence with first-track v1 migration. No commit, publishing or Audio storage/export feature.

- Redesign the complete Audio workspace and app-owned settings, FX, calibration and reset dialogs to match MIDI. Share the design tokens/control/track/overlay styles and loop-state icon component; keep Audio routing, metronome and input effects in one desktop tool row, responsive content-safe tracks and visible unmute countdowns. Restore modal-close performance focus after render in both modes. The initial visual-only step preserved engine/DSP/project formats; the follow-up session/device/global-FX changes are listed above.

- Add MIDI Shift+A for All mute/active and P/Pause for phase-preserving pause/resume in Live and Editor, with input/dialog/modifier/repeat guards. Queue All active at each track's own next loop boundary (or respect Immediate); repeat during pending unmute mutes all and cancels remaining queues. Keep plain piano A and Audio shortcuts unchanged.

- Render zero-progress loop rings as a solid background instead of a zero-length conic gradient, preventing the bright twelve-o'clock seam. Preserve non-zero progress and MIDI muted-ring colors in the shared MIDI/Audio rendering.

## v0.16.3 — 2026-11-18

- Simplify the piano roll: compact info header and on-demand help, grouped edit/grid/view tools and an eighth-note default grid. Replace the tall controller editor/value field with 22px Sustain/Sostenuto lanes; show optional Soft/Hold 2 lanes on request or when recorded. New pedal edits are on/off; preserve original intermediate values during time edits, shared history and coupled scrolling. Keep keyboard focus after pedal interval ids change.

- Fit MIDI Live tracks to the available viewport height before scrolling; cap external-input cards at470px instead of stretching into the missing piano space. Add10px bottom padding and let Live/Editor shrink like the MIDI/Audio switch to preserve two session action rows on scaled laptop displays.

- Seal completed Sustain/pedal takes at capture boundaries. Snapshot held physical controller values into each new recording/overdub take; later releases and cleanup affect only open capture, never a completed pedal cycle. Keep finite playback releases, intermediate values, existing MAX ownership and .aloop v1.
- Keep note seam-release behavior unchanged, including a Strings-style note held from the start across recording→overdub. Remove the superseded post-seam pedal-owner rewrite/provenance workaround.

## v0.16.2 — 2026-11-18

- Preserve recorded Sustain/pedal spans when a physical release arrives after the loop seam: split the finite wrap owner instead of inserting a modulo Off into the original pedal gesture. Synthetic input cleanup/Stop is distinguished from a played release and cannot retroactively cut the loop head. Keep the existing finite note-release fix and .aloop v1 compatibility.
- Add focused regressions for external MIDI with monitoring disabled, cleanup/Stop/editor-lane/aloop preservation, finite overlapping pedal wraps and multi-cycle holds; retain the original seam-note regression.

## v0.16.1 — 2026-11-18

- Keep physical note/pedal release routing across recording/overdub seams and complete the original capture owner, rather than creating an orphan release in the next take. Intermediate pedal updates receive matching releases; long notes remain finite within the one-cycle representation. Do not reset unrelated voices or reinterpret ambiguous legacy holds.
- Return focus to the MIDI performance surface on mouse release after changing BPM with the native number spinner; preserve text entry and keyboard stepping.

## v0.16.0 — 2026-11-18

- Add an integrated MIDI piano-roll editor for the existing five-track session: notes, resize, snap, zoom, scrolling and per-track undo/redo. Live/Editor switches views without changing transport; edits require pause and completed captures.
- Add effective Sustain/Sostenuto/Soft/Hold 2 pedal lanes with exact 0–127 values, interval editing and shared undo. Changes cover all contributing overdub layers; existing .aloop v1 remains compatible.
- Add exact nearest-grid Auto-Align with optional note ends, preview, selected-only or whole-track scope and one undo. Ambiguous targets, invalid lengths, same-pitch conflicts, continuous holds and pedal-boundary crossings are skipped with reasons; no musical-intent recognition or automatic pedal alignment.
- Add marquee/Shift multiselect, shared time/pitch movement, keyboard movement and group deletion while preserving relative offsets and durations. No group resize or live-playback editing.
- Give finite editor notes a real release, including full-cycle notes at the loop seam. Preserve untouched intentional recorded holds; this fixes one reproduced hang, not every possible note-hang cause.
- Focused data, real browser interaction and loaded Synth/AudioWorklet checks are recorded in VERIFICATION.md. No external MIDI/hardware acceptance or broad regression; audio workspace and infrastructure remain unchanged.

## v0.15.1 — 2026-11-18

- Restore MIDI performance focus after settings teardown, once the workspace is no longer inert; retain modal focus when switching to calibration.
- Fall back to the performance surface when closing calibration opened from a settings button that has been removed.
- Add the focused browser check in scripts/browser-checks/midi-dialogs.js; use physical KeyZ for German Y and select the tempo proposal by its user-visible label instead of Angular internal option values.


## v0.15.0 — 2026-11-18

- Redesign the MIDI workspace with neutral anthracite surfaces, cyan selection, readable Full-HD controls and compact Routing/Metronome/Session cards. Preserve established recording/playback/overdub circle colors; clearly distinguish muted tracks and queued unmute countdowns.
- Put MIDI project/transport actions in two full-width Session rows; add Stop that finishes active captures, cancels queues, pauses and returns to the import start anchor without deleting loops.
- Replace normal MIDI tempo controls with proposals until selection. Remove custom division from MIDI and audio; keep normal tempo/signature controls.
- Tie the 200-px browser piano to the selected input, support mouse glissando and show its full-surface focus outline only during Tab navigation.
- Apply the design to MIDI settings/reset/import overlays. Keep the pre-existing settings-close performance-focus issue explicit; audio workspace redesign is not included.
- Move MIDI timing calibration into a modal opened from Routing, with six-tap progress, result/spread, repeat/cancel and keyboard piano support while transport/pedal shortcuts are blocked. Routing shows offset without fabricating a zero reading.
- Production builds and focused release safety checks; no broad regression or hardware/sound acceptance. Calibration browser check remains formally partial because of stale test-fixture assumptions, not a proven product failure.


## v0.14.0 — 2026-11-17

- Center MIDI track circles between the heading and instrument selector without state-dependent movement or shrinking their original size. Remove the small per-track status row at the user's request; use the freed space as equal top/bottom dial padding. Keep existing action state/countdown in the main button's accessible label. MIDI template/component styles only, no audio/engine changes. Original sizing formula and three synthetic browser states checked at 1280/960/390 px; production build passed.
- Add MIDI-only versioned `.aloop` project export/import with validation and replace confirmation. Export completed layers anytime without changing active recording/overdub; load paused at a common loop zero, or the longest loop's beginning while preserving relative phases if no shared zero exists. No standard MIDI/audio export or device/calibration import.
- Add true global MIDI pause/resume for transport, capture and metronome. All mute sets actual individual track mutes, permits selective reactivation, and becomes All active when all are muted; no extra mute overlay. Chase held loop voices on resume; keep existing external MIDI queue-clear limitations explicit.
- Group project/transport controls beside reset in the footer, remove pause status copy, and size workspace/metronome rows by content to prevent overlap.
- Verify project roundtrip/import guards, canonical start/fallback, pause/resume and individual mutes in three focused synthetic tests (`midi-project.test.ts`), plus production build. Isolated browser layout checked at 1280, 960 and 390 px, including footer controls, pause text removal and individual mutes. No hardware acceptance.
- End the previous track's overdub immediately when changing tracks in MIDI/audio; cancel queued overdub starts without changing loop phase or length.
- Offer the browser drum kit on every track and keep live monitoring independent of loop mute, including held notes and pedals.
- Extend the German physical keyboard mapping from `<` through `-` across eleven white notes with dynamically matching black notes above. Left/right moves by one white key, up/down by one full octave.
- Remember each track's piano range; default and confirmed global reset start at B3 (German H3) for melodic instruments and B1 (H1) for drum kits, so Y plays C4/C2. Single-track clear and reset cancellation preserve ranges.
- Focused synthetic tests and production builds are documented in the verification record. No broad regression or hardware acceptance.

## v0.13.1 — 2026-11-16

- Fix MIDI metronome spacing: keep the time signature visible, constrain output selector width and align control heights and spacing.
- Keep the volume label on one line and separate the timing check from playback controls.
- Use deliberate responsive rows on smaller screens instead of shrinking controls.
- Layout checked at 1280, 960 and 390 px; local/public production builds. No audio, MIDI scheduling or transport behavior changed.

## v0.13.0 — 2026-11-15

- Global reset now restores all track volumes; clearing a single track preserves its volume.
- A non-blocking confirmation dialog keeps playback running until reset is confirmed. Cancel and Escape leave recordings unchanged.
- Shift+1–5 mutes/unmutes the corresponding track without changing track selection or releasing another track's live notes. Shift+M remains available.
- Speaker/MIDI metronome output is selected directly in the metronome controls; the redundant channel explanation is removed.
- Live MIDI BPM changes scale recorded events, note lengths and loop durations together with the metronome. A shared transition after queued output preserves loop phase and held voices without clearing MIDI queues. Free recordings must first receive a tempo division. Tempo is locked during recording, overdub and pending transport actions. Audio time-stretching is not included.
- Includes the current Angular feature/workspace refactoring. Three focused synthetic integration tests and local/public production builds; no physical MIDI/audio timing or hardware sound acceptance, no broad regression run.
