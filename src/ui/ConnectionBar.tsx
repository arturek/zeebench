import {
  getEffectiveBinding,
  type KeyboardShortcutsConfig,
  type ShortcutActionId,
} from "../model/shortcuts.ts";
import type { LiveWaveformStatus } from "../model/live-waveform-stats.ts";
import {
  DEVICE_VARIANT_LABELS,
  type DeviceVariant,
} from "../parsers/screenshot.ts";
import type { LiveWaveformMode, ThemeMode } from "../storage/db.ts";
import type { ScopeSession } from "../transport/scope-session.ts";
import { InstallAppButton } from "./InstallAppButton.tsx";
import {
  DEVICE_FAMILY_LABELS,
  type DeviceFamily,
  type TransportMode,
} from "../transport/platform.ts";

export type PollMode = "lcd" | "fpga" | null;
export type LiveActiveSubmode = "lcd" | "envelope" | "fpga" | null;

const acquisitionLabels: Record<LiveWaveformStatus["acquisition"], string> = {
  starting: "Requesting waveform",
  capturing: "Acquiring",
  intermittent: "Intermittent",
  waiting: "Waiting for trigger",
};

export interface ConnectionBarProps {
  openOscCapabilities: ScopeSession["capabilities"] | null;
  deviceFamily: DeviceFamily;
  transportMode: TransportMode;
  transportRemembered: boolean;
  webUsbAvailable: boolean;
  webSerialAvailable: boolean;
  connected: boolean;
  busy: boolean;
  deviceLabel: string;
  currentBaud: number;
  targetBaud: number;
  autoBaudOnConnect: boolean;
  ackWindow: number;
  supportsEnvelope: boolean;
  supportsDmm: boolean;
  supportsControl: boolean;
  liveWaveformMode: LiveWaveformMode;
  liveActiveSubmode: LiveActiveSubmode;
  miniDmmVisible: boolean;
  miniDmmEnabledOnScope: boolean;
  remoteControlVisible: boolean;
  themeMode: ThemeMode;
  deviceVariant: DeviceVariant;
  pollMode: PollMode;
  liveFps: number | null;
  liveWaveformStatus: LiveWaveformStatus | null;
  hasLivePreview: boolean;
  dmmViewOpen: boolean;
  dmmStreaming: boolean;
  shortcutsConfig: KeyboardShortcutsConfig;
  onLiveWaveformModeChange: (mode: LiveWaveformMode) => void;
  onCycleTheme: () => void;
  onConnect: () => void;
  onReconnect: () => void;
  onDisconnect: () => void;
  onOpenConnectionSettings: () => void;
  onCaptureLcd: () => void;
  onCaptureFpga: () => void;
  onTogglePoll: (mode: "lcd" | "fpga") => void;
  onFreezeLive: () => void;
  onToggleMiniDmm: () => void;
  onToggleRemoteControl: () => void;
  onToggleDmm: () => void;
  onOpenTools: (tab: "arb" | "gallery" | "flash" | "firmware" | "demos") => void;
  onStartTour: () => void;
  hasNewFeatures: boolean;
  onOpenWhatsNew: () => void;
  onOpenShortcuts: () => void;
}

function fmtBaud(baud: number): string {
  return baud >= 1_000_000 ? `${baud / 1_000_000}M` : `${baud}`;
}

