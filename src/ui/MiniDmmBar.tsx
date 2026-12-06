import { useEffect, useMemo, useState } from "react";
import {
  DMM_SHUNT_PRESETS,
  applyDmmTare,
  computeDmmShuntDerived,
  computeNumericStats,
  formatDmmLcdValue,
  formatDmmPower,
  formatDmmResistance,
  isTareAppliedToUnit,
  ohmsToInputString,
  parseShuntInputToOhms,
  pickShuntInputUnit,
  type DmmShuntConfig,
  type DmmShuntUnit,
  type DmmTareState,
} from "../model/dmm-math.ts";
import {
  formatDmmSiValue,
  type DmmBaseUnit,
  type DmmReading,
} from "../parsers/fs9922.ts";

export interface MiniDmmBarProps {
  enabledOnScope: boolean;
  valid: boolean;
  fullscreenOnScope: boolean;
  latest: DmmReading | null;
  history: readonly DmmReading[];
  uiHold: boolean;
  tare: DmmTareState;
  shunt: DmmShuntConfig;
  onToggleUiHold: () => void;
  onTareChange: (next: DmmTareState) => void;
  onShuntChange: (next: DmmShuntConfig) => void;
  onClearHistory: () => void;
  onExportCsv: () => void;
  onOpenFullView: () => void;
  onHide: () => void;
}

