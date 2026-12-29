import type { ReactNode } from "react";
import { useMemo } from "react";
import {
  applyDmmTare,
  computeNumericStats,
  formatDmmLcdValue,
  isTareAppliedToUnit,
  type DmmShuntConfig,
  type DmmTareState,
} from "../model/dmm-math.ts";
import {
  formatDmmSiValue,
  type DmmBaseUnit,
  type DmmReading,
} from "../parsers/fs9922.ts";
import type { PipPaneKey, PipPaneState } from "./pip-layout.ts";

export interface PipWindowContentProps {
  panes: PipPaneState;
  onTogglePane: (pane: PipPaneKey) => void;
  onReturnToMain: () => void;
  canLive: boolean;
  liveActive: boolean;
  liveLabel: string;
  liveStatus: ReactNode;
  onToggleLive: () => void;
  canCaptureOrFreeze: boolean;
  captureLabel: string;
  onCaptureOrFreeze: () => void;
  canResetZoom: boolean;
  onResetZoom: () => void;
  waveformSlot: ReactNode;
  metricsSlot: ReactNode;
  connected: boolean;
  dmmStreaming: boolean;
  dmmEnabledOnScope: boolean;
  dmmValid: boolean;
  dmmFullscreenOnScope: boolean;
  dmmLatest: DmmReading | null;
  dmmHistory: readonly DmmReading[];
  dmmUiHold: boolean;
  dmmTare: DmmTareState;
  dmmShunt: DmmShuntConfig;
  onToggleDmmHold: () => void;
  onDmmTareChange: (next: DmmTareState) => void;
}

