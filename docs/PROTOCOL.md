# zeebench — Hardware & Protocol Reference

This document records the hardware-verified USB findings, CH340 register sequence, ZeeTweak 5.x framed protocol, and offline/passive capture formats supported by `zeebench`.

---

## 1. WebUSB Direct CH340 Transport (Real DSO3D12 Findings)

Verified live on a Zeeweii **DSO3D12** (WCH CH340, `VID 0x1A86`, `PID 0x7523`, chip version `35 00`, ZeeTweak 5.x firmware):

### Web Serial vs. WebUSB Transport Options
1. By default on Windows, Chromium's Web Serial backend asserts `DTR_CONTROL_ENABLE` and `RTS_CONTROL_ENABLE` in Win32 `DCB` during `port.open()` (and Web Serial has no in-place `setBaudRate()`, requiring close/reopen on rate changes). On the DSO3D12, asserting DTR/RTS trips the power/reset circuit.
2. **Web Serial (default on desktop Windows / macOS / Linux):** Uses the standard OS VCP driver (`CH341SER` / `ch341`) with a 64 KiB read buffer (`bufferSize: 65536`) and immediate best-effort `setSignals({ dataTerminalReady: false, requestToSend: false })`. On Windows, enabling **Disable ModemHandShake** in the WCH CH340 driver (`Device Manager → Ports → CH340 → Properties → Port Settings → Advanced`) suppresses driver-level DTR/RTS assertion across `open()` and baud-change reopens while keeping the COM port available for native tools.
3. **Direct WebUSB (default on Android USB-OTG; selectable on Windows & Linux):** Talks directly to the CH340 via `navigator.usb`, avoiding COM/TTY-driver modem handshaking altogether and supporting in-place baud switching via register `0x1312` without close/reopen. Requires WinUSB (via Zadig) on Windows or unbinding the kernel `ch341` module (`rmmod ch341` / udev rule) on Linux; on macOS, the built-in `AppleUSBCHCOM` driver claims the interface, so Web Serial is recommended.

### CH340 Control Transfer Init Sequence
All vendor control transfers target `requestType: "vendor"`, `recipient: "device"`:

| Step | Dir | `request` | `value` | `index` | Purpose |
|------|-----|-----------|---------|---------|---------|
| 1 | IN (2 B) | `0x5F` | `0x0000` | `0x0000` | Read CH340 chip version |
| 2 | OUT | `0xA1` | `0x0000` | `0x0000` | Serial init |
| 3 | OUT | `0x9A` | `0x1312` | `divisorVal` | Set baud prescaler/divisor (in-place!) |
| 4 | OUT | `0x9A` | `0x2518` | `0x00C3` | Set LCR 8N1 (`ENABLE_RX 0x80 \| ENABLE_TX 0x40 \| CS8 0x03`) |
| 5 | OUT | `0x9A` | `0x2727` | `0x0000` | Disable hardware flow control |
| 6 | OUT | `0xA4` | `0x00FF` | `0x0000` | Modem control (**active-low**: `DTR=0x20`, `RTS=0x40`; `0xFF` keeps both inactive) |

### CH340 Baud Divisor Formula (`48,000,000 Hz` Clock)
```text
baud = 48_000_000 / (2^(12 - 3*ps - fact) * div)
ps ∈ [0..3], fact ∈ {0, 1}, div ∈ [fact ? 9 : 2, 256]
low  = 0x80 | (fact << 2) | ps   // bit 7 disables 32-byte RX holdback
high = (256 - div) & 0xFF
val  = (high << 8) | low
```

Hardware-verified register values:

| Baud Rate | `0x1312` Value | Error | Notes |
|-----------|----------------|-------|-------|
| `115200` | `0xCC83` | 0.16% | Scope boot default |
| `460800` | `0xF383` | 0.16% | Supported (`fact=0, div=13`) |
| `921600` | `0xF387` | 0.16% | Supported |
| `1000000` | `0xFA83` | 0.00% | Verified live — lowest retries (`1/421` on 430 KB flash in `7.3 s`; live FPGA `1.30 FPS`) |
| `1500000` | `0xFC83` | 0.00% | Verified live (**default** — highest throughput: 430 KB flash in `6.9 s`, `10/421` retries; live FPGA `1.53 FPS` / `~653 ms`) |
| `2000000` | `0xFD83` | 0.00% | Verified live — higher CH340 32 B RX FIFO overrun rate (`29/421` retries on 430 KB flash in `9.4 s`; live FPGA `0.95 FPS`) |

