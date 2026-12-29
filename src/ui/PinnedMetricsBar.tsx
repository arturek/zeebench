import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import {
  fftUnitXToFreq,
  fftUnitYToValue,
  formatFftDelta,
  formatFftValue,
  type FftResult,
} from "../dsp/fft.ts";
import { computeCursorGatedMeasurements } from "../dsp/gated.ts";
import { formatMathValue, type ComputedMathTrace } from "../dsp/math.ts";
import type { EresConfig } from "../dsp/eres.ts";
import {
  formatPhaseRelation,
  xyUnitXToVolts,
  type PlotMode,
  type XyData,
} from "../dsp/xy.ts";
import { captureTimeSpanS, type CaptureItem, type ResolvedScale } from "../model/capture.ts";
import {
  ALL_METRICS,
  computeChannelMeasurements,
  computeFallbackMeasurements,
  formatMetricValue,
  type MetricKey,
} from "../model/metrics.ts";
import {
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
  plotMode?: PlotMode;
  xyData?: XyData | null;
  fftResult?: FftResult | null;
  showCh1: boolean;
  showCh2: boolean;
  useVisibleSlice?: boolean;
  eresConfig?: EresConfig;
  theme: "dark" | "light";
  mathTraces?: readonly ComputedMathTrace[];
  cursors: CursorState;
  pinnedMetrics: readonly MetricKey[];
  rightSlot?: ReactNode;
  onToggleMetric: (key: MetricKey) => void;
}

