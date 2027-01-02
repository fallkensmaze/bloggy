# AGENTS.md

This file provides guidance to coding agents working in this repository.

## Commands

```bash
npm run dev       # Start Vite at http://localhost:5173
npm run build     # build:wasm (needs wasm-pack) + build:web
npm run build:web # Vite build to dist/ and audit public artifacts, without rebuilding the WASM
npm run preview   # Preview production build locally
npm run audit:public    # Reject sensitive tracked files or public artifacts
npm run test:anon      # DICOM anonymizer regression suite (PHI, conformance, RT references)
npm run test:morse     # Morse trainer assertions (CW timing, Koch decks, quiz invariants)
npm run test:vim       # Vim Quest missions, editor semantics, grading and local progress
npm run test:nema      # NEMA NU 1 intrinsic uniformity (edge rule, CFOV, DICOM geometry, states)
npm run test:radio     # Radio-exam XML parsing and quiz building
npm run test:emergency-radio # Per-receiver audio, hidden terminals, routing and ACKs
npm run test:radio-audio # Streaming microphone modem, direct stations and end-to-end ACKs
npm run test:aprs      # AFSK 1200 demodulator, AX.25 frames, APRS payload parsing and the signed sender
npm run test:sstv      # SSTV encoder and streaming decoder (Robot 36/72, Martin M1/M2, Scottie S1/S2, PD90/120/180, impairments, rescue)
npm run test:cw        # CW decoder: WPM/SNR matrix, QSB, QRM, impulses, drift, noise only, and the page in jsdom (test:cw:browser runs it in Chrome)
npm run test:bandplan  # 2 m / 70 cm band plan: 12.5 kHz channels, contiguous segments, repeater pairs
npm run test:lines     # Transmission-line course: L networks, broadband transformers, dipole and microstrip
npm run test:paste     # Secure Paste crypto (the document id must not decrypt anything)
npm run test:pet       # PET DICOM calibration and NEMA NU 2 background ROI placement
npm run test:cor       # SPECT COR centroids, NEMA upper bounds, 3D geometry and ROC
npm run test:acr       # ACR Medium ROIs, DICOM calibration, completeness and export
npm run test:gamma     # Planar resolution, sensitivity, monthly batch identity and report states
npm run test:tomo      # 3D SPECT sphere uniformity, anisotropic geometry and reconstructed NM loading
npm run test:fdtd      # FDTD fallback, PEC geometry and JSON configuration
npm run test:shielding # Shielding geometry, transient history, file bounds, CSN/NCRP arithmetic, NCRP point equipment, Archer transmission and barrier sizing
npm run test:shielding:browser # Real Chrome: access, local imports, calibration, editor interactions and shielded results
npm run dev:shielding  # Development-only isolated shielding editor without Firebase (never routed in production)
npm run test:mcc       # PTW MCC parsing, PDD/profile analysis and TRS-398 kQ
npm run test:mri       # MRI protocol comparison and report export (test:mri:browser runs it in Chrome)
npm run test:film      # Film dosimetry TIFF decoding, calibration and lateral correction
npm run test:tg43      # TG-43 brachytherapy calculations
npm run test:cpt       # Continuous performance test sequence and timing invariants
npm run check:security # Anonymizer and paste tests, then build and audit the GitHub Pages artifact
npm run deploy         # Build, audit and deploy dist/ to GitHub Pages
```

Use Node 24 (README and CI). No test framework is configured: every suite is a standalone
Node script, so a single one runs as `node scripts/test-<name>.mjs` (some `test:*` scripts chain
several files; see `package.json`). CI (`.github/workflows/deploy.yml`) lists the suites it runs
explicitly, so a new suite must also be added there (`test:sstv` and `test:bandplan` are not yet: the owner adds it to `deploy.yml`, agents do not touch `.github/`). Use `npm run build:web` as the minimum
integration check when `wasm-pack` is unavailable. For calculation modules, add or run focused Node assertions against the pure utility functions.

Some modules do have real suites. The Morse trainer has `scripts/test-morse.mjs`
(`npm run test:morse`); run it after touching `src/utils/morse.js` or
`src/utils/morseTrainer.js`. It pins the CW timing numerically, because a
trainer that sends at the wrong speed fails silently: nothing throws, the tone
still sounds, and the student calibrates their ear against a lie. PARIS plus its
trailing word space must take exactly `60 / wpm` seconds, and under Farnsworth
exactly `60 / effWpm`. It also asserts that no question ever offers a character
outside the active deck, so a Koch lesson cannot leak a character the student
has not met yet.

Another is the DICOM anonymizer, which has a regression suite in
`scripts/test-dicom-anonymizer.mjs` (`npm run test:anon`, wired into
`check:security`). Run it after touching `src/utils/dicomAnonymizer.js`. It
builds synthetic DICOM in memory and asserts on the output bytes, and it
enforces the PS3.15 profile **by tag number on purpose**: the anonymizer used to
derive its PHI list from dcmjs keywords and 103 of 221 silently stopped
resolving, so half the profile went unapplied while the tool still reported "no
issues". Keyword-based rules can regress without any visible error, so new PHI
rules belong in the tag-number sets.

