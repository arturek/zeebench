import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createPhosphorDemoCapture,
  createSincDemoCapture,
} from "./dsp/demo-traces.ts";
import {
  captureFromAscii,
  captureFromScreenshotPacket,
  captureFromZwCapRecord,
  captureFromZwDump,
  captureFromZwShot,
  capturesToZwCapRecords,
  exportCaptureCsv,
  resolveCaptureScale,
  type CaptureItem,
} from "./model/capture.ts";
import { detectAndParse } from "./parsers/detect.ts";
import { serializeZwCap } from "./parsers/zwcap.ts";
import { parseZwDump } from "./parsers/zwdump.ts";
import { buildPersistManifest, parseZwFlash } from "./parsers/zwflsh.ts";
import { parseZwShot } from "./parsers/zwshot.ts";
import { UNIT_VIEW, type PlotView } from "./plot/decimate.ts";
import { renderCapturePngBlob, type CursorState } from "./plot/scope-canvas.ts";
import { toHex } from "./protocol/bytes.ts";
import { playCaptureBeep } from "./storage/audio.ts";
import {
  deleteCaptureFromDb,
  loadCapturesFromDb,
  loadSettings,
  saveCaptureToDb,
  saveSettings,
  type AppSettings,
} from "./storage/db.ts";
import { Ch340WebUsbTransport, isWebUsbSupported } from "./transport/ch340.ts";
import { ZeeTweakLink } from "./transport/zeetweak-link.ts";
import { ConnectionBar, type PollMode } from "./ui/ConnectionBar.tsx";
import { DiagnosticDrawer, type LogEntry } from "./ui/DiagnosticDrawer.tsx";
import { GalleryStrip } from "./ui/GalleryStrip.tsx";
import { MeasurementPanel } from "./ui/MeasurementPanel.tsx";
import { ScopeViewport } from "./ui/ScopeViewport.tsx";
import {
  ToolsModal,
  type FlashBackupState,
  type ToolsTab,
} from "./ui/ToolsModal.tsx";

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [captures, setCaptures] = useState<CaptureItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [livePreview, setLivePreview] = useState<CaptureItem | null>(null);
  const [deletedUndo, setDeletedUndo] = useState<CaptureItem | null>(null);

  // Connection state
  const webUsbAvailable = useMemo(() => isWebUsbSupported(), []);
  const transportRef = useRef<Ch340WebUsbTransport | null>(null);
  const linkRef = useRef<ZeeTweakLink | null>(null);
  const pollActiveRef = useRef<PollMode>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deviceLabel, setDeviceLabel] = useState("—");
  const [currentBaud, setCurrentBaud] = useState(115200);
  const [pollMode, setPollMode] = useState<PollMode>(null);
  const [liveFps, setLiveFps] = useState<number | null>(null);
  const [rxBytes, setRxBytes] = useState(0);
  const [statusText, setStatusText] = useState("Ready");
  const [showWinUsbHelp, setShowWinUsbHelp] = useState(false);
  const [logOpen, setLogOpen] = useState(false);

  // Tools modal state (Flash Backup + Demo Traces)
  const [toolsTab, setToolsTab] = useState<ToolsTab | null>(null);
  const [supportsFlashBackup, setSupportsFlashBackup] = useState<boolean | null>(null);
  const [flashProgress, setFlashProgress] = useState<{ received: number; total: number } | null>(
    null,
  );
  const [flashBackup, setFlashBackup] = useState<FlashBackupState | null>(null);
  const [flashError, setFlashError] = useState<string | null>(null);
  const initLoggedRef = useRef(false);

  // Display / cursor / zoom state (view tied to capture id)
  const [showCh1, setShowCh1] = useState(true);
  const [showCh2, setShowCh2] = useState(true);
  const [showDeviceX, setShowDeviceX] = useState(false);
  const [showDeviceY, setShowDeviceY] = useState(false);
  const [viewState, setViewState] = useState<{ captureId: string | null; view: PlotView }>({
    captureId: null,
    view: UNIT_VIEW,
  });
  const [cursors, setCursors] = useState<CursorState>({
    xEnabled: false,
    yEnabled: false,
    x1: 0.25,
    x2: 0.75,
    y1: 0.25,
    y2: 0.75,
  });

  // Logs
  const logIdRef = useRef(1);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const appendLog = useCallback((message: string, level: LogEntry["level"] = "info") => {
    const time = new Date().toTimeString().slice(0, 8);
    const id = logIdRef.current++;
    setLogs((prev) => [...prev.slice(-399), { id, time, level, message }]);
  }, []);

  // Persist settings
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Hydrate captures from IndexedDB on mount
  useEffect(() => {
    let active = true;
    void loadCapturesFromDb().then((loaded) => {
      if (!active || loaded.length === 0) return;
      setCaptures(loaded);
      const last = loaded[loaded.length - 1];
      if (last) setSelectedId(last.id);
    });
    if (!initLoggedRef.current) {
      initLoggedRef.current = true;
      appendLog(
        webUsbAvailable
          ? "Ready. Connect via WebUSB (CH340 + WinUSB on Windows) or drop capture files."
          : "WebUSB unavailable in this browser. Offline viewing and export are fully enabled.",
        webUsbAvailable ? "ok" : "warn",
      );
    }
    return () => {
      active = false;
    };
  }, [appendLog, webUsbAvailable]);

  // Clean up USB connection on unmount
  useEffect(() => {
    return () => {
      pollActiveRef.current = null;
      linkRef.current?.dispose();
      void transportRef.current?.close();
    };
  }, []);

  const activeCapture = useMemo(() => {
    if (livePreview) return livePreview;
    return captures.find((c) => c.id === selectedId) ?? captures[captures.length - 1] ?? null;
  }, [livePreview, captures, selectedId]);

  const activeView =
    activeCapture && viewState.captureId === activeCapture.id ? viewState.view : UNIT_VIEW;

  const resolvedScale = useMemo(
    () => resolveCaptureScale(activeCapture, settings.manualScale),
    [activeCapture, settings.manualScale],
  );

  const addCapture = useCallback(
    (item: CaptureItem, beep = false) => {
      setLivePreview(null);
      setCaptures((prev) => [...prev, item]);
      setSelectedId(item.id);
      void saveCaptureToDb(item);
      if (beep && settingsRef.current.beepOnCapture) {
        playCaptureBeep();
      }
    },
    [],
  );

  // Passive push handler (2048 B Gallery screenshot or stock ASCII dump)
  const handlePassivePayload = useCallback(
    (payload: Uint8Array) => {
      try {
        const parsed = detectAndParse(payload, settingsRef.current.deviceVariant);
        if (!parsed) {
          appendLog(`Pushed data (${payload.length} B): ${toHex(payload)}`, "dim");
          return;
        }
        if (parsed.kind === "screenshot") {
          const item = captureFromScreenshotPacket(parsed.packet, payload);
          addCapture(item, true);
          setStatusText(`Received Gallery screenshot (${payload.length} B)`);
          appendLog(
            `Received 2048 B Gallery screenshot (${parsed.packet.device}, ${parsed.packet.scopeState.timebaseLabel}/div).`,
            "ok",
          );
        } else if (parsed.kind === "ascii") {
          for (const cap of parsed.captures) {
            const item = captureFromAscii(cap, payload);
            addCapture(item, true);
          }
          setStatusText(`Received ASCII dump (${parsed.captures.length} capture(s))`);
          appendLog(
            `Received stock ASCII debug dump (${payload.length} B, ${parsed.captures.length} capture(s)).`,
            "ok",
          );
        }
      } catch (err) {
        appendLog(
          `Passive parse failed (${payload.length} B): ${err instanceof Error ? err.message : String(err)}`,
          "err",
        );
      }
    },
    [addCapture, appendLog],
  );

  const disconnect = useCallback(async () => {
    pollActiveRef.current = null;
    setPollMode(null);
    setLiveFps(null);
    linkRef.current?.dispose();
    linkRef.current = null;
    const t = transportRef.current;
    transportRef.current = null;
    if (t) {
      await t.close();
    }
    setConnected(false);
    setDeviceLabel("—");
    setSupportsFlashBackup(null);
    setStatusText("Disconnected");
    appendLog("Disconnected.", "dim");
  }, [appendLog]);

  const attachDevice = useCallback(
    async (dev: USBDevice) => {
      const t0 = performance.now();
      const { transport, divisor } = await Ch340WebUsbTransport.open(dev, {
        initialBaud: settingsRef.current.initialBaud,
        sendModemOff: true,
        onError: (err) => appendLog(`USB read error: ${err.message}`, "err"),
      });

      transport.onDisconnect((reason) => {
        if (reason) appendLog(reason, "warn");
        pollActiveRef.current = null;
        setPollMode(null);
        setLiveFps(null);
        linkRef.current?.dispose();
        linkRef.current = null;
        transportRef.current = null;
        setConnected(false);
        setDeviceLabel("—");
        setStatusText("Disconnected");
      });

      const link = new ZeeTweakLink(transport, {
        onPassiveData: handlePassivePayload,
        onRxBytes: (delta) => setRxBytes((prev) => prev + delta),
        onLog: (msg, level) => appendLog(msg, level),
      });

      transportRef.current = transport;
      linkRef.current = link;
      setConnected(true);
      setDeviceLabel(transport.deviceLabel);
      setCurrentBaud(transport.baudRate);
      setStatusText(`Connected (${transport.deviceLabel})`);

      const dt = (performance.now() - t0).toFixed(1);
      appendLog(
        `WebUSB connected in ${dt} ms! ${transport.deviceLabel}, chipVer=[${transport.chipVersion}], reg 0x1312=0x${divisor.val.toString(16).padStart(4, "0")}`,
        "ok",
      );
    },
    [appendLog, handlePassivePayload],
  );

  const handleConnect = async (): Promise<void> => {
    setBusy(true);
    try {
      const dev = await Ch340WebUsbTransport.requestDevice(true);
      await attachDevice(dev);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`WebUSB connect failed: ${msg}`, "err");
      if (/claim|access|denied|protected/i.test(msg)) {
        setShowWinUsbHelp(true);
        appendLog(
          "Hint: On Windows, use Zadig (Options -> List All Devices -> USB Serial 1A86:7523 -> WinUSB).",
          "warn",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReconnect = async (): Promise<void> => {
    setBusy(true);
    try {
      const known = await Ch340WebUsbTransport.getKnownDevices();
      if (known.length === 0) {
        appendLog("No remembered USB device. Click 'Select & Connect USB' first.", "warn");
        return;
      }
      const first = known[0];
      if (first) await attachDevice(first);
    } catch (err) {
      appendLog(`Reconnect failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleHello = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    try {
      const t0 = performance.now();
      const info = await link.hello(3);
      setSupportsFlashBackup(info.supportsFlashBackup);
      const dt = (performance.now() - t0).toFixed(1);
      setStatusText(`ZeeTweak proto v${info.version} (${dt} ms)`);
      appendLog(
        `HELLO -> INFO OK in ${dt} ms: proto v${info.version}, maxCtrl=${info.maxControl}, maxData=${info.maxData}, caps=0x${info.caps.toString(16)} (flash backup: ${info.supportsFlashBackup ? "YES" : "no"})`,
        "ok",
      );
    } catch (err) {
      appendLog(`HELLO failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchBaud = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    try {
      const res = await link.negotiateBaud(settings.targetBaud);
      setCurrentBaud(res.baud);
      setStatusText(`Baud: ${res.baud}`);
    } catch (err) {
      appendLog(`Baud switch failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleAutoBaud = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    try {
      const res = await link.autoDetectBaud(undefined, (rate) => {
        setCurrentBaud(rate);
        setStatusText(`Probing ${rate} baud...`);
      });
      setCurrentBaud(res.baud);
      setSupportsFlashBackup(res.info.supportsFlashBackup);
      setStatusText(`Detected scope at ${res.baud} baud`);
      appendLog(
        `Detected ZeeTweak scope at ${res.baud} baud (proto v${res.info.version}, caps=0x${res.info.caps.toString(16)}).`,
        "ok",
      );
    } catch (err) {
      appendLog(`Auto-baud failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const runLcdCapture = useCallback(
    async (live: boolean): Promise<void> => {
      const link = linkRef.current;
      if (!link) return;
      const res = await link.captureLcdScreenshot();
      const image = parseZwShot(res.data);
      const item = captureFromZwShot(image, res.data);
      const kbps = (res.data.length / 1024 / (res.elapsedMs / 1000)).toFixed(1);
      setStatusText(
        `LCD ${image.width}×${image.height} (${image.mode.toUpperCase()} ${res.data.length} B) in ${res.elapsedMs.toFixed(0)} ms (${kbps} KB/s)`,
      );
      if (live) {
        setLivePreview(item);
      } else {
        addCapture(item, true);
        appendLog(
          `LCD screenshot OK: ${res.data.length} B in ${res.frames} frames (${res.crcRetries} CRC retries), ${res.elapsedMs.toFixed(0)} ms.`,
          "ok",
        );
      }
    },
    [addCapture, appendLog],
  );

  const runFpgaCapture = useCallback(
    async (live: boolean): Promise<void> => {
      const link = linkRef.current;
      if (!link) return;
      const res = await link.captureFpgaWaveform();
      const dump = parseZwDump(res.data);
      if (dump.busy) {
        setStatusText("Scope reports BUSY (waiting for trigger)");
        if (!live) appendLog("FPGA capture: scope reported BUSY.", "warn");
        return;
      }
      const item = captureFromZwDump(dump, res.data);
      setStatusText(
        `FPGA CH1=${dump.rawCh1.length}${dump.rawCh2 ? ` CH2=${dump.rawCh2.length}` : ""} (${dump.scopeState.timebaseLabel}/div) in ${res.elapsedMs.toFixed(0)} ms`,
      );
      if (live) {
        setLivePreview(item);
      } else {
        addCapture(item, true);
        appendLog(
          `FPGA capture OK: ${res.data.length} B in ${res.frames} frames (${res.crcRetries} CRC retries), ${res.elapsedMs.toFixed(0)} ms.`,
          "ok",
        );
      }
    },
    [addCapture, appendLog],
  );

  const handleCaptureLcd = async (): Promise<void> => {
    setBusy(true);
    try {
      await runLcdCapture(false);
    } catch (err) {
      appendLog(`LCD capture failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleCaptureFpga = async (): Promise<void> => {
    setBusy(true);
    try {
      await runFpgaCapture(false);
    } catch (err) {
      appendLog(`FPGA capture failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePoll = async (mode: "lcd" | "fpga"): Promise<void> => {
    if (pollActiveRef.current === mode) {
      pollActiveRef.current = null;
      setPollMode(null);
      return;
    }
    pollActiveRef.current = mode;
    setPollMode(mode);
    setBusy(true);
    setLiveFps(null);
    appendLog(`Started live ${mode.toUpperCase()} polling at ${currentBaud} baud...`, "info");

    let count = 0;
    const tStart = performance.now();
    try {
      while (pollActiveRef.current === mode && linkRef.current) {
        if (mode === "lcd") await runLcdCapture(true);
        else await runFpgaCapture(true);
        count++;
        const elapsedS = (performance.now() - tStart) / 1000;
        if (elapsedS > 0) setLiveFps(count / elapsedS);
      }
    } catch (err) {
      appendLog(
        `Live ${mode.toUpperCase()} poll stopped: ${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
    } finally {
      const secs = ((performance.now() - tStart) / 1000).toFixed(1);
      appendLog(`Stopped live ${mode.toUpperCase()} poll (${count} frames in ${secs} s).`, "dim");
      pollActiveRef.current = null;
      setPollMode(null);
      setLiveFps(null);
      setBusy(false);
    }
  };

  const handleFreezeLive = (): void => {
    if (!livePreview) return;
    addCapture({ ...livePreview, createdAt: new Date().toISOString() }, false);
    appendLog(`Saved live ${livePreview.title} into gallery.`, "ok");
  };

  const handleOpenFiles = async (files: FileList): Promise<void> => {
    let added = 0;
    for (const file of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const parsed = detectAndParse(bytes, settings.deviceVariant);
        if (!parsed) {
          appendLog(`Unrecognized file format: ${file.name} (${bytes.length} B)`, "warn");
          continue;
        }
        if (parsed.kind === "zwcap") {
          parsed.records.forEach((rec, i) => {
            addCapture(captureFromZwCapRecord(rec, i), false);
            added++;
          });
          appendLog(`Loaded ${parsed.records.length} capture(s) from ${file.name}.`, "ok");
        } else if (parsed.kind === "zwshot") {
          addCapture(captureFromZwShot(parsed.image, bytes, file.name), false);
          added++;
          appendLog(`Loaded ZWSHOT ${file.name}.`, "ok");
        } else if (parsed.kind === "zwdump") {
          addCapture(captureFromZwDump(parsed.dump, bytes, file.name), false);
          added++;
          appendLog(`Loaded ZWDUMP ${file.name}.`, "ok");
        } else if (parsed.kind === "screenshot") {
          addCapture(captureFromScreenshotPacket(parsed.packet, bytes, file.name), false);
          added++;
          appendLog(`Loaded 2048 B Gallery screenshot ${file.name}.`, "ok");
        } else if (parsed.kind === "ascii") {
          parsed.captures.forEach((cap, idx) => {
            addCapture(
              captureFromAscii(
                cap,
                bytes,
                parsed.captures.length > 1 ? `${file.name} #${idx + 1}` : file.name,
              ),
              false,
            );
            added++;
          });
          appendLog(`Loaded ${parsed.captures.length} ASCII dump(s) from ${file.name}.`, "ok");
        } else if (parsed.kind === "zwflsh") {
          const manifest = await buildPersistManifest(parsed.flash);
          setFlashBackup({ dump: parsed.flash, rawContainer: bytes, manifest });
          setToolsTab("flash");
          appendLog(
            `Validated ZWFLSH backup ${file.name}: 0x${parsed.flash.addr.toString(16)} (${parsed.flash.length} B, CRC32 OK).`,
            "ok",
          );
        }
      } catch (err) {
        appendLog(
          `Failed to open ${file.name}: ${err instanceof Error ? err.message : String(err)}`,
          "err",
        );
      }
    }
    if (added > 0) setStatusText(`Imported ${added} capture(s)`);
  };

  const handleDeleteCapture = (id: string): void => {
    const target = captures.find((c) => c.id === id) ?? null;
    if (!target) return;
    setCaptures((prev) => prev.filter((c) => c.id !== id));
    if (selectedId === id) setSelectedId(null);
    setDeletedUndo(target);
    void deleteCaptureFromDb(id);
  };

  const handleUndoDelete = (): void => {
    if (!deletedUndo) return;
    addCapture(deletedUndo, false);
    setDeletedUndo(null);
  };

  const handleSaveZwCap = (): void => {
    if (!activeCapture || activeCapture.kind === "lcd-screenshot") {
      appendLog("Select a waveform capture to export to .zwcap (LCD images export as PNG).", "warn");
      return;
    }
    const records = capturesToZwCapRecords([activeCapture]);
    if (records.length === 0) return;
    const bytes = serializeZwCap(records);
    downloadBlob(
      new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
      `zeebench_${timestampSlug()}.zwcap`,
    );
    appendLog(`Saved "${activeCapture.title}" to .zwcap.`, "ok");
  };

  const handleSaveAllZwCap = (): void => {
    const records = capturesToZwCapRecords(captures);
    if (records.length === 0) {
      appendLog("No waveform captures to export to .zwcap.", "warn");
      return;
    }
    const bytes = serializeZwCap(records);
    downloadBlob(
      new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
      `zeebench_all_${timestampSlug()}.zwcap`,
    );
    appendLog(`Saved all ${records.length} waveform captures to .zwcap.`, "ok");
  };

  const buildPngBlob = (): Promise<Blob> => {
    if (!activeCapture) throw new Error("No active capture");
    return renderCapturePngBlob(activeCapture, {
      scale: resolvedScale,
      viewMode: settings.viewMode,
      showCh1,
      showCh2,
      showScales: settings.showScales,
      showDeviceX,
      showDeviceY,
      useVisibleSlice: settings.useVisibleSlice,
      cursors,
    });
  };

  const handleSavePng = async (): Promise<void> => {
    if (!activeCapture) return;
    try {
      const blob = await buildPngBlob();
      downloadBlob(blob, `zeebench_${timestampSlug()}.png`);
      appendLog("Saved PNG image.", "ok");
    } catch (err) {
      appendLog(`Save PNG failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  };

  const handleCopyPng = async (): Promise<void> => {
    if (!activeCapture) return;
    try {
      const blob = await buildPngBlob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      appendLog("Copied PNG to clipboard.", "ok");
    } catch (err) {
      appendLog(`Copy PNG failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  };

  const handleExportCsv = (): void => {
    if (!activeCapture || activeCapture.kind === "lcd-screenshot") return;
    const csv = exportCaptureCsv(activeCapture, resolvedScale);
    if (!csv) return;
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `zeebench_${timestampSlug()}.csv`);
    appendLog("Exported calibrated CSV.", "ok");
  };

  const handleStartFlashBackup = async (): Promise<void> => {
    const link = linkRef.current;
    if (!link) return;
    setBusy(true);
    setFlashError(null);
    setFlashProgress({ received: 0, total: 430_080 });
    try {
      const info = await link.hello(2);
      setSupportsFlashBackup(info.supportsFlashBackup);
      if (!info.supportsFlashBackup) {
        const msg = `Firmware does not advertise CAP_FLASH (caps=0x${info.caps.toString(16)}).`;
        setFlashError(msg);
        appendLog(msg, "warn");
        return;
      }
      const res = await link.readPersistFlash(undefined, undefined, (received, total) => {
        setFlashProgress({ received, total });
      });
      const dump = parseZwFlash(res.data);
      const manifest = await buildPersistManifest(dump);
      setFlashBackup({
        dump,
        rawContainer: res.data,
        manifest,
        elapsedMs: res.elapsedMs,
      });
      setStatusText(
        `Flash backup OK (${dump.length.toLocaleString()} B in ${(res.elapsedMs / 1000).toFixed(1)} s)`,
      );
      appendLog(
        `Persistent flash backup OK: ${dump.length.toLocaleString()} B, CRC32 ${manifest.crc32Hex}, SHA-256 ${manifest.sha256.slice(0, 16)}… (${res.frames} frames, ${res.crcRetries} CRC retries, ${(res.elapsedMs / 1000).toFixed(1)} s).`,
        "ok",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFlashError(msg);
      appendLog(`Flash backup failed: ${msg}`, "err");
    } finally {
      setFlashProgress(null);
      setBusy(false);
    }
  };

  const handleInspectOfflineFlash = async (file: File): Promise<void> => {
    setFlashError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const dump = parseZwFlash(bytes);
      const manifest = await buildPersistManifest(dump);
      setFlashBackup({ dump, rawContainer: bytes, manifest });
      appendLog(`Loaded offline ZWFLSH ${file.name} (${dump.length.toLocaleString()} B, CRC32 OK).`, "ok");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFlashError(msg);
      appendLog(`Invalid ZWFLSH file ${file.name}: ${msg}`, "err");
    }
  };

  const handleLoadPhosphorDemo = (): void => {
    const item = createPhosphorDemoCapture();
    addCapture(item, false);
    setSettings((s) => ({ ...s, viewMode: "phosphor" }));
    setToolsTab(null);
    setStatusText("Loaded 60k Phosphor demo (try toggling Line vs Phosphor)");
    appendLog("Loaded 60k noisy AM + glitch Phosphor demo trace.", "ok");
  };

  const handleLoadSincDemo = (): void => {
    const item = createSincDemoCapture();
    addCapture(item, false);
    setSettings((s) => ({ ...s, viewMode: "sinc" }));
    setToolsTab(null);
    setStatusText("Loaded 48-pt Sinc demo (try toggling Line vs Sinc)");
    appendLog("Loaded 48-sample 50 ns/div Sinc demo trace.", "ok");
  };

  const handleCopyLog = async (): Promise<void> => {
    try {
      const text = logs.map((l) => `[${l.time}] ${l.message}`).join("\n");
      await navigator.clipboard.writeText(text);
    } catch (err) {
      appendLog(`Copy log failed: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  };

  return (
    <div className="app-shell">
      <ConnectionBar
        webUsbAvailable={webUsbAvailable}
        connected={connected}
        busy={busy}
        deviceLabel={deviceLabel}
        currentBaud={currentBaud}
        targetBaud={settings.targetBaud}
        deviceVariant={settings.deviceVariant}
        pollMode={pollMode}
        liveFps={liveFps}
        hasLivePreview={livePreview !== null}
        showWinUsbHelp={showWinUsbHelp}
        onTargetBaudChange={(targetBaud) => setSettings((s) => ({ ...s, targetBaud }))}
        onVariantChange={(deviceVariant) => setSettings((s) => ({ ...s, deviceVariant }))}
        onConnect={() => void handleConnect()}
        onReconnect={() => void handleReconnect()}
        onDisconnect={() => void disconnect()}
        onHello={() => void handleHello()}
        onSwitchBaud={() => void handleSwitchBaud()}
        onAutoBaud={() => void handleAutoBaud()}
        onCaptureLcd={() => void handleCaptureLcd()}
        onCaptureFpga={() => void handleCaptureFpga()}
        onTogglePoll={(mode) => void handleTogglePoll(mode)}
        onFreezeLive={handleFreezeLive}
        onOpenTools={(tab) => setToolsTab(tab)}
        onToggleWinUsbHelp={() => setShowWinUsbHelp((v) => !v)}
      />

      <main className="workspace">
        <ScopeViewport
          capture={activeCapture}
          scale={resolvedScale}
          view={activeView}
          viewMode={settings.viewMode}
          showCh1={showCh1}
          showCh2={showCh2}
          showScales={settings.showScales}
          showDeviceX={showDeviceX}
          showDeviceY={showDeviceY}
          useVisibleSlice={settings.useVisibleSlice}
          cursors={cursors}
          rxBytes={rxBytes}
          statusText={statusText}
          onViewChange={(view) =>
            setViewState({ captureId: activeCapture?.id ?? null, view })
          }
          onCursorsChange={setCursors}
          onToggleCh1={setShowCh1}
          onToggleCh2={setShowCh2}
          onToggleDeviceX={setShowDeviceX}
          onToggleDeviceY={setShowDeviceY}
          onViewModeChange={(viewMode) => setSettings((s) => ({ ...s, viewMode }))}
          onToggleScales={(showScales) => setSettings((s) => ({ ...s, showScales }))}
          onToggleVisibleSlice={(useVisibleSlice) =>
            setSettings((s) => ({ ...s, useVisibleSlice }))
          }
          onFilesDropped={(files) => void handleOpenFiles(files)}
        />

        <MeasurementPanel
          capture={activeCapture}
          scale={resolvedScale}
          manualScale={settings.manualScale}
          useVisibleSlice={settings.useVisibleSlice}
          cursors={cursors}
          onManualScaleChange={(manualScale) => setSettings((s) => ({ ...s, manualScale }))}
          onCursorsChange={setCursors}
        />
      </main>

      <GalleryStrip
        captures={captures}
        waveformCount={captures.filter((c) => c.kind !== "lcd-screenshot" && c.ch1 !== null).length}
        selectedId={activeCapture?.id ?? null}
        liveActive={livePreview !== null}
        canExportWaveform={Boolean(activeCapture && activeCapture.kind !== "lcd-screenshot")}
        canExportAny={activeCapture !== null}
        beepEnabled={settings.beepOnCapture}
        logOpen={logOpen}
        undoLabel={deletedUndo?.title ?? null}
        onSelect={(id) => {
          setLivePreview(null);
          setSelectedId(id);
        }}
        onDelete={handleDeleteCapture}
        onUndoDelete={handleUndoDelete}
        onOpenFiles={(files) => void handleOpenFiles(files)}
        onSaveZwCap={handleSaveZwCap}
        onSaveAllZwCap={handleSaveAllZwCap}
        onSavePng={() => void handleSavePng()}
        onCopyPng={() => void handleCopyPng()}
        onExportCsv={handleExportCsv}
        onToggleBeep={(beepOnCapture) => setSettings((s) => ({ ...s, beepOnCapture }))}
        onToggleLog={() => setLogOpen((v) => !v)}
      />

      {logOpen && (
        <DiagnosticDrawer
          entries={logs}
          rxBytes={rxBytes}
          onClear={() => setLogs([])}
          onCopy={() => void handleCopyLog()}
          onClose={() => setLogOpen(false)}
        />
      )}

      {toolsTab !== null && (
        <ToolsModal
          initialTab={toolsTab}
          connected={connected}
          busy={busy}
          currentBaud={currentBaud}
          supportsFlashBackup={supportsFlashBackup}
          flashProgress={flashProgress}
          flashBackup={flashBackup}
          flashError={flashError}
          onClose={() => setToolsTab(null)}
          onStartFlashBackup={() => void handleStartFlashBackup()}
          onInspectOfflineFlash={(file) => void handleInspectOfflineFlash(file)}
          onDownloadFlashBin={() => {
            if (!flashBackup) return;
            downloadBlob(
              new Blob([new Uint8Array(flashBackup.dump.payload)], {
                type: "application/octet-stream",
              }),
              `Zeeweii_Backup_${timestampSlug()}.bin`,
            );
          }}
          onDownloadFlashContainer={() => {
            if (!flashBackup) return;
            downloadBlob(
              new Blob([new Uint8Array(flashBackup.rawContainer)], {
                type: "application/octet-stream",
              }),
              `Zeeweii_Backup_${timestampSlug()}.zwflsh`,
            );
          }}
          onDownloadFlashManifest={() => {
            if (!flashBackup) return;
            downloadBlob(
              new Blob([JSON.stringify(flashBackup.manifest, null, 2) + "\n"], {
                type: "application/json",
              }),
              `Zeeweii_Backup_${timestampSlug()}.manifest.json`,
            );
          }}
          onLoadPhosphorDemo={handleLoadPhosphorDemo}
          onLoadSincDemo={handleLoadSincDemo}
        />
      )}
    </div>
  );
}
