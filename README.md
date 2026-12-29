# zeebench

Browser-based **Web Serial / WebUSB** oscilloscope workbench for **Zeeweii** handheld oscilloscopes (`DSO3D12`, `DSO2512G` v1/v2) running stock firmware or **ZeeTweak 5.x**, with experimental support for **ZT703S** and **ZT706S** instruments running **OpenOSC**.

**Live app:** https://zeebench.oritio.com/

![zeebench live 2 Mbps WebUSB capture from DSO3D12](docs/screenshot.jpg)

## Features

- **Dual Web Serial & WebUSB CH340 transports** — automatically picks the best default for your OS (**Web Serial** on desktop Windows / macOS / Linux; **WebUSB** on Android USB-OTG), with manual switching anytime. Web Serial works with standard OS CH340 VCP drivers (keeping COM/`tty` ports available for `zeetweak.py` and `wm-tools`), while direct WebUSB offers in-place CH340 baud switching (`2400`, `115.2k` → `1M` / `1.5M` / `2M`) with zero DTR/RTS glitch.
- **ZeeTweak 5.x active protocol** — `HELLO`, in-place `SET_BAUD`, auto-baud detection (defaulting to `1.5M` for peak CH340 throughput), live 320×240 LCD screenshots (`ZWSHOT` RAW/RLE), live 60k-sample dual-channel FPGA captures (`ZWDUMP` RAW/4-bit delta), continuous live polling, visibility-aware stall recovery, and persistent flash backup parsing (`ZWFLSH`).
- **OpenOSC (experimental)** — desktop Web Serial with automatic device recognition or manual selection, calibrated waveform capture, live min/max preview, and PNG and CSV export. [OpenOSC setup](#openosc-experimental)
- **Digital Multimeter (DMM) workbench** — live fullscreen DMM view for ZeeTweak 5.x (`FS9922` @ `2400` baud) with automatic Scope ↔ DMM mode switching (`Shift + DMM`), large-digit LCD readout, annunciator badges, 60-segment analog bar graph, **Software Relative (Δ / Tare)** (one-click zeroing or manual offset entry with unit-mismatch guard, `%Δ` deviation, and dashed zero-line trend plotting), **Shunt / Load Power Calculator** (custom or preset resistance `10 mΩ`–`1 kΩ` plus one-click capture from measured `Ω`, displaying live `I = V/R` / `V = I·R`, `P = V²/R` / `I²·R`, `dBm`, Min/Max/Avg stats, and derived trend plotting), rolling HiDPI trend chart, Min/Max/Avg/Δ session stats, and enriched CSV logging.
- **Stock & Gallery passive push capture** — automatically receives 2048-byte Gallery screenshots (`DSO3D12`, `DSO2512G v2`, `DSO2512G v1`) and stock firmware ASCII debug dumps (`--------CH1--------`).
- **Interactive oscilloscope viewer** — HiDPI 12×8 grid, spike-preserving per-column min/max decimation (`Line`, `Phosphor` digital-phosphor density shading, `Sinc` Blackman-windowed interpolation, `Dot`, `Smooth`), **Multi-Frame Phosphor Persistence** (`Persist: Off / 1 s / 3 s / 10 s / ∞` with one-click `Clear`, accumulating consecutive Live Waveform sweeps across both Fast `0x12` envelopes and 60k `0x11` captures in Y-T and XY modes, preserved when Live stops with full zoom/pan and PNG export), **FFT Spectrum Analyzer** (`Hann`, `Blackman`, `Flat-top`, and `Rectangular` windowed Radix-2 FFT in `dBV` / `dBm` (50/75/600 Ω) / `Vrms` using the capture's exact `sampleRateHz`, with Linear/Log frequency axis, peak frequency markers, H1–H10 harmonics, THD & SFDR readouts, frequency/level cursors, click-to-zoom peaks, and PNG/CSV export), **XY (Lissajous) Mode** (true square 8×8 grid plotting CH1 vs CH2 with axis swap, live phase-shift/correlation analysis, X/Y cursor slopes, and XY Phosphor/Line/Dot/Sinc rendering), [**Protocol decoders**](#protocol-decoders) with waveform overlays, adjustable logic thresholds, and click-to-zoom packet inspection, software **Math Channels** (multiple independent traces `M1`–`M6` for `CH1 − CH2`, `CH1 + CH2`, `CH1 × CH2`, a **Formula** op (`sin(tau*f*t)`, `ch1 - m1`, � using `t`, `x`, `f`, `ch1`, `ch2` and other math channels `m1`�`m6` as sources, so synthetic reference waveforms can be overlaid on or chained into other math channels), and zero-phase Moving-Average / IIR Low-Pass filtering with `Auto`, `Sync to CH1/CH2`, or `Manual` scaling, custom trace colors, cursor tracking, and CSV/PNG export), smooth high-res wheel zoom & pan with 1× detent, independent pink measurement cursors (with live trace voltage tracking and X1–X2 cursor-gated Vpp, RMS, Mean, Frequency, Duty Cycle, Pulse Count, and 10%–90% Rise/Fall time) & green device cursors, per-capture scale isolation, and 14-row auto-measurements.
- **Tools** — **Scope Gallery (Flash)** bulk importer (`0x17 PERSIST` over `0x080BF000..0x080DF7FF` in ~1–2 s or offline `.zwflsh`/`.bin` extraction with rendered waveform thumbnails, one-click Workbench import, individual PNG save, bulk PNG `.zip` export, and `.zwcap` export), live Persistent Flash Backup (`0x17 PERSIST` → `ZWFLSH` with progress bar, region CRC-32/SHA-256 table, `.bin` / `.zwflsh` / manifest `.json` downloads, plus offline `.zwflsh` inspection), an offline `.fls` firmware validator + **experimental** W806 XMODEM-1K WebUSB flasher (strictly enforcing `0x08010000..0x08096000` app-only safety bounds), and built-in **Demo Traces** for waveform, spectrum, and protocol analysis.
- **Waveform History** — browse up to 120 recent Fast (300-column envelope) or full 60k Live Waveform frames with shared zoom and vertical adjustments. Enable phosphor persistence in Y-T or XY to replay earlier sweeps using their capture timing. **Save history** exports a `.zwhist` archive (ZIP) with individual `.zwenv` and `.zwdump` files plus `history.json` with frame order, timestamps, and shared view. Use **Open File** or drag the archive onto the plot to replace the current history. You can also save individual frames to the Gallery.
- **Offline gallery & export** — `IndexedDB` persistence, drag-and-drop import (`.zbs`, `.sr`, `.zwcap`, `.bin`, `.txt`, `.zwshot`, `.zwdump`), `.zwcap` CBOR save/load (compatible with `wm-tools`), PNG save/copy to clipboard, and calibrated CSV export.
- **Configurable keyboard shortcuts** — sensible bench hotkeys for capture/freeze (`Space`), live streaming (`L` / `Shift+L`), DMM (`M`), zoom/pan (`R`, `=`, `-`, `←`/`→`), FFT/XY (`F`, `Shift+X`), channels & cursors (`1`, `2`, `C`, `X`, `Y`, `D`, `P`), and remote scope control (`Shift+Space`, `N`, `A`, `[`, `]`), all customizable via **More (⋯) → Keyboard Shortcuts** (`?`) and saved in `localStorage`.

### Workbench toolbar

Click the **Offline** or **Connected** badge for **Link Setup**. Use **Connect ▾** to reconnect to a previously authorized device. **Capture** reads a waveform and **Live** starts streaming. On supported scopes, their arrows offer LCD screenshots, Live LCD and the waveform transfer mode. **Tools** contains the generator, scope gallery, backup, firmware and demo tabs.

Toggle **Inspector** (`I`) to give the waveform the full width of the window. ZeeBench remembers this setting on desktop. At 1100 px or narrower the inspector starts closed and opens over the plot. Press `Esc` or click outside the drawer to dismiss it.

Open **Gallery** in the bottom dock to browse and filter saved captures in a multi-column popover. The popover stays open as you select captures. Use **‹** / **›** in the dock to step through saved captures while the popover is closed. Use **Open File…** to import captures, **Export** to save or copy the current view, and **Log** to see diagnostic events.

Click **Focus** on the waveform or press `Shift+F` to expand the plot. The floating controls include **Fullscreen** when the browser supports it. **Exit Focus** returns to the workbench with your current zoom and cursor settings.

In supported Chromium browsers, click **Pop out** (next to **Focus** or in the DMM toolbar) to open an always-on-top floating Document Picture-in-Picture window with the interactive waveform, optional compact metrics, and a DMM-only mode.

### Single-capture density (preview)

Enable **More (⋯) → Preview features**, open **Tools → Demo Traces → Digital Phosphor → Load Demo**, then select **Display → View → Density** in the Y-T toolbar. Each column groups samples from a short time interval in one capture. Brighter parts of the trace show where more samples landed. The centre line follows the median by default. It connects neighbouring columns where their bands overlap and breaks at gaps or separate signal levels.

**X res** sets the number of columns per horizontal grid division. The default **64/div** gives 768 columns across the 12 divisions, about 78 samples per column for a full 60k capture. Choose **8, 16 or 32/div** to see broader trends, or **128 or 256/div** for finer timing. **Auto** restores one column per logical pixel.

Fixed resolutions keep the same grouping across window sizes, display scales and PNG exports for the same time range. If several columns share a pixel, the strongest shading at each voltage stays visible. Zooming regroups the visible samples. Measurements and cursor readings still use the original capture.

**Areas** is on by default in Density. It fills between nearby readings within each column’s measured range. A constant voltage stays one pixel high, and large gaps between levels remain clear. Turn Areas off to see the individual dots. Both styles use the same sample counts and centre values. ZeeBench remembers your choice and uses it for PNG exports.

- **Noise** appears as a bright band with fainter edges. Change the centre to **Average** to follow the mean or **Mode** to follow the most common sample value.
- **Spikes** stay visible because Density highlights the highest and lowest sample in each column. Look for three short glitches above the yellow demo trace.
- **PWM** can produce two distinct bands in the same column. Choose **Off** for the centre to see just the distribution and extremes. An average between the levels can represent a voltage the signal never reached.

Density counts recorded samples only. Phosphor also lights the segments between samples. If multi-frame persistence is covering the trace, clear it to inspect a single sweep. Use a raw capture such as **60k** for Density. Fast live and Gallery min/max envelopes lack the individual samples.

Zooming in below four visible samples per column on average switches the display to Line automatically. Zoom out or choose a coarser X resolution to return to Density. In Auto, the PNG plot width determines the grouping and can change when Line takes over.

During zoom and pan, ZeeBench moves the previous density image with the grid while a background worker recalculates both channels. Newly exposed samples briefly appear as a dimmed line to reduce flashing. PNG exports always recalculate the selected view. Browsers without worker canvas support render Density synchronously.

### Live Waveform on ZeeTweak

In **Fast** and **60k** modes, **FPS** shows how many waveform frames per second ZeeBench accepts into history. **polls/s** also counts completed requests that returned `BUSY`. These replies leave the trace and history unchanged.

The **LIVE** badge shows the acquisition state. Hover over it to see the poll rate on smaller screens.

- **Acquiring** (green) means frames are coming in.
- **Intermittent** (amber) means some frames are arriving, but at least 75% of recent replies were `BUSY`. ZeeBench checks the last second of replies, requires at least four, and returns to green below 65% to avoid flicker.
- **Waiting for trigger** (red) means at least one second has passed without a new frame and the latest reply was `BUSY`. Check the trigger source and level if you expected a signal.

Hover over the live badge for the number of `BUSY` replies. After stopping, open **Diagnostic Log** for the totals and average rates across the run. The separate 60k capture fetched on stopping Fast mode is excluded from the live statistics.

### Protocol decoders

In the measurement panel, open **Protocol Decoder**, select the protocol, and assign the source channels. The **?** button beside the selector shows capture requirements. Use a full waveform capture when short pulses or bus timing matter.

| Decoder | Inputs and output | Capture guidance |
|---|---|---|
| **UART** | One channel for TX or RX. Shows bytes with framing and parity checks. Supports auto baud. | Aim for 8 samples per bit and include the start edge. |
| **I²C** | SCL and SDA. Shows START, STOP, addresses, data, and ACK/NACK. | Capture the START condition and aim for at least 2 samples in each SCL high and low interval. |
| **SPI** | CLK and one data line, MOSI or MISO. Shows bytes using the selected SPI mode and bit order. | Aim for at least 2 samples in each clock high and low interval. Include an idle gap to align each burst. |
| **PWM** | One channel. Shows duty cycle and frequency per cycle. | Include a full cycle between two rising edges. Aim for at least 4 samples across the shorter pulse. |
| **1-Wire** | One data line. Shows reset, presence, ROM commands, device IDs, and CRC. The **DS18B20** profile decodes scratchpad temperature. | Capture at 500 kSa/s or faster for standard-speed 1-Wire and include reset and presence. |
| **WS2812 / SK6812** | One data line. Shows RGB or RGBW pixels and color swatches in the selected byte order. | Capture at 10 MSa/s or faster and include at least 50 µs of idle low before the first pixel. |
| **Modbus RTU** | One UART-level signal such as RXD, or two aligned raw traces from an RS-485 pair. Shows frames, function codes, register operations, and CRC. | Use at least 4 samples per bit and include inter-frame idle gaps. Match serial framing. Choose a preset, enter a **Custom** baud rate, or use **Auto** with a complete CRC-valid frame. For RS-485, choose the subtraction direction that makes idle positive or select **Inverted**. |

To try a decoder with a synthetic capture, choose a waveform in **Demo Traces** and select **Load Demo**.

## Browser Support

- **Zeeweii live USB capture:** Chrome / Edge over `https://` or `http://127.0.0.1` via **Web Serial** (desktop Windows, macOS, Linux) or **WebUSB** (desktop & Android USB-OTG).
- **OpenOSC live USB capture:** Chrome / Edge on desktop via **Web Serial** in the same secure contexts.
- **Offline viewing & export:** All modern browsers (Chrome, Edge, Firefox, Safari).

### Install and use offline

Open [ZeeBench](https://zeebench.oritio.com/) while online. Choose **More (⋯) → Install app** when available, or use your browser's install or **Add to Home Screen** command. Installation opens the workbench in its own window. Device access still depends on browser and driver support.

After the first successful online load and service worker setup, you can reopen the workbench offline, even without installing it. Demo traces, local imports, saved captures, exports, the DSO3D12 key guide and the privacy page work offline. Downloading firmware patches and opening external links require a connection.

ZeeBench checks for updates on startup, when the window becomes visible again, and every hour while visible and online. Updates download in the background. On **More**, the green update dot takes priority over the blue What's New dot. Both entries keep their own indicators inside the menu. **More → Update and reload** shows the reason if any ZeeBench tab or installed app window in the same browser profile is connected or performing a critical operation. Disconnect all devices and let operations finish to enable the action. If an update arrived while blocked, the prompt appears once after five uninterrupted idle seconds. **Later** dismisses the prompt for that build in the current tab. If more than one window needs the update, choose **This window only** or reload all outdated windows. Reloading can discard unsaved work. Windows already up to date stay untouched. Closing all ZeeBench tabs and windows also lets a waiting update take effect.

### Saving and opening captures

**Save** downloads the active waveform as `.zbs` by default. Under **Export → Default Save Format**, choose `.zbs`, sigrok `.sr`, or wm-tools `.zwcap`. The browser remembers the choice. Export also offers each format separately. Save All uses `.zwcap` for compatible captures.

Both `.zbs` and `.sr` contain a sigrok v2 session plus zeebench metadata and original sample codes. Rename a single-frame `.zbs` to `.sr` to open it in PulseView or sigrok-cli. External readers see envelope midpoints. Reopening in zeebench restores both edges. Third-party sessions load the first two analog channels at 8-bit resolution. Logic channels are ignored and logic-only sessions are unsupported.

Sigrok metadata uses whole hertz with a minimum of 1 Hz. For example, external readers see a 0.5 Hz capture as 1 Hz. Zeebench logs rounding and keeps the original timing in its manifest. Capture archives are limited to 128 MiB on disk, 128 MiB unpacked and 256 entries.

### What's New

Open **More (⋯) → What's New** for the release notes included with this build. A small dot marks unseen updates for returning users. Opening the list clears the dot for the entries shown. **Show me where** highlights the relevant controls and returns to the list when you finish. If your browser doesn't offer **Install app**, the announcement shows installation instructions directly.

**Preview features** are off by default. Use the checkbox in **More (⋯)** to show or hide experimental features and their What's New entries. ZeeBench remembers your choice in this browser. Experiments may change or be removed.

When there are device-specific announcements, the list uses the connected family or your Link Setup selection. With **Auto** and no connection, only general updates appear. Choose **All updates** to browse the rest.

## Platform Setup

### OpenOSC (experimental)

The integration was tested with simulated USB responses for OpenOSC 0.23.20. Verification on physical ZT703S and ZT706S devices is pending.

1. On the instrument, switch to **Scope**, select the **200/100** performance profile, and enable the USB controller under **Settings → Files & USB**.
2. Connect the scope to your desktop. In zeebench, open **Connect…** or **Link Setup**, choose **Auto** or **OpenOSC**, then choose **Web Serial**.
3. Click **Select & Connect** and select the instrument’s native USB serial port (`0483:572A`). zeebench displays the detected model and firmware version. If the instrument is in multimeter mode, switch it to **Scope** and reconnect. [OpenOSC USB guide](https://github.com/bve/OpenOSC/wiki/USB-and-Remote-Mode)

**Live Waveform** streams min/max previews for zooming and cursor measurements. **Capture Waveform** reads calibrated raw samples from the enabled inputs, including CH2-only captures. Use raw captures for FFT, Math, and protocol decoding, and enable both inputs for XY. **Save PNG** and **Export CSV** work with both capture types.

Use **Save** to download an OpenOSC waveform as `.zbs` or `.sr`. Reopen the file to add it to the Gallery. Direct Gallery and waveform history saves, `.zwcap` export, remote scope controls, DMM, and generator control are deferred. The CH340 setup below applies to Zeeweii devices.

### Windows

On Windows, opening a CH340 COM port normally pulses DTR/RTS, which triggers the DSO3D12's power/reset circuit. Choose whichever setup fits your workflow:

#### Option A — Web Serial (Default on Desktop, Keeps COM Port)

1. Install the latest official WCH **CH341SER** driver (https://www.wch-ic.com/downloads/CH341SER_ZIP.html).
2. Open **Device Manager → Ports (COM & LPT) → USB-SERIAL CH340 → Properties**.
3. Go to **Port Settings → Advanced** and check **Disable ModemHandShake**.
4. Click **OK** (replug or reboot if prompted), then connect in `zeebench` with **Web Serial**.

#### Option B — Direct WebUSB (Optional, Zadig WinUSB, In-Place Baud Switching)

1. Download and open **Zadig** (https://zadig.akeo.ie/).
2. Enable **Options → List All Devices**.
3. Select **USB Serial** (`VID 1A86`, `PID 7523`).
4. Choose **WinUSB** as the target driver and click **Replace Driver**.
5. Switch the transport selector in `zeebench` to **WebUSB**.

*(To revert back to a COM port later: Device Manager → Ports/USB devices → Update driver → Browse my computer → Let me pick → `USB-SERIAL CH340`.)*

### Linux

#### Option A — Web Serial (Default)

Works directly with the kernel `ch341` driver (`/dev/ttyUSB*`). Make sure your user has serial port permissions:

```bash
sudo usermod -aG dialout "$USER"   # or 'uucp' on Arch-based distros, then log out/in
```

#### Option B — Direct WebUSB (Optional, Avoids `ch341` DTR/RTS Power-Off)

Linux's kernel `ch341` driver locks the USB interface (blocking WebUSB `claimInterface()`) and can also pulse DTR/RTS when opening `/dev/ttyUSB*`. To use direct **WebUSB** instead:

1. **Quick test (until reboot):**
   ```bash
   sudo rmmod ch341
   ```
2. **Automatic udev rule** (grants Chrome access and unbinds `ch341` for CH340 `1a86:7523` on plug-in) — save as `/etc/udev/rules.d/50-ch340-webusb.rules`:
   ```udev
   SUBSYSTEM=="usb", ATTR{idVendor}=="1a86", ATTR{idProduct}=="7523", MODE="0660", GROUP="plugdev", TAG+="uaccess"
   ACTION=="bind", SUBSYSTEM=="usb", DRIVER=="ch341", ATTRS{idVendor}=="1a86", ATTRS{idProduct}=="7523", RUN+="/bin/sh -c 'echo $kernel > /sys/bus/usb/drivers/ch341/unbind'"
   ```
   Then reload and replug the scope:
   ```bash
   sudo udevadm control --reload-rules && sudo udevadm trigger
   ```
   *(Remove the file and reload rules to restore `/dev/ttyUSB*` for serial tools.)*
3. Switch the transport selector in `zeebench` to **WebUSB**.

### macOS

Use the default **Web Serial** transport (`cu.usbserial*`). Modern macOS ships the built-in `AppleUSBCHCOM` driver, which claims CH340 interfaces and prevents WebUSB `claimInterface()`.

### Android (USB-OTG)

Use the default **WebUSB** transport in Chrome for Android — connect via a USB-OTG cable/adapter with no driver installation required.

## Development

```powershell
pnpm install
pnpm run dev        # Start Vite dev server at http://127.0.0.1:5173
pnpm test           # Run Vitest unit tests
pnpm run typecheck  # TypeScript strict check
pnpm run build      # Production build to dist/
pnpm run preview    # Serve the production build locally, including offline support
```

The service worker runs only in production builds. To check offline startup, open the preview online, wait for the worker to activate, then switch the browser to offline mode and reload.

### Publishing release notes

Add a dated group (newest first) or edit an existing group in [the bundled catalogue](src/releases/catalogue.ts). Give each feature a unique, permanent `id`, a `title` and a short `summary`. Keep the ID when correcting text. Remove old entries directly from the file and never reuse their IDs.

Optional `devices` lists the applicable families (`["zeeweii"]` or `["openosc"]`). Omit it for general features. Add `details` for expandable paragraphs or a `tour` with steps pointing to stable `data-tour` attributes. Unavailable controls are skipped. The PWA entry demonstrates both options. Release notes ship with the app and require no network request.

## Documentation

- [Protocol & Hardware Notes](docs/PROTOCOL.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)

## Disclaimer

`zeebench` is provided **"AS IS"** under the MIT License without warranty of any kind. **You use this software entirely at your own risk** and are solely responsible for any hardware damage, bricked devices, driver/USB issues, measurement inaccuracies, electrical hazards, or data loss. Do not rely on `zeebench` for safety-critical or high-voltage verification. `zeebench` is an independent open-source project and is not affiliated with or endorsed by Zeeweii, WinnerMicro, WCH, or Cloudflare.

## Experimental firmware patches

In **Inspect & flash .fls** and **Apply experimental patch**, select or drop a local `.fls` file or the publisher’s `.zip` directly. ZeeBench opens a single firmware file automatically. If the ZIP contains several, choose one by its full path in the dropdown. Changing the selection resets validation and flash confirmation. Dropping a firmware ZIP on the main grid opens direct inspection.

When **Inspect & flash .fls** recognizes a supported application by SHA-256, it shows the matching experimental release and hardware revision. Choose **Switch & prepare patch** to carry the selected file into the patch tab. The original image remains selected for direct flashing until you switch.

You can also open **Tools → Firmware → Apply experimental patch** and select a publisher release directly. When a file matches in patch mode, ZeeBench automatically downloads and verifies the public delta, reconstructs the application in memory, and opens the firmware validation report. You can prepare a patch with the scope disconnected. Publisher downloads are available for [ZeeTweak v5.1](https://github.com/taligentx/ZeeTweak/releases/download/v5.1/ZeeTweak_v5.1.zip) and [ZeeTweak v5.0](https://github.com/taligentx/ZeeTweak/releases/download/v5.0/ZeeTweak_v5.0.zip).

Before using the experimental flasher, back up persistent flash and confirm the exact hardware revision listed for the release. Hold the DSO3D12 power button continuously while entering the ROM bootloader and throughout transfer. After transfer, check that the scope boots into the expected firmware. To recover, select a known-good local `.fls` through **Inspect & flash .fls**, start the app-only flash, and re-enter the ROM bootloader as directed. The existing direct firmware path also accepts dropped `.fls` files.

See the [firmware format, private generator, and release procedure](docs/FIRMWARE-PATCHING.md).

## Privacy

- **Firmware patches:** Selecting a matching file in patch mode or switching to patch mode with a match automatically requests the public patch from the catalog host. Direct inspection alone stays local. The selected file, its name and computed hash, and the reconstructed image stay in memory on your device.
- **100% client-side:** All WebUSB traffic, oscilloscope captures, DMM readings, and flash backups are processed locally in your browser and are never uploaded to any server.
- **Browser-local storage only:** UI settings (`localStorage`) and saved captures (`IndexedDB`) remain on your device and can be cleared anytime from **Disclaimer / Privacy → Clear Local Browser Data**.
- **Offline files:** The service worker keeps versioned app files in Cache Storage. Clearing settings and captures preserves offline access. Clearing the browser's site data also removes the offline files.
- **Cloudflare hosting & Cloudflare Web Analytics:** The hosted app (`zeebench.oritio.com`) is served via Cloudflare and uses cookie-less, privacy-first **Cloudflare Web Analytics** for aggregate page views and performance telemetry (no tracking cookies, no cross-site tracking or fingerprinting). Standard edge HTTP request metadata is processed by Cloudflare under the [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/). Full notice: `/privacy.html`.

## License

Licensed under the **MIT License** — see [LICENSE](LICENSE).