### Pipelined 128×32 B Bulk IN Reader & Adaptive Stall Recovery
The default CH340 Bulk IN reader pipelines **128 concurrent `32`-byte (`epIn.packetSize`) `transferIn` URBs** in strict FIFO order to address two USB traps.

1. **FIFO overrun at 1–2 Mbps:** A single `transferIn` loop introduces 1–3 ms JS/IPC gaps that overflow the CH340 32-byte RX FIFO (which fills in `160 µs` at 2 Mbps vs `213 µs` at 1.5 Mbps and `320 µs` at 1 Mbps).
2. **Missing ZLP on exact 32-byte multiples:** CH340 does not emit a Zero-Length Packet when a frame's wire length (`payload + 10 B`) is an exact multiple of 32 bytes (e.g., 64 B, 512 B, 608 B), causing large `transferIn(epIn, 2048)` calls to stall indefinitely in WinUSB.

When a USB bus hiccup still drops bytes mid-frame, `ZeeTweakLink` uses visibility-aware recovery:
- **Foreground tabs:** detects mid-frame stalls after `~80 ms` of silence once synced on `[0xA5, 0x5A]` (attempt 0) and backs off per-frame ACK timeouts (`200 → 400 → 800 → 1000 → 1000 ms` at 1–2 Mbps).
- **Hidden/background tabs (`document.visibilityState === "hidden"`):** disables fast mid-frame detection and uses conservative `1000 ms` ACK/parser stale timeouts so browser timer throttling never triggers spurious NAKs or aborts.

---

## 2. ZeeTweak 5.x Bidirectional Framed Protocol

### Wire Frame
```text
[0xA5, 0x5A] + <BBHH(version=1, type, seq, plen)> + payload[0..1024] + <H(crc16)>
```
- **CRC-16/CCITT-FALSE:** init `0xFFFF`, poly `0x1021`, MSB-first, no final XOR, computed over the 6-byte header + payload.
- `seq` cycles `1..=0xFFFF` (little-endian).

### Commands & Responses
| Request | Response | Payload / Behavior |
|---------|----------|--------------------|
| `0x01 HELLO` | `0x81 INFO` | `<BHHI(version, maxControl, maxData, caps)` (`0x10` = `CAP_ENVELOPE`, `0x20` = `CAP_DMM`, `0x40` = `CAP_GEN_WAVE`, `0x80` = `CAP_FLASH`, `0x100` = `CAP_CONTROL`, `0x200` = `CAP_WINDOW`; official ZeeTweak 5.0 reports `0x8F`) |
| `0x02 SET_BAUD` (`<I rate`) | `0x82 BAUD_STATUS` (`<B status`) | On `OK (0)`, switch CH340 baud in-place and confirm with `HELLO` within `1.0 s` (scope auto-reverts if unconfirmed) |
| `0x10 LCD_SCREENSHOT` | `0x90 BEGIN` (`kind=1`) → `0xC0 DATA` / `0x40 DATA_ACK` | `ZWSHOT\0\0` container |
| `0x11 FPGA_CAPTURE` | `0x91 BEGIN` (`kind=2`) → `0xC0 DATA` / `0x40 DATA_ACK` | `ZWDUMP\0\0` container |
| `0x12 ENVELOPE` | `0x92 BEGIN` (`kind=4`) → `0xC0 DATA` / `0x40 DATA_ACK` | `ZWENV\0\0\0` container (`1,172 B` 1-CH or `1,772 B` 2-CH, gated on `CAP_ENVELOPE = 0x10`) |
| `0x13 DMM_READ` | `0x93 DMM_DATA` (`16 B`) | `<BB14s(flags, modeIndex, fs9922Packet)` (`flags`: `0x01 VALID`, `0x02 ENABLED`, `0x04 FULLSCREEN`; gated on `CAP_DMM = 0x20`) |
| `0x14 SET_GEN_WAVE` (`<BB + samples[0..N]`) | `0x94 GEN_WAVE_STATUS` (`8 B`) | Chunked 256-byte (0–255) signal generator waveform upload & output control (gated on `CAP_GEN_WAVE = 0x40`) |
| `0x15 SCOPE_CTRL` (`<B op + args`) | `0x95 SCOPE_STATE` (`32 B`) | Direct oscilloscope & signal generator parameter setters + live state readback (gated on `CAP_CONTROL = 0x100`) |
| `0x17 PERSIST` (`<II addr, len`) | `0x97 BEGIN` (`kind=3`) → `0xC0 DATA` / `0x40 DATA_ACK` | `ZWFLSH\0\0` container (`0x08096000..0x080FF000`, plus FPGA slot 0 `0x08087000..0x08096000` on updated ZeeTweak) |
| `0x40 DATA_ACK` | — | `<HHB(xid, nextExpected, status)` or `<HHBB(xid, nextExpected, status, window)` (optional 6th byte on `BEGIN` ACK negotiates Go-Back-N sliding window `1..4` when `CAP_WINDOW = 0x200` is advertised) |
| `0x41 ABORT` | — | `<H(xid)` |
| `0xFF ERROR` | — | `<BBH(code, reqType, detail)` |

