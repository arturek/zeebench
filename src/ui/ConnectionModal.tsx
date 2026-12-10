import { useEffect, useState } from "react";
import {
  DEVICE_VARIANT_LABELS,
  type DeviceVariant,
} from "../parsers/screenshot.ts";
import { SUPPORTED_BAUD_RATES } from "../protocol/frame.ts";
import type { HostPlatform, TransportMode } from "../transport/platform.ts";

export interface ConnectionModalProps {
  mode: "initial-connect" | "settings";
  hostPlatform: HostPlatform;
  transportMode: TransportMode;
  defaultTransportMode: TransportMode;
  webUsbAvailable: boolean;
  webSerialAvailable: boolean;
  connected: boolean;
  busy: boolean;
  canCmd: boolean;
  deviceLabel: string;
  currentBaud: number;
  targetBaud: number;
  autoBaudOnConnect: boolean;
  ackWindow: number;
  deviceVariant: DeviceVariant;
  hintMessage?: string | null;
  onTransportModeChange: (mode: TransportMode) => void;
  onTargetBaudChange: (baud: number) => void;
  onToggleAutoBaud: (enabled: boolean) => void;
  onAckWindowChange: (window: number) => void;
  onVariantChange: (variant: DeviceVariant) => void;
  onConnectWithMode: (mode: TransportMode) => void;
  onReconnectWithMode: (mode: TransportMode) => void;
  onDisconnect: () => void;
  onHello: () => void;
  onSwitchBaud: () => void;
  onAutoBaud: () => void;
  onClose: () => void;
}

function fmtBaud(baud: number): string {
  return baud >= 1_000_000 ? `${baud / 1_000_000}M` : `${baud}`;
}