export function MiniDmmBar({
  enabledOnScope,
  valid,
  fullscreenOnScope,
  latest,
  history,
  uiHold,
  tare,
  shunt,
  onToggleUiHold,
  onTareChange,
  onShuntChange,
  onClearHistory,
  onExportCsv,
  onOpenFullView,
  onHide,
}: MiniDmmBarProps) {
  const [shuntOpen, setShuntOpen] = useState(false);
  const [shuntDraft, setShuntDraft] = useState<string>(() =>
    ohmsToInputString(shunt.resistanceOhms, shunt.inputUnit),
  );

  useEffect(() => {
    const parsedDraft = parseShuntInputToOhms(shuntDraft, shunt.inputUnit);
    if (
      parsedDraft === null ||
      Math.abs(parsedDraft - shunt.resistanceOhms) > Math.max(1e-12, shunt.resistanceOhms * 1e-9)
    ) {
      setShuntDraft(ohmsToInputString(shunt.resistanceOhms, shunt.inputUnit));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shunt.resistanceOhms, shunt.inputUnit]);

  const latestTare = useMemo(
    () =>
      latest
        ? applyDmmTare(latest, tare)
        : { applied: false, unitMismatch: false, effectiveSi: null, deltaPct: null },
    [latest, tare],
  );

  const latestShunt = useMemo(() => {
    if (!shunt.enabled || !latest) return null;
    return computeDmmShuntDerived(latestTare.effectiveSi, latest.baseUnit, shunt.resistanceOhms);
  }, [latest, latestTare.effectiveSi, shunt.enabled, shunt.resistanceOhms]);

  const seriesStats = useMemo(() => {
    if (history.length === 0) return null;
    const targetUnit: DmmBaseUnit = history[history.length - 1]?.baseUnit ?? "";
    const vals: (number | null)[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const r = history[i];
      if (!r || r.baseUnit !== targetUnit) break;
      vals.push(applyDmmTare(r, tare).effectiveSi);
    }
    const stats = computeNumericStats(vals);
    if (!stats) return null;
    return {
      ...stats,
      baseUnit: targetUnit,
      tareApplied: isTareAppliedToUnit(tare, targetUnit),
    };
  }, [history, tare]);

  const lcdDisplay = useMemo(() => {
    if (!latest) return { digits: "—.———", unitLabel: "", isDelta: false };
    if (latest.overload || latest.value === null) {
      return { digits: "OL", unitLabel: latest.unitLabel, isDelta: latestTare.applied };
    }
    if (latestTare.applied) {
      const formatted = formatDmmLcdValue(latestTare.effectiveSi, latest.baseUnit);
      return {
        digits: formatted.digits,
        unitLabel: formatted.unitLabel,
        isDelta: true,
      };
    }
    return {
      digits: latest.displayDigits,
      unitLabel: latest.unitLabel,
      isDelta: false,
    };
  }, [latest, latestTare]);

  const canZeroLatest = Boolean(
    latest && latest.value !== null && Number.isFinite(latest.value) && latest.baseUnit !== "",
  );

  const handleZeroCurrent = (): void => {
    if (!latest || latest.value === null || !Number.isFinite(latest.value) || latest.baseUnit === "") {
      return;
    }
    onTareChange({
      enabled: true,
      referenceSi: latest.value,
      unit: latest.baseUnit,
    });
  };

  const handleClearTare = (): void => {
    onTareChange({ enabled: false, referenceSi: 0, unit: "" });
  };

  const handleShuntInputChange = (nextText: string): void => {
    setShuntDraft(nextText);
    const parsed = parseShuntInputToOhms(nextText, shunt.inputUnit);
    if (parsed !== null) {
      onShuntChange({ ...shunt, resistanceOhms: parsed });
    }
  };

  const handleShuntInputBlur = (): void => {
    const parsed = parseShuntInputToOhms(shuntDraft, shunt.inputUnit);
    setShuntDraft(ohmsToInputString(parsed ?? shunt.resistanceOhms, shunt.inputUnit));
  };

  const handleShuntUnitChange = (nextUnit: DmmShuntUnit): void => {
    const parsed = parseShuntInputToOhms(shuntDraft, nextUnit);
    if (parsed !== null) {
      onShuntChange({ ...shunt, inputUnit: nextUnit, resistanceOhms: parsed });
    } else {
      onShuntChange({ ...shunt, inputUnit: nextUnit });
      setShuntDraft(ohmsToInputString(shunt.resistanceOhms, nextUnit));
    }
  };

  const handleSelectShuntPreset = (ohms: number, unit: DmmShuntUnit): void => {
    setShuntDraft(ohmsToInputString(ohms, unit));
    onShuntChange({ enabled: true, resistanceOhms: ohms, inputUnit: unit });
  };

  const measuredOhmsCandidate =
    latest?.baseUnit === "Ω" &&
    latestTare.effectiveSi !== null &&
    Number.isFinite(latestTare.effectiveSi) &&
    latestTare.effectiveSi > 1e-6
      ? latestTare.effectiveSi
      : null;

  const handleUseMeasuredResistance = (): void => {
    if (measuredOhmsCandidate === null) return;
    const unit = pickShuntInputUnit(measuredOhmsCandidate);
    setShuntDraft(ohmsToInputString(measuredOhmsCandidate, unit));
    onShuntChange({ enabled: true, resistanceOhms: measuredOhmsCandidate, inputUnit: unit });
  };

  const activeFlags: Array<{ label: string; kind: "on" | "delta" | "warn" }> = [];
  if (latest?.flags.auto) activeFlags.push({ label: "AUTO", kind: "on" });
  if (latest?.flags.dc) activeFlags.push({ label: "DC", kind: "on" });
  if (latest?.flags.ac) activeFlags.push({ label: "AC", kind: "on" });
  if (latest?.flags.hold || uiHold) activeFlags.push({ label: "HOLD", kind: "on" });
  if (latest?.flags.rel) activeFlags.push({ label: "REL", kind: "on" });
  if (latestTare.applied) activeFlags.push({ label: "SW Δ", kind: "delta" });
  if (latest?.flags.beep) activeFlags.push({ label: "BEEP", kind: "on" });
  if (latest?.flags.diode) activeFlags.push({ label: "DIODE", kind: "on" });
  if (latest?.flags.lowBattery) activeFlags.push({ label: "LOW BAT", kind: "warn" });

  const statusBadgeClass =
    enabledOnScope && valid ? "live" : enabledOnScope ? "warn" : "";
  const statusBadgeText = fullscreenOnScope
    ? "DMM · FULL"
    : enabledOnScope && valid
      ? "MINI-DMM · LIVE"
      : enabledOnScope
        ? "MINI-DMM · WAIT"
        : "MINI-DMM · OFF";

  const hasBottomRow = Boolean(
    (seriesStats && seriesStats.validCount > 0) ||
      (latestShunt && latestShunt.mode !== "unsupported") ||
      (latestTare.applied && latest) ||
      (latestTare.unitMismatch && latest),
  );

  return (
    <div className="mini-dmm-strip" aria-label="Live Mini-DMM overlay">
      <div className="mini-dmm-top">
        <div className="mini-dmm-primary">
          <span
            className={`badge ${statusBadgeClass}`}
            title="Live FS9922 multimeter reading polled over framed 0x13 without leaving high-speed scope mode"
          >
            {statusBadgeText}
          </span>

          <div className={`mini-dmm-lcd ${latest?.overload ? "overload" : ""}`}>
            {lcdDisplay.isDelta && (
              <span className="mini-dmm-delta" title="Software Relative (Δ / Tare) active">
                Δ
              </span>
            )}
            <span className="mini-dmm-digits">{lcdDisplay.digits}</span>
            <span className="mini-dmm-unit">{lcdDisplay.unitLabel}</span>
          </div>

          <div className="mini-dmm-meta">
            <span className="mini-dmm-mode">
              {latest
                ? latest.modeLabel
                : enabledOnScope
                  ? "Waiting for FS9922 packet…"
                  : "Enable Mini-DMM on scope (DMM key)"}
            </span>
            {activeFlags.length > 0 && (
              <span className="mini-dmm-flags">
                {activeFlags.map((f) => (
                  <span key={f.label} className={`dmm-flag ${f.kind}`}>
                    {f.label}
                  </span>
                ))}
              </span>
            )}
          </div>
        </div>

        <div className="mini-dmm-actions">
          <button
            type="button"
            className={latestTare.applied ? "active" : ""}
            onClick={handleZeroCurrent}
            disabled={!canZeroLatest}
            title="Capture current reading as Software Relative (Δ / Tare) zero reference"
          >
            {latestTare.applied ? "Δ Re-Zero" : "Δ Zero"}
          </button>
          {tare.enabled && (
            <button type="button" onClick={handleClearTare} title="Clear Software Relative (Δ / Tare)">
              Clear Δ
            </button>
          )}
          <button
            type="button"
            className={shunt.enabled ? "active" : shuntOpen ? "primary" : ""}
            onClick={() => setShuntOpen((v) => !v)}
            title="Configure Shunt / Load resistance for live I = V/R and P = V²/R readout"
          >
            {shunt.enabled ? `R=${formatDmmResistance(shunt.resistanceOhms)}` : "Shunt / P"}
          </button>
          <button
            type="button"
            className={uiHold ? "active" : ""}
            onClick={onToggleUiHold}
            title="Freeze displayed DMM reading & history logging"
          >
            {uiHold ? "Resume" : "Hold"}
          </button>
          <button
            type="button"
            onClick={onClearHistory}
            disabled={history.length === 0}
            title="Clear DMM session history and stats"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            disabled={history.length === 0}
            title="Export logged DMM readings to CSV (includes Tare & Shunt columns when active)"
          >
            CSV
          </button>
          <button
            type="button"
            onClick={onOpenFullView}
            title="Open full Multimeter view with live trend chart while keeping 0x13 high-speed link"
          >
            Trend ↗
          </button>
          <button
            type="button"
            className="ghost mini-dmm-close"
            onClick={onHide}
            title="Hide Mini-DMM overlay strip (re-open anytime from top bar)"
            aria-label="Hide Mini-DMM overlay"
          >
            ×
          </button>
        </div>
      </div>

      {hasBottomRow && (
        <div className="mini-dmm-bottom">
          {seriesStats && seriesStats.validCount > 0 && (
            <div className="mini-dmm-stats" title="Session Min / Avg / Max over contiguous same-unit readings">
              <span className="mini-dmm-stat">
                <span className="mini-dmm-stat-lbl">MIN</span>
                <strong>{formatDmmSiValue(seriesStats.min, seriesStats.baseUnit)}</strong>
              </span>
              <span className="mini-dmm-stat">
                <span className="mini-dmm-stat-lbl">AVG</span>
                <strong>{formatDmmSiValue(seriesStats.avg, seriesStats.baseUnit)}</strong>
              </span>
              <span className="mini-dmm-stat">
                <span className="mini-dmm-stat-lbl">MAX</span>
                <strong>{formatDmmSiValue(seriesStats.max, seriesStats.baseUnit)}</strong>
              </span>
              <span className="mini-dmm-count">n={seriesStats.count}</span>
            </div>
          )}

          {latestShunt && latestShunt.mode !== "unsupported" && (
            <div
              className="mini-dmm-shunt-readout"
              title={`Shunt / Load R = ${formatDmmResistance(shunt.resistanceOhms)}`}
            >
              {latestShunt.mode === "voltage" ? (
                <span className="mini-dmm-stat">
                  <span className="mini-dmm-stat-lbl">I</span>
                  <strong>
                    {latestShunt.currentA !== null
                      ? formatDmmSiValue(latestShunt.currentA, "A")
                      : "—"}
                  </strong>
                </span>
              ) : (
                <span className="mini-dmm-stat">
                  <span className="mini-dmm-stat-lbl">V</span>
                  <strong>
                    {latestShunt.voltageV !== null
                      ? formatDmmSiValue(latestShunt.voltageV, "V")
                      : "—"}
                  </strong>
                </span>
              )}
              <span className="mini-dmm-stat">
                <span className="mini-dmm-stat-lbl">P</span>
                <strong>{formatDmmPower(latestShunt.powerW)}</strong>
              </span>
              <span className="mini-dmm-shunt-r">@{formatDmmResistance(shunt.resistanceOhms)}</span>
            </div>
          )}

          {latestTare.applied && latest && (
            <span className="mini-dmm-sub">
              RAW <strong>{latest.displayDigits} {latest.unitLabel}</strong> · REF{" "}
              <strong>{formatDmmSiValue(tare.referenceSi, tare.unit)}</strong>
            </span>
          )}
          {latestTare.unitMismatch && latest && (
            <span className="mini-dmm-sub warn">
              Tare ({tare.unit}) standby in {latest.baseUnit}
            </span>
          )}
        </div>
      )}

      {shuntOpen && (
        <div className="mini-dmm-shunt-drawer">
          <label className="check-label">
            <input
              type="checkbox"
              checked={shunt.enabled}
              onChange={(e) => onShuntChange({ ...shunt, enabled: e.target.checked })}
            />
            Shunt / Load Calc
          </label>
          <input
            type="text"
            inputMode="decimal"
            className="mini-dmm-shunt-input"
            aria-label="Shunt or load resistance"
            value={shuntDraft}
            onChange={(e) => handleShuntInputChange(e.target.value)}
            onBlur={handleShuntInputBlur}
          />
          <select
            aria-label="Shunt resistance unit"
            value={shunt.inputUnit}
            onChange={(e) => handleShuntUnitChange(e.target.value as DmmShuntUnit)}
          >
            <option value="mΩ">mΩ</option>
            <option value="Ω">Ω</option>
            <option value="kΩ">kΩ</option>
          </select>
          <div className="mini-dmm-presets">
            {DMM_SHUNT_PRESETS.map((p) => {
              const selected =
                shunt.enabled &&
                Math.abs(shunt.resistanceOhms - p.ohms) <= Math.max(1e-12, p.ohms * 1e-6);
              return (
                <button
                  key={p.label}
                  type="button"
                  className={selected ? "primary" : ""}
                  title={p.hint}
                  onClick={() => handleSelectShuntPreset(p.ohms, p.unit)}
                >
                  {p.label}
                </button>
              );
            })}
            {measuredOhmsCandidate !== null && (
              <button
                type="button"
                className="primary"
                onClick={handleUseMeasuredResistance}
                title="Copy the meter's currently measured Ω value as the shunt/load resistance"
              >
                Use {formatDmmResistance(measuredOhmsCandidate)}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