export function PinnedMetricsBar({
  capture,
  scale,
  plotMode = "yt",
  xyData = null,
  fftResult = null,
  showCh1,
  showCh2,
  useVisibleSlice = true,
  eresConfig,
  theme,
  mathTraces = [],
  cursors,
  pinnedMetrics,
  rightSlot,
  onToggleMetric,
}: PinnedMetricsBarProps) {
  const [editing, setEditing] = useState(false);

  const st = capture.scopeState;
  const hasCh2 = Boolean(capture.ch2 && showCh2);

  const totalTimeS = captureTimeSpanS(capture, scale);
  const ch1EresMeas = Boolean(
    eresConfig?.applyToMeasurements && eresConfig.ch1Bits > 0 && capture.ch1?.kind === "raw",
  );
  const ch2EresMeas = Boolean(
    eresConfig?.applyToMeasurements && eresConfig.ch2Bits > 0 && capture.ch2?.kind === "raw",
  );

  const m1 = useMemo(
    () =>
      ch1EresMeas
        ? computeChannelMeasurements(
            capture,
            capture.ch1,
            useVisibleSlice,
            scale.vPerDivCh1,
            scale.vOffCh1,
            totalTimeS,
          )
        : (st?.ch1?.measurements ??
          computeFallbackMeasurements(capture.ch1, scale.vPerDivCh1, scale.vOffCh1)),
    [ch1EresMeas, capture, useVisibleSlice, st, scale.vPerDivCh1, scale.vOffCh1, totalTimeS],
  );
  const m2 = useMemo(
    () =>
      hasCh2
        ? ch2EresMeas
          ? computeChannelMeasurements(
              capture,
              capture.ch2,
              useVisibleSlice,
              scale.vPerDivCh2,
              scale.vOffCh2,
              totalTimeS,
            )
          : (st?.ch2?.measurements ??
            computeFallbackMeasurements(capture.ch2, scale.vPerDivCh2, scale.vOffCh2))
        : null,
    [hasCh2, ch2EresMeas, capture, useVisibleSlice, st, scale.vPerDivCh2, scale.vOffCh2, totalTimeS],
  );

  const pinnedDefs = useMemo(
    () => ALL_METRICS.filter((def) => pinnedMetrics.includes(def.key)),
    [pinnedMetrics],
  );
  const dtS = Math.abs(cursors.x2 - cursors.x1) * totalTimeS;
  const cursorFreqHz = dtS > 0 ? 1 / dtS : Number.NaN;
  const primaryIsCh2 = (!showCh1 || !capture.ch1) && hasCh2;
  const primaryVoltsPerDiv = primaryIsCh2 ? scale.vPerDivCh2 : scale.vPerDivCh1;
  const dv = Math.abs(unitYToVolts(cursors.y2, primaryVoltsPerDiv, 0) -
    unitYToVolts(cursors.y1, primaryVoltsPerDiv, 0));

  const gatedPrimary = useMemo(() => {
    if (plotMode !== "yt" || !cursors.xEnabled) return null;
    const useCh2 = (!showCh1 || !capture.ch1) && hasCh2;
    const ch = useCh2 ? capture.ch2 : capture.ch1;
    const vDiv = useCh2 ? scale.vPerDivCh2 : scale.vPerDivCh1;
    const vOff = useCh2 ? scale.vOffCh2 : scale.vOffCh1;
    const data = computeCursorGatedMeasurements(
      capture,
      ch,
      cursors.x1,
      cursors.x2,
      useVisibleSlice,
      vDiv,
      vOff,
      totalTimeS,
    );
    return data ? { channel: useCh2 ? "CH2" : "CH1", data } : null;
  }, [
    plotMode,
    cursors.xEnabled,
    cursors.x1,
    cursors.x2,
    showCh1,
    hasCh2,
    capture,
    useVisibleSlice,
    scale.vPerDivCh1,
    scale.vOffCh1,
    scale.vPerDivCh2,
    scale.vOffCh2,
    totalTimeS,
  ]);

  return (
    <div className="hud-strip" aria-label="Pinned big measurement readouts" data-help="inspector-pinned-metrics">
      <div className="hud-cards">
        {/* Compact scope timebase / scale summary tile */}
        <div className="hud-card scope">
          <div className="hud-label">TIMEBASE / SCALE</div>
          <div className="hud-val scope">
            {st ? `${st.timebaseLabel}/div` : `${formatTime(scale.tPerDivMs / 1000)}/div`}
          </div>
          <div className="hud-sub">
            {st && st.sampleRateHz > 0 ? `${formatSampleRate(st.sampleRateHz)} · ` : ""}
            <span className={primaryIsCh2 ? "ch2-dot" : "ch1-dot"}>{formatVolts(primaryVoltsPerDiv)}</span>
            {hasCh2 && !primaryIsCh2 && (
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

        {/* XY (Lissajous) phase summary tile */}
        {plotMode === "xy" && xyData && (
          <div className="hud-card scope">
            <div className="hud-label">
              XY · {xyData.xLabel} vs {xyData.yLabel}
            </div>
            <div className="hud-val ch1 dual">
              φ {Number.isFinite(xyData.phaseDeg) ? `${xyData.phaseDeg.toFixed(1)}°` : "—"}
            </div>
            <div className="hud-sub">
              {Number.isFinite(xyData.correlation)
                ? `r ${xyData.correlation >= 0 ? "+" : ""}${xyData.correlation.toFixed(3)} · ${formatPhaseRelation(xyData).replace(/^[0-9.]+°\s*/, "")}`
                : `${xyData.count.toLocaleString()} pts`}
            </div>
          </div>
        )}

        {/* FFT Spectrum summary tiles */}
        {plotMode === "fft" && fftResult && fftResult.primary && (
          <>
            <div className="hud-card scope">
              <div className="hud-label">
                FFT PEAK ({fftResult.primary.channel.toUpperCase()})
              </div>
              <div
                className={`hud-val ${fftResult.primary.channel === "ch2" ? "ch2" : "ch1"} dual`}
              >
                {fftResult.primary.peaks[0]
                  ? formatFreq(fftResult.primary.peaks[0].freqHz)
                  : "—"}
              </div>
              <div className="hud-sub">
                {fftResult.primary.peaks[0]
                  ? formatFftValue(fftResult.primary.peaks[0].value, fftResult.config.unit)
                  : "No peak"}
                {" · RBW "}
                {formatFreq(fftResult.primary.rbwHz)}
              </div>
            </div>
            {fftResult.primary.harmonics && (
              <div className="hud-card scope">
                <div className="hud-label">THD / SFDR</div>
                <div className="hud-val ch1 dual">
                  {Number.isFinite(fftResult.primary.harmonics.thdPct)
                    ? `${fftResult.primary.harmonics.thdPct.toFixed(2)}%`
                    : "—"}
                  {Number.isFinite(fftResult.primary.harmonics.thdDb) && (
                    <span className="hud-inline-sub">
                      {" "}
                      ({fftResult.primary.harmonics.thdDb.toFixed(1)} dB)
                    </span>
                  )}
                </div>
                <div className="hud-sub">
                  SFDR{" "}
                  {Number.isFinite(fftResult.primary.harmonics.sfdrDbc)
                    ? `${fftResult.primary.harmonics.sfdrDbc.toFixed(1)} dBc`
                    : "—"}
                  {" · NF "}
                  {formatFftValue(fftResult.primary.noiseFloor, fftResult.config.unit)}
                </div>
              </div>
            )}
          </>
        )}

        {/* Active Math channel summary tiles */}
        {plotMode === "yt" &&
          mathTraces.map((mt) => {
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
            {plotMode === "xy" ? (
              <>
                {cursors.xEnabled && (
                  <div className="hud-val pink dual">
                    ΔX{" "}
                    {formatVolts(
                      Math.abs(
                        xyUnitXToVolts(
                          cursors.x2,
                          xyData?.xVPerDiv ?? scale.vPerDivCh1,
                          xyData?.xVOff ?? scale.vOffCh1,
                        ) -
                          xyUnitXToVolts(
                            cursors.x1,
                            xyData?.xVPerDiv ?? scale.vPerDivCh1,
                            xyData?.xVOff ?? scale.vOffCh1,
                          ),
                      ),
                    )}
                  </div>
                )}
                {cursors.yEnabled && (
                  <div className="hud-val pink dual">
                    ΔY{" "}
                    {formatVolts(
                      Math.abs(
                        unitYToVolts(
                          cursors.y2,
                          xyData?.yVPerDiv ?? scale.vPerDivCh2,
                          xyData?.yVOff ?? scale.vOffCh2,
                        ) -
                          unitYToVolts(
                            cursors.y1,
                            xyData?.yVPerDiv ?? scale.vPerDivCh2,
                            xyData?.yVOff ?? scale.vOffCh2,
                          ),
                      ),
                    )}
                  </div>
                )}
              </>
            ) : plotMode === "fft" && fftResult ? (
              <>
                {cursors.xEnabled && (
                  <div className="hud-val pink dual">
                    Δf{" "}
                    {formatFreq(
                      Math.abs(
                        fftUnitXToFreq(cursors.x2, fftResult) -
                          fftUnitXToFreq(cursors.x1, fftResult),
                      ),
                    )}
                  </div>
                )}
                {cursors.yEnabled && (
                  <div className="hud-val pink dual">
                    ΔL{" "}
                    {formatFftDelta(
                      Math.abs(
                        fftUnitYToValue(cursors.y2, fftResult) -
                          fftUnitYToValue(cursors.y1, fftResult),
                      ),
                      fftResult.config.unit,
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {cursors.xEnabled && (
                  <div className="hud-val pink dual">
                    Δt {formatTime(dtS)}
                    <span className="hud-inline-sub"> ({formatFreq(cursorFreqHz)})</span>
                  </div>
                )}
                {cursors.yEnabled && (
                  <div className="hud-val pink dual">
                    ΔV{primaryIsCh2 ? "2" : "1"} {formatVolts(dv)}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Cursor-Gated X1–X2 summary tile */}
        {gatedPrimary && (
          <div className="hud-card cursor">
            <div className="hud-label pink-dot">
              GATED X1–X2 ({gatedPrimary.channel})
            </div>
            <div className="hud-val pink dual">
              <span className="hud-ch-tag">PP</span>
              {formatVolts(gatedPrimary.data.pkPkV)}
              {Number.isFinite(gatedPrimary.data.rmsV) && (
                <span className="hud-inline-sub"> · RMS {formatVolts(gatedPrimary.data.rmsV)}</span>
              )}
            </div>
            <div className="hud-sub">
              {Number.isFinite(gatedPrimary.data.freqHz)
                ? `${formatFreq(gatedPrimary.data.freqHz)} · `
                : ""}
              {gatedPrimary.data.pulseCount > 0 ? `${gatedPrimary.data.pulseCount}p · ` : ""}
              {Number.isFinite(gatedPrimary.data.riseTimeS)
                ? `Tr ${formatTime(gatedPrimary.data.riseTimeS)}`
                : Number.isFinite(gatedPrimary.data.meanV)
                  ? `Mean ${formatVolts(gatedPrimary.data.meanV)}`
                  : formatTime(gatedPrimary.data.spanS)}
            </div>
          </div>
        )}

        <button
          className={`hud-edit-btn ${editing ? "primary" : ""}`}
          onClick={() => setEditing((v) => !v)}
          title="Choose which measurements appear in this bar"
        >
          {editing ? "Done" : "Pin…"}
        </button>
        {rightSlot}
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