The Secure Paste has `scripts/test-paste.mjs` (`npm run test:paste`, also wired into
`check:security`); run it after touching `src/utils/pasteCrypto.js`. Its point is one
assertion that must never go green by accident: decrypting with a key derived from the
**document id** has to fail. That is exactly what the module did for months, and nothing
looked wrong — the page still said "Cifrado AES-GCM" and the text still appeared, because
the browser held both halves. Only a test that decrypts with what the *server* knows, and
demands an error, can tell real encryption from decoration.

The intrinsic uniformity chain has `scripts/test-nema-uniformity.mjs` (`npm run test:nema`); run
it after touching `src/utils/nemaAlgorithms.js`, `src/utils/dicomParser.js` or
`src/utils/nemaAcquisition.js`. Every failure it pins is silent, because a uniformity number is
always produced: nothing throws, the masks render, and the badge turns green or red either way.
The expected values are derived in the file from NU 1-2007 §2.4 and written beside each case, so
they can be checked by hand rather than trusted.

One important regression concerns padding. The UFOV this camera declares (386 × 532 mm) is,
within 0.2 %, the physical extent of its crystal, so summing 0.5994 mm pixels into the 7.79 mm
analysis pixels leaves the outermost row of blocks straddling the edge: ten active raw rows
out of thirteen. Those blocks come out at 76.9 % of the CFOV mean, the 75 % edge rule of the
standard lets them through by less than two points, and they used to drag IU UFOV from 3.1 % to
10.8 % on a real flood. `safeBlockReduce()` preserves the exclusion only for zero padding
connected to the matrix exterior, a documented extension through binning. An isolated raw zero
inside a nonzero summed pixel must remain in the sum: excluding its entire block used to hide a
cold defect (13.8 % IU became 0 %). Entirely zero interior analysis pixels and exterior padding
penetrating the geometric UFOV prevent a conformity verdict even when excluded from the number.
Do not replace the edge-block protection by alignment alone: 645 active raw rows cannot tile
fifty complete 13-row blocks. See `NEMA_UNIFORMITY.md` for method scope and limitations.

UFOV and CFOV use continuous physical boundaries and at least 50 % pixel-area overlap, including
corners. Do not round dimensions first or derive the CFOV from the eroded UFOV. For a 100-pixel
field, the 75 % interval is [12,87], so both boundary rows count at mid-column; their four corner
intersections have only 25 % area and are excluded. The old asymmetric 12..86 test was wrong.
Conformity requires six finite IU/DU values, valid five-pixel windows in both directions, and a
verified energy range/protocol. Blank strings are unknown, never zero. Acquisition declarations
are per-file and must not be restored from localStorage or carried to another flood.

The PET NEMA loader has `scripts/test-pet-nema.mjs` (`npm run test:pet`); run it after
touching `src/utils/petNemaDicom.js`. It builds synthetic PET DICOM in memory and pins
what each stored value becomes and which source its transformation came from, because a
wrong Rescale transformation is silent: nothing throws, the phantom and the six spheres
are still found, and the report still prints a plausible contrast — computed on stored
values. The decoder used to read `RescaleSlope` only from the root dataset, so an
Enhanced PET, where it lives in the functional groups, decoded with slope 1 and no one
could tell. The suite also asserts the opposite direction: one file per slice keeps using
its own slope, never a series-wide one.

`npm run test:pet` also runs `scripts/test-pet-rois.mjs`, which covers the placement of the twelve
background ROIs in `src/utils/petNemaAnalysis.js`. NU 2-2018 §7.4.1 puts them as close to the edge
of the phantom as possible but never closer than 15 mm, and repeats them on five planes to reach
60 ROIs. The placement used to pick one ROI per fixed angular sector in isolation, ask for 29.6 mm
between centres and accept whatever it found when that failed: on the synthetic phantom in the
suite that left two ROIs 12.4 mm apart — 24.6 mm of overlap between 37 mm circles reported as
twelve independent measurements, so N_j was not the variability of the image. It also relaxed the
clearance to the spheres through a ladder of [15, 10, 6, 3, 0], which lets a background ROI sit on
hot activity: the background rises, Q_H falls, and the report still prints a plausible number. The
15 mm to the spheres is **not** in the standard and is a reported preference; what is mandatory,
and blocks the calculation, is the 15 mm to the edge and no overlap with a sphere or the lung
insert.

## Architecture

**Falken's Maze** is a React 18 + Vite 8 SPA for Medical Physics and Nuclear Medicine. The GitHub Pages workflow publishes only `dist/`. `vercel.json` remains available for Vercel deployments and rewrites all paths to `index.html` for client-side routing.

### Routing (`src/App.jsx`)

Routes inside `<Layout />` use the shared sidebar and mobile topbar:

