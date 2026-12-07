# AGENTS.md — zeebench

Browser-based WebUSB oscilloscope workbench for Zeeweii DSO3D12 / DSO2512G (stock & ZeeTweak 5.x firmware).
TypeScript + React 19 + Vite 6 + Vitest 3, deployed as static assets (`wrangler.jsonc`).
See `README.md` for user docs, `docs/PROTOCOL.md` for wire formats and register specs, and `docs/IDEAS.md` for the feature roadmap.

## Commands

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run (unit tests for protocol, parsers, DSP, flasher)
npm run build       # tsc --noEmit && vite build -> dist/
npm run dev         # local Vite dev server
```

Always run `npm run typecheck`, `npm test`, and `npm run build` before finishing code changes.

## Hard Constraints

### 1. MIT Clean-Room License Boundary
- This repository is **MIT-licensed**. Never copy source code, lookup tables, or magic arrays from GPLv3 `zeetweak.py`.
- Implement protocol, DSP, and flashing logic strictly from public specs (`docs/PROTOCOL.md`), math, or MIT-licensed references (`THIRD_PARTY_NOTICES.md`).

### 2. Hardware & Firmware Safety Invariants
- **No accidental power cut on connect:** CH340 modem control (`0xA4`) MUST keep DTR and RTS inactive (`0x00FF`) during normal connect, reconnect, and baud switches. Asserting DTR/RTS can cut soft-power on DSO3D12 scopes.
- **Protect bootloader & calibration:** The `.fls` validator (`src/parsers/fls.ts`) and W806 flasher (`src/transport/w806-flasher.ts`) MUST always skip `secboot` (`0x08002000`) and refuse any image overlapping persistent calibration/settings (`>= 0x08096000`).
- **Keep safety warnings intact:** The W806 XMODEM-1K flasher is experimental and untested live on hardware — preserve both the experimental risk confirmation and the DSO3D12 continuous power-button hold warning in `src/ui/ToolsModal.tsx`.

### 3. Verified Real-Hardware, Privacy & UI Invariants
- **2 Mbps USB throughput:** Keep the pipelined Bulk IN URB queue (`src/transport/ch340.ts`) and throttled React state updates (`rxBytes`, `flashProgress` in `src/App.tsx`). Unthrottled `setState` per USB chunk starves Bulk IN reads and triggers frame timeouts during 430 KB flash backups.
- **Settings backward compatibility:** Persisted settings live in `localStorage["zeebench:settings:v1"]` (`src/storage/db.ts`). Always normalize nested configs (`normalizeMathChannel`, `normalizeProtocolConfig`, `normalizeFftConfig`) and provide nullish-coalescing fallbacks (`settings.newField ?? defaultVal`) so existing user profiles and Vite HMR never break.
- **Plot modes (`yt` / `xy` / `fft`) & high-res mouse wheel zoom:** Keep the native non-passive `wheel` listener with proportional exponential scaling (`deltaMode`-normalized) and live refs in `src/ui/ScopeViewport.tsx` (React synthetic `onWheel` or fixed-step zoom breaks smooth-scroll mice like Logitech MX Master). Preserve separate per-capture zoom views (`viewState`, `xyViewState`, `fftViewState`) and ensure all three plot modes remain supported in `renderCapturePngBlob` (`src/plot/scope-canvas.ts`).
- **Theme & custom trace colors:** Support both Dark (default) and Light themes plus custom CH1/CH2/Math colors. Use CSS custom properties (`src/styles/app.css`) and `getScopePalette(theme, ch1Color, ch2Color)` (`src/plot/scope-canvas.ts`) rather than hardcoded dark-only colors.
- **Privacy & Legal sync:** `zeebench` must remain 100% client-side (no capture/USB uploads, no tracking cookies — only cookie-less Cloudflare Web Analytics). Keep `src/ui/LegalModal.tsx` and standalone `public/privacy.html` in sync whenever browser storage keys, analytics, or disclaimers change, and preserve the `Clear Local Browser Data` flow.

## Codebase Layout

- `src/transport/` — WebUSB CH340 driver (`ch340.ts`), baud-rate math, ZeeTweak 5.x framed link, experimental W806 XMODEM-1K flasher.
- `src/protocol/` — ZeeTweak 5.x frame codec (`0x5A 0x57`), CRC-16/CCITT-FALSE, CRC-32, JAMCRC-32.
- `src/parsers/` — Parsers/serializers for `.zwcap` (CBOR), `.zwdump`, `.zwshot`, `.zwflsh`, `.fls`, 2048 B Gallery screenshots, bulk Flash Gallery extractor (`flash-gallery.ts`), FS9922 DMM frames (`fs9922.ts`), stock ASCII dumps, ZIP archive builder (`zip.ts`), CSV export, and unit formatting.
- `src/plot/` — HiDPI 2D canvas renderers for Y-T, XY, and FFT views (`scope-canvas.ts`), decimation/zoom axis math, Blackman-windowed Sinc & digital Phosphor DSP, PNG export.
- `src/dsp/` — FFT Spectrum Analyzer (`fft.ts`), Math Channels (`math.ts`), XY Lissajous (`xy.ts`), Protocol Decoders (`protocol-decode.ts`), Cursor-Gated Measurements (`gated.ts`), Arbitrary Waveform Synthesis & Formula Parser (`arb-wave.ts`), and synthetic demo captures (`demo-traces.ts`).
- `src/model/` — Capture types, scale resolution, auto-measurement definitions & fallback stats.
- `src/storage/` — `localStorage` user settings, `IndexedDB` (`zeebench-v1`) capture gallery & data clearing helpers (`db.ts`), and Web Audio capture beep (`audio.ts`).
- `src/ui/` — React components (`ConnectionBar`, `ScopeViewport`, `PinnedMetricsBar`, `ZoomMinimap`, `ChannelColorPicker`, `MeasurementPanel`, `DualRangeSlider`, `DmmView`, `GalleryStrip`, `DiagnosticDrawer`, `ToolsModal`, `ArbWaveTab`, `LegalModal`, `UiTour` / `tour-steps.ts`).
- `src/styles/` — Global stylesheet (`app.css`) with dark/light theme tokens.
- `public/` — Static assets and theme-synced standalone pages (`dso3d12-help.html`, `privacy.html`).