### FPGA Capture Completion Diagnostics

In Vite development builds, the closed **Diagnostic Log** button shows an unread count for FPGA transfer anomalies. Open the drawer to acknowledge them and use **Latest FPGA diagnostic** to jump to the most recent marked entry. **Copy** retains the original log text.

After **Stop** or **Freeze** in Fast Live mode triggers a full `0x11` fetch, open **Diagnostic Log** and use **Copy** to collect the local log. The completion line identifies the transaction by `xid` and records the transfer size, negotiated window, final DATA sequence, payload size and CRC, and outgoing ACK. Times prefixed with `+` are relative to the start of the fetch. The ACK entry includes the host write duration and, when available, the USB OUT status and bytes written out of the requested byte count. Otherwise it shows the requested count alone. Even a full USB OUT write cannot confirm that the scope received or processed the ACK.

The latest completion is observed for up to four seconds. The passive observer inspects the first 4,096 bytes of each buffered batch and keeps details for up to 12 RX completions per batch. A complete duplicate must match the final DATA frame byte for byte. A matching partial DATA tail is logged only alongside a CRC-valid ERROR that names the same `xid` and `0x11` request. Matching CRC-valid ERRORs can also be logged while processing framed traffic. A DMM baud probe that starts during the observation window is logged to show timing overlap only. These observations leave ACK and retransmission behavior unchanged. Routine Live 60k completions stay quiet, with write failures, short writes and matching late events still eligible for logging.

---

## 3. Containers & Passive Formats

### `ZWSHOT\0\0` (LCD Screenshot, v7, 64 B header)
- Contains 256×RGB565 LE palette + `width * height` indexed framebuffer (`mode=0` RAW or `mode=1` RLE `(count, byte)` pairs), both verified with IEEE CRC-32.

### `ZWDUMP\0\0` (FPGA Capture, v3–v5, 128 B header)
- Flags: `CH2=0x01`, `BUSY=0x02`, `FULL=0x04`.
- Sample encoding: `encoding=0` RAW or `encoding=1` 1000-sample blocks (`mode=0` raw, `mode=1` 4-bit zigzag delta with `0xF` + 8-bit escape).
- Followed by `340 B` settings + `2 × 100 B` measurements (DSO3D12 layout). All 5 sections verified with IEEE CRC-32.
- In ZeeTweak 5.1+, opening a saved FPGA capture (`F1`–`F3`) in the on-device screenshot viewer streams the raw `ZWDUMP\0\0` container over UART when a host is connected.