- `/` - blog
- `/convert-units` - activity unit conversion
- `/decay-calculator` - radioactive decay
- `/restricciones-lu177` - Lu-177 restrictions
- `/uniformidad-gamma` - intrinsic gamma-camera uniformity
- `/uniformidad-domo` - static walkthrough of uniformity from a daily flood (`src/pages/UniformidadDomo.jsx`, `src/content/uniformidad-domo.html`)
- `/uniformidad-tomografica` - reconstructed SPECT uniformity with moving 3D spheres
- `/centro-rotacion-spect` - SPECT center-of-rotation NEMA and 3D backprojection analysis
- `/pet-nema-fraccionamiento` - PET NEMA image-quality phantom fill planning and timers
- `/pet-nema-analisis` - PET NEMA NU 2-2018 image-quality analysis of the acquired series
- `/rtplan-compare` - DICOM RT Plan comparison
- `/tg43-calculator` - brachytherapy TG-43 calculator
- `/acr-qc` - ACR MRI quality control
- `/lector` - RSVP speed reader
- `/informe-tanques` - Lu-177 liquid-waste tank report
- `/rt-anonymizer` - in-browser anonymizer for complete radiotherapy DICOM studies
- `/q-codes` - amateur radio Q-code study quiz
- `/plan-bandas` - 2 m / 70 cm band plan (IARU R1 / URE): calling frequencies, SOTA, digital modes, simplex and repeater channels, frequency/channel lookup
- `/morse` - Morse code (CW) trainer
- `/vim-quest` - progressive Vim editing game with 34 missions and free practice
- `/fdtd-simulator` - 3D FDTD antenna simulator powered by Rust/WebAssembly
- `/red-emergencia` - experimental emergency-radio network and per-receiver audio simulation
- `/estacion-radio` - client-side microphone/speaker BFSK station with VOX and direct acknowledgments
- `/aprs` - receive-only APRS decoder (AFSK 1200, AX.25) from the microphone or an audio file
- `/sstv` - SSTV station (Robot 36/72, Martin M1/M2, Scottie S1/S2, PD90/120/180): receive from the microphone or a recording with live waterfall and post-RX slant/phase rescue, send through the speaker or as WAV
- `/decodificador-morse` - CW decoder from the microphone or a recording: automatic tone and speed, waterfall tuning, scope, impulse blanker, recording and a built-in test signal
- `/aprs-emisor` - owner-only HMAC-signed APRS message sender: it plays AFSK audio and the owner keys the radio
- `/resolucion-espacial-gamma`, `/sensibilidad-gamma` and `/informe-mensual-gamma` - planar gamma-camera QC and the private monthly report
- `/dosimetria-pelicula` - EBT3 film dosimetry
- `/analizador-mcc` - PTW MCC PDD/profile analysis
- `/comparar-protocolos-rm` - MRI protocol comparison
- `/cursos/lineas-transmision` - interactive transmission-line course («Cursos» menu section)
- `/cursos/baterias` - interactive course on cells in series and parallel, with simulators
- `/radioaficionado` - private radio exam (admin)

Standalone routes:

- `/blindajes` - owner-only, memory-only room drafting, unshielded and NCRP 147 Archer-shielded CSN/NCRP comparison, NCRP point equipment (CT, mammography, fluoroscopy, vertical tube)

- `/quiz-creator` - quiz editor
- `/quizzes` - public quiz list
- `/host/:quizId` and `/join` - real-time multiplayer quiz flow
- `/ptb` and `/ptb/:pasteId` - encrypted Secure Paste flow
- `/admin`, `/exam-admin`, `/exam-admin/:sessionId` (and `/print`) and `/exam/join/:sessionId/:ticketSecret` - admin and QR exam flow

### Firebase (`src/firebase.js`)

Firebase config is base64-encoded and split across an array, but this is only
cosmetic because browser Firebase config is public by design. The module exports
`db` (Firestore) and `auth` (Firebase Auth). Do not treat Base64 encoding as a
security boundary. Keep production `firestore.rules` local and ignored, deploy
them from a private environment, and run `npm run check:security` before
publishing. See `SECURITY.md`.

Firestore collections:

- `BLOG` - blog posts, keyed by slug.
- `QUIZZES` - quiz definitions, keyed by slug.
- `QUIZ_SESSIONS` - real-time multiplayer quiz sessions.
- `PASTES` - browser-encrypted Secure Paste payloads.
- `USER_LIMITS` - Secure Paste frequency limiting.
- `EXAM_SESSIONS` - QR exam sessions, with `TICKETS`, `ANSWERS` and `CONFIG`
  subcollections. The session document is readable by any signed-in client, and anonymous
  sign-in is open to the world, so it must never carry `quizId`: with the id, a public
  quiz hands out its own answer key. The id lives in `CONFIG/quiz`, admin-only.
- `RADIO_TEMAS` - private radio-exam topics, admin-only in both directions.
- `APRS_PRIVADO` - document `emisor` with the signing secret, last counter, callsign, addressee and path of the APRS sender; admin-only in both directions (the secret is read only inside the counter transaction).

### Main modules

