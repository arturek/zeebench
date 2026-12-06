import { useMemo, useState } from "react";
import { formatMathValue, type ComputedMathTrace } from "../dsp/math.ts";
import type { CaptureItem, ResolvedScale } from "../model/capture.ts";
import {
  ALL_METRICS,
  computeFallbackMeasurements,
  formatMetricValue,
  type MetricKey,
} from "../model/metrics.ts";
import {
  HORIZONTAL_DIVS,
  formatFreq,
  formatSampleRate,
  formatTime,
  formatVolts,
} from "../parsers/units.ts";
import { unitYToVolts } from "../plot/decimate.ts";
import { resolveMathTraceColor, type CursorState } from "../plot/scope-canvas.ts";

export interface PinnedMetricsBarProps {
  capture: CaptureItem;
  scale: ResolvedScale;
  showCh1: boolean;
  showCh2: boolean;
  theme: "dark" | "light";
  mathTraces?: readonly ComputedMathTrace[];
  cursors: CursorState;
  pinnedMetrics: readonly MetricKey[];
  onToggleMetric: (key: MetricKey) => void;
}

export function PinnedMetricsBar({
  capture,
  scale,
  showCh1,
  showCh2,
  theme,
  mathTraces = [],
  cursors,
  pinnedMetrics,
  onToggleMetric,
}: PinnedMetricsBarProps) {
  const [editing, setEditing] = useState(false);

  const st = capture.scopeState;
  const hasCh2 = Boolean(capture.ch2 && showCh2);

  const m1 = useMemo(
    () =>
      st?.ch1?.measurements ??
      computeFallbackMeasurements(capture.ch1, scale.vPerDivCh1, scale.vOffCh1),
    [st, capture.ch1, scale.vPerDivCh1, scale.vOffCh1],
  );
  const m2 = useMemo(
    () =>
      hasCh2
        ? (st?.ch2?.measurements ??
          computeFallbackMeasurements(capture.ch2, scale.vPerDivCh2, scale.vOffCh2))
        : null,
    [hasCh2, st, capture.ch2, scale.vPerDivCh2, scale.vOffCh2],
  );

  const pinnedDefs = useMemo(
    () => ALL_METRICS.filter((def) => pinnedMetrics.includes(def.key)),
    [pinnedMetrics],
  );

  const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;
  const dtS = Math.abs(cursors.x2 - cursors.x1) * totalTimeS;
  const cursorFreqHz = dtS > 0 ? 1 / dtS : Number.NaN;
  const dv1 = Math.abs(
    unitYToVolts(cursors.y2, scale.vPerDivCh1, scale.vOffCh1) -
      unitYToVolts(cursors.y1, scale.vPerDivCh1, scale.vOffCh1),
  );

  return (
    <div className="hud-strip" aria-label="Pinned big measurement readouts">
      <div className="hud-cards">
        {/* Compact scope timebase / scale summary tile */}
        <div className="hud-card scope">
          <div className="hud-label">TIMEBASE / SCALE</div>
          <div className="hud-val scope">
            {st ? `${st.timebaseLabel}/div` : `${formatTime(scale.tPerDivMs / 1000)}/div`}
          </div>
          <div className="hud-sub">
            {st && st.sampleRateHz > 0 ? `${formatSampleRate(st.sampleRateHz)} · ` : ""}
            <span className="ch1-dot">{formatVolts(scale.vPerDivCh1)}</span>
            {hasCh2 && (
              <>
                {" / "}
                <span className="ch2-dot">{formatVolts(scale.vPerDivCh2)}</span>
              </>
            )}
          </div>
        </div>

        {/* Pinned auto-measurement tiles */}
        {pinnedDefs.map((def) => {
          const v1 = showCh1 ? formatMetricValue(def.key, m1) : "—";
          const v2 = hasCh2 ? formatMetricValue(def.key, m2) : null;
          return (
            <div key={def.key} className="hud-card">
              <div className="hud-label">{def.shortLabel}</div>
              {showCh1 && (
                <div className={`hud-val ch1 ${hasCh2 ? "dual" : ""}`}>
                  {hasCh2 && <span className="hud-ch-tag">1</span>}
                  {v1}
                </div>
              )}
              {hasCh2 && v2 !== null && (
                <div className="hud-val ch2 dual">
                  <span className="hud-ch-tag">2</span>
                  {v2}
                </div>
              )}
            </div>
          );
        })}

        {/* Active Math channel summary tiles */}
        {mathTraces.map((mt) => {
          const color = resolveMathTraceColor(mt.color, mt.slotIndex, theme).hex;
          const prefix = mathTraces.length === 1 ? "MATH" : mt.name;
          return (
            <div key={mt.id} className="hud-card math" style={{ borderLeftColor: color }}>
              <div className="hud-label" style={{ color }}>
                {prefix} · {mt.label}
                {mt.scaleSyncTag ? ` (${mt.scaleSyncTag})` : ""}
              </div>
              <div className="hud-val dual" style={{ color }}>
                <span className="hud-ch-tag">PP</span>
                {formatMathValue(mt.stats.pkPk, mt.unit)}
              </div>
              <div className="hud-sub">
                RMS {formatMathValue(mt.stats.rms, mt.unit)} · AVG{" "}
                {formatMathValue(mt.stats.avg, mt.unit)}
              </div>
            </div>
          );
        })}

        {/* Active cursor delta tile */}
        {(cursors.xEnabled || cursors.yEnabled) && (
          <div className="hud-card cursor">
            <div className="hud-label pink-dot">CURSORS</div>
            {cursors.xEnabled && (
              <div className="hud-val pink dual">
                Δt {formatTime(dtS)}
                <span className="hud-inline-sub"> ({formatFreq(cursorFreqHz)})</span>
              </div>
            )}
            {cursors.yEnabled && <div className="hud-val pink dual">ΔV1 {formatVolts(dv1)}</div>}
          </div>
        )}

        <button
          className={`hud-edit-btn ${editing ? "primary" : ""}`}
          onClick={() => setEditing((v) => !v)}
          title="Choose which measurements appear in this bar"
        >
          {editing ? "Done" : "Pin…"}
        </button>
      </div>

      {editing && (
        <div className="hud-picker">
          <span className="hud-picker-title">Pin to big readouts:</span>
          {ALL_METRICS.map((def) => {
            const active = pinnedMetrics.includes(def.key);
            return (
              <button
                key={def.key}
                className={`hud-chip ${active ? "active" : ""}`}
                onClick={() => onToggleMetric(def.key)}
              >
                {active ? "★ " : ""}
                {def.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
