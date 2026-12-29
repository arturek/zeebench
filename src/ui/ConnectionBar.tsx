import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  getEffectiveBinding,
  type KeyboardShortcutsConfig,
  type ShortcutActionId,
} from "../model/shortcuts.ts";
import { LIVE_ACQUISITION_LABELS, type LiveWaveformStatus } from "../model/live-waveform-stats.ts";
import {
  DEVICE_VARIANT_LABELS,
  type DeviceVariant,
} from "../parsers/screenshot.ts";
import type { LiveWaveformMode, ThemeMode } from "../storage/db.ts";
import type { ScopeSession } from "../transport/scope-session.ts";
import { HELP_TOPICS, openHelpTopic } from "../help/topics.ts";
import { InstallAppButton } from "./InstallAppButton.tsx";
import type { LegalTab } from "./LegalModal.tsx";
import {
  DEVICE_FAMILY_LABELS,
  type DeviceFamily,
  type TransportMode,
} from "../transport/platform.ts";
import "../styles/connection-bar.css";

export type PollMode = "lcd" | "fpga" | null;
export type LiveActiveSubmode = "lcd" | "envelope" | "fpga" | null;

export interface ConnectionBarProps {
  openOscCapabilities: ScopeSession["capabilities"] | null;
  deviceFamily: DeviceFamily;
  transportMode: TransportMode;
  transportRemembered: boolean;
  canReconnect: boolean;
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
  inspectorOpen: boolean;
  beepEnabled: boolean;
  previewFeaturesEnabled: boolean;
  onToggleInspector: () => void;
  onToggleBeep: (enabled: boolean) => void;
  onTogglePreviewFeatures: (enabled: boolean) => void;
  onOpenLegal: (tab: LegalTab) => void;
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
  updateAvailable: boolean;
  updateBlockedReason: string | null;
  onUpdate: () => void;
  onOpenWhatsNew: () => void;
  onOpenShortcuts: () => void;
  helpMode: boolean;
  onToggleHelpMode: () => void;
}

function fmtBaud(baud: number): string {
  return baud >= 1_000_000 ? `${baud / 1_000_000}M` : `${baud}`;
}

interface HeaderPopoverProps {
  id: PopoverId;
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  open: boolean;
  setOpenPopover: (id: PopoverId | null) => void;
  tour?: string;
  help?: string;
}