- `src/pages/ShieldingPage.jsx`, `src/components/shielding/`, `src/utils/shielding*.js` — private shielding workshop. Read `SHIELDING_WORKSHOP.md`. Work is transient: do not add uploads, browser storage, database records or hashes. The owner requested editable NCRP reference presets: keep them attributed in `shieldingPresets.js`, distinguish geometry/allocation assumptions from NCRP data, preserve manual overrides, and never refill cleared inputs in the evaluator. CSN remains independent: `shieldingCsnPresets.js` provides explicitly selectable radiography scenarios from GS 5.11. Preserve source attribution, the stated approximate mSv/mGy assumption, independent occupancies and manual blanks. Scene-wide CSN profile selection restores W, coefficients and the Archer check kVp; automatic equal workload shares are an application assumption, not tabulated U. Keep geometry, scene history and physical calculations pure. One action evaluates both methods; primary, scatter and leakage are contributions, not alternatives. NCRP secondary already includes leakage; do not add it twice or multiply patient counts by CSN workload shares. The plan is 2D and the unshielded result is the reference; it never changes. Declared layers (`shieldingBarriers.js`, material + mm, blank thickness never assumed; room-wide layers share a `groupId` and a per-wall edit detaches it) feed only the shielded result, through the pure `shieldingTransmission.js`: NCRP 147 Archer fits of the rows the profiles use, each with its table and printed page, never extrapolated (clamped to the plotted x_max/T_min, reported as warnings). Several materials are summed as lead equivalents of the same row; transmissions are never multiplied; leaded glass is lead. A door or window replaces the layered wall it opens (0.20 m along the ray, 10 degrees, application rule). Brick, other material, blank thickness, CT through non-lead/concrete and paths touching a layered barrier stay pending. No patient, receptor, x_pre, floor or ceiling attenuation. Sizing (`shieldingSizing.js`, `ShieldingSizing.jsx`) solves one additional thickness per point to its design goal P on every path; only it may add the declared x_pre to the NCRP primary; never extrapolate or round the displayed thickness down. Point equipment attenuates only its secondary. The CSN Archer check (Table A.1 at the profile kVp) is not the GS 5.11 graphs. PDF.js 6 requires Node 24 in CI; destroy the loading task, not the document proxy. Point equipment (`geometry: 'point'`, one `patient` position, explicit zero primary, CSN pending) takes only NCRP secondary, `T × N × K¹sec / d²`; CT sums per-group DLP terms (`ct_groups`), and editing κ or the scatter factor clears `secondary_envelope_confirmed` (N and DLP do not). Mammography uses 3.6e-2 mGy/patient at the isocentre, not the 4.9e-2 Table 4.7 row, which is referred to the tube and patient. Run both shielding suites (`test:shielding` includes `test-shielding-modalities.mjs` and `test-shielding-transmission.mjs`) and `build:web`. `dev:shielding` is a development-only harness; never add its auth-free route to the production router.

- `src/pages/RadioAudioStation.jsx`, `src/components/RadioNetworkMap.jsx`, `src/utils/radioAudioBrowser.js`, `src/utils/radioAudioModem.js`, `src/utils/radioAudioStation.js`, `src/utils/radioAudioTopology.js`, `src/utils/radioDecodeSession.js`, `src/workers/radioDecoder.worker.js` and `src/worklets/radioCapture.worklet.js` - real microphone/speaker transport, independent of the simulator. Read `RADIO_AUDIO_STATION.md` and run `test:radio-audio`, `test:emergency-radio` and `build:web`. Keep frame synchronization inside the streaming receiver, all audio processing local, directed delivery dependent on a received matching ACK, and shutdown cancellation immediate. DATA/ACK remain direct TTL-1. The v0.2 map propagates bounded, aged observations up to four hops; it has no message routing or MPR. Preserve per-link age across forwarding, duplicate suppression, control limits and ACK priority; an indirect node or display path never proves bidirectional reachability. Never imply that a software test validates an RF link. Worklet imports must not instantiate browser-only APIs such as TextEncoder at module load. The live frame is v2 (K=7 rate-1/2 convolutional code, soft Viterbi, interleaving, 64-bit sync); the simulator keeps uncoded v1. Noise robustness is the design target: `test:radio-audio` pins decoding under synthetic hiss, voices and knocks below the signal level, so any receiver change must keep those levels. A bit flipped on air is corrected, so tests build corrupt frames before coding with `voxBits`.

- `src/pages/AprsReceiver.jsx`, `src/utils/aprsModem.js`, `src/utils/ax25.js`, `src/utils/aprsParser.js`, `src/utils/aprsBrowser.js` and `src/worklets/aprsCapture.worklet.js` - receive-only APRS. Read `APRS_RECEIVER.md`; run `test:aprs` and `build:web`. The demodulator runs at the context's native rate with a bank of twist slicers; keep it pure so the worklet, file decoding and the Node suite share it. An empty packet list proves nothing, so modem tests must recover exact frames from modulated audio. Never upload, record or forward to APRS-IS; weather and other missing fields stay absent, never zero.

