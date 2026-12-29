import { useEffect, useMemo, useRef, useState } from "react";
import { getHelpTopic, openHelpTopic } from "../help/topics.ts";
import type { CaptureItem, WaveformChannel } from "../model/capture.ts";
import {
  type FlashGalleryResult,
  type FlashGallerySlot,
} from "../parsers/flash-gallery.ts";
import { DSO_PERSIST_START } from "../parsers/fls.ts";
import type { PatchRelease } from "../firmware/catalog.ts";
import { firmwarePatchCatalog } from "../firmware/releases.ts";
import type { FirmwareConfirmation, FirmwareState } from "../firmware/workflow.ts";
import { HORIZONTAL_DIVS, VERTICAL_DIVS, formatVolts } from "../parsers/units.ts";
import type { PersistManifest, ZwFlashDump } from "../parsers/zwflsh.ts";
import { screenByteToUnitY } from "../plot/decimate.ts";
import { getScopePalette } from "../plot/scope-canvas.ts";
import type { HostPlatform, TransportMode } from "../transport/platform.ts";
import {
  W806_FLASH_BAUD_OPTIONS,
  type FlashProgress,
} from "../transport/w806-flasher.ts";
import type { GenWaveStatus } from "../transport/zeetweak-link.ts";
import { ArbWaveTab } from "./ArbWaveTab.tsx";
import { FirmwarePatch } from "./FirmwarePatch.tsx";

export type ToolsTab = "arb" | "gallery" | "flash" | "firmware" | "patch" | "demos";

export interface FlashBackupState {
  dump: ZwFlashDump;
  rawContainer: Uint8Array;
  manifest: PersistManifest;
  elapsedMs?: number;
}

export interface ToolsModalProps {
  openOscConnected: boolean;
  tab: ToolsTab;
  onTabChange: (tab: ToolsTab) => void;
  connected: boolean;
  busy: boolean;
  arbBusy?: boolean;
  currentBaud: number;
  transportMode: TransportMode;
  hostPlatform: HostPlatform;
  theme: "dark" | "light";
  previewFeaturesEnabled: boolean;
  ch1Color: string | null;
  ch2Color: string | null;
  supportsFlashBackup: boolean | null;
  supportsGenWave: boolean | null;
  activeCapture: CaptureItem | null;
  useVisibleSlice: boolean;
  cursorXRange: { start: number; end: number } | null;
  genWaveStatus: GenWaveStatus | null;
  genWaveBusy: boolean;
  genWaveProgress: { sent: number; total: number } | null;
  genWaveError: string | null;
  flashProgress: { received: number; total: number } | null;
  flashBackup: FlashBackupState | null;
  flashError: string | null;
  galleryProgress: { received: number; total: number } | null;
  galleryResult: FlashGalleryResult | null;
  galleryError: string | null;
  galleryExporting: boolean;
  firmwareState: FirmwareState;
  firmwareFile?: { name: string; entries: string[]; selected: string };
  onSelectFirmwareEntry: (name: string) => void;
  firmwareConnection: number;
  firmwareTransportBlock: string | null;
  legacySlotStatus: string | null;
  downloadLegacySlot?: () => void;
  firmwareBaudRestoreFailed: boolean;
  onRetryFirmwareBaudRestore: () => void;
  suspended: boolean;
  onConnectFirmware: () => void;
  onChangeFirmwareConnection: () => void;
  onInspectPatchBase: (file: File, release: PatchRelease) => void;
  onClearFirmware: () => void;
  onRetryPreparation: () => void;
  onCancelPreparation: () => void;
  flsFlashProgress: FlashProgress | null;
  flsFlashError: string | null;
  flashingActive: boolean;
  onClose: () => void;
  onQueryGenWaveStatus: () => void;
  onUploadGenWave: (samples: Uint8Array, opts: { enable: boolean; raw: boolean }) => void;
  onSetGenWaveOutput: (enabled: boolean) => void;
  onRestoreBuiltinGenWave: () => void;
  onDownloadArbWaveBin: (samples: Uint8Array) => void;
  onDownloadArbWaveCsv: (csv: string) => void;
  onStartGalleryRead: () => void;
  onInspectOfflineGallery: (file: File) => void;
  onOpenGallerySlot: (slot: FlashGallerySlot) => void;
  onImportGallerySlots: (slots: readonly FlashGallerySlot[]) => void;
  onSaveGallerySlotPng: (slot: FlashGallerySlot) => void;
  onSaveGallerySlotZwDump: (slot: FlashGallerySlot) => void;
  onSaveGallerySlotsPngZip: (slots: readonly FlashGallerySlot[]) => void;
  onSaveGallerySlotsZwCap: (slots: readonly FlashGallerySlot[]) => void;
  onStartFlashBackup: () => void;
  onInspectOfflineFlash: (file: File) => void;
  onDownloadFlashBin: () => void;
  onDownloadFlashContainer: () => void;
  onDownloadFlashManifest: () => void;
  onInspectFlsFile: (file: File) => void;
  onStartFirmwareFlash: (targetBaud: number, autoResetPulse: boolean, confirmation: FirmwareConfirmation) => void;
  onCancelFirmwareFlash: () => void;
  onLoadPhosphorDemo: () => void;
  onLoadSincDemo: () => void;
  onLoadXyDemo: () => void;
  onLoadUartDemo: () => void;
  onLoadI2cDemo: () => void;
  onLoadOneWireDemo: () => void;
  onLoadLedDemo: () => void;
  onLoadModbusDemo: () => void;
  onLoadFftDemo: () => void;
}