### `ZWENV\0\0\0` (Fast Live Envelope, v1, 32 B header)
- 32 B LE header: `"ZWENV\0\0\0"` (`0..7`), `version=1` (`8..11`), `flags` (`12..15`: `0x01 CH2`, `0x02 BUSY`, `0x04 ROLL`, `0x08 ZOOM`), `columns=300` (`16..19`), `state_len=540` (`20..23`), `tick_ms` (`24..27`), `payload_crc32` (`28..31`, IEEE CRC-32 over all bytes after the 32 B header).
- Payload: `ch1Min[300]`, `ch1Max[300]`, optional `ch2Min[300]`, `ch2Max[300]` (when `flags & 0x01`), followed by `state[540]` (`340 B` DSO3D12 settings + `100 B` CH1 measurements + `100 B` CH2 measurements). Waveform bytes use `0..255` inverted screen coordinates identical to 2048 B Gallery screenshots.
- Used automatically for fast (~20–25+ FPS) Live Waveform streaming when `caps & CAP_ENVELOPE (0x10)` is advertised (configurable via `localStorage["zeebench:settings:v1"].liveWaveformMode`: `"fast"` default or `"full"` for 60k `0x11` live). Stopping or freezing fast Live mode automatically pulls one full 60k `0x11` capture for deep zoom, FFT, and protocol decoding.

### `ZWFLSH\0\0` (Persistent Flash Backup, v1, 32 B header)
- Covers persistent flash window `0x08096000..0x080FF000` (`430,080 B`), IEEE CRC-32 verified.

### Legacy 2048-Byte Gallery Screenshot (`2034..=2056` B)
- `0..300` CH1 min, `300..600` CH1 max, `600..900` CH2 min, `900..1200` CH2 max (inverted screen coordinates: `0` = top, `128` = 0 V center, `255` = bottom).
- `1200..1740`: settings + CH1/CH2 measurements (`12×i64 LE + 2×i16 LE`).
- Supports 3 offset maps: `DSO3D12` (v3.x), `DSO2512G v2`, `DSO2512G v1`.
- **ZeeTweak 5.1+ FPGA Preview Tag (`ZWFP`, 20 B at `0x700`):** Gallery slots `60..62` hold preview records for the 3 saved FPGA waveforms (`magic="ZWFP"`, `version=1`, `fpgaSlot`, `sequence`, IEEE `crc32` over bytes `0..15`).

### Saved FPGA Waveform Flash Slots (`ZWFCAP\0\0`, 3 × 60 KiB)
- ZeeTweak 5.1 stores up to 3 full FPGA captures in internal flash (`0x08087000`, `0x080E0000`, `0x080EF000`; `0xF000` = `61,440 B` each):
  - 64 B `ZWFCAP\0\0` header (`version=1`, `headerLen=64`, `sequence`, `captureLen`, `captureCrc32`, `slot`, `headerCrc32` over `0..31`, `commit=0x45564153` `"SAVE"`, `0xFF` padding `40..63`) followed by a standard `ZWDUMP\0\0` container.
  - Slots 1 & 2 (`0x080E0000..0x080FDFFF`) lie inside the `0x08096000..0x080FEFFF` persistent window and are readable via `0x17 PERSIST`. Slot 0 (`0x08087000`) lies below `0x08096000` (present in 1 MB flash dumps, or streamed live as `ZWDUMP\0\0` when opened in the on-device screenshot viewer).

### Stock ASCII Debug Dump
- `--------CH1--------` followed by decimal integers `0..=255` separated by `" \0"`, optionally followed by `--------CH2--------`.
- Normalized to screen coordinates (`255 - raw`) to match `wm-tools` schema v2.

### `.zwcap` CBOR Container
- 8-byte magic `ZWCAP\x00\x01\x00` + CBOR-encoded array of `CaptureRecord` objects, interoperable with `wm-tools`.

### Framed DMM Reading (`0x13` / `0x93`, `CAP_DMM = 0x20`)
- Single control frame request `0x13` (empty payload) → response `0x93` (`16 B` payload): `flags` (`u8`: `0x01 VALID`, `0x02 ENABLED`, `0x04 FULLSCREEN`), `mode_index` (`u8`, `0..11`), and a standard 14-byte `FS9922-DMM4` packet (zeroed when `VALID == 0`).
- When `caps & CAP_DMM (0x20)` is advertised in oscilloscope mode, `zeebench` polls `0x13` at ~4.5 Hz (interleaved cleanly between `0x12` frames during Live mode, or on an idle timer without interrupting passive pushes) with no baud switching, and surfaces a live Mini-DMM overlay strip wired into FS9922 parsing, session stats, Software Tare (Δ), Shunt/Power calculations, full trend view, and CSV export.