- `src/pages/SstvStation.jsx`, `src/utils/sstvModem.js`, `src/utils/sstvBrowser.js`, `src/utils/sstvDecodeSession.js`, `src/workers/sstvDecoder.worker.js` and `src/worklets/sstvCapture.worklet.js` - SSTV send/receive (Robot 36/72, Martin M1/M2, Scottie S1/S2 and PD90/120/180). Read `SSTV.md`; run `test:sstv` and `build:web`. Live decoding runs in a Web Worker fed by the capture worklet through a MessagePort; never decode on the audio thread (stalls drop microphone samples). `sstvModem.js` is pure (no browser APIs) so the worker, file decoding, the page self-test, post-RX re-decoding and the Node suite share it. Demodulation combines a 400 Hz high-pass clean wideband path (1700 Hz mix, 1.5 ms complex Blackman FIR, ≈1000 Hz cut-off, group delay compensated) with a parallel 820–2650 Hz + syllabic RMS AGC acoustic IF branch, Hann-windowed orthogonal FSK VIS correlators, a 1200 Hz narrow sync filter and, under low SNR, a whole-line ridge tracker (`trackRidge`, Viterbi over 4 ms spectra, fed before the AGC); keep the 1200 Hz power-share gate in `findEdge`, because that band reads ≈1200 Hz on bare noise too; do not go back to a moving average. The ring buffer scales dynamically as a power of two ≥ 6 s of `sampleRate` (so 88.2/96 kHz AudioContexts never wrap) and the worklet must not allocate per block except when sending PCM chunks. Keep the noise bench bounds, 2nd-harmonic speaker distortion, blind sync and re-decode tests green. The page produces audio only and never keys a radio; audio and images stay strictly local in browser RAM.

- `src/pages/CwDecoder.jsx`, `src/utils/cwDecoder.js`, `src/utils/cwSignal.js`, `src/utils/cwDecodeSession.js`, `src/utils/cwBrowser.js`, `src/utils/cwHeardAudio.js` and `src/workers/cwDecoder.worker.js` - CW decoder. Read `CW_DECODER.md`; run `test:cw` and `build:web`. `cwDecoder.js` is pure and shared by the Worker, whole-file decoding and the Node suite. Live capture reuses `sstvCapture.worklet.js`: changing that worklet affects both pages. The path score is relative to silence, so it doubles as the squelch; keep samples without data (`r = -1`: start-up, blanked spans) out of the noise estimate, because counting them as zeros makes noise look like Morse. Impulses in tests must be added before the band filter.

- `src/pages/AprsSender.jsx`, `src/utils/aprsSigner.js` and `src/utils/aprsSenderStore.js` - owner-only signed APRS sender. Read `APRS_EMISOR.md`; run `test:aprs` and `build:web`. `aprsSigner.js` must stay bit-for-bit identical to `normalizar_`, `calcularFirma_` and `autenticar_` of the Google Apps Script gateway: a difference throws nothing, the message goes out over the air and the gateway silently drops it as an invalid signature. The suite pins vectors from the original `firmador.html` and an Apps Script replica with *signed* bytes, so do not weaken either. Keep the secret out of `localStorage`, React state, URLs and logs; the counter is reserved in a Firestore transaction and a failed playback never reuses it. The page produces audio only, never keys a radio and never talks to APRS-IS; keep the receive-only `/aprs` page and its guarantees separate. `firestore.rules` is local: the `APRS_PRIVADO` rule (in `APRS_EMISOR.md`) must be deployed by the owner, never assumed. It validates the resulting document with `hasOnly`, so a new field in `aprsSenderStore.js` needs the same change in the rule, and the secret length limits are mirrored by `errorSecreto()`.

- `src/pages/TomoUniformity.jsx`, `src/components/TomoVolumeViews.jsx`, `src/utils/tomoDicom.js`
  and `src/utils/tomoUniformity.js` - reconstructed SPECT cylinder analysis. Read
  `TOMO_UNIFORMITY.md`; run `test:tomo` and `build:web`. Spheres use physical X/Y/Z
  spacing and must fit completely inside the selected radial/axial margins. Keep
  interior cold defects and negative reconstructed values; never threshold them out.
  These are extrema of sphere means, not single voxels or planar uniformity limits.
  Preserve the geometry review gate, result invalidation and execution-snapshot exports.
  The experimental metric has no normative conformity verdict. Do not replace the
  strict NM loader with a PET reader that silently selects a series or invents spacing.

- `src/pages/EmergencyRadioLab.jsx`, `src/components/EmergencyProtocolGuide.jsx`, `src/utils/emergencyRadio.js` and `src/utils/emergencyRadioAudio.js` - experimental distributed radio network. Read `EMERGENCY_RADIO.md` and run `npm run test:emergency-radio`. Protocol decisions must use received neighbor/topology reports and local ACK feedback, never the physical graph or node coordinates. Audio replay and frame decoding must share receiver samples; distinguish an end-to-end ACK from a hop ACK or observer evidence of receipt. Preserve bounded control traffic, MPR updates on selector changes, reverse ACK paths and the dense-network regression. Keep the on-page guide consistent with timing, framing and routing changes, and the equivalent linear audio model, ideal symbol timing and absence of RF transmission explicit.