export function ConnectionModal(props: ConnectionModalProps) {
  const {
    mode,
    hostPlatform,
    transportMode,
    defaultTransportMode,
    webUsbAvailable,
    webSerialAvailable,
    connected,
    busy,
    canCmd,
    deviceLabel,
    currentBaud,
    targetBaud,
    autoBaudOnConnect,
    ackWindow,
    deviceVariant,
    hintMessage,
  } = props;

  const [selectedMode, setSelectedMode] = useState<TransportMode>(transportMode);

  useEffect(() => {
    setSelectedMode(transportMode);
  }, [transportMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !busy) props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, props]);

  const handleSelectMethod = (nextMode: TransportMode): void => {
    if (connected || busy) return;
    setSelectedMode(nextMode);
    if (mode === "settings") {
      props.onTransportModeChange(nextMode);
    }
  };

  const selectedAvailable =
    selectedMode === "webserial" ? webSerialAvailable : webUsbAvailable;
  const selectedLabel = selectedMode === "webserial" ? "Web Serial" : "WebUSB";

  const renderSettingsFields = () => (
    <div className="conn-settings-block">
      <div className="conn-settings-grid">
        <label className="conn-field">
          <span className="conn-field-label">Preferred Target Baud</span>
          <select
            aria-label="Preferred baud rate"
            value={targetBaud}
            onChange={(e) => props.onTargetBaudChange(Number(e.target.value))}
          >
            {SUPPORTED_BAUD_RATES.map((rate) => (
              <option key={rate} value={rate}>
                {fmtBaud(rate)} baud
              </option>
            ))}
          </select>
        </label>

        <label className="conn-field">
          <span className="conn-field-label">Sliding-Window DATA_ACK</span>
          <select
            aria-label="Sliding-window DATA_ACK size"
            value={ackWindow}
            onChange={(e) => props.onAckWindowChange(Number(e.target.value))}
            title="Sliding-window DATA_ACK size for ZeeTweak CAP_WINDOW firmware (1 disables pipelining and uses legacy stop-and-wait)"
          >
            <option value={4}>Win: 4 (Fast)</option>
            <option value={3}>Win: 3</option>
            <option value={2}>Win: 2</option>
            <option value={1}>Win: 1 (Off)</option>
          </select>
        </label>

        <label className="conn-field">
          <span className="conn-field-label">Legacy 2048 B Gallery Variant</span>
          <select
            aria-label="Device variant for legacy 2048B Gallery screenshots"
            value={deviceVariant}
            onChange={(e) => props.onVariantChange(e.target.value as DeviceVariant)}
          >
            {(Object.keys(DEVICE_VARIANT_LABELS) as DeviceVariant[]).map((key) => (
              <option key={key} value={key}>
                {DEVICE_VARIANT_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="conn-check-row">
        <input
          type="checkbox"
          checked={autoBaudOnConnect}
          onChange={(e) => props.onToggleAutoBaud(e.target.checked)}
        />
        <span>
          <strong>Auto-baud on connect</strong> — automatically detect ZeeTweak 5.x and upgrade to{" "}
          {fmtBaud(targetBaud)}. Uncheck for silent 115200 stock/passive mode.
        </span>
      </label>

      <p className="conn-remember-note">
        All selections are remembered automatically in this browser.
      </p>
    </div>
  );

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "initial-connect" ? "Connect to Scope" : "USB & Link Setup"}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) props.onClose();
      }}
    >
      <div className="modal-card conn-modal-card">
        <div className="modal-header">
          <div className="ctrl-group">
            <strong className="conn-modal-title">
              {mode === "initial-connect" ? "Choose Connection Method" : "USB & Link Setup"}
            </strong>
            <span className={`badge ${connected ? "ok" : ""}`}>
              {connected ? `Connected · ${deviceLabel} @ ${fmtBaud(currentBaud)}` : "Disconnected"}
            </span>
          </div>
          <button type="button" disabled={busy} onClick={props.onClose}>
            Close
          </button>
        </div>

        <div className="modal-body conn-modal-body">
          {hintMessage && (
            <div className="notice-banner" role="status">
              <span>{hintMessage}</span>
            </div>
          )}

          <div className="conn-section">
            <div className="conn-section-head">
              <h3>Connection Method</h3>
              {(connected || busy) && (
                <span className="conn-muted-note">Disconnect to switch transport method.</span>
              )}
            </div>

            <div className="conn-method-grid">
              <button
                type="button"
                className={`conn-method-card ${selectedMode === "webserial" ? "selected" : ""}`}
                disabled={connected || busy}
                onClick={() => handleSelectMethod("webserial")}
              >
                <div className="conn-method-head">
                  <strong>Web Serial (COM / tty)</strong>
                  <div className="conn-method-badges">
                    {defaultTransportMode === "webserial" && (
                      <span className="badge ok">Recommended</span>
                    )}
                    {!webSerialAvailable && <span className="badge err">Unavailable</span>}
                  </div>
                </div>
                <p className="conn-method-desc">
                  Uses your OS&apos;s standard CH340 serial driver (<code>COMx</code> /{" "}
                  <code>/dev/ttyUSB*</code> / <code>cu.usbserial*</code>). Keeps the port usable by
                  other desktop tools without replacing drivers.
                </p>
                <p className="conn-method-os">
                  {hostPlatform === "windows"
                    ? "Windows: Enable 'Disable ModemHandShake' once in Device Manager so opening the COM port doesn't power off DSO3D12."
                    : hostPlatform === "macos"
                      ? "macOS: Works natively with Apple's built-in CH340 driver."
                      : hostPlatform === "android"
                        ? "Android: Web Serial is not available in Chrome for Android."
                        : "Linux: Uses built-in kernel ch341 driver (user in dialout/uucp group)."}
                </p>
              </button>

              <button
                type="button"
                className={`conn-method-card ${selectedMode === "webusb" ? "selected" : ""}`}
                disabled={connected || busy}
                onClick={() => handleSelectMethod("webusb")}
              >
                <div className="conn-method-head">
                  <strong>WebUSB (Direct USB)</strong>
                  <div className="conn-method-badges">
                    {defaultTransportMode === "webusb" && (
                      <span className="badge ok">Recommended</span>
                    )}
                    {!webUsbAvailable && <span className="badge err">Unavailable</span>}
                  </div>
                </div>
                <p className="conn-method-desc">
                  Talks directly to the CH340 chip over USB. Keeps DTR/RTS inactive (no DSO3D12
                  power-off) and switches baud rates in-place up to 2 Mbps.
                </p>
                <p className="conn-method-os">
                  {hostPlatform === "windows"
                    ? "Windows: Requires one-time Zadig WinUSB driver replacement for 1A86:7523 (replaces COM driver while active)."
                    : hostPlatform === "android"
                      ? "Android: Plug-and-play over USB-OTG in Chrome — no driver install needed."
                      : hostPlatform === "macos"
                        ? "macOS: Blocked by Apple's built-in AppleUSBCHCOM driver; use Web Serial."
                        : "Linux: Requires unloading/unbinding kernel ch341 driver + udev uaccess rule."}
                </p>
              </button>
            </div>
          </div>

          <div className="conn-setup-box">
            {selectedMode === "webserial" ? (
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
                  , then open{" "}
                  <em>
                    Device Manager → Ports (COM &amp; LPT) → USB-SERIAL CH340 → Properties → Port
                    Settings → Advanced
                  </em>{" "}
                  and enable <strong>Disable ModemHandShake</strong>.
                </span>
              ) : hostPlatform === "macos" ? (
                <span>
                  <strong>macOS Web Serial setup:</strong> Works directly with the built-in CH340
                  driver (<code>cu.usbserial*</code>).
                </span>
              ) : hostPlatform === "android" ? (
                <span>
                  <strong>Android:</strong> Web Serial is unavailable in Chrome for Android — select{" "}
                  <strong>WebUSB</strong> for plug-and-play USB-OTG.
                </span>
              ) : (
                <span>
                  <strong>Linux Web Serial setup:</strong> Works with the standard kernel{" "}
                  <code>ch341</code> serial driver (<code>/dev/ttyUSB*</code>); ensure your user is
                  in the <code>dialout</code> (or <code>uucp</code>) group. See{" "}
                  <a
                    href="https://github.com/arturek/zeebench#platform-setup"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    README Platform Setup
                  </a>
                  .
                </span>
              )
            ) : hostPlatform === "windows" ? (
              <span>
                <strong>Windows WebUSB setup:</strong> Use{" "}
                <a href="https://zadig.akeo.ie/" target="_blank" rel="noopener noreferrer">
                  Zadig
                </a>{" "}
                (<em>Options → List All Devices</em> → <code>USB Serial (1A86:7523)</code> →{" "}
                <strong>WinUSB</strong> → <em>Replace Driver</em>).
              </span>
            ) : hostPlatform === "android" ? (
              <span>
                <strong>Android WebUSB setup:</strong> Connect your CH340 scope via USB-OTG in
                Chrome for Android — no driver install required.
              </span>
            ) : hostPlatform === "macos" ? (
              <span>
                <strong>macOS WebUSB note:</strong> macOS&apos;s built-in{" "}
                <code>AppleUSBCHCOM</code> driver claims CH340 devices and blocks WebUSB{" "}
                <code>claimInterface()</code>. Use <strong>Web Serial</strong> on macOS.
              </span>
            ) : (
              <span>
                <strong>Linux WebUSB setup:</strong> Unload the kernel <code>ch341</code> driver
                temporarily with <code>sudo rmmod ch341</code> (with udev{" "}
                <code>TAG+=&quot;uaccess&quot;</code>) or add the optional udev unbind rule in{" "}
                <a
                  href="https://github.com/arturek/zeebench#linux"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  README → Linux
                </a>
                .
              </span>
            )}
          </div>

          {mode === "initial-connect" ? (
            <details className="conn-details">
              <summary>
                Remembered Link &amp; Device Settings ({fmtBaud(targetBaud)},{" "}
                {autoBaudOnConnect ? "Auto-baud" : "115200 passive"}, Win {ackWindow},{" "}
                {DEVICE_VARIANT_LABELS[deviceVariant]})
              </summary>
              {renderSettingsFields()}
            </details>
          ) : (
            <section className="conn-section">
              <h3>Link &amp; Device Settings</h3>
              {renderSettingsFields()}
            </section>
          )}

          {(mode === "settings" || connected) && (
            <section className="conn-section">
              <div className="conn-section-head">
                <h3>Live Link Actions</h3>
                <span className="conn-muted-note">
                  {connected
                    ? `Active: ${deviceLabel} @ ${fmtBaud(currentBaud)}`
                    : "Connect a scope to run live link commands."}
                </span>
              </div>
              <div className="conn-actions-row">
                <button type="button" disabled={!canCmd} onClick={props.onSwitchBaud}>
                  Switch Baud ({fmtBaud(targetBaud)})
                </button>
                <button type="button" disabled={!canCmd} onClick={props.onAutoBaud}>
                  Auto-Baud
                </button>
                <button type="button" disabled={!canCmd} onClick={props.onHello}>
                  HELLO
                </button>
              </div>
            </section>
          )}
        </div>

        <div className="conn-modal-footer">
          {connected ? (
            <>
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={props.onDisconnect}
              >
                Disconnect
              </button>
              <button type="button" className="primary" onClick={props.onClose}>
                Done
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="primary"
                disabled={!selectedAvailable || busy}
                onClick={() => props.onConnectWithMode(selectedMode)}
              >
                {busy ? "Connecting…" : `Select & Connect (${selectedLabel})`}
              </button>
              <button
                type="button"
                disabled={!selectedAvailable || busy}
                onClick={() => props.onReconnectWithMode(selectedMode)}
                title={`Reconnect to previously authorized ${selectedLabel} device without picker`}
              >
                Reconnect
              </button>
              <button type="button" disabled={busy} onClick={props.onClose}>
                Close
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