const DEMO_TRACES = [
  {
    load: "onLoadPhosphorDemo",
    label: "Digital Phosphor",
    whatItDoes: "Phosphor draws frequently hit pixels brighter. The 60,000-sample AM signal has a bright core, a halo of Gaussian noise, and three rare glitches.",
    tryIt: "Switch between Line and Phosphor. Look for three isolated glitches above CH1.",
    previewTryIt: "Compare Phosphor with Density, which counts only recorded samples. Turn the centre line off in Density to inspect the noise.",
  },
  {
    load: "onLoadSincDemo",
    label: "Windowed Sinc Interpolation",
    whatItDoes: "Sinc interpolation uses a 15-tap Blackman-windowed filter to reconstruct a smooth, band-limited waveform from sparse samples.",
    tryIt: "Load the 48-sample ringing pulse at 50 ns/div. Toggle between Line and Sinc, then zoom into the ringing to see how each view connects the sample points.",
  },
  {
    load: "onLoadXyDemo",
    label: "XY (Lissajous)",
    whatItDoes: "XY mode plots CH1 horizontally and CH2 vertically. Two 1 kHz sine waves with a 60° phase difference produce a Lissajous ellipse.",
    tryIt: "Load the trace in XY + Phosphor. Read the measured phase difference, then use the XY cursors to inspect the slope across the ellipse.",
  },
  {
    load: "onLoadUartDemo",
    label: "UART + PWM",
    whatItDoes: "CH1 sends “ZeeBench!” at 115,200 baud using 8N1 framing. CH2 carries a 5 kHz PWM signal with varying duty cycle.",
    tryIt: "Load the trace and click a UART byte to zoom into its waveform. Then select PWM on CH2 and compare the duty cycle across successive pulses.",
  },
  {
    load: "onLoadI2cDemo",
    label: "I²C",
    whatItDoes: "The 100 kHz I²C trace shows a write to address 0x3C with SCL on CH1 and SDA on CH2.",
    tryIt: "Load the trace and click the decoded address, a data byte, and the stop event. Watch how SDA behaves while SCL is high.",
  },
  {
    load: "onLoadOneWireDemo",
    label: "1-Wire (DS18B20)",
    whatItDoes: "Two DS18B20 transactions show reset and presence pulses, an eight-byte ROM ID, and a scratchpad read with a valid CRC.",
    tryIt: "Load the trace and click Presence to see how the sensor answers the reset. Then select the 85 °C event to inspect the decoded scratchpad.",
  },
  {
    load: "onLoadLedDemo",
    label: "WS2812 / SK6812",
    whatItDoes: "The waveform sends two groups of eight GRB pixels. The decoder reads the pulse widths and displays the resulting color swatches.",
    tryIt: "Load the trace and click a pixel to compare the short and long high pulses. Find the low reset gap and see how the colors shift in the second update.",
  },
  {
    load: "onLoadModbusDemo",
    label: "Modbus RTU (RS-485)",
    whatItDoes: "The differential RS-485 trace contains a Modbus holding-register request, a valid response, and an intentionally corrupted copy of the response.",
    tryIt: "Load the trace and compare the two responses in the decoder. Find register value 0x002A and check which response reports a CRC error.",
  },
  {
    load: "onLoadFftDemo",
    label: "FFT Spectrum and Harmonics",
    whatItDoes: "The 60,000-sample capture opens in FFT view. CH1 has a 10 kHz fundamental, about 5.1% THD, and a 137.5 kHz spur. CH2 has tones at 25 and 180 kHz.",
    tryIt: "Load the trace and find the CH1 fundamental, harmonics, and spur. Switch the analysis channel to CH2 and compare its two peaks.",
  },
] as const;

function hex32(v: number): string {
  return `0x${(v >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

function GallerySlotThumbnail({
  slot,
  theme,
  ch1Color,
  ch2Color,
}: {
  slot: FlashGallerySlot;
  theme: "dark" | "light";
  ch1Color: string | null;
  ch2Color: string | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = 240;
    const h = 120;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pal = getScopePalette(theme, ch1Color, ch2Color);
    ctx.fillStyle = pal.screenBg;
    ctx.fillRect(0, 0, w, h);

    // Subtle 12x8 grid
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let i = 1; i < HORIZONTAL_DIVS; i++) {
      const x = (i / HORIZONTAL_DIVS) * w;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let j = 1; j < VERTICAL_DIVS; j++) {
      const y = (j / VERTICAL_DIVS) * h;
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Center axes
    ctx.strokeStyle = pal.centerAxis;
    ctx.beginPath();
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const drawEnvelope = (
      minArr: ArrayLike<number>,
      maxArr: ArrayLike<number>,
      color: string,
      rgb: readonly [number, number, number],
    ): void => {
      const n = Math.min(minArr.length, maxArr.length);
      if (n === 0) return;
      const denom = Math.max(1, n - 1);
      const xs = new Float32Array(n);
      const yTops = new Float32Array(n);
      const yBots = new Float32Array(n);
      const yMids = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const y1 = screenByteToUnitY(minArr[i] ?? 127) * h;
        const y2 = screenByteToUnitY(maxArr[i] ?? 127) * h;
        xs[i] = (i / denom) * w;
        yTops[i] = Math.min(y1, y2);
        yBots[i] = Math.max(y1, y2);
        yMids[i] = (y1 + y2) / 2;
      }
      // Shaded min..max band + crisp center line
      ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.28)`;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (i === 0) ctx.moveTo(xs[i]!, yTops[i]!);
        else ctx.lineTo(xs[i]!, yTops[i]!);
      }
      for (let i = n - 1; i >= 0; i--) {
        ctx.lineTo(xs[i]!, yBots[i]!);
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (i === 0) ctx.moveTo(xs[i]!, yMids[i]!);
        else ctx.lineTo(xs[i]!, yMids[i]!);
      }
      ctx.stroke();
    };

    const drawChannel = (
      ch: WaveformChannel,
      color: string,
      rgb: readonly [number, number, number],
    ): void => {
      if (ch.kind === "envelope") {
        drawEnvelope(ch.min, ch.max, color, rgb);
        return;
      }
      const vr = slot.capture.visibleRange;
      const samples =
        vr && vr.end > vr.start && vr.end <= ch.samples.length
          ? ch.samples.subarray(vr.start, vr.end)
          : ch.samples;
      if (samples.length === 0) return;
      if (samples.length <= w) {
        drawEnvelope(samples, samples, color, rgb);
        return;
      }
      const minBins = new Uint8Array(w);
      const maxBins = new Uint8Array(w);
      for (let x = 0; x < w; x++) {
        const s0 = Math.floor((x * samples.length) / w);
        const s1 = Math.max(s0 + 1, Math.floor(((x + 1) * samples.length) / w));
        let lo = 255;
        let hi = 0;
        for (let i = s0; i < s1 && i < samples.length; i++) {
          const v = samples[i]!;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        minBins[x] = lo;
        maxBins[x] = hi;
      }
      drawEnvelope(minBins, maxBins, color, rgb);
    };

    if (slot.capture.ch2) {
      drawChannel(slot.capture.ch2, pal.ch2, pal.ch2Rgb);
    }
    if (slot.capture.ch1) {
      drawChannel(slot.capture.ch1, pal.ch1, pal.ch1Rgb);
    }
  }, [slot, theme, ch1Color, ch2Color]);

  return <canvas ref={canvasRef} className="fg-thumb-canvas" />;
}