- `src/pages/MccAnalyzer.jsx`, `src/utils/mcc*.js` — PTW MCC PDD and orthogonal profiles. Read `MCC_ANALYZER.md`; run `npm run test:mcc`. Keep electron ionization-to-dose conversion pointwise using TRS-398 Rev.1 Table 22, never apply it to already-converted dose, never extrapolate the table, and keep Sclin distinct from the uniform msr equivalent field in TRS-483. Unknown metadata must not inherit from another scan.

- `src/pages/GammaCameraQC.jsx`, `src/components/GammaImage.jsx`, `src/utils/gamma*.js` — planar line-source resolution, sensitivity and the private monthly report. Read `GAMMA_CAMERA_QC.md`. Never start monthly analysis until every DICOM is readable and the acquisition month and camera identity match; do not substitute export dates or silently split a batch. Keep per-file declarations and per-frame count duration/background. Missing activity, limits, acquisition checks or tomography review cannot yield conformity. The report uses the existing owner login and memory-only data; no private Firestore collection or browser persistence is added. The ChatGPT helper is manual image/prompt preparation, not an API call. Run `test:gamma`, `test:nema`, `test:cor` after changing the batch adapters.
- `src/pages/BandPlan.jsx` and `src/utils/bandPlan.js` — 2 m / 70 cm band plan. Read `BAND_PLAN.md`; run `test:bandplan` and `build:web`. Frequencies are integer hertz (never decimal MHz comparisons). Segments must stay contiguous from band edge to band edge. Mark community or software conventions (`custom`, `official: false`) apart from plan assignments, and do not add a frequency that could not be checked against the IARU R1 handbook or URE.
- `src/utils/navigation.js` — common categorized catalog for desktop and mobile; private report and radio exam links require the existing admin session.

- `src/pages/VimQuest.jsx`, `src/utils/vimQuest.js`, `src/utils/vimQuestEditor.js` — browser-local Vim game. Read `VIM_QUEST.md`; run `test:vim` and `build:web`. Keep actual Vim semantics, isolated mission histories/registers, exact goals, and progress-only persistence. Inserted text must not satisfy command requirements. The jsdom suite does not validate browser layout or native mobile keyboards.

- `src/pages/LineasTransmision.jsx`, `src/content/lineas-transmision.html`, `src/utils/transmissionLines.js` and `src/utils/transmissionLineWidgets.js` - transmission-line course. The HTML is trusted static content rendered with KaTeX after mount; the widgets draw inside the page root only and their returned cleanup must stop the animation and listeners. Keep the physics pure in `transmissionLines.js`, keep the figures quoted in the text consistent with it, and run `test:lines` and `build:web`.
- `src/pages/CursoBaterias.jsx`, `src/content/baterias.html`, `src/utils/batteryWidgets.js` and `src/styles/baterias.css` - battery course. Same pattern as the transmission-line course (trusted static HTML, KaTeX after mount, widgets confined to the page root with cleanup); run `build:web`.
- `src/pages/Blog.jsx` - paginated Firestore feed. Renders Markdown, code highlighting and math.
- `src/pages/UniformidadGamma.jsx` - DICOM flood upload, NEMA NU 1-2007 calculation, Pylinac-like
  cross-check and canvas rendering. It keeps apart three things that used to be a single green
  badge: the NEMA number, the validity of the acquisition, and the comparison against the limits of
  one camera. The resolution selector reports what each option really produces on the loaded file
  (real matrix, effective pixel, counts in the central pixel), and a traceability panel carries
  method version, geometry, pixels removed by cause, detector and window, checks and final state.
- `src/utils/nemaAcquisition.js` - acquisition validation and the four states: `Conforme`,
  `No conforme`, `No evaluable` and `Conforme numericamente, adquisicion no verificada`. A value
  inside the Siemens limits is not conforming if the flood was taken above 20 000 cps, with a
  collimator mounted, closer than 5 × the largest UFOV dimension, or with a pixel that is not
  square. The 0.5 % square-pixel tolerance is attributable to DICOM decimal rounding and is
  documented as a tolerance of this tool, not of NEMA.
- `src/utils/dicomPixels.js` - shared stored-pixel decoding: which transfer syntaxes can be read,
  `BitsStored`/`HighBit` masking with sign extension, the transfer syntax UID, and the frame count.
  Both `dicomParser.js` and `petNemaDicom.js` go through it, so a compressed study is rejected in
  one place and no reader invents frames out of surplus bytes. Note that this build of dcmjs returns
  the file meta group as the dict itself: reading `dicomData.meta.dict` silently yields an empty
  transfer syntax, which then passes as native.
