import {
  getEffectiveBinding,
  type KeyboardShortcutsConfig,
  type ShortcutActionId,
} from "../model/shortcuts.ts";
import {
  DEVICE_VARIANT_LABELS,
  type DeviceVariant,
} from "../parsers/screenshot.ts";
import { SUPPORTED_BAUD_RATES } from "../protocol/frame.ts";
import type { LiveWaveformMode, ThemeMode } from "../storage/db.ts";
import type { HostPlatform, TransportMode } from "../transport/platform.ts";

export type PollMode = "lcd" | "fpga" | null;
export type LiveActiveSubmode = "lcd" | "envelope" | "fpga" | null;

export interface ConnectionBarProps {
  hostPlatform: HostPlatform;
  transportMode: TransportMode;
  defaultTransportMode: TransportMode;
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
  hasLivePreview: boolean;
  dmmViewOpen: boolean;
  dmmStreaming: boolean;
  showWinUsbHelp: boolean;
  showWindowsMhsNotice: boolean;
  shortcutsConfig: KeyboardShortcutsConfig;
  onTransportModeChange: (mode: TransportMode) => void;
  onDismissWindowsMhsNotice: () => void;
  onTargetBaudChange: (baud: number) => void;
  onToggleAutoBaud: (enabled: boolean) => void;
  onAckWindowChange: (window: number) => void;
  onLiveWaveformModeChange: (mode: LiveWaveformMode) => void;
  onCycleTheme: () => void;
  onVariantChange: (variant: DeviceVariant) => void;
  onConnect: () => void;
  onReconnect: () => void;
  onDisconnect: () => void;
  onHello: () => void;
  onSwitchBaud: () => void;
  onAutoBaud: () => void;
  onCaptureLcd: () => void;
  onCaptureFpga: () => void;
  onTogglePoll: (mode: "lcd" | "fpga") => void;
  onFreezeLive: () => void;
  onToggleMiniDmm: () => void;
  onToggleRemoteControl: () => void;
  onToggleDmm: () => void;
  onOpenTools: (tab: "arb" | "gallery" | "flash" | "firmware" | "demos") => void;
  onStartTour: () => void;
  onOpenShortcuts: () => void;
  onToggleWinUsbHelp: () => void;
}

function fmtBaud(baud: number): string {
  return baud >= 1_000_000 ? `${baud / 1_000_000}M` : `${baud}`;
}

