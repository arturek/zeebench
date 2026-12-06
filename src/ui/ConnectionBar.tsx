import {
  DEVICE_VARIANT_LABELS,
  type DeviceVariant,
} from "../parsers/screenshot.ts";
import { SUPPORTED_BAUD_RATES } from "../protocol/frame.ts";

export type PollMode = "lcd" | "fpga" | null;

export interface ConnectionBarProps {
  webUsbAvailable: boolean;
  connected: boolean;
  busy: boolean;
  deviceLabel: string;
  currentBaud: number;
  targetBaud: number;
  autoBaudOnConnect: boolean;
  deviceVariant: DeviceVariant;
  pollMode: PollMode;
  liveFps: number | null;
  hasLivePreview: boolean;
  showWinUsbHelp: boolean;
  onTargetBaudChange: (baud: number) => void;
  onToggleAutoBaud: (enabled: boolean) => void;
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
  onOpenTools: (tab: "flash" | "firmware" | "demos") => void;
  onToggleWinUsbHelp: () => void;
}

function fmtBaud(baud: number): string {
  return baud >= 1_000_000 ? `${baud / 1_000_000}M` : `${baud}`;
}

export function ConnectionBar(props: ConnectionBarProps) {
  const {
    webUsbAvailable,
    connected,
    busy,
    deviceLabel,
    currentBaud,
    targetBaud,
    deviceVariant,
    pollMode,
    liveFps,
    hasLivePreview,
    showWinUsbHelp,
  } = props;

  const canCmd = connected && !busy && pollMode === null;

  return (
    <header className="top-bar">
      <div className="top-row">
        <div className="brand-group">
          <span className="brand">
            zee<span>bench</span>
          </span>
          <span className={`badge ${webUsbAvailable ? "ok" : "err"}`}>
            WebUSB: {webUsbAvailable ? "Ready" : "Unavailable"}
          </span>
          <span className={`badge ${connected ? "ok" : ""}`}>
            {connected ? `Connected · ${deviceLabel}` : "Disconnected"}
          </span>
          <span className={`badge ${connected ? (currentBaud >= 1_000_000 ? "ok" : "warn") : ""}`}>
            Active: {connected ? fmtBaud(currentBaud) : "—"}
          </span>
          {pollMode && (
            <span className="badge live">
              LIVE {pollMode.toUpperCase()}
              {liveFps !== null ? ` · ${liveFps.toFixed(1)} FPS` : ""}
            </span>
          )}
        </div>

        <div className="ctrl-group">
          <button
            className="primary"
            disabled={!webUsbAvailable || connected || busy}
            onClick={props.onConnect}
          >
            Select &amp; Connect USB
          </button>
          <button
            disabled={!webUsbAvailable || connected || busy}
            onClick={props.onReconnect}
            title="Reconnect to previously authorized CH340 device without picker"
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

          <button className="ghost" onClick={props.onToggleWinUsbHelp}>
            ? USB Setup
          </button>
        </div>
      </div>

      <div className="top-row">
        <div className="ctrl-group">
          <button disabled={!canCmd} onClick={props.onCaptureLcd}>
            LCD Screenshot
          </button>
          <button disabled={!canCmd} onClick={props.onCaptureFpga}>
            FPGA Capture
          </button>
          <div className="sep" />
          <button
            className={pollMode === "lcd" ? "active" : ""}
            disabled={!connected || (busy && pollMode !== "lcd") || pollMode === "fpga"}
            onClick={() => props.onTogglePoll("lcd")}
          >
            {pollMode === "lcd" ? "Stop Live LCD" : "Live LCD"}
          </button>
          <button
            className={pollMode === "fpga" ? "active" : ""}
            disabled={!connected || (busy && pollMode !== "fpga") || pollMode === "lcd"}
            onClick={() => props.onTogglePoll("fpga")}
          >
            {pollMode === "fpga" ? "Stop Live Waveform" : "Live Waveform"}
          </button>
          {hasLivePreview && (
            <button className="primary" onClick={props.onFreezeLive}>
              Freeze to Gallery
            </button>
          )}
          <div className="sep" />
          <button onClick={() => props.onOpenTools("flash")}>Flash Backup</button>
          <button onClick={() => props.onOpenTools("firmware")}>Firmware (.fls)</button>
          <button onClick={() => props.onOpenTools("demos")}>Demo Traces</button>
        </div>
        <span className="status-mono">
          {connected
            ? "Passive push active (Gallery 2048 B & Stock ASCII auto-detected)"
            : "Offline mode · Drop .zwcap / .bin / .txt files or connect via WebUSB"}
        </span>
      </div>

      {showWinUsbHelp && (
        <div className="notice-banner">
          <span>
            <strong>Windows WebUSB prerequisite:</strong> Use{" "}
            <strong>Zadig</strong> (<em>Options → List All Devices</em> →{" "}
            <code>USB Serial (1A86:7523)</code> → <strong>WinUSB</strong> →{" "}
            <em>Replace Driver</em>). Direct WebUSB avoids Windows COM-port DTR/RTS
            shutdown pulses and supports in-place switching up to 2 Mbps.
          </span>
          <button onClick={props.onToggleWinUsbHelp}>Dismiss</button>
        </div>
      )}
    </header>
  );
}