- `src/pages/CorAnalysis.jsx`, `src/utils/corDicom.js` and `src/utils/corAnalysis.js` - in-browser NM multiframe center-of-rotation analysis. The classic branch implements NEMA NU 1-2007 §4.1 and reports all four upper bounds in millimetres. The experimental branch fits the common point of the central source backprojection lines and reports a containing sphere and covariance-oriented ellipsoid. NEMA defines the measurement, not a universal tolerance: keep local limits labelled as provisional until a labelled cohort supports sensitivity/specificity and independent validation. `src/utils/corStops.js` also accepts one NM file per stop (Siemens «COR NEMA» export, used by both the standalone page and the monthly report): stops are ordered by InstanceNumber and must form a complete set; the angular step and rotation direction are absent from those files and must be declared by the user, never inferred. Run `test:cor` (includes `test-cor-stops.mjs`).
- `src/pages/PetNemaFractionation.jsx` - PET image-quality phantom fill planner, live countdowns and per-sample initial/residual syringe measurement workflow.
- `src/utils/petNemaFractionation.js` - pure PET NEMA geometry, F-18 decay, theoretical ratios, per-sample recommendations and net activity-at-image projections.
- `src/pages/PetNemaAnalysis.jsx` and `src/utils/petNemaAnalysis.js` - NEMA NU 2-2018 §7.4 image-quality analysis of the acquired series: contrast recovery, background variability and lung residual error. It takes the **measured** `a_H` and `a_B` concentrations and derives the real activity ratio; only their quotient enters the contrast normalisation, so the unit cancels as long as both are expressed alike and referred to the same instant. All six spheres are treated as hot, so it does not implement the NU 2-2007/2012 cold-sphere contrast used by tools such as jQC-PET.
- `src/utils/petNemaDicom.js` - PET series loader. It owns **all** the DICOM in this chain: `petNemaAnalysis.js` receives a `volume[]` whose voxels are already quantitative and contains no DICOM logic at all. Keep it that way. Each frame gets its own Rescale transformation, resolved with the precedence per-frame `PixelValueTransformationSequence` → shared → root dataset → identity, and the resolved calibration is reported back in `series.calibration` so it can be verified. This is not cosmetic: NU 2-2018 §7.4 pools 60 background ROIs across five axial planes, so frames scaled by different factors would inject variability that is not in the image, and while a uniform scale factor cancels in the NEMA ratios, a wrong **intercept** does not. `RealWorldValueMappingSequence` is not read, and no vendor-private factor is applied.
- `src/pages/RTPlanCompare.jsx` and `src/utils/rtPlanParser.js` - DICOM RT Plan comparison.
- `src/pages/Tg43Calculator.jsx` and `src/lib/brachy/` - HDR Ir-192 TG-43 calculations.
- `src/pages/AcrQcPage.jsx`, `src/lib/acr-qc.js`, `src/utils/acrQcRois.js` and `src/utils/acrQcValidation.js` - ACR Medium Phantom DICOM analysis. Read `ACR_QC.md`. PIU uses 160 cm² and must retain low-signal interior defects. Only the proposed anterior, exterior-connected notch is excluded from the small ROIs, and its overlay requires visual review; ghosting includes the entire large ROI. A complete assessment requires both ACR series, the sagittal localizer, acquisition checks and recorded visual tests. Complementary ellipse/grid/T2 PSG measurements must not determine the ACR verdict. Every input change invalidates results; exports use the last execution snapshot. Run `npm run test:acr` after changes.
- `src/pages/LectorRapido.jsx` and `src/utils/rsvp.js` - RSVP reader with localStorage persistence.
- `src/pages/InformeTanques.jsx` - iframe wrapper for the interactive Lu-177 tank report. The required static report is `public/Informe-Tanques-Terminal.html`; keep it tracked because the page loads it at runtime through `import.meta.env.BASE_URL`.
- `src/pages/QCodes.jsx` and `src/utils/qcodes.js` - Q-code study quiz. Three 4-option question modes (code to meaning, meaning to code, and a cloze over the usage example), a three-step hint ladder (theme, 50/50, mnemonic), Leitner-box spaced repetition that resurfaces weak codes, per-code mastery, theme/deck filters and CW playback through the Web Audio API. Every entry's `example` **must contain its own code**: the cloze mode blanks it out to build the question.
- `src/pages/MorseTrainer.jsx`, `src/components/morse/`, `src/utils/morse.js` and `src/utils/morseTrainer.js` - Morse trainer. The guided course follows LCWO: its exact 41-character order across 40 lessons, timed 1–5 minute random-group copies, configurable character/effective speed, tone, start/group delays, Farnsworth timing and a recommendation to advance after three distinct, completed, unassisted practices at ≥90%, including the newly introduced characters. Lesson selection remains manual. The other panels provide free copying practice, a straight key with sidetone, a visual quiz, and the full reference plus a two-way translator. `morse.js` owns the table, encoding, timing and Web Audio, and is shared with `/q-codes`; `morseTrainer.js` owns the LCWO/Koch order, decks, session generation, grading and quiz building. Keep the timing in `morse.js` and the pedagogy in `morseTrainer.js`.
- `src/utils/morseProgress.js` - versioned `morse_learning_v2` storage separates reception, transmission and visual results. Legacy mixed counters remain untouched. Retention advances only on due, unassisted reviews on distinct days; an entire copied group updates each character’s schedule once. Reception review uses recorded substitutions and overdue characters, strictly within the active deck. Aligned edit operations in `gradeCopy` feed both scores and progress: never return to positional comparison or ignore insertion errors. Run `npm run test:morse` (both suites) after edits.
- `src/utils/leitner.js` - weighted selection helpers used by both trainers; the Q-code trainer retains its original progression. `progress` is `{ [key]: { box, correct, wrong, seen } }`, keyed by Q-code in `/q-codes` while Morse uses the separate per-skill model above; `qcodes.js` re-exports it so the page API did not change.
- `src/utils/localSettings.js` - tolerant localStorage reads for page preferences.
- `fdtd-wasm/src/lib.rs`, `fdtd-wasm/src/cartesian3d.rs`, `src/pages/FdtdSimulator.jsx`, `src/components/fdtd/FdtdField3D.jsx` and `src/utils/fdtd*.js` - the 3D antenna solvers. Rust/WebAssembly is the production backend; numerically equivalent JavaScript implementations are the compatibility fallback and supply Node regression tests. Dipoles, vertical monopoles and centre-fed long wires evolve `Er`, `Ez` and `Hphi` on a meridional `(r,z)` grid, use the cylindrical-axis update at `r=0`, CPML at the outer radial and axial boundaries, and reconstruct the full volume by revolution. The Yagi-Uda uses a Cartesian `(x,y,z)` solver with all six field components so its reflector, driven element and directors remain parallel wires instead of rotational rings. Both solvers export signed magnetic/electric components and `|E|`. The pulsed feed monitor provides broadband `Zin(f)` in ohms and `S11` relative to 50 ohms; a continuous source only validates the nominal-frequency bin, because ratios at the other bins are spectral leakage rather than impedance. `fdtdAnalysis.js` masks bins without sufficient current and accepts resonance only from an interpolated `Xin = 0` crossing. Surface current is derived from the circulation of the magnetic field, and its complex distribution supplies the far-field E-plane pattern and 3D directivity. Keep both Rust and JavaScript public APIs numerically equivalent and run `npm run test:fdtd` after either changes.
- `src/pages/RtAnonymizer.jsx`, `src/utils/dicomAnonymizer.js`, `src/utils/zipDownload.js` - client-side DICOM RT study anonymizer. It remaps all non-standard UIDs consistently across CT/RTSTRUCT/RTPLAN/RTDOSE, preserves RT references and PixelData, writes de-identification markers, and downloads a STORE-only ZIP.
- `src/pages/QuizHost.jsx`, `QuizJoin.jsx`, `QuizPlay.jsx`, `QuizList.jsx`, `QuizCreator.jsx` - quiz system.
- `src/pages/PasteCreate.jsx`, `PasteView.jsx` and `src/utils/pasteCrypto.js` - AES-GCM
  Secure Paste. The 256-bit key is random, independent of the document id, and travels
  only in the URL fragment (`/ptb/CODE#k=...`), which browsers never send to the server.
  It used to be derived from the document id, so anyone who could read the document could
  derive its key: the ciphertext was decorative. Never derive the key from anything that
  reaches Firestore. `decryptLegacyPasteContent` exists only to keep already-shared links
  working and can be deleted once every pre-change paste has expired (7 days maximum).