export function ConnectionBar(props: ConnectionBarProps) {
  const {
    deviceFamily,
    transportMode,
    transportRemembered,
    webUsbAvailable,
    webSerialAvailable,
    connected,
    busy,
    deviceLabel,
    currentBaud,
    targetBaud,
    autoBaudOnConnect,
    ackWindow,
    deviceVariant,
    pollMode,
    liveActiveSubmode,
    liveFps,
    liveWaveformStatus,
    hasLivePreview,
    dmmViewOpen,
    dmmStreaming,
    supportsEnvelope,
    supportsDmm,
    supportsControl,
    liveWaveformMode,
    miniDmmVisible,
    miniDmmEnabledOnScope,
    remoteControlVisible,
  } = props;

  const isWebSerial = transportMode === "webserial";
  const transportAvailable = isWebSerial ? webSerialAvailable : webUsbAvailable;
  const anyTransportAvailable = webUsbAvailable || webSerialAvailable;
  const transportName = isWebSerial ? "Web Serial" : "WebUSB";
  const familyLabel = DEVICE_FAMILY_LABELS[deviceFamily];
  const canCmd = connected && !busy && pollMode === null && !dmmStreaming;
  const openOsc = props.openOscCapabilities;
  const linkSummaryTitle = openOsc || deviceFamily === "openosc"
    ? "USB & Link Setup (OpenOSC CDC · Experimental)"
    : `USB & Link Setup (${familyLabel}, ${transportName}, Target ${fmtBaud(targetBaud)}, ${autoBaudOnConnect ? "Auto-baud" : "115200 passive"}, Win ${ackWindow}, ${DEVICE_VARIANT_LABELS[deviceVariant]})`;
  const withShortcut = (title: string, actionId: ShortcutActionId): string => {
    if (!props.shortcutsConfig.enabled) return title;
    const binding = getEffectiveBinding(props.shortcutsConfig, actionId);
    return binding ? `${title} (${binding})` : title;
  };
  const liveLabel =
    liveActiveSubmode === "envelope"
      ? "ENV"
      : liveActiveSubmode === "fpga"
        ? "FPGA 60k"
        : pollMode
          ? pollMode.toUpperCase()
          : "";
  const displayedLiveFps = liveWaveformStatus ? liveWaveformStatus.fps : liveFps;
  const waveformPollRate = liveWaveformStatus?.pollsPerSecond;
  const acquisition = liveWaveformStatus?.acquisition;

  return (
    <header className="top-bar">
      <div className="top-row" data-tour="usb-bar">
        <div className="brand-group">
          <span className="brand">
            zee<span>bench</span>
          </span>
          <span className={`badge ${transportAvailable ? "ok" : "err"}`}>
            {transportName}: {transportAvailable ? "Ready" : "Unavailable"}
          </span>
          <span className={`badge ${connected ? "ok" : ""}`}>
            {connected ? `Connected · ${deviceLabel}` : "Disconnected"}
          </span>
          {connected && !openOsc && (
            <span className={`badge ${currentBaud >= 1_000_000 ? "ok" : "warn"}`}>
              Active: {fmtBaud(currentBaud)}
            </span>
          )}
          {pollMode && (
            <span
              className="badge live"
              data-acquisition={acquisition}
              title={liveWaveformStatus
                ? `FPS counts accepted waveforms. Poll rate includes BUSY replies. ${liveWaveformStatus.busyCount} BUSY replies this run.`
                : undefined}
            >
              <span>
                LIVE {liveLabel}
                {acquisition && <> · <span role="status"><strong>{acquisitionLabels[acquisition]}</strong></span></>}
                {displayedLiveFps !== null ? ` · ${displayedLiveFps.toFixed(1)} FPS` : ""}
                {waveformPollRate != null ? ` · ${waveformPollRate.toFixed(1)} polls/s` : ""}
              </span>
            </span>
          )}
          {dmmStreaming && !pollMode && (
            <span className="badge live">LIVE DMM · 2400</span>
          )}
          {!dmmStreaming && connected && supportsDmm && miniDmmEnabledOnScope && (
            <span className="badge live" title="Mini-DMM active on scope (polled via framed 0x13)">
              MINI-DMM · 0x13
            </span>
          )}
        </div>

        <div className="ctrl-group">
          {!connected ? (
            <>
              <button
                className="primary"
                disabled={(!transportRemembered ? !anyTransportAvailable : !transportAvailable) || busy}
                onClick={props.onConnect}
                title={
                  transportRemembered
                    ? `Connect ${familyLabel} via ${transportName}`
                    : "Choose device family and connection method and connect"
                }
              >
                {transportRemembered ? "Connect" : "Connect…"}
              </button>
              <button
                disabled={!transportAvailable || busy}
                onClick={props.onReconnect}
                title={
                  isWebSerial
                    ? `Reconnect to previously authorized ${familyLabel} serial port without picker`
                    : `Reconnect to previously authorized ${familyLabel} CH340 USB device without picker`
                }
              >
                Reconnect
              </button>
            </>
          ) : (
            <button
              className="danger"
              disabled={!openOsc && busy && pollMode === null}
              onClick={props.onDisconnect}
            >
              Disconnect
            </button>
          )}

          <button onClick={props.onOpenConnectionSettings} title={linkSummaryTitle}>
            Link Setup
          </button>

          <div className="sep" />

          <button
            className="ghost"
            onClick={props.onStartTour}
            title="Interactive walkthrough of the main zeebench UI elements"
          >
            ? UI Tour
          </button>

          <button
            type="button"
            className="ghost whats-new-button"
            aria-haspopup="dialog"
            aria-label={props.hasNewFeatures ? "What's New, unread updates" : "What's New"}
            onClick={props.onOpenWhatsNew}
          >
            What's New
            {props.hasNewFeatures && <span className="whats-new-dot" aria-hidden="true" />}
          </button>

          <button
            className="ghost"
            onClick={props.onOpenShortcuts}
            title={withShortcut("Configure keyboard shortcuts", "openShortcuts")}
          >
            Keys
          </button>

          <a
            className="repo-link"
            href="/dso3d12-help.html"
            target="_blank"
            rel="noopener noreferrer"
            title="Interactive DSO3D12 front-panel button guide"
          >
            ? DSO3D12 Keys
          </a>

          <button
            className="ghost theme-btn"
            onClick={props.onCycleTheme}
            title={withShortcut(
              `Theme: ${props.themeMode} (click to switch Dark / Light / Auto)`,
              "cycleTheme",
            )}
            aria-label={`Theme: ${props.themeMode}`}
          >
            {props.themeMode === "dark" && (
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M6 .278a.77.77 0 0 1 .08.858 7.2 7.2 0 0 0-.878 3.46c0 4.021 3.278 7.277 7.318 7.277q.792-.001 1.533-.16a.79.79 0 0 1 .81.316.73.73 0 0 1-.031.893A8.35 8.35 0 0 1 8.344 16C3.734 16 0 12.286 0 7.71 0 4.266 2.114 1.312 5.124.06A.75.75 0 0 1 6 .278Z" />
              </svg>
            )}
            {props.themeMode === "light" && (
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M8 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6m0 1a4 4 0 1 0 0-8 4 4 0 0 0 0 8M8 0a.5.5 0 0 1 .5.5v2a.5.5 0 0 1-1 0v-2A.5.5 0 0 1 8 0m0 13a.5.5 0 0 1 .5.5v2a.5.5 0 0 1-1 0v-2A.5.5 0 0 1 8 13m8-5a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1 0-1h2a.5.5 0 0 1 .5.5M3 8a.5.5 0 0 1-.5.5h-2a.5.5 0 0 1 0-1h2A.5.5 0 0 1 3 8m10.657-5.657a.5.5 0 0 1 0 .707l-1.414 1.415a.5.5 0 1 1-.707-.708l1.414-1.414a.5.5 0 0 1 .707 0m-9.193 9.193a.5.5 0 0 1 0 .707L3.05 13.657a.5.5 0 0 1-.707-.707l1.414-1.414a.5.5 0 0 1 .707 0m9.193 2.121a.5.5 0 0 1-.707 0l-1.414-1.414a.5.5 0 0 1 .707-.707l1.414 1.414a.5.5 0 0 1 0 .707M4.464 4.465a.5.5 0 0 1-.707 0L2.343 3.05a.5.5 0 1 1 .707-.707l1.414 1.414a.5.5 0 0 1 0 .708" />
              </svg>
            )}
            {props.themeMode === "auto" && (
              <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M8 15A7 7 0 1 0 8 1zm0 1A8 8 0 1 1 8 0a8 8 0 0 1 0 16" />
              </svg>
            )}
            <span>
              {props.themeMode === "dark" ? "Dark" : props.themeMode === "light" ? "Light" : "Auto"}
            </span>
          </button>

          {import.meta.env.PROD && <InstallAppButton />}
          <a
            className="repo-link"
            href="https://github.com/arturek/zeebench"
            target="_blank"
            rel="noopener noreferrer"
            title="View zeebench on GitHub"
            aria-label="zeebench GitHub repository"
          >
            <svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
            <span>GitHub</span>
          </a>
        </div>
      </div>

      <div className="top-row">
        <div className="ctrl-group">
          <div className="ctrl-group" data-tour="capture-controls">
            {!openOsc && <button
              disabled={!canCmd}
              onClick={props.onCaptureLcd}
              title={withShortcut("Capture 320×240 LCD screenshot", "captureLcd")}
            >
              LCD Screenshot
            </button>}
            <button
              disabled={openOsc ? !openOsc.waveform || busy : !canCmd}
              onClick={props.onCaptureFpga}
              title={withShortcut(openOsc ? "Read a calibrated waveform" : "Capture 60k FPGA waveform", "captureOrFreeze")}
            >
              {openOsc ? "Capture Waveform" : "FPGA Capture"}
            </button>
            <div className="sep" />
            {!openOsc && <button
              className={pollMode === "lcd" ? "active" : ""}
              disabled={!connected || (busy && pollMode !== "lcd") || pollMode === "fpga"}
              onClick={() => props.onTogglePoll("lcd")}
              title={withShortcut("Toggle continuous Live LCD streaming", "toggleLiveLcd")}
            >
              {pollMode === "lcd" ? "Stop Live LCD" : "Live LCD"}
            </button>}
            {(!openOsc || openOsc.preview) && <button
              className={pollMode === "fpga" ? "active" : ""}
              disabled={!connected || (busy && pollMode !== "fpga") || pollMode === "lcd"}
              onClick={() => props.onTogglePoll("fpga")}
              title={withShortcut(
                openOsc ? "Stream calibrated min/max previews" : supportsEnvelope && liveWaveformMode === "fast"
                  ? "Stream 300-column envelopes (0x12); waveform rate depends on acquisition and link speed. Automatically fetches a full 60k FPGA capture on Stop/Freeze."
                  : "Stream full 60k FPGA waveform captures (0x11)",
                "toggleLiveWaveform",
              )}
            >
              {pollMode === "fpga" ? "Stop Live Waveform" : "Live Waveform"}
            </button>}
            {connected && supportsEnvelope && (
              <select
                aria-label="Live waveform transfer mode"
                value={liveWaveformMode}
                disabled={pollMode === "lcd" || dmmStreaming}
                title="Fast (0x12) requests 300-column envelopes and fetches full depth on Stop. 60k (0x11) requests full FPGA depth for each waveform."
                onChange={(e) => props.onLiveWaveformModeChange(e.target.value as LiveWaveformMode)}
              >
                <option value="fast">Live: Fast (0x12)</option>
                <option value="full">Live: 60k (0x11)</option>
              </select>
            )}
            {hasLivePreview && !dmmViewOpen && (
              <button
                className="primary"
                onClick={props.onFreezeLive}
                title={withShortcut("Freeze live preview to Gallery", "captureOrFreeze")}
              >
                Freeze to Gallery
              </button>
            )}
            <div className="sep" />
            {connected && supportsControl && !dmmViewOpen && (
              <button
                className={remoteControlVisible ? "active" : ""}
                disabled={dmmStreaming}
                onClick={props.onToggleRemoteControl}
                title={withShortcut(
                  "Show/hide Remote Oscilloscope & Signal Generator Control bar (0x15 / 0x95)",
                  "toggleRemoteBar",
                )}
              >
                Remote
              </button>
            )}
            {connected && supportsDmm && !dmmViewOpen && (
              <button
                className={miniDmmVisible ? "active" : ""}
                disabled={dmmStreaming}
                onClick={props.onToggleMiniDmm}
                title={withShortcut(
                  miniDmmEnabledOnScope
                    ? "Toggle live Mini-DMM overlay strip (Mini-DMM active on scope)"
                    : "Show/hide live Mini-DMM overlay strip (polled via 0x13 without leaving scope mode)",
                  "toggleMiniDmm",
                )}
              >
                {miniDmmEnabledOnScope ? "Mini-DMM ●" : "Mini-DMM"}
              </button>
            )}
            {!openOsc && <button
              className={dmmViewOpen ? "active" : ""}
              disabled={busy && !dmmViewOpen}
              onClick={props.onToggleDmm}
              title={withShortcut(
                "Switch to Digital Multimeter view (FS9922 @ 2400 baud or framed 0x13)",
                "toggleDmm",
              )}
            >
              {dmmViewOpen ? "Scope View" : "Multimeter (DMM)"}
            </button>}
          </div>
          <div className="sep" />
          <div className="ctrl-group" data-tour="tools-controls">
            {!openOsc && <button
              onClick={() => props.onOpenTools("arb")}
              title="Draw, synthesize by math formula, or replay a captured trace into the signal generator (0x14 SET_GEN_WAVE)"
            >
              Arb Wave
            </button>}
            <button
              onClick={() => props.onOpenTools("gallery")}
              title="Read all saved Gallery waveforms from scope flash (0x17) or offline .zwflsh/.bin backups to preview and save images"
            >
              Scope Gallery
            </button>
            <button onClick={() => props.onOpenTools("flash")}>Flash Backup</button>
            <button onClick={() => props.onOpenTools("firmware")}>Firmware (.fls)</button>
            <button onClick={() => props.onOpenTools("demos")}>Demo Traces</button>
          </div>
        </div>
        <span className="status-mono">
          {connected
            ? openOsc ? "OpenOSC · USB CDC (Experimental)" : "Passive push active (Gallery 2048 B & Stock ASCII auto-detected)"
            : `Offline mode · Drop .zwcap / .bin / .txt files or connect via ${transportName}`}
        </span>
      </div>
    </header>
  );
}