### Live Arbitrary Waveform Upload (`0x14` / `0x94`, `CAP_GEN_WAVE = 0x40`)
- Request `0x14 SET_GEN_WAVE` payload: `<BB(offset, flags)` + `samples[0..N]` (`offset + N <= 256`, `N <= 62`). Hosts send 16-byte sample chunks (`18 B` payload → `28 B` on wire, strictly within the W806 32-byte hardware UART0 RX FIFO so no bytes are dropped between bare-metal superloop ticks).
  - `flags` bitmask: `0x01 COMMIT` (load staged 256-byte table to FPGA wave buffer), `0x02 ENABLE` (enable signal generator output), `0x04 RAW` (skip `siggen_amplitude_mV` scaling on commit and load raw `0..255` DAC bytes), `0x08 RESTORE` (restore the selected built-in waveform; requires `N == 0`), `0x10 DISABLE` (silence and disable output). Reserved bits `0xE0`, `ENABLE|DISABLE`, and `COMMIT|RESTORE` are rejected with `FRAME_BAD_PARAM`.
  - A 0-sample request with `flags = 0` queries the live generator state without modifying RAM or FPGA.
- Response `0x94 GEN_WAVE_STATUS` (`8 B` payload): `<BBBBI(status, genFlags, waveformIndex, reserved, freqTenthHz)` where `genFlags` has `0x01 ENABLED` and `0x02 CUSTOM`, `waveformIndex` is the built-in pattern slot (`0..7`), and `freqTenthHz` is the active generator frequency in `0.1 Hz` units.

### Remote Oscilloscope & Signal Generator Control (`0x15` / `0x95`, `CAP_CONTROL = 0x100`)
- Request `0x15 SCOPE_CTRL` payload (`<= 10 B`, wire `<= 20 B` — fits within W806 32-byte UART0 RX FIFO):
  - `0x00 QUERY` (empty payload or `[0x00]`): read-only state snapshot (works in any `systemState`).
  - `0x01 SET_TIMEBASE` (`<BB(1, idx)`): direct timebase index (`2..30` 1-CH, `3..30` 2-CH; exits zoom mode if active and clamps to hardware bounds).
  - `0x02 SET_VDIV` (`<BBB(2, ch, idx)`): direct CH1/CH2 V/div index (`4..13` = `10 mV`..`10 V` base ×1; returns `FRAME_BUSY` while stopped).
  - `0x03 SET_CHANNEL` (`<BBBB(3, ch, mask, vals)`): `mask` bits `0x01 ENABLE` (CH2), `0x02 COUPLING` (bit 1: `0=DC, 1=AC`), `0x04 PROBE` (bits 2–3: `0=1×, 1=10×, 2=100×`), `0x08 BW20M` (bit 4: 20 MHz limit).
  - `0x04 SET_VERT_OFFSET` (`<BBh(4, ch, px)`): vertical 0 V offset in grid pixels (`-100..+100`).
  - `0x05 SET_TRIGGER` (`<6B(5, mask, src, mode, edge, levelManual)`): `mask` bits `0x01 SOURCE` (`0=CH1, 1=CH2`), `0x02 MODE` (`0=Auto, 1=Normal`), `0x04 EDGE` (`0=Rise, 1=Fall`), `0x08 LEVEL_MODE` (`0=Auto 50%, 1=Manual`).
  - `0x06 SET_TRIG_LEVEL` (`<BBi(6, mode, val)`): forces Manual trigger level; `mode=0` sets grid pixels (`-100..+100` from center), `mode=1` sets signal-relative base ×1 µV (clamped to visible grid).
  - `0x07 SET_RUN_STATE` (`<BB(7, state)`): `0=Stop`, `1=Run`, `2=Single` (rejected with `FRAME_BUSY` in roll mode).
  - `0x08 ACTION` (`<BB(8, action)`): `1=AUTO`, `2=Center CH1`, `3=Center CH2`, `4=Trigger 50%`.
  - `0x09 SET_SIGGEN` (`<BBBBHI(9, mask, enable, pattern, dutyPermille, freqTenthHz)`): `mask` bits `0x01 ENABLE`, `0x02 PATTERN (0..7)`, `0x04 DUTY (10..990)`, `0x08 FREQ (1..50,000,000` in `0.1 Hz`, clamped to `20,000,000` for non-sine).
