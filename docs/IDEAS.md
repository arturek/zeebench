# zeebench — Feature Ideas & Roadmap

Ideas for future improvements, grouped by whether they work with **existing ZeeTweak 5.x / stock firmware** or would require **firmware additions**.

---

## No Firmware Changes Required (Client-Side in `zeebench`)

### 1. Waveform Analysis & DSP (60k FPGA Captures)
- [x] **FFT Spectrum Analyzer:** Hann / Blackman / Flat-top windowed FFT in dBV / dBm using the capture's exact `sampleRateHz`, with peak frequency markers and harmonic / THD readouts.
- [x] **Math Channels:** Software-computed traces for `CH1 − CH2` (differential), `CH1 + CH2`, `CH1 × CH2` (instantaneous power), and optional low-pass / moving-average filtering.
- [x] **Formula Math Channels:** A math channel generated from an expression (`t`, `x`, `f`, `ch1`, `ch2`, `m1`�`m6`) sharing the Arbitrary Waveform parser; displayed alongside real traces and usable as a source for other math channels.
- [x] **XY (Lissajous) Mode:** Plot CH1 vs CH2 for phase-shift inspection and I–V curves.
- [x] **Protocol Decoders (UART, I²C, SPI, PWM):** Threshold CH1/CH2 into digital edges and render decoded hex/ASCII packet bubbles directly on the zoomed waveform.
- [x] **Cursor-Gated Measurements:** Compute Vpp, RMS, Mean, Frequency, Duty Cycle, Pulse Count, and 10%–90% Rise/Fall time strictly between the X1–X2 pink cursors.

### 2. Live Capture & Comparison
- [x] **Waveform History:** Review and save individual frames from a rolling buffer of recent Live Waveform captures.
- [ ] **Reference Waveform Overlay:** Pin any saved capture as a translucent ghost trace behind live or newly captured waveforms to compare before/after circuit changes.
- [x] **Multi-Frame Infinite Persistence:** Accumulate consecutive Live Waveform captures into the Phosphor density buffer to catch intermittent glitches or build eye-like envelopes.
- [ ] **Limit / Glitch Auto-Capture:** During Live Waveform or DMM mode, automatically save to Gallery (and optionally beep) whenever a signal crosses a user-defined threshold.

### 3. Hardware & Interop Conveniences
- [x] **One-Click Bulk Gallery Import from Flash (`0x17 PERSIST`):** Read the screenshot index (`0x080BF000`) and occupied 2048 B slots (`0x080C0000`, up to 63 waveforms) directly over USB in ~1–2 s — and allow extracting them from offline `.zwflsh` backups — without manually scrolling through Gallery on the scope.
- [x] **Direct sigrok / PulseView (`.sr`) Export:** Package 60k captures as native `.sr` archives (ZIP + metadata + channel data) for one-click opening in PulseView.
- [x] **Keyboard Shortcuts:** Configurable bench hotkeys (`Space` = capture/freeze, `L` = live waveform, `M` = DMM, `R` = reset zoom, `C` = toggle cursors, `?` = customize).

### 4. Multimeter (DMM) Enhancements
- [x] **Software Relative (Δ / Tare) & Shunt/Power Calculator:** Zero out lead resistance/offset in software, or enter a known shunt/load resistance to show live `I = V/R` or `P = V²/R` alongside the meter reading.
- [ ] **Audio Continuity / Limit Alert:** Optional Web Audio tone when the `BEEP` flag triggers or a reading enters/leaves a target window.
- [ ] **Saved DMM Sessions:** Persist logged DMM runs in `IndexedDB` alongside scope captures for later inspection and CSV export.

---

## Optional Future ZeeTweak Firmware Additions

- [x] **Fast Live Envelope Command (`0x12`, ~1.2–1.8 KB, `CAP_ENVELOPE = 0x10`):** Return the 300-column CH1/CH2 min/max envelope + 540 B settings/measurements (`ZWENV\0\0\0`, ~2 frames → 20–25+ FPS live view), automatically pulling a full 60k `0x11` capture on Freeze/Stop.
- [x] **Framed DMM Reading Command (`0x13` / `0x93`, `CAP_DMM = 0x20`):** Return the current 14-byte FS9922 DMM state over the high-speed framed link so `zeebench` can display and log live DMM readings simultaneously in oscilloscope + mini-DMM overlay mode without switching to 2400 baud.
- [x] **Live Arbitrary Waveform Upload (`SET_GEN_WAVE`, `0x14` / `0x94`, `CAP_GEN_WAVE = 0x40`):** Upload a 256-byte (0–255) waveform table directly to RAM/FPGA over USB in FIFO-safe 16-byte chunks (no reflashing) so `zeebench` can draw waveforms, evaluate math formulas, or replay captured scope traces out of the built-in signal generator.
- [x] **Remote Oscilloscope & Signal Generator Control (`SCOPE_CTRL`, `0x15` / `0x95`, `CAP_CONTROL = 0x100`):** Direct parameter setters + authoritative live state readback (timebase, V/div, AC/DC coupling, 1×/10×/100× probe, 20 MHz BW limit, vertical offset, trigger source/mode/edge/level/50%, Run/Stop/Single, AUTO-set, and SigGen output/pattern/frequency/duty).
- [ ] **Remote Multimeter Control:** Remotely toggle DMM mode and select MCU-controlled functions (DCV, ACV, Ω, Continuity, Diode, Capacitance, Hold, Rel) over the framed link (physical jack selection for high-current inputs remains manual).
- [ ] **Automated Bode Plot / Frequency Response Analyzer (FRA):** Combine remote SigGen frequency sweeps (10 Hz → 10 MHz) with CH1/CH2 capture to automatically plot Gain (dB) and Phase (°) vs frequency.
- [x] **Pipelined / Sliding-Window `DATA_ACK`:** Reduce stop-and-wait USB frame round-trip latency during full 60k waveform transfers and 430 KB flash backups.