### PET NEMA fractionation

The PET NEMA implementation is documented in `PET_NEMA_FRACTIONATION.md`. It was migrated from the historical workbook `PET.Prueba de calidad de imagen.Fraccionamiento.xlsx`, which is no longer tracked in the repository.

Keep domain calculations in `src/utils/petNemaFractionation.js` and UI concerns in `src/pages/PetNemaFractionation.jsx`. Preserve the operational assumptions unless the protocol is intentionally revised:

- F-18 half-life and acquisition interval: 110 minutes.
- Background concentration at both acquisitions: 5.3 kBq/ml.
- Sphere-to-background ratios: 8:1 for the first acquisition and 4:1 for the second.
- Prepare two background fractions and add the second after the first acquisition. Their required activity is identical only when both are prepared at the same time.

### Key dependencies

- `dicom-parser` and `dcmjs` - DICOM parsing.
- `marked`, `highlight.js`, `dompurify`, `katex`, `marked-katex-extension` - technical content rendering.
- `chart.js` and `react-chartjs-2` - charts.
- `firebase` - Firestore and Auth.

### Styles

Global styles live in `src/styles.css`; each page imports its own `src/styles/<module>.css`.

The UI uses CSS custom properties from `src/styles.css`, such as `--bg-secondary`, `--text-muted`, `--accent-blue` and `--border`.

### Documentation files

`.gitignore` ignores `*.md` except an explicit allowlist (`!SECURITY.md`, `!GAMMA_CAMERA_QC.md`, ...).
A new module document is silently left out of commits unless it gets its own `!NAME.md` entry.

### COR source review

`corValidation.js` and `CorAcquisitionForm.jsx` are shared by standalone COR and the
monthly report. Unknown setup/radius/limits must stay unknown; a manual radius must
never override incompatible DICOM geometry. Preserve measured axial motion when
recentering the ROI. The 32 mm excursion and 50 mm inter-head displacement in
`test-cor-analysis.mjs` are independent ground truth checks. Run `test:cor`,
`test:gamma`, `test:nema` and `build:web` after changing this chain.