- Response `0x95 SCOPE_STATE` (`32 B` LE payload): `<12B3hHIiI(status, systemState, runState, flags, timebaseIndex, ch1VdivIndex, ch1Mode, ch2VdivIndex, ch2Mode, trigFlags, trigLevelAdc, siggenPattern, ch1VertOffPx, ch2VertOffPx, trigLevelPx, siggenDutyPermille, siggenFreqTenthHz, trigOffsetUv, reserved)`.

### Fullscreen DMM Stream (`FS9922-DMM4` @ `2400` baud 8N1)
- In ZeeTweak 5.x fullscreen DMM mode (`Shift + DMM`), the scope automatically switches UART to `2400` baud and streams standard 14-byte Fortune Semiconductor **FS9922-DMM4** packets:
  `[sign ('+'/'-')] [4 ASCII digits / '?0:?'] [0x20] [point '0'/'1'/'2'/'4'] [SB1] [SB2] [SB3] [SB4] [BAR] [0x0D] [0x0A]`.
- `zeebench` detects fullscreen DMM automatically on connect, during idle scope sessions (when zero-heavy 2400-baud bursts arrive at high baud), and auto-returns to oscilloscope mode after `2.5 s` of FS9922 silence if the scope answers `HELLO` — plus provides a manual **Multimeter (DMM)** toggle.

---

## 4. W806 1 MB Flash Memory Map & `.fls` Validation

| Range | Region | Notes |
|-------|--------|-------|
| `0x08000000..0x08001FFF` | Flash header / reserved | Boot metadata |
| `0x08002000..0x0800FFFF` | `secboot` (stage-2 bootloader) | Initializes flash & verifies app CRC before jumping to `0x08010400`. Bundled in `.fls` files for blank factory chips; **skipped** by `zeebench` to protect the bootloader. |
| `0x08010000..0x08095FFF` | Application firmware (`app`) | Valid `.fls` app target region (`0xA0FFFF9F` header @ `0x08010000`, body @ `0x08010400`, both JAMCRC-32 verified). In ZeeTweak 5.1+, `0x08087000..0x08095FFF` holds saved FPGA waveform slot 0. |
| `0x08096000..0x080FEFFF` | Persistent window (`430,080 B`) | Factory UUID, settings, scope & DMM calibration, screenshot index, 63 Gallery screenshots (`0x080C0000..0x080DF7FF`), and ZeeTweak 5.1+ saved FPGA waveform slots 1 & 2 (`0x080E0000..0x080FDFFF`). Backed up via `0x17 PERSIST` (`ZWFLSH`); **never overlapped** by validated app flashes. |
| `0x080FF000..0x080FFFFF` | Bootloader tail (`4 KB`) | Protected reserved tail. |

> **Soft-power note (DSO3D12):** Keep the scope's power button held down continuously while syncing with the W806 ROM bootloader and throughout the XMODEM-1K transfer. While in ROM bootloader mode, the app firmware is not driving the soft-power hold latch, so releasing the button early can cut power mid-flash.

The W806 flasher requires an XMODEM ACK in response to EOT before it reports a confirmed transfer or requests a reboot. It sends EOT at most three times and stops immediately if the bootloader sends CAN. The transfer acknowledgment leaves firmware startup to be checked on the scope. [XMODEM protocol reference](https://android.googlesource.com/platform/external/syslinux/+/refs/heads/oreo-m6-s2-release/com32/libupload/ymodem.txt)

### ZWP1 firmware patches

ZWP1 is applied in the browser before entering the ROM bootloader. It reconstructs a standalone application record, including the 64-byte W806 header. Base matching covers that record alone even when the user's `.fls` includes secboot. The catalog pins the expected patch and target SHA-256 digests and sizes. The existing app-only XMODEM-1K path receives the verified result. [Catalog and byte layout](FIRMWARE-PATCHING.md#release-catalog-and-patch-format)

If the scope fails to boot after transfer, use **Tools → Firmware → Inspect & flash .fls** with a known-good local file and follow the ROM bootloader entry prompts. Keep the DSO3D12 power button held throughout the transfer. Verify normal startup after the reboot request.