export function ConnectionBar(props: ConnectionBarProps) {
  const {
    hostPlatform,
    transportMode,
    defaultTransportMode,
    webUsbAvailable,
    webSerialAvailable,
    connected,
    busy,
    deviceLabel,
    currentBaud,
    targetBaud,
    deviceVariant,
    pollMode,
    liveActiveSubmode,
    liveFps,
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
    showWinUsbHelp,
    showWindowsMhsNotice,
  } = props;

  const isWebSerial = transportMode === "webserial";
  const transportAvailable = isWebSerial ? webSerialAvailable : webUsbAvailable;
  const transportName = isWebSerial ? "Web Serial" : "WebUSB";
  const canCmd = connected && !busy && pollMode === null && !dmmStreaming;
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
          <span className={`badge ${connected ? (currentBaud >= 1_000_000 ? "ok" : "warn") : ""}`}>
            Active: {connected ? fmtBaud(currentBaud) : "—"}
          </span>
          {pollMode && (
            <span className="badge live">
              LIVE {liveLabel}
              {liveFps !== null ? ` · ${liveFps.toFixed(1)} FPS` : ""}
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
          <select
            aria-label="USB transport mode"
            title="Choose browser transport: Web Serial (standard CH340 COM/tty driver) or WebUSB (direct WinUSB / Android USB-OTG)"
            value={transportMode}
            disabled={connected || busy || (!webUsbAvailable && !webSerialAvailable)}
            onChange={(e) => props.onTransportModeChange(e.target.value as TransportMode)}
          >
            <option value="webserial" disabled={!webSerialAvailable}>
              Web Serial{defaultTransportMode === "webserial" ? " (Default)" : ""}
              {!webSerialAvailable ? " — N/A" : ""}
            </option>
            <option value="webusb" disabled={!webUsbAvailable}>
              WebUSB{defaultTransportMode === "webusb" ? " (Default)" : ""}
              {!webUsbAvailable ? " — N/A" : ""}
            </option>
          </select>
          <button
            className="primary"
            disabled={!transportAvailable || connected || busy}
            onClick={props.onConnect}
          >
            {isWebSerial ? "Select & Connect Serial" : "Select & Connect USB"}
          </button>
          <button
            disabled={!transportAvailable || connected || busy}
            onClick={props.onReconnect}
            title={
              isWebSerial
                ? "Reconnect to previously authorized serial port without picker"
                : "Reconnect to previously authorized CH340 USB device without picker"
            }
          >
            Reconnect
          </button>
          <button
            className="danger"
            disabled={!connected || (busy && pollMode === null)}
            onClick={props.onDisconnect}
          >
            Disconnect
          </button>

          <div className="sep" />

          <select
            aria-label="Preferred baud rate"
            title="Preferred baud rate (auto-negotiated on connect for ZeeTweak 5.x)"
            value={targetBaud}
            onChange={(e) => props.onTargetBaudChange(Number(e.target.value))}
          >
            {SUPPORTED_BAUD_RATES.map((rate) => (
              <option key={rate} value={rate}>
                Target: {fmtBaud(rate)}
              </option>
            ))}
          </select>
          <label
            className="check-label"
            title="Automatically detect scope baud and upgrade to Target baud on connect (disable for silent 115200 stock/passive mode)"
          >
            <input
              type="checkbox"
              checked={props.autoBaudOnConnect}
              onChange={(e) => props.onToggleAutoBaud(e.target.checked)}
            />
            Auto-baud
          </label>
          <button disabled={!canCmd} onClick={props.onSwitchBaud}>
            Switch Baud
          </button>
          <button disabled={!canCmd} onClick={props.onAutoBaud}>
            Auto-Baud
          </button>
          <button disabled={!canCmd} onClick={props.onHello}>
            HELLO
          </button>
          <select
            aria-label="Sliding-window DATA_ACK size"
            title="Sliding-window DATA_ACK size for ZeeTweak CAP_WINDOW firmware (1 disables pipelining and uses legacy stop-and-wait)"
            value={props.ackWindow}
            onChange={(e) => props.onAckWindowChange(Number(e.target.value))}
          >
            <option value={4}>Win: 4 (Fast)</option>
            <option value={3}>Win: 3</option>
            <option value={2}>Win: 2</option>
            <option value={1}>Win: 1 (Off)</option>
          </select>

          <div className="sep" />

          <select
            aria-label="Device variant for legacy 2048B Gallery screenshots"
            value={deviceVariant}
            onChange={(e) => props.onVariantChange(e.target.value as DeviceVariant)}
            title="Offset map for legacy 2048-byte Gallery screenshots"
          >
            {(Object.keys(DEVICE_VARIANT_LABELS) as DeviceVariant[]).map((key) => (
              <option key={key} value={key}>
                {DEVICE_VARIANT_LABELS[key]}
              </option>
            ))}
          </select>

          <button
            className="ghost"
            onClick={props.onStartTour}
            title="Interactive walkthrough of the main zeebench UI elements"
          >
            ? UI Tour
          </button>

          <button
            className="ghost"
            onClick={props.onOpenShortcuts}
            title={withShortcut("Configure keyboard shortcuts", "openShortcuts")}
          >
            Keys
          </button>

          <button className="ghost" onClick={props.onToggleWinUsbHelp}>
            ? USB Setup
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
            <button
              disabled={!canCmd}
              onClick={props.onCaptureLcd}
              title={withShortcut("Capture 320×240 LCD screenshot", "captureLcd")}
            >
              LCD Screenshot
            </button>
            <button
              disabled={!canCmd}
              onClick={props.onCaptureFpga}
              title={withShortcut("Capture 60k FPGA waveform", "captureOrFreeze")}
            >
              FPGA Capture
            </button>
            <div className="sep" />
            <button
              className={pollMode === "lcd" ? "active" : ""}
              disabled={!connected || (busy && pollMode !== "lcd") || pollMode === "fpga"}
              onClick={() => props.onTogglePoll("lcd")}
              title={withShortcut("Toggle continuous Live LCD streaming", "toggleLiveLcd")}
            >
              {pollMode === "lcd" ? "Stop Live LCD" : "Live LCD"}
            </button>
            <button
              className={pollMode === "fpga" ? "active" : ""}
              disabled={!connected || (busy && pollMode !== "fpga") || pollMode === "lcd"}
              onClick={() => props.onTogglePoll("fpga")}
              title={withShortcut(
                supportsEnvelope && liveWaveformMode === "fast"
                  ? "Stream fast 300-column envelopes (0x12, ~20–25+ FPS); automatically fetches a full 60k FPGA capture on Stop/Freeze"
                  : "Stream full 60k FPGA waveform captures (0x11)",
                "toggleLiveWaveform",
              )}
            >
              {pollMode === "fpga" ? "Stop Live Waveform" : "Live Waveform"}
            </button>
            {connected && supportsEnvelope && (
              <select
                aria-label="Live waveform transfer mode"
                value={liveWaveformMode}
                disabled={pollMode === "lcd" || dmmStreaming}
                title="Fast (0x12): ~20–25+ FPS 300-col live envelope + auto 60k fetch on Stop. 60k (0x11): full FPGA depth every frame."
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
            <button
              className={dmmViewOpen ? "active" : ""}
              disabled={busy && !dmmViewOpen}
              onClick={props.onToggleDmm}
              title={withShortcut(
                "Switch to Digital Multimeter view (FS9922 @ 2400 baud or framed 0x13)",
                "toggleDmm",
              )}
            >
              {dmmViewOpen ? "Scope View" : "Multimeter (DMM)"}
            </button>
          </div>
          <div className="sep" />
          <div className="ctrl-group" data-tour="tools-controls">
            <button
              onClick={() => props.onOpenTools("arb")}
              title="Draw, synthesize by math formula, or replay a captured trace into the signal generator (0x14 SET_GEN_WAVE)"
            >
              Arb Wave
            </button>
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
            ? "Passive push active (Gallery 2048 B & Stock ASCII auto-detected)"
            : `Offline mode · Drop .zwcap / .bin / .txt files or connect via ${transportName}`}
        </span>
      </div>

      {showWindowsMhsNotice && (
        <div className="notice-banner" role="status">
          <span>
            <strong>Windows Web Serial (CH340) notice:</strong> Opening a COM port can pulse
            DTR/RTS and power off the DSO3D12 unless <strong>Disable ModemHandShake</strong> is
            enabled in the{" "}
            <a
              href="https://www.wch-ic.com/downloads/CH341SER_ZIP.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              WCH CH340 driver
            </a>
            : <em>Device Manager → Ports (COM &amp; LPT) → CH340 → Properties → Port Settings →
            Advanced →</em> <strong>Disable ModemHandShake</strong>.
          </span>
          <div className="notice-actions">
            {webUsbAvailable && (
              <button onClick={() => props.onTransportModeChange("webusb")}>
                Switch to WebUSB
              </button>
            )}
            <button onClick={props.onDismissWindowsMhsNotice}>Got it</button>
          </div>
        </div>
      )}

      {showWinUsbHelp && (
        <div className="notice-banner">
          {isWebSerial ? (
            hostPlatform === "windows" ? (
              <span>
                <strong>Windows Web Serial setup (CH340):</strong> Install the latest{" "}
                <a
                  href="https://www.wch-ic.com/downloads/CH341SER_ZIP.html"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  WCH CH341SER driver
                </a>
                , then open <em>Device Manager → Ports (COM &amp; LPT) → USB-SERIAL CH340 →
                Properties → Port Settings → Advanced</em> and enable{" "}
                <strong>Disable ModemHandShake</strong> (prevents DTR/RTS from powering off the
                DSO3D12 while keeping the COM port usable with other tools). Prefer Zadig/WinUSB
                instead? Switch transport to <strong>WebUSB</strong>.
              </span>
            ) : hostPlatform === "macos" ? (
              <span>
                <strong>macOS Web Serial setup:</strong> Works directly with the built-in CH340
                driver (<code>cu.usbserial*</code>). (macOS&apos;s built-in{" "}
                <code>AppleUSBCHCOM</code> driver locks the USB interface, so Web Serial is
                recommended over WebUSB on macOS.)
              </span>
            ) : (
              <span>
                <strong>Linux Web Serial setup:</strong> Works with the standard kernel{" "}
                <code>ch341</code> serial driver (<code>/dev/ttyUSB*</code>); ensure your user is in
                the <code>dialout</code> (or <code>uucp</code>) group. If opening/switching baud
                still powers off the DSO3D12, you can optionally switch to <strong>WebUSB</strong>{" "}
                after unbinding <code>ch341</code> (see{" "}
                <a
                  href="https://github.com/arturek/zeebench#platform-setup"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  README Platform Setup
                </a>
                ).
              </span>
            )
          ) : (
            <span>
              <strong>
                WebUSB setup
                {hostPlatform === "windows"
                  ? " (Windows)"
                  : hostPlatform === "linux"
                    ? " (Linux — optional)"
                    : hostPlatform === "macos"
                      ? " (macOS)"
                      : ""}
                :
              </strong>{" "}
              {hostPlatform === "android" ? (
                <>
                  Connect your CH340 scope via USB-OTG in Chrome for Android — no driver install
                  required.
                </>
              ) : hostPlatform === "linux" ? (
                <>
                  The Linux kernel <code>ch341</code> driver locks the CH340 interface by default.
                  To use direct WebUSB (avoids DTR/RTS power-off and switches baud in-place), unload
                  it temporarily with <code>sudo rmmod ch341</code> (with USB device access via udev{" "}
                  <code>TAG+=&quot;uaccess&quot;</code>) or add the optional udev unbind rule in{" "}
                  <a
                    href="https://github.com/arturek/zeebench#linux"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    README → Linux
                  </a>
                  . Otherwise switch back to <strong>Web Serial</strong>.
                </>
              ) : hostPlatform === "macos" ? (
                <>
                  macOS&apos;s built-in <code>AppleUSBCHCOM</code> driver claims CH340 devices and
                  blocks WebUSB <code>claimInterface()</code>. Switch to <strong>Web Serial</strong>{" "}
                  for macOS.
                </>
              ) : (
                <>
                  On Windows, use{" "}
                  <a
                    href="https://zadig.akeo.ie/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Zadig
                  </a>{" "}
                  (<em>Options → List All Devices</em> → <code>USB Serial (1A86:7523)</code> →{" "}
                  <strong>WinUSB</strong> → <em>Replace Driver</em>). Direct WebUSB avoids COM-port
                  DTR/RTS shutdown pulses and supports in-place switching up to 2 Mbps.
                  {webSerialAvailable && (
                    <>
                      {" "}
                      To keep using the standard WCH COM driver instead, switch transport to{" "}
                      <strong>Web Serial</strong> and enable <strong>Disable ModemHandShake</strong>.
                    </>
                  )}
                </>
              )}
            </span>
          )}
          <div className="notice-actions">
            {!connected && isWebSerial && webUsbAvailable && (
              <button onClick={() => props.onTransportModeChange("webusb")}>
                Switch to WebUSB
              </button>
            )}
            {!connected && !isWebSerial && webSerialAvailable && (
              <button onClick={() => props.onTransportModeChange("webserial")}>
                Switch to Web Serial
              </button>
            )}
            <button onClick={props.onToggleWinUsbHelp}>Dismiss</button>
          </div>
        </div>
      )}
    </header>
  );
}