export function PipWindowContent({
  panes,
  onTogglePane,
  onReturnToMain,
  canLive,
  liveActive,
  liveLabel,
  liveStatus,
  onToggleLive,
  canCaptureOrFreeze,
  captureLabel,
  onCaptureOrFreeze,
  canResetZoom,
  onResetZoom,
  waveformSlot,
  metricsSlot,
  connected,
  dmmStreaming,
  dmmEnabledOnScope,
  dmmValid,
  dmmFullscreenOnScope,
  dmmLatest,
  dmmHistory,
  dmmUiHold,
  dmmTare,
  dmmShunt: _dmmShunt,
  onToggleDmmHold,
  onDmmTareChange,
}: PipWindowContentProps) {
  const latestTare = useMemo(
    () =>
      dmmLatest
        ? applyDmmTare(dmmLatest, dmmTare)
        : { applied: false, unitMismatch: false, effectiveSi: null, deltaPct: null },
    [dmmLatest, dmmTare],
  );

  const lcdDisplay = useMemo(() => {
    if (!dmmLatest) return { digits: "—.———", unitLabel: "", isDelta: false };
    if (dmmLatest.overload || dmmLatest.value === null) {
      return { digits: "OL", unitLabel: dmmLatest.unitLabel, isDelta: latestTare.applied };
    }
    if (latestTare.applied) {
      const formatted = formatDmmLcdValue(latestTare.effectiveSi, dmmLatest.baseUnit);
      return { digits: formatted.digits, unitLabel: formatted.unitLabel, isDelta: true };
    }
    const formatted = formatDmmLcdValue(dmmLatest.value, dmmLatest.baseUnit);
    return {
      digits: formatted.digits,
      unitLabel: formatted.unitLabel || dmmLatest.unitLabel,
      isDelta: false,
    };
  }, [dmmLatest, latestTare]);

  const seriesStats = useMemo(() => {
    if (dmmHistory.length === 0) return null;
    const targetUnit: DmmBaseUnit = dmmHistory[dmmHistory.length - 1]?.baseUnit ?? "";
    const vals: (number | null)[] = [];
    for (let i = dmmHistory.length - 1; i >= 0; i--) {
      const r = dmmHistory[i];
      if (!r || r.baseUnit !== targetUnit) break;
      vals.push(applyDmmTare(r, dmmTare).effectiveSi);
    }
    const stats = computeNumericStats(vals);
    if (!stats) return null;
    return {
      ...stats,
      baseUnit: targetUnit,
      tareApplied: isTareAppliedToUnit(dmmTare, targetUnit),
    };
  }, [dmmHistory, dmmTare]);

  const activeFlags = useMemo(() => {
    const flags: Array<{ label: string; kind: "on" | "delta" | "warn" }> = [];
    if (dmmLatest?.flags.auto) flags.push({ label: "AUTO", kind: "on" });
    if (dmmLatest?.flags.dc) flags.push({ label: "DC", kind: "on" });
    if (dmmLatest?.flags.ac) flags.push({ label: "AC", kind: "on" });
    if (dmmLatest?.flags.hold || dmmUiHold) flags.push({ label: "HOLD", kind: "on" });
    if (dmmLatest?.flags.rel) flags.push({ label: "REL", kind: "on" });
    if (latestTare.applied) flags.push({ label: "SW Δ", kind: "delta" });
    if (dmmLatest?.flags.beep) flags.push({ label: "BEEP", kind: "on" });
    if (dmmLatest?.flags.diode) flags.push({ label: "DIODE", kind: "on" });
    if (dmmLatest?.flags.lowBattery) flags.push({ label: "LOW BAT", kind: "warn" });
    return flags;
  }, [dmmLatest, dmmUiHold, latestTare.applied]);

  const dmmBadgeClass =
    (dmmStreaming || (dmmEnabledOnScope && dmmValid)) && dmmLatest
      ? "live"
      : dmmStreaming || dmmEnabledOnScope
        ? "warn"
        : "";
  const dmmBadgeText = dmmFullscreenOnScope || dmmStreaming
    ? dmmLatest
      ? "DMM · LIVE"
      : "DMM · WAIT"
    : dmmEnabledOnScope && dmmValid
      ? "MINI-DMM · LIVE"
      : dmmEnabledOnScope
        ? "MINI-DMM · WAIT"
        : connected
          ? "DMM · OFF"
          : "DMM · OFFLINE";

  const canZeroLatest = Boolean(
    dmmLatest &&
      dmmLatest.value !== null &&
      Number.isFinite(dmmLatest.value) &&
      dmmLatest.baseUnit !== "",
  );

  const handleZeroToggle = (): void => {
    if (latestTare.applied) {
      onDmmTareChange({ enabled: false, referenceSi: 0, unit: "" });
      return;
    }
    if (!canZeroLatest || !dmmLatest || dmmLatest.value === null) return;
    onDmmTareChange({
      enabled: true,
      referenceSi: dmmLatest.value,
      unit: dmmLatest.baseUnit,
    });
  };

  const dmmSolo = !panes.showWave && panes.showDmm;
  const hasMetrics = Boolean(metricsSlot);

  return (
    <div className="pip-shell">
      <div className="pip-bar" role="toolbar" aria-label="Floating window controls">
        <div className="pip-bar-group">
          <button
            type="button"
            className={liveActive ? "primary" : ""}
            aria-pressed={liveActive}
            disabled={!canLive}
            onClick={onToggleLive}
          >
            {liveLabel}
          </button>
          {panes.showWave && (
            <>
              <button
                type="button"
                disabled={!canCaptureOrFreeze}
                onClick={onCaptureOrFreeze}
              >
                {captureLabel}
              </button>
              <button
                type="button"
                disabled={!canResetZoom}
                onClick={onResetZoom}
                title="Reset zoom to 1×"
              >
                Reset
              </button>
            </>
          )}
          {liveStatus && (
            <span className="pip-bar-status" role="status">
              {liveStatus}
            </span>
          )}
        </div>

        <div className="pip-bar-group pip-bar-right">
          <button
            type="button"
            aria-pressed={panes.showWave}
            onClick={() => onTogglePane("wave")}
            title="Toggle waveform view"
          >
            Wave
          </button>
          <button
            type="button"
            aria-pressed={panes.showMetrics && hasMetrics}
            disabled={!hasMetrics}
            onClick={() => onTogglePane("metrics")}
            title="Toggle compact metrics bar"
          >
            Metrics
          </button>
          <button
            type="button"
            aria-pressed={panes.showDmm}
            onClick={() => onTogglePane("dmm")}
            title="Toggle DMM readout"
          >
            DMM
          </button>
          <button
            type="button"
            onClick={onReturnToMain}
            title="Return to main window"
          >
            Return
          </button>
        </div>
      </div>

      {panes.showDmm && (
        <div
          className={`pip-dmm ${dmmSolo ? "pip-dmm--solo" : ""}`}
          aria-label="Floating DMM readout"
        >
          <div className="pip-dmm-main">
            <span className={`badge ${dmmBadgeClass}`}>{dmmBadgeText}</span>
            <div className={`pip-dmm-lcd ${dmmLatest?.overload ? "overload" : ""}`}>
              {lcdDisplay.isDelta && (
                <span className="pip-dmm-delta" title="Software Relative (Δ / Tare) active">
                  Δ
                </span>
              )}
              <span className="pip-dmm-digits">{lcdDisplay.digits}</span>
              <span className="pip-dmm-unit">{lcdDisplay.unitLabel}</span>
            </div>
            <div className="pip-dmm-meta">
              <span className="pip-dmm-mode">
                {dmmLatest
                  ? dmmLatest.modeLabel
                  : dmmStreaming || dmmEnabledOnScope
                    ? "Waiting for FS9922 packet…"
                    : "Enable DMM on scope"}
              </span>
              {activeFlags.length > 0 && (
                <span className="pip-dmm-flags">
                  {activeFlags.map((f) => (
                    <span key={f.label} className={`dmm-flag ${f.kind}`}>
                      {f.label}
                    </span>
                  ))}
                </span>
              )}
            </div>
          </div>

          <div className="pip-dmm-side">
            {seriesStats && seriesStats.validCount > 0 && (
              <div className="pip-dmm-stats">
                <span>
                  Min {formatDmmSiValue(seriesStats.min, seriesStats.baseUnit)}
                </span>
                <span>
                  Avg {formatDmmSiValue(seriesStats.avg, seriesStats.baseUnit)}
                </span>
                <span>
                  Max {formatDmmSiValue(seriesStats.max, seriesStats.baseUnit)}
                </span>
              </div>
            )}
            <div className="pip-dmm-actions">
              <button
                type="button"
                className={dmmUiHold ? "active" : ""}
                aria-pressed={dmmUiHold}
                onClick={onToggleDmmHold}
              >
                {dmmUiHold ? "Resume" : "Hold"}
              </button>
              <button
                type="button"
                className={latestTare.applied ? "active" : ""}
                aria-pressed={latestTare.applied}
                disabled={!canZeroLatest && !latestTare.applied}
                onClick={handleZeroToggle}
                title={
                  latestTare.applied
                    ? "Clear software relative (Δ / Tare) reference"
                    : "Zero current reading (Δ / Tare)"
                }
              >
                {latestTare.applied ? "Clear Δ" : "Δ Zero"}
              </button>
            </div>
          </div>
        </div>
      )}

      {panes.showMetrics && hasMetrics && (
        <div className="pip-metrics">{metricsSlot}</div>
      )}

      {panes.showWave && <div className="pip-wave">{waveformSlot}</div>}
    </div>
  );
}