export function ToolsModal(props: ToolsModalProps) {
  const { tab, onTabChange: setTab, firmwareState, firmwareConnection } = props;
  const flsReport = "report" in firmwareState ? firmwareState.report : undefined;
  const patchRelease = "match" in firmwareState ? firmwareState.match?.release : undefined;
  const offer = firmwareState.status === "ready" ? firmwareState.availablePatch : undefined;
  const [demoIndex, setDemoIndex] = useState(0);
  const demo = DEMO_TRACES[demoIndex] ?? DEMO_TRACES[0];
  const [flashBaud, setFlashBaud] = useState<number>(1000000);
  const [autoResetPulse, setAutoResetPulse] = useState<boolean>(false);
  const [confirmation, setConfirmation] = useState<FirmwareConfirmation | null>(null);
  const currentConfirmation = confirmation?.selection === firmwareState &&
    confirmation.connection === firmwareConnection && props.connected ? confirmation : null;
  const hardwareRevision = currentConfirmation?.hardwareRevision ?? "";
  const needsHardwareRevision = !!patchRelease && !patchRelease.hardwareRevisions.includes(hardwareRevision);
  const canConfirmFlash = firmwareState.status === "ready" && props.connected && !props.openOscConnected;

  let flashBlockReason: string | null = null;
  if (!props.flashingActive && !props.openOscConnected) {
    if (firmwareState.status !== "ready") {
      flashBlockReason = tab === "patch"
        ? "The patched firmware must pass verification before flashing."
        : "Select a firmware file that passes validation.";
    } else if (!props.connected) {
      flashBlockReason = "Connect your scope to continue.";
    } else if (props.firmwareTransportBlock) {
      flashBlockReason = props.firmwareTransportBlock;
    } else if (props.busy) {
      flashBlockReason = "Wait for the current scope operation to finish.";
    } else if (needsHardwareRevision) {
      flashBlockReason = "Select your scope’s hardware revision above.";
    } else if (!currentConfirmation?.confirmedRisk) {
      flashBlockReason = "Confirm the backup and experimental flashing warning above.";
    }
  }

  const updateConfirmation = (changes: Partial<Pick<FirmwareConfirmation, "confirmedRisk" | "hardwareRevision">>) => {
    if (firmwareState.status !== "ready") return;
    setConfirmation({
      confirmedRisk: currentConfirmation?.confirmedRisk ?? false,
      hardwareRevision: currentConfirmation?.hardwareRevision ?? "",
      ...changes,
      selection: firmwareState,
      connection: firmwareConnection,
    });
  };
  const [selectedSlots, setSelectedSlots] = useState<Set<number>>(() => new Set());

  const galleryFileRef = useRef<HTMLInputElement | null>(null);
  const flashFileRef = useRef<HTMLInputElement | null>(null);
  const flsFileRef = useRef<HTMLInputElement | null>(null);
  const [releaseId, setReleaseId] = useState(firmwarePatchCatalog.releases[0]?.id);
  const release = patchRelease ?? firmwarePatchCatalog.releases.find((item) => item.id === releaseId);
  const firmwareFile = props.firmwareFile;
  const inspectFile = (file: File) => {
    if (props.flashingActive || props.suspended) return;
    if (tab === "firmware") props.onInspectFlsFile(file);
    if (tab === "patch" && release) props.onInspectPatchBase(file, release);
  };
  const firmwarePicker = (
    <div className="firmware-picker">
      <input hidden ref={flsFileRef} type="file" disabled={props.flashingActive}
        accept={tab === "patch" ? ".fls,.zip" : ".fls,.bin,.zip"}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) inspectFile(file);
        }} />
      <div className="patch-row">
        <button type="button" className={tab === "firmware" ? "primary" : undefined}
          disabled={props.flashingActive} onClick={() => flsFileRef.current?.click()}>
          {tab === "patch" ? "Select base firmware…" : "Select & validate firmware…"}
        </button>
        <span>or drop a .fls or .zip file here</span>
      </div>
      {firmwareFile && <div>
        {firmwareFile.name}
        {firmwareFile.entries.length > 1 ? (
          <select aria-label="Firmware file in ZIP" value={firmwareFile.selected} disabled={props.flashingActive}
            onChange={(event) => props.onSelectFirmwareEntry(event.currentTarget.value)}>
            <option value="" disabled>Choose a .fls file…</option>
            {firmwareFile.entries.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        ) : firmwareFile.selected && <> → {firmwareFile.selected}</>}
      </div>}
    </div>
  );

  // Auto-select all found Gallery slots whenever a new gallery read/file arrives
  useEffect(() => {
    if (!props.galleryResult) {
      setSelectedSlots(new Set());
      return;
    }
    setSelectedSlots(new Set(props.galleryResult.slots.map((s) => s.slotIndex)));
  }, [props.galleryResult]);

  const selectedSlotList = useMemo(() => {
    if (!props.galleryResult) return [];
    return props.galleryResult.slots.filter((s) => selectedSlots.has(s.slotIndex));
  }, [props.galleryResult, selectedSlots]);

  const toggleSlotSelection = (slotIndex: number): void => {
    setSelectedSlots((prev) => {
      const next = new Set(prev);
      if (next.has(slotIndex)) next.delete(slotIndex);
      else next.add(slotIndex);
      return next;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !props.flashingActive && !props.suspended) props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);

  const galleryPct =
    props.galleryProgress && props.galleryProgress.total > 0
      ? Math.min(100, (props.galleryProgress.received / props.galleryProgress.total) * 100)
      : 0;

  const backupPct =
    props.flashProgress && props.flashProgress.total > 0
      ? Math.min(100, (props.flashProgress.received / props.flashProgress.total) * 100)
      : 0;

  const flsPct =
    props.flsFlashProgress && props.flsFlashProgress.totalBlocks > 0
      ? Math.min(
          100,
          (props.flsFlashProgress.blocksSent / props.flsFlashProgress.totalBlocks) * 100,
        )
      : 0;

  const activeTabHelp =
    tab === "arb"
      ? "tools-arb-wave"
        : tab === "gallery"
          ? "tools-scope-gallery"
          : tab === "flash"
            ? "tools-flash-backup"
            : tab === "firmware" || tab === "patch"
              ? "tools-firmware"
              : "tools-demos";
  const activeTabHelpTopic = getHelpTopic(activeTabHelp);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="zeebench Tools"
      style={props.suspended ? { display: "none" } : undefined}
      onDragOver={(event) => {
        if (tab !== "firmware" && tab !== "patch") return;
        if (!props.flashingActive && !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = props.flashingActive ? "none" : "copy";
      }}
      onDrop={(event) => {
        if (tab !== "firmware" && tab !== "patch") return;
        event.preventDefault();
        if (props.flashingActive || props.suspended) return;
        const files = Array.from(event.dataTransfer.files);
        const supported = tab === "patch" ? /\.(fls|zip)$/i : /\.(fls|bin|zip)$/i;
        const file = files.filter(({ name }) => supported.test(name)).at(-1);
        if (file) inspectFile(file);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !props.flashingActive) props.onClose();
      }}
    >
      <div className="modal-card" data-help={activeTabHelp}>
        <div className="modal-header">
          <div className="modal-tabs">
            <button
              data-help="tools-arb-wave"
              className={tab === "arb" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab("arb")}
            >
              Arb Wave
            </button>
            <button
              data-help="tools-scope-gallery"
              className={tab === "gallery" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab("gallery")}
            >
              Scope Gallery (Flash)
            </button>
            <button
              data-help="tools-flash-backup"
              className={tab === "flash" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab("flash")}
            >
              Flash Backup
            </button>
            <button
              data-help="tools-firmware"
              className={tab === "firmware" || tab === "patch" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab(tab === "patch" ? "patch" : "firmware")}
            >
              Firmware (.fls · Experimental)
            </button>
            <button
              data-help="tools-demos"
              className={tab === "demos" ? "primary" : ""}
              disabled={props.flashingActive}
              onClick={() => setTab("demos")}
            >
              Demo Traces
            </button>
          </div>
          <div className="modal-header-actions">
            <button
              type="button"
              className="help-icon-btn"
              title={`Open ${activeTabHelpTopic.title} help`}
              aria-label={`Open ${activeTabHelpTopic.title} help`}
              onClick={() => openHelpTopic(activeTabHelpTopic)}
            >
              ?
            </button>
            <button disabled={props.flashingActive} onClick={props.onClose}>
              Close
            </button>
          </div>
        </div>

        {tab === "arb" && (
          <ArbWaveTab
            connected={props.connected}
            busy={props.arbBusy ?? (props.busy || props.flashingActive)}
            theme={props.theme}
            ch1Color={props.ch1Color}
            ch2Color={props.ch2Color}
            supportsGenWave={props.supportsGenWave}
            activeCapture={props.activeCapture}
            useVisibleSlice={props.useVisibleSlice}
            cursorXRange={props.cursorXRange}
            genWaveStatus={props.genWaveStatus}
            genWaveBusy={props.genWaveBusy}
            genWaveProgress={props.genWaveProgress}
            genWaveError={props.genWaveError}
            onQueryStatus={props.onQueryGenWaveStatus}
            onUploadWave={props.onUploadGenWave}
            onSetOutput={props.onSetGenWaveOutput}
            onRestoreBuiltin={props.onRestoreBuiltinGenWave}
            onDownloadBin={props.onDownloadArbWaveBin}
            onDownloadCsv={props.onDownloadArbWaveCsv}
          />
        )}

        {tab === "gallery" && (
          <div className="modal-body">
            <p className="hint-text">
              Read the Gallery screenshot index, 63 waveform slots and saved FPGA waveforms
              over USB (~2–3 s at 1.5M baud), or extract them offline from a{" "}
              <code>.zwflsh</code> / <code>.bin</code> flash backup. Opening any saved{" "}
              <strong>F1–F3</strong> FPGA waveform in the scope&apos;s screenshot viewer while
              connected also streams the full 60k capture automatically.
            </p>

            <div className="ctrl-group" style={{ marginBottom: 10 }}>
              {!props.openOscConnected && <button
                className="primary"
                disabled={!props.connected || props.busy}
                onClick={props.onStartGalleryRead}
              >
                {props.galleryProgress ? "Reading Gallery..." : "Read Scope Gallery (USB)"}
              </button>}

              <input
                ref={galleryFileRef}
                type="file"
                accept=".zwflsh,.zflsh,.bin"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) props.onInspectOfflineGallery(file);
                  e.target.value = "";
                }}
              />
              <button disabled={props.busy} onClick={() => galleryFileRef.current?.click()}>
                Extract from .zwflsh / .bin…
              </button>

              {props.supportsFlashBackup !== null && (
                <span className={`badge ${props.supportsFlashBackup ? "ok" : "warn"}`}>
                  Flash access: {props.supportsFlashBackup ? "Supported" : "Unavailable"}
                </span>
              )}
            </div>

            {props.galleryProgress && (
              <div className="progress-wrap">
                <div className="progress-bar">
                  <div className="progress-fill" style={{ width: `${galleryPct}%` }} />
                </div>
                <span className="status-mono">
                  {props.galleryProgress.received.toLocaleString()} /{" "}
                  {props.galleryProgress.total.toLocaleString()} B ({galleryPct.toFixed(1)}%)
                </span>
              </div>
            )}

            {props.galleryError && (
              <div className="notice-banner error" style={{ marginBottom: 10 }}>
                <span>
                  <strong>Error:</strong> {props.galleryError}
                </span>
              </div>
            )}

            {props.galleryResult ? (
              <div>
                <div className="fg-toolbar">
                  <span className="status-mono">
                    <strong>{props.galleryResult.slots.length}</strong> saved waveform(s)
                    {props.galleryResult.fpgaFullCount > 0
                      ? ` (${props.galleryResult.fpgaFullCount} full FPGA)`
                      : ""}{" "}
                    in {props.galleryResult.sourceLabel} (scanned {props.galleryResult.slotsScanned}{" "}
                    Gallery
                    {props.galleryResult.fpgaSlotsScanned > 0
                      ? ` + ${props.galleryResult.fpgaSlotsScanned} FPGA`
                      : ""}{" "}
                    slots
                    {props.galleryResult.elapsedMs !== undefined
                      ? ` in ${(props.galleryResult.elapsedMs / 1000).toFixed(2)} s`
                      : ""}
                    )
                  </span>
                  {props.galleryResult.slots.length > 0 && (
                    <div className="ctrl-group">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedSlots(
                            new Set(props.galleryResult!.slots.map((s) => s.slotIndex)),
                          )
                        }
                      >
                        Select All
                      </button>
                      <button type="button" onClick={() => setSelectedSlots(new Set())}>
                        None
                      </button>
                    </div>
                  )}
                </div>

                {props.galleryResult.slots.length > 0 && (
                  <>
                    <div className="ctrl-group" style={{ marginBottom: 10 }}>
                      <button
                        className="primary"
                        disabled={selectedSlotList.length === 0 || props.galleryExporting}
                        onClick={() => props.onImportGallerySlots(selectedSlotList)}
                      >
                        Import to Workbench ({selectedSlotList.length})
                      </button>
                      <button
                        disabled={selectedSlotList.length === 0 || props.galleryExporting}
                        onClick={() => props.onSaveGallerySlotsPngZip(selectedSlotList)}
                        title="Render all selected waveforms as 1200×600 calibrated PNG images"
                      >
                        {props.galleryExporting
                          ? "Rendering PNGs..."
                          : selectedSlotList.length === 1
                            ? "Save Selected PNG"
                            : `Save ${selectedSlotList.length} PNGs (.zip)`}
                      </button>
                      <button
                        disabled={selectedSlotList.length === 0 || props.galleryExporting}
                        onClick={() => props.onSaveGallerySlotsZwCap(selectedSlotList)}
                        title="Export all selected waveforms into a single .zwcap archive"
                      >
                        Save .zwcap ({selectedSlotList.length})
                      </button>
                    </div>

                    {props.galleryResult.slots.some((s) => s.kind === "fpga" && !s.fpgaFullData) && (
                      <div className="notice-banner" style={{ marginBottom: 10 }}>
                        <span>
                          <strong>Preview only:</strong> The full F1 waveform is missing from the
                          scope&apos;s flash read or the <code>.zwflsh</code> backup. Update to the latest ZeeTweak
                          firmware, open it in the scope&apos;s screenshot viewer while connected to
                          stream the full 60k waveform automatically, or extract from a full 1 MB{" "}
                          <code>.bin</code> flash dump.
                        </span>
                      </div>
                    )}

                    <div className="fg-grid">
                      {props.galleryResult.slots.map((slot) => {
                        const checked = selectedSlots.has(slot.slotIndex);
                        const st = slot.capture.scopeState;
                        const sampleCount = slot.dump?.rawCh1.length ?? 0;
                        const fpgaBadge =
                          slot.kind === "fpga"
                            ? slot.fpgaFullData
                              ? sampleCount >= 1000
                                ? `FPGA ${Math.round(sampleCount / 1000)}k`
                                : `FPGA ${sampleCount}`
                              : "Preview"
                            : null;
                        return (
                          <div
                            key={slot.slotIndex}
                            className={`fg-card ${checked ? "selected" : ""}`}
                          >
                            <div className="fg-card-head">
                              <label className="check-label">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleSlotSelection(slot.slotIndex)}
                                />
                                <strong>
                                  {slot.kind === "fpga"
                                    ? slot.fpgaLabel
                                    : `Slot #${String(slot.slotNumber).padStart(2, "0")}`}
                                </strong>
                                {fpgaBadge && (
                                  <span
                                    className={`badge ${slot.fpgaFullData ? "ok" : "warn"}`}
                                    style={{ marginLeft: 4 }}
                                  >
                                    {fpgaBadge}
                                  </span>
                                )}
                              </label>
                              <span className="status-mono">
                                {st ? `${st.timebaseLabel}/div` : "—"}
                              </span>
                            </div>

                            <div
                              className="fg-thumb-wrap"
                              role="button"
                              tabIndex={0}
                              title="Click to select · Double-click to open in viewer"
                              onClick={() => toggleSlotSelection(slot.slotIndex)}
                              onDoubleClick={() => props.onOpenGallerySlot(slot)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") props.onOpenGallerySlot(slot);
                                else if (e.key === " ") {
                                  e.preventDefault();
                                  toggleSlotSelection(slot.slotIndex);
                                }
                              }}
                            >
                              <GallerySlotThumbnail
                                slot={slot}
                                theme={props.theme}
                                ch1Color={props.ch1Color}
                                ch2Color={props.ch2Color}
                              />
                            </div>

                            <div className="fg-card-meta status-mono">
                              <span className="ch1-dot">
                                CH1 {st?.ch1 ? formatVolts(st.ch1.vdivV) : "—"}
                              </span>
                              {st?.ch2 && (
                                <span className="ch2-dot">CH2 {formatVolts(st.ch2.vdivV)}</span>
                              )}
                            </div>

                            <div className="fg-card-actions">
                              <button
                                type="button"
                                className="primary"
                                onClick={() => props.onOpenGallerySlot(slot)}
                              >
                                Open
                              </button>
                              <button
                                type="button"
                                disabled={props.galleryExporting}
                                onClick={() => props.onSaveGallerySlotPng(slot)}
                              >
                                Save PNG
                              </button>
                              {slot.kind === "fpga" && slot.fpgaFullData && (
                                <button
                                  type="button"
                                  disabled={props.galleryExporting}
                                  onClick={() => props.onSaveGallerySlotZwDump(slot)}
                                  title="Download raw ZWDUMP FPGA capture file"
                                >
                                  .zwdump
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {props.galleryResult.slots.length === 0 && (
                  <div className="empty-box">
                    No saved Gallery screenshots found across {props.galleryResult.slotsScanned}{" "}
                    flash slots (all slots appear erased / empty).
                  </div>
                )}
              </div>
            ) : (
              <div className="empty-box">
                Connect your ZeeTweak 5.x scope and click{" "}
                <strong>Read Scope Gallery (USB)</strong> to preview and bulk-save all saved
                screenshots in ~1–2 s — or click <strong>Extract from .zwflsh / .bin…</strong> to
                browse screenshots inside an offline flash backup.
              </div>
            )}
          </div>
        )}

        {tab === "flash" && (
          <div className="modal-body">
            <p className="hint-text">
              Back up the scope&apos;s factory UUID, settings, scope and multimeter calibration,
              and all 63 saved Gallery screenshots. Requires <strong>ZeeTweak 5.x</strong> firmware
              with flash backup support.
              {props.connected && !props.openOscConnected && props.currentBaud < 1_000_000 && (
                <>
                  {" "}
                  <strong>Tip:</strong> Switch to <strong>1M</strong> or <strong>2M</strong> baud
                  first for a ~3 second backup (at 115.2k it takes ~40 s).
                </>
              )}
            </p>

            <div className="ctrl-group" style={{ marginBottom: 10 }}>
              {!props.openOscConnected && <button
                className="primary"
                disabled={!props.connected || props.busy}
                onClick={props.onStartFlashBackup}
              >
                {props.flashProgress ? "Reading Flash..." : "Backup Persistent Flash (USB)"}
              </button>}

              <input
                ref={flashFileRef}
                type="file"
                accept=".zwflsh,.zflsh,.bin"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) props.onInspectOfflineFlash(file);
                  e.target.value = "";
                }}
              />
              <button disabled={props.busy} onClick={() => flashFileRef.current?.click()}>
                Inspect Offline .zwflsh…
              </button>

              {props.supportsFlashBackup !== null && (
                <span className={`badge ${props.supportsFlashBackup ? "ok" : "warn"}`}>
                  Flash access: {props.supportsFlashBackup ? "Supported" : "Unavailable"}
                </span>
              )}
            </div>

            {props.flashProgress && (
              <div className="progress-wrap">
                <div className="progress-bar">
                  <div className="progress-fill" style={{ width: `${backupPct}%` }} />
                </div>
                <span className="status-mono">
                  {props.flashProgress.received.toLocaleString()} /{" "}
                  {props.flashProgress.total.toLocaleString()} B ({backupPct.toFixed(1)}%)
                </span>
              </div>
            )}

            {props.flashError && (
              <div className="notice-banner error" style={{ marginBottom: 10 }}>
                <span>
                  <strong>Error:</strong> {props.flashError}
                </span>
              </div>
            )}

            {props.flashBackup ? (
              <div className="panel-section">
                <h3>
                  <span>
                    Verified Backup · {props.flashBackup.manifest.addrHex} (
                    {props.flashBackup.manifest.length.toLocaleString()} B)
                    {props.flashBackup.elapsedMs !== undefined
                      ? ` · ${(props.flashBackup.elapsedMs / 1000).toFixed(1)} s`
                      : ""}
                  </span>
                  <span>CRC32 {props.flashBackup.manifest.crc32Hex}</span>
                </h3>
                <div className="readout-list" style={{ marginBottom: 8 }}>
                  <div className="readout-row">
                    <span className="k">Flash Base / Size</span>
                    <span>
                      {props.flashBackup.manifest.flashBaseHex} (
                      {(props.flashBackup.manifest.flashSize / 1024).toFixed(0)} KB)
                    </span>
                  </div>
                  <div className="readout-row">
                    <span className="k">SHA-256</span>
                    <span>{props.flashBackup.manifest.sha256}</span>
                  </div>
                </div>

                <table className="meas-table" style={{ marginBottom: 10 }}>
                  <thead>
                    <tr>
                      <th>Region</th>
                      <th>Address</th>
                      <th>Size</th>
                      <th>CRC-32</th>
                      <th>SHA-256</th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.flashBackup.manifest.regions.map((r) => (
                      <tr key={r.addrHex}>
                        <td>{r.label}</td>
                        <td>{r.addrHex}</td>
                        <td>{r.length.toLocaleString()} B</td>
                        <td>{r.crc32Hex}</td>
                        <td title={r.sha256}>{r.sha256.slice(0, 14)}…</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="flash-export-list">
                  <div className="flash-export-row">
                    <button className="primary" onClick={props.onDownloadFlashBin}>
                      Save Raw .bin
                    </button>
                    <span>
                      Exact {props.flashBackup.manifest.length.toLocaleString()}-byte flash memory
                      image (<code>0x08096000..0x080FF000</code>) for recovery tools or hex
                      inspection.
                    </span>
                  </div>
                  <div className="flash-export-row">
                    <button onClick={props.onDownloadFlashContainer}>Save .zwflsh Container</button>
                    <span>
                      Self-verifying ZeeTweak container (32-byte header + CRC-32 + payload) that can
                      be reopened and integrity-checked offline.
                    </span>
                  </div>
                  <div className="flash-export-row">
                    <button onClick={props.onDownloadFlashManifest}>Save Manifest .json</button>
                    <span>
                      Checksum report with overall and per-region CRC-32 / SHA-256 hashes (UUID,
                      settings, calibration, screenshots) to archive alongside your backup.
                    </span>
                  </div>
                  {props.galleryResult && props.galleryResult.slots.length > 0 && (
                    <div className="flash-export-row">
                      <button className="primary" onClick={() => setTab("gallery")}>
                        View &amp; Save {props.galleryResult.slots.length} Gallery Images →
                      </button>
                      <span>
                        Preview thumbnails of all {props.galleryResult.slots.length} saved Gallery
                        waveforms found in this backup, import them, or export PNGs in one click.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="empty-box">
                Connect your ZeeTweak 5.x scope and click{" "}
                <strong>Backup Persistent Flash (USB)</strong>, or inspect an existing{" "}
                <code>.zwflsh</code> file. Once verified, download buttons for{" "}
                <code>.bin</code>, <code>.zwflsh</code>, and <code>.manifest.json</code> will appear
                here.
              </div>
            )}
          </div>
        )}

        {(tab === "firmware" || tab === "patch") && (
          <div className="firmware-modes" role="group" aria-label="Firmware mode">
            <button aria-pressed={tab === "firmware"} disabled={props.flashingActive}
              onClick={() => setTab("firmware")}>Inspect &amp; flash .fls</button>
            <button aria-pressed={tab === "patch"} disabled={props.flashingActive}
              onClick={() => setTab("patch")}>Apply experimental patch</button>
          </div>
        )}

        {(tab === "firmware" || tab === "patch") && (
          <div className="modal-body">
            {tab === "patch" && (
              <FirmwarePatch
                state={firmwareState}
                flashFailed={props.flsFlashError !== null}
                release={release}
                onReleaseChange={setReleaseId}
                picker={firmwarePicker}
                onClear={props.onClearFirmware}
                onRetry={props.onRetryPreparation}
                onCancel={props.onCancelPreparation}
              />
            )}
            {(tab === "firmware" || flsReport || props.flsFlashError) && <>
            <div className="notice-banner" style={{ marginBlock: 10 }}>
              <span>
                Always take a <strong>Flash Backup</strong> first. The <strong>.fls validator</strong>{" "}
                below runs 100% offline and never touches USB until you explicitly confirm and start
                flashing.
              </span>
            </div>

            <div className="notice-banner" style={{ marginBottom: 10 }}>
              <span>
                <strong>Power-button warning (DSO3D12 &amp; soft-power scopes):</strong> Keep the
                oscilloscope&apos;s <strong>power button held down continuously</strong> while
                entering boot mode and throughout the entire flash transfer until it completes. In
                W806 ROM bootloader mode the firmware is not running to hold the soft-power latch,
                so releasing the button early can cut power mid-flash.
              </span>
            </div>

            {tab === "firmware" && <div className="ctrl-group" style={{ marginBottom: 10 }}>
              {firmwarePicker}
              {flsReport && (
                <span className={`badge ${flsReport.safeToFlash ? "ok" : "err"}`}>
                  {flsReport.safeToFlash ? "VALID & SAFE TO FLASH" : "REFUSED / UNSAFE"}
                </span>
              )}
            </div>}
            {tab === "firmware" && firmwareState.status === "inspecting" && <p role="status">Validating firmware…</p>}
            {tab === "firmware" && firmwareState.status === "error" && !flsReport && !props.flsFlashError &&
              <p role="alert">{firmwareState.message}</p>}

            {tab === "firmware" && offer && (
              <div className="patch-row firmware-offer">
                <div>
                  <strong>Experimental patch available</strong>
                  <div>{offer.base.label} → {offer.release.label} (hardware {offer.release.hardwareRevisions.join(", ")})</div>
                </div>
                <button type="button" onClick={() => setTab("patch")}>Switch &amp; prepare patch</button>
              </div>
            )}

            {flsReport ? (
              <div className="panel-section firmware-report" style={{ marginBottom: 10 }}>
                <h3>
                  <span>
                    {flsReport.fileName} ({flsReport.fileSize.toLocaleString()} B)
                  </span>
                  <span>{flsReport.records.length} record(s)</span>
                </h3>
                <div className="readout-list" style={{ marginBottom: 8 }}>
                  <div className="readout-row">
                    <span className="k">SHA-256</span>
                    <span>{flsReport.sha256}</span>
                  </div>
                  {flsReport.appRecord && (
                    <div className="readout-row">
                      <span className="k">App Flash Span</span>
                      <span>
                        {hex32(flsReport.appRecord.spanStart)}..
                        {hex32(flsReport.appRecord.spanEnd)} (headroom to calibration:{" "}
                        {(
                          DSO_PERSIST_START - flsReport.appRecord.spanEnd
                        ).toLocaleString()}{" "}
                        B)
                      </span>
                    </div>
                  )}
                </div>

                {flsReport.records.length > 0 && (
                  <div className="firmware-records" tabIndex={0} role="region" aria-label="Firmware records">
                  <table className="meas-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Type</th>
                        <th>Version</th>
                        <th>Header</th>
                        <th>Run Addr</th>
                        <th>Body</th>
                        <th>Sectors</th>
                        <th>CRCs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {flsReport.records.map((rec) => (
                        <tr key={rec.index}>
                          <td>{rec.index}</td>
                          <td
                            title={
                              rec.imageTypeLabel === "secboot"
                                ? "Secondary Bootloader (W806 stage-2 bootloader at 0x08002000). Already installed on your scope — skipped during flashing to avoid risking bootloader corruption."
                                : rec.imageTypeLabel === "app"
                                  ? "Main oscilloscope application firmware (0x08010000..0x08095FFF). Only this record is flashed."
                                  : undefined
                            }
                            style={
                              rec.imageTypeLabel === "secboot"
                                ? { textDecoration: "underline dotted", cursor: "help" }
                                : undefined
                            }
                          >
                            {rec.imageTypeLabel}
                          </td>
                          <td>{rec.version || "—"}</td>
                          <td>{hex32(rec.headerAddr)}</td>
                          <td>{hex32(rec.runAddr)}</td>
                          <td>{rec.runLen.toLocaleString()} B</td>
                          <td>
                            {rec.firstSector}–{rec.lastSector}
                          </td>
                          <td>
                            {rec.headerCrcOk && rec.bodyCrcOk
                              ? "OK"
                              : `${rec.headerCrcOk ? "H:OK" : "H:BAD"} ${rec.bodyCrcOk ? "B:OK" : "B:BAD"}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}

                {flsReport.errors.map((err, i) => (
                  <div key={i} className="notice-banner error" style={{ marginBottom: 6 }}>
                    <span>
                      <strong>Refused:</strong> {err}
                    </span>
                  </div>
                ))}

                {props.legacySlotStatus && <p role="status">{props.legacySlotStatus}</p>}
                {props.downloadLegacySlot && (
                  <div role="alert">
                    <p><strong>Flashing will overwrite a saved Slot 0 waveform.</strong> The persistent backup omits this slot.</p>
                    <button type="button" data-help="tools-slot-zero" onClick={props.downloadLegacySlot}>Download legacy FPGA Slot 0</button>
                  </div>
                )}
                {flsReport.warnings.map((warn, i) => (
                  <div key={i} className="notice-banner" style={{ marginBottom: 6 }}>
                    <span>{warn}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-box" style={{ marginBottom: 10 }}>
                Select a WinnerMicro W806 <code>.fls</code> file or a ZIP containing one
                to inspect its header/body JAMCRC-32 checksums, sector map, and verify it does not
                overlap bootloader or persistent calibration (<code>0x08096000</code>).
              </div>
            )}

            {/* Experimental Flasher Controls */}
            <div className="panel-section">
              <h3>
                <span>Experimental WebUSB W806 Flasher</span>
                <span
                  title="Flashes only the validated app image (0x08010000..0x08095FFF). Skips secboot (W806 stage-2 bootloader at 0x08002000, already installed on the scope) and refuses any image that overlaps persistent calibration/settings (>= 0x08096000)."
                  style={{ textDecoration: "underline dotted", cursor: "help" }}
                >
                  App Image Only (Protects Secboot &amp; Cal) ⓘ
                </span>
              </h3>

              <div className="ctrl-group" style={{ marginBottom: 8 }}>
                <label className="check-label">
                  Download baud:
                  <select
                    value={flashBaud}
                    disabled={props.flashingActive}
                    onChange={(e) => setFlashBaud(Number(e.target.value))}
                  >
                    {W806_FLASH_BAUD_OPTIONS.map((rate) => (
                      <option key={rate} value={rate}>
                        {rate >= 1_000_000 ? `${rate / 1_000_000}M` : rate} baud
                      </option>
                    ))}
                  </select>
                </label>

                <label
                  className="check-label"
                  title="Pulse CH340 RTS/DTR at the start of flashing to reset into the W806 ROM bootloader"
                >
                  <input
                    type="checkbox"
                    checked={autoResetPulse}
                    disabled={props.flashingActive}
                    onChange={(e) => setAutoResetPulse(e.target.checked)}
                  />
                  Auto-enter bootloader via RTS/DTR
                </label>
              </div>
              <p className="hint-text" style={{ marginBottom: 8 }}>
                <strong>Leave unchecked (recommended):</strong> Click Flash, then power on / reset
                the scope while holding the power button until flashing completes.{" "}
                <strong>Check</strong> only if your device is already on and uses CH340 RTS/DTR to
                reset into ROM bootloader mode (still hold the power button on DSO3D12).
                {props.transportMode === "webserial" && props.hostPlatform === "windows" && (
                  <>
                    {" "}
                    Note: when Windows CH340 <strong>Disable ModemHandShake</strong> is enabled,
                    automatic RTS/DTR reset is blocked — keep this unchecked and hold the power
                    button manually.
                  </>
                )}{" "}
                The flasher requests a reboot after transfer. Verify that your scope starts with the expected firmware.
              </p>

              {patchRelease && (
                <>
                  <label className={canConfirmFlash && needsHardwareRevision
                    ? "check-label firmware-revision firmware-revision-pending"
                    : "check-label firmware-revision"}>
                    <span>I confirm my scope is a {patchRelease.model} with this hardware revision</span>
                    <select
                      required
                      value={hardwareRevision}
                      disabled={!canConfirmFlash}
                      onChange={(e) => updateConfirmation({ hardwareRevision: e.target.value })}
                    >
                      <option value="">Select the revision on your scope</option>
                      {patchRelease.hardwareRevisions.map((revision) =>
                        <option key={revision} value={revision}>{revision}</option>
                      )}
                    </select>
                  </label>
                  <details className="firmware-revision-help">
                    <summary>How to check your hardware revision</summary>
                    <p>
                      On a DSO3D12 running official Zeeweii firmware, press <strong>Menu</strong>,
                      choose <strong>Set</strong> with the <strong>DMM</strong> key, then hold
                      {" "}<strong>V (CH1)</strong> to display the firmware version.
                    </p>
                    <p>
                      Choose <strong>III</strong> if this scope shipped with or previously ran official
                      firmware with the <code>_III</code> or <code>-III</code> suffix, such as
                      {" "}<code>v3.0.7_III</code>. If you only know the version displayed by a custom
                      build, check the scope’s label or ask the seller or Zeeweii to confirm the generation.
                      {" "}<a href="https://www.eevblog.com/forum/testgear/another-dsodmm-zeeweii-dso3d12-claimed-120mhz250msps/275/"
                        target="_blank" rel="noreferrer">DSO3D12 hardware discussion ↗</a>
                    </p>
                  </details>
                </>
              )}
              {tab === "patch" && patchRelease && props.openOscConnected &&
                <p role="status">The connected OpenOSC scope is incompatible with {patchRelease.model} firmware.</p>}
              <label className="check-label" style={{ marginBottom: 10 }}>
                <input
                  type="checkbox"
                  checked={currentConfirmation?.confirmedRisk ?? false}
                  disabled={!canConfirmFlash}
                  onChange={(e) => updateConfirmation({ confirmedRisk: e.target.checked })}
                />
                I have backed up persistent flash and any legacy Slot 0 waveform I want to keep. I understand this flasher is experimental.
              </label>

              <div className="ctrl-group">
                {firmwareState.status === "ready" && !props.connected && (
                  <button className="primary" disabled={props.busy} onClick={props.onConnectFirmware}>
                    {props.busy ? "Connecting…" : "Connect scope"}
                  </button>
                )}
                {firmwareState.status === "ready" && (!props.connected || props.openOscConnected || props.firmwareBaudRestoreFailed) && (
                  <button disabled={props.busy} onClick={props.onChangeFirmwareConnection}>
                    {props.openOscConnected ? "Change scope connection" : "Connection settings"}
                  </button>
                )}
                {firmwareState.status === "ready" && props.connected && props.firmwareBaudRestoreFailed && (
                  <button disabled={props.busy} onClick={props.onRetryFirmwareBaudRestore}>Retry baud restoration</button>
                )}
                {!props.openOscConnected && <button
                  className="danger"
                  aria-describedby={flashBlockReason ? "firmware-flash-block" : undefined}
                  disabled={props.flashingActive || flashBlockReason !== null}
                  onClick={() => {
                    if (currentConfirmation) props.onStartFirmwareFlash(flashBaud, autoResetPulse, currentConfirmation);
                  }}
                >
                  {props.flashingActive ? "Flashing..." : tab === "patch" ? "Flash patched firmware" : "Flash Validated App Image (Experimental)"}
                </button>}
                {!props.openOscConnected && (
                  <span id="firmware-flash-block" className="firmware-flash-block" role="status">{flashBlockReason}</span>
                )}
                {props.flashingActive && props.flsFlashProgress?.phase !== "rebooting" &&
                  props.flsFlashProgress?.phase !== "done" && (
                  <button onClick={props.onCancelFirmwareFlash}>Cancel</button>
                )}
              </div>

              {props.flsFlashProgress && (
                <div style={{ marginTop: 10 }}>
                  <div className="progress-wrap">
                    <div className="progress-bar">
                      <div className="progress-fill" style={{ width: `${flsPct}%` }} />
                    </div>
                    <span className="status-mono">
                      {props.flsFlashProgress.blocksSent}/{props.flsFlashProgress.totalBlocks} blks (
                      {flsPct.toFixed(0)}%)
                    </span>
                  </div>
                  {!props.flsFlashError && <div className="status-mono">{props.flsFlashProgress.message}</div>}
                </div>
              )}

              {props.flsFlashError && (
                <div className="notice-banner error" style={{ marginTop: 8 }}>
                  <span>
                    <strong>Flash Error:</strong> {props.flsFlashError}
                  </span>
                </div>
              )}
            </div>
            </>}
          </div>
        )}

        {tab === "demos" && (
          <div className="modal-body">
            <div className="ctrl-group">
              <select
                aria-label="Demo trace"
                aria-describedby="demo-trace-description"
                value={demo.load}
                onChange={(event) => setDemoIndex(event.currentTarget.selectedIndex)}
              >
                {DEMO_TRACES.map(({ load, label }) => (
                  <option key={load} value={load}>{label}</option>
                ))}
              </select>
              <button type="button" className="primary" onClick={props[demo.load]}>
                Load Demo
              </button>
            </div>
            <div id="demo-trace-description" style={{ marginTop: 12 }}>
              <p className="hint-text">
                <strong>What it does</strong><br />
                {demo.whatItDoes}
              </p>
              <p className="hint-text">
                <strong>Try it</strong><br />
                {demo.tryIt}
              </p>
              {props.previewFeaturesEnabled && "previewTryIt" in demo && (
                <p className="hint-text">{demo.previewTryIt}</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