function HeaderPopover({ id, label, trigger, children, open, setOpenPopover, tour, help }: HeaderPopoverProps) {
  const contentId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const root = rootRef.current!;
    const button = triggerRef.current!;
    const content = contentRef.current!;
    const place = () => {
      const { left, bottom } = button.getBoundingClientRect();
      const viewport = document.documentElement;
      const gutter = 8;
      content.style.top = `${bottom + 4}px`;
      content.style.maxHeight = `${Math.max(0, viewport.clientHeight - bottom - 4 - gutter)}px`;
      content.style.left = `${Math.max(gutter, Math.min(left, viewport.clientWidth - content.offsetWidth - gutter))}px`;
    };
    const onOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.contains(event.target)) setOpenPopover(null);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      setOpenPopover(null);
      button.focus({ preventScroll: true });
    };
    place();
    const first = content.querySelector<HTMLElement>("button:enabled, a[href], input:enabled, select:enabled");
    (first ?? content).focus({ preventScroll: true });
    const resizeObserver = new ResizeObserver(place);
    resizeObserver.observe(content);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", onOutsidePointer);
    document.addEventListener("keydown", onEscape);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", onOutsidePointer);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open, setOpenPopover]);

  return (
    <div
      className="connection-popover"
      ref={rootRef}
      onBlur={(event) => {
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpenPopover(null);
      }}
      onKeyDown={(event) => {
        // Space activates the focused menu control. Elsewhere it remains Capture / Freeze.
        if (event.key === " " && !event.shiftKey) {
          event.stopPropagation();
          event.nativeEvent.stopPropagation();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        data-tour={tour}
        data-help={help}
        title={label}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={contentId}
        onClick={() => setOpenPopover(open ? null : id)}
      >
        {trigger}
      </button>
      <div
        id={contentId}
        className="connection-popover-content"
        role="dialog"
        aria-label={label}
        data-help={help}
        tabIndex={-1}
        ref={contentRef}
        hidden={!open}
        onClick={(event) => {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          if (!event.target.closest("button:not(:disabled), a[href]")) return;
          setOpenPopover(null);
          if (event.detail === 0) triggerRef.current?.focus({ preventScroll: true });
        }}
      >
        {children}
      </div>
    </div>
  );
}

type PopoverId = "connect" | "capture" | "live" | "tools" | "more";
const PREVIEW_DESCRIPTION = "Try experimental features that may change or be removed.";

export function ConnectionBar(props: ConnectionBarProps) {
  const [openPopover, setOpenPopover] = useState<PopoverId | null>(null);
  const previewDescriptionId = useId();
  const {
    deviceFamily,
    transportMode,
    transportRemembered,
    canReconnect,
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
  const preferReconnect = transportRemembered && transportAvailable && canReconnect;
  const reconnectTitle = isWebSerial
    ? `Reconnect to previously authorized ${familyLabel} serial port without picker`
    : `Reconnect to previously authorized ${familyLabel} CH340 USB device without picker`;
  const canCmd = connected && !busy && pollMode === null && !dmmStreaming;
  const openOsc = props.openOscCapabilities;
  const linkStatus = !connected ? "Offline" : `Connected · ${openOsc ? "OpenOSC" : fmtBaud(currentBaud)}`;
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
        ? "60k"
        : pollMode
          ? pollMode.toUpperCase()
          : "";
  const displayedLiveFps = liveWaveformStatus ? liveWaveformStatus.fps : liveFps;
  const waveformPollRate = liveWaveformStatus?.pollsPerSecond;
  const acquisition = liveWaveformStatus?.acquisition;

  const connectionDetails = connected
    ? openOsc
      ? "OpenOSC · USB CDC (Experimental)"
      : "Passive push active (Gallery 2048 B & Stock ASCII auto-detected)"
    : `Drop .zbs / .sr / .zwcap / .bin / .txt files or connect via ${transportName}`;
  const liveWaveformAvailable = !openOsc || openOsc.preview;
  const liveWaveformTitle = withShortcut(
    openOsc ? "Stream calibrated min/max previews" : supportsEnvelope && liveWaveformMode === "fast"
      ? "Stream 300-column envelopes. The waveform rate depends on acquisition and link speed. Stop or freeze to fetch the full 60k capture."
      : "Stream full 60k FPGA waveform captures",
    "toggleLiveWaveform",
  );
  const showFreeze = hasLivePreview && !dmmViewOpen;
  const popover = (id: PopoverId) => ({
    id,
    open: openPopover === id,
    setOpenPopover,
  });

  return (
    <header className="top-bar connection-bar">
      <div className="connection-bar-group" data-tour="usb-bar" data-help="connection">
        <span className="brand">zee<span>bench</span></span>
        {import.meta.env.PREVIEW_BUILD && <span className="badge preview-badge">Preview</span>}
        <button
          type="button"
          className={`badge connection-status ${connected
            ? !openOsc && currentBaud < 1_000_000 ? "warn" : "ok"
            : transportAvailable ? "" : "err"}`}
          title={`${linkSummaryTitle} · ${transportName}: ${transportAvailable ? "Ready" : "Unavailable"} · ${connectionDetails}${connected ? ` · ${deviceLabel}` : ""}`}
          aria-label={`Link Setup · ${linkStatus}`}
          aria-haspopup="dialog"
          onClick={props.onOpenConnectionSettings}
        >
          {!connected || openOsc ? linkStatus : (
            <><span className="connection-state">Connected ·</span>{fmtBaud(currentBaud)}</>
          )}
        </button>

        {connected ? (
          <button
            className="danger"
            disabled={!openOsc && busy && pollMode === null}
            onClick={props.onDisconnect}
          >
            Disconnect
          </button>
        ) : (
          <div className="connection-split">
            {preferReconnect ? (
              <>
                <button
                  className="primary"
                  disabled={!transportAvailable || busy}
                  onClick={props.onReconnect}
                  title={reconnectTitle}
                >
                  Reconnect
                </button>
                <HeaderPopover {...popover("connect")} label="Connection options" help="connection" trigger={<span aria-hidden="true">▾</span>}>
                  <button
                    disabled={!transportAvailable || busy}
                    onClick={props.onConnect}
                    title={`Choose ${familyLabel} device via ${transportName} picker`}
                  >
                    Connect…
                  </button>
                  <button onClick={props.onOpenConnectionSettings} title={linkSummaryTitle}>Link Setup</button>
                </HeaderPopover>
              </>
            ) : (
              <>
                <button
                  className="primary"
                  disabled={(!transportRemembered ? !anyTransportAvailable : !transportAvailable) || busy}
                  onClick={props.onConnect}
                  title={transportRemembered
                    ? `Connect ${familyLabel} via ${transportName}`
                    : "Choose device family and connection method and connect"}
                >
                  {transportRemembered ? "Connect" : "Connect…"}
                </button>
                <HeaderPopover {...popover("connect")} label="Connection options" help="connection" trigger={<span aria-hidden="true">▾</span>}>
                  <button
                    disabled={!transportAvailable || busy}
                    onClick={props.onReconnect}
                    title={reconnectTitle}
                  >
                    Reconnect
                  </button>
                  <button onClick={props.onOpenConnectionSettings} title={linkSummaryTitle}>Link Setup</button>
                </HeaderPopover>
              </>
            )}
          </div>
        )}
      </div>

      <div className="connection-bar-group" data-tour="capture-controls" data-help="capture">
        <div className="connection-split">
          <button
            disabled={openOsc ? !openOsc.waveform || busy : !canCmd}
            onClick={props.onCaptureFpga}
            title={withShortcut(openOsc ? "Read a calibrated waveform" : "Capture 60k FPGA waveform", "captureOrFreeze")}
          >
            Capture
          </button>
          {(!openOsc || showFreeze) && (
            <HeaderPopover {...popover("capture")} label="Capture options" help="capture" trigger={<span aria-hidden="true">▾</span>}>
              {!openOsc && (
                <button
                  disabled={!canCmd}
                  onClick={props.onCaptureLcd}
                  title={withShortcut("Capture 320×240 LCD screenshot", "captureLcd")}
                >
                  LCD Screenshot
                </button>
              )}
              {showFreeze && (
                <button onClick={props.onFreezeLive} title={withShortcut("Freeze live preview to Gallery", "captureOrFreeze")}>
                  Freeze to Gallery
                </button>
              )}
            </HeaderPopover>
          )}
        </div>

        <div className="connection-split">
          {pollMode === "lcd" ? (
            <button
              className="active"
              disabled={!connected}
              onClick={() => props.onTogglePoll("lcd")}
              title={withShortcut("Stop continuous Live LCD streaming", "toggleLiveLcd")}
              data-help="capture-live"
            >
              Stop Live LCD
            </button>
          ) : liveWaveformAvailable && (
            <button
              className={pollMode === "fpga" ? "active" : ""}
              disabled={!connected || dmmStreaming || (busy && pollMode !== "fpga")}
              onClick={() => props.onTogglePoll("fpga")}
              title={liveWaveformTitle}
              aria-label={pollMode === "fpga" ? "Stop Live Waveform" : "Live Waveform"}
              data-help="capture-live"
              aria-pressed={pollMode === "fpga"}
            >
              {pollMode === "fpga" ? "Stop Live" : "Live"}
            </button>
          )}
          {!openOsc && (
            <HeaderPopover {...popover("live")} label="Live options" help="capture-live" trigger={<span aria-hidden="true">▾</span>}>
              <button
                className={pollMode === "lcd" ? "active" : ""}
                disabled={!connected || dmmStreaming || (busy && pollMode !== "lcd") || pollMode === "fpga"}
                onClick={() => props.onTogglePoll("lcd")}
                title={withShortcut("Toggle continuous Live LCD streaming", "toggleLiveLcd")}
              >
                {pollMode === "lcd" ? "Stop Live LCD" : "Live LCD"}
              </button>
              {connected && supportsEnvelope && (
                <label className="connection-transfer-mode">
                  Live waveform transfer mode
                  <select
                    value={liveWaveformMode}
                    disabled={pollMode === "lcd" || dmmStreaming}
                    title="Fast streams 300-column envelopes and fetches the full waveform on Stop. 60k transfers each waveform at full depth."
                    onChange={(event) => props.onLiveWaveformModeChange(event.target.value as LiveWaveformMode)}
                  >
                    <option value="fast">Fast</option>
                    <option value="full">60k</option>
                  </select>
                </label>
              )}
            </HeaderPopover>
          )}
        </div>

        {showFreeze && (
          <button
            className="primary"
            onClick={props.onFreezeLive}
            aria-label="Freeze to Gallery"
            title={withShortcut("Freeze live preview to Gallery", "captureOrFreeze")}
          >
            Freeze<span className="connection-freeze-detail"> to Gallery</span>
          </button>
        )}
      </div>

      <div className="connection-bar-group connection-live-status">
        {pollMode && (
          <span
            className="badge live"
            data-acquisition={acquisition}
            title={liveWaveformStatus
              ? `FPS counts accepted waveforms. Poll rate includes BUSY replies.${waveformPollRate != null ? ` ${waveformPollRate.toFixed(1)} polls/s.` : ""} ${liveWaveformStatus.busyCount} BUSY replies this run.`
              : undefined}
          >
            <span>
              LIVE {liveLabel}
              {acquisition && <> · <span role="status"><strong>{LIVE_ACQUISITION_LABELS[acquisition]}</strong></span></>}
              {displayedLiveFps !== null ? ` · ${displayedLiveFps.toFixed(1)} FPS` : ""}
              {waveformPollRate != null && (
                <span className="connection-poll-rate"> · {waveformPollRate.toFixed(1)} polls/s</span>
              )}
            </span>
          </span>
        )}
        {dmmStreaming && !pollMode && <span className="badge live">LIVE DMM · 2400</span>}
      </div>

      <div className="connection-bar-group connection-bar-actions">
        <HeaderPopover
          {...popover("tools")}
          label="Tools"
          trigger={<>Tools <span aria-hidden="true">▾</span></>}
          tour="tools-controls"
          help="tools"
        >
          {!openOsc && (
            <button
              data-help="tools-arb-wave"
              onClick={() => props.onOpenTools("arb")}
              title="Draw, synthesize by math formula, or replay a captured trace into the signal generator"
            >
              Arb Wave
            </button>
          )}
          <button
            data-help="tools-scope-gallery"
            onClick={() => props.onOpenTools("gallery")}
            title="Read all saved Gallery waveforms from scope flash or offline .zwflsh/.bin backups to preview and save images"
          >
            Scope Gallery
          </button>
          <button data-help="tools-flash-backup" onClick={() => props.onOpenTools("flash")}>Flash Backup</button>
          <button data-help="tools-firmware" onClick={() => props.onOpenTools("firmware")}>Firmware (.fls)</button>
          <button data-help="tools-demos" onClick={() => props.onOpenTools("demos")}>Demo Traces</button>
        </HeaderPopover>

        {connected && supportsControl && !dmmViewOpen && (
          <button
            className={remoteControlVisible ? "active" : ""}
            disabled={dmmStreaming}
            aria-pressed={remoteControlVisible}
            data-help="remote"
            onClick={props.onToggleRemoteControl}
            title={withShortcut(
              "Show/hide Remote Oscilloscope & Signal Generator Control bar",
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
            aria-pressed={miniDmmVisible}
            data-help="dmm-mini"
            onClick={props.onToggleMiniDmm}
            title={withShortcut(
              miniDmmEnabledOnScope
                ? "Toggle live Mini-DMM overlay strip (Mini-DMM active on scope)"
                : "Show or hide live multimeter readings without leaving scope mode",
              "toggleMiniDmm",
            )}
          >
            {miniDmmEnabledOnScope ? "Mini-DMM ●" : "Mini-DMM"}
          </button>
        )}
        {!openOsc && (
          <button
            className={dmmViewOpen ? "active" : ""}
            data-help="dmm"
            disabled={busy && !dmmViewOpen}
            onClick={props.onToggleDmm}
            title={withShortcut(
              "Switch between Scope and Digital Multimeter views",
              "toggleDmm",
            )}
          >
            {dmmViewOpen ? "Scope View" : "DMM"}
          </button>
        )}
        {!dmmViewOpen && (
          <button
            type="button"
            data-tour="inspector-toggle"
            data-help="inspector"
            className={props.inspectorOpen ? "active" : ""}
            aria-controls="measurement-panel"
            aria-expanded={props.inspectorOpen}
            onClick={props.onToggleInspector}
            title={withShortcut("Show/hide the measurement inspector", "toggleInspector")}
          >
            Inspector
          </button>
        )}
      </div>
      <div className="connection-more-wrap">
        <button
          type="button"
          data-help-ignore="true"
          className={props.helpMode ? "help-mode-trigger active" : "help-mode-trigger"}
          aria-pressed={props.helpMode}
          aria-label="Contextual help"
          title="Contextual help (F1) — click any control to open its help page (Shift+Click or Shift+F1 for Help Index)"
          onClick={(event) => {
            if (event.shiftKey) openHelpTopic(HELP_TOPICS.index);
            else props.onToggleHelpMode();
          }}
        >
          ?
        </button>
        <HeaderPopover
          {...popover("more")}
          label={props.updateAvailable ? "More, app update available" : props.hasNewFeatures ? "More, unread updates" : "More"}
          trigger={
            <span className="connection-more whats-new-button" aria-hidden="true">
              ⋯{props.updateAvailable
                ? <span className="whats-new-dot app-update-dot" />
                : props.hasNewFeatures && <span className="whats-new-dot" />}
            </span>
          }
          tour="more-controls"
          help="more"
        >
          <a href="/help/index.html" target="zeebench-help" rel="opener" title="Browse ZeeBench feature help pages">Help &amp; Docs</a>
          <button onClick={props.onStartTour} title="Interactive walkthrough of the main zeebench UI elements">UI Tour</button>
          <button
            type="button"
            className="whats-new-button"
            aria-haspopup="dialog"
            aria-label={props.hasNewFeatures ? "What's New, unread updates" : "What's New"}
            onClick={props.onOpenWhatsNew}
          >
            What's New
            {props.hasNewFeatures && <span className="whats-new-dot" aria-hidden="true" />}
          </button>
          {props.updateAvailable && (
            <button
              type="button"
              className="whats-new-button app-update-action"
              disabled={!!props.updateBlockedReason}
              onClick={props.onUpdate}
            >
              Update and reload
              <span className="whats-new-dot app-update-dot" aria-hidden="true" />
              {props.updateBlockedReason && <small className="update-reason">{props.updateBlockedReason}</small>}
            </button>
          )}
          <button
            onClick={props.onOpenShortcuts}
            title={withShortcut("Configure keyboard shortcuts", "openShortcuts")}
          >
            Keyboard Shortcuts
          </button>
          <a
            href="/dso3d12-help.html"
            target="zeebench-dso3d12-help"
            rel="opener"
            title="Interactive DSO3D12 front-panel button guide"
          >
            DSO3D12 Keys
          </a>
          <button
            type="button"
            className="connection-section"
            onClick={(event) => {
              event.preventDefault();
              props.onCycleTheme();
            }}
            title={withShortcut("Cycle theme through Dark, Light, and Auto", "cycleTheme")}
          >
            Theme: {props.themeMode === "dark" ? "Dark" : props.themeMode === "light" ? "Light" : "Auto"}
          </button>
          <label className="check-label">
            <input
              type="checkbox"
              checked={props.beepEnabled}
              onChange={(event) => props.onToggleBeep(event.target.checked)}
            />
            Beep on capture
          </label>
          <label className="check-label" title={PREVIEW_DESCRIPTION}>
            <input
              type="checkbox"
              checked={props.previewFeaturesEnabled}
              aria-describedby={previewDescriptionId}
              onChange={(event) => props.onTogglePreviewFeatures(event.target.checked)}
            />
            Preview features
          </label>
          <span id={previewDescriptionId} hidden>{PREVIEW_DESCRIPTION}</span>
          {import.meta.env.PROD && <InstallAppButton />}
          <a className="connection-section" href="https://github.com/arturek/zeebench" target="_blank" rel="noopener noreferrer" title="View zeebench on GitHub">GitHub</a>
          <button
            title="Use at your own risk — view Disclaimer & Terms of Use"
            onClick={() => props.onOpenLegal("disclaimer")}
          >
            Disclaimer
          </button>
          <button
            title="Local storage & Cloudflare Web Analytics privacy notice"
            onClick={() => props.onOpenLegal("privacy")}
          >
            Privacy
          </button>
        </HeaderPopover>
      </div>
    </header>
  );
}
