import {
  computeChannelStats,
  getSampleCount,
  sampleChannelAtUnitX,
  type CaptureItem,
  type ManualScale,
  type ResolvedScale,
} from "../model/capture.ts";
import {
  HORIZONTAL_DIVS,
  formatDuty,
  formatFreq,
  formatSampleRate,
  formatTime,
  formatVolts,
} from "../parsers/units.ts";
import { unitYToVolts } from "../plot/decimate.ts";
import type { CursorState } from "../plot/scope-canvas.ts";
import { DualRangeSlider } from "./DualRangeSlider.tsx";

export interface MeasurementPanelProps {
  capture: CaptureItem | null;
  scale: ResolvedScale;
  manualScale: ManualScale;
  useVisibleSlice: boolean;
  cursors: CursorState;
  onManualScaleChange: (next: ManualScale) => void;
  onCursorsChange: (next: CursorState) => void;
}

export function MeasurementPanel({
  capture,
  scale,
  manualScale,
  useVisibleSlice,
  cursors,
  onManualScaleChange,
  onCursorsChange,
}: MeasurementPanelProps) {
  const readonly = scale.fromMetadata;
  const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;
  const t1S = cursors.x1 * totalTimeS;
  const t2S = cursors.x2 * totalTimeS;
  const dtS = Math.abs(t2S - t1S);
  const cursorFreqHz = dtS > 0 ? 1 / dtS : Number.NaN;

  const ch1AtX1 =
    capture && cursors.xEnabled
      ? sampleChannelAtUnitX(
          capture,
          capture.ch1,
          cursors.x1,
          useVisibleSlice,
          scale.vPerDivCh1,
          scale.vOffCh1,
        )
      : null;
  const ch1AtX2 =
    capture && cursors.xEnabled
      ? sampleChannelAtUnitX(
          capture,
          capture.ch1,
          cursors.x2,
          useVisibleSlice,
          scale.vPerDivCh1,
          scale.vOffCh1,
        )
      : null;
  const ch2AtX1 =
    capture && cursors.xEnabled
      ? sampleChannelAtUnitX(
          capture,
          capture.ch2,
          cursors.x1,
          useVisibleSlice,
          scale.vPerDivCh2,
          scale.vOffCh2,
        )
      : null;
  const ch2AtX2 =
    capture && cursors.xEnabled
      ? sampleChannelAtUnitX(
          capture,
          capture.ch2,
          cursors.x2,
          useVisibleSlice,
          scale.vPerDivCh2,
          scale.vOffCh2,
        )
      : null;

  const y1Ch1 = unitYToVolts(cursors.y1, scale.vPerDivCh1, scale.vOffCh1);
  const y2Ch1 = unitYToVolts(cursors.y2, scale.vPerDivCh1, scale.vOffCh1);
  const dvCh1 = Math.abs(y2Ch1 - y1Ch1);

  const y1Ch2 = unitYToVolts(cursors.y1, scale.vPerDivCh2, scale.vOffCh2);
  const y2Ch2 = unitYToVolts(cursors.y2, scale.vPerDivCh2, scale.vOffCh2);
  const dvCh2 = Math.abs(y2Ch2 - y1Ch2);

  const statsCh1 = capture
    ? computeChannelStats(capture.ch1, scale.vPerDivCh1, scale.vOffCh1)
    : null;
  const statsCh2 = capture
    ? computeChannelStats(capture.ch2, scale.vPerDivCh2, scale.vOffCh2)
    : null;

  const st = capture?.scopeState ?? null;
  const m1 = st?.ch1?.measurements ?? null;
  const m2 = st?.ch2?.measurements ?? null;

  const updateNum = (field: keyof ManualScale, raw: string): void => {
    const val = Number.parseFloat(raw);
    if (!Number.isFinite(val)) return;
    if ((field === "vPerDivCh1" || field === "vPerDivCh2" || field === "tPerDivMs") && val <= 0) {
      return;
    }
    onManualScaleChange({ ...manualScale, [field]: val });
  };

  return (
    <aside className="inspector" aria-label="Measurements and scales">
      {/* Scale Configuration */}
      <section className="panel-section">
        <h3>
          <span>Scales (8×V · 12×t)</span>
          <span>{readonly ? "Metadata" : "Manual"}</span>
        </h3>
        <div className="scale-grid">
          <span />
          <span className="ch1-dot" style={{ textAlign: "right" }}>
            CH1 {scale.probeCh1 ?? ""}
          </span>
          <span className="ch2-dot" style={{ textAlign: "right" }}>
            CH2 {scale.probeCh2 ?? ""}
          </span>

          <span>V/div</span>
          <input
            type="number"
            step="any"
            readOnly={readonly}
            value={Number(scale.vPerDivCh1.toPrecision(4))}
            onChange={(e) => updateNum("vPerDivCh1", e.target.value)}
          />
          <input
            type="number"
            step="any"
            readOnly={readonly}
            value={Number(scale.vPerDivCh2.toPrecision(4))}
            onChange={(e) => updateNum("vPerDivCh2", e.target.value)}
          />

          <span>V/off</span>
          <input
            type="number"
            step="any"
            readOnly={readonly}
            value={Number(scale.vOffCh1.toPrecision(4))}
            onChange={(e) => updateNum("vOffCh1", e.target.value)}
          />
          <input
            type="number"
            step="any"
            readOnly={readonly}
            value={Number(scale.vOffCh2.toPrecision(4))}
            onChange={(e) => updateNum("vOffCh2", e.target.value)}
          />

          <span>t/div ms</span>
          <input
            type="number"
            step="any"
            style={{ gridColumn: "2 / span 2" }}
            readOnly={readonly}
            value={Number(scale.tPerDivMs.toPrecision(5))}
            onChange={(e) => updateNum("tPerDivMs", e.target.value)}
          />
        </div>
        <div className="meta-note">
          {readonly
            ? `Scales from capture metadata (${st?.timebaseLabel}/div)`
            : "Manual scales (applies to uncalibrated ASCII dumps)"}
        </div>
      </section>

      {/* Interactive Measurement Cursors */}
      <section className="panel-section">
        <h3>
          <span className="pink-dot">Measurement Cursors</span>
          <span>Drag on plot</span>
        </h3>

        <label className="check-label">
          <input
            type="checkbox"
            checked={cursors.xEnabled}
            onChange={(e) => onCursorsChange({ ...cursors, xEnabled: e.target.checked })}
          />
          Cursor X (Time)
        </label>
        <DualRangeSlider
          lo={Math.min(cursors.x1, cursors.x2)}
          hi={Math.max(cursors.x1, cursors.x2)}
          disabled={!cursors.xEnabled}
          onChange={(lo, hi) => onCursorsChange({ ...cursors, x1: lo, x2: hi })}
        />
        {cursors.xEnabled && (
          <div className="readout-list" style={{ marginBottom: 8 }}>
            <div className="readout-row">
              <span className="k">X1 / X2</span>
              <span>
                {formatTime(t1S)} / {formatTime(t2S)}
              </span>
            </div>
            <div className="readout-row">
              <span className="k">Δt</span>
              <span>
                {formatTime(dtS)} ({formatFreq(cursorFreqHz)})
              </span>
            </div>
            {ch1AtX1 && ch1AtX2 && (
              <div className="readout-row">
                <span className="ch1-dot">CH1 @ X</span>
                <span>
                  {formatVolts(ch1AtX1.volts)} → {formatVolts(ch1AtX2.volts)} (Δ{" "}
                  {formatVolts(ch1AtX2.volts - ch1AtX1.volts)})
                </span>
              </div>
            )}
            {ch2AtX1 && ch2AtX2 && (
              <div className="readout-row">
                <span className="ch2-dot">CH2 @ X</span>
                <span>
                  {formatVolts(ch2AtX1.volts)} → {formatVolts(ch2AtX2.volts)} (Δ{" "}
                  {formatVolts(ch2AtX2.volts - ch2AtX1.volts)})
                </span>
              </div>
            )}
          </div>
        )}

        <label className="check-label">
          <input
            type="checkbox"
            checked={cursors.yEnabled}
            onChange={(e) => onCursorsChange({ ...cursors, yEnabled: e.target.checked })}
          />
          Cursor Y (Voltage)
        </label>
        <DualRangeSlider
          lo={Math.min(cursors.y1, cursors.y2)}
          hi={Math.max(cursors.y1, cursors.y2)}
          disabled={!cursors.yEnabled}
          onChange={(lo, hi) => onCursorsChange({ ...cursors, y1: lo, y2: hi })}
        />
        {cursors.yEnabled && (
          <div className="readout-list">
            <div className="readout-row">
              <span className="ch1-dot">CH1 ΔV</span>
              <span>
                {formatVolts(dvCh1)} ({formatVolts(y1Ch1)} / {formatVolts(y2Ch1)})
              </span>
            </div>
            {capture?.ch2 && (
              <div className="readout-row">
                <span className="ch2-dot">CH2 ΔV</span>
                <span>
                  {formatVolts(dvCh2)} ({formatVolts(y1Ch2)} / {formatVolts(y2Ch2)})
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Signal Stats & Trigger */}
      {capture && capture.kind !== "lcd-screenshot" && (
        <section className="panel-section">
          <h3>
            <span>Signal &amp; Trigger</span>
            <span>{getSampleCount(capture).toLocaleString()} pts</span>
          </h3>
          <div className="readout-list">
            <div className="readout-row">
              <span className="k">Time span</span>
              <span>{formatTime(totalTimeS)}</span>
            </div>
            {st && (
              <>
                <div className="readout-row">
                  <span className="k">Sample rate</span>
                  <span>{formatSampleRate(st.sampleRateHz)}</span>
                </div>
                <div className="readout-row">
                  <span className="k">Trigger</span>
                  <span>
                    {st.triggerSource} · {st.triggerMode} · {st.triggerEdge} @{" "}
                    {formatVolts(st.triggerLevelV)}
                  </span>
                </div>
                <div className="readout-row">
                  <span className="k">Coupling</span>
                  <span>
                    CH1 {scale.couplingCh1 ?? "—"}
                    {scale.couplingCh2 ? ` · CH2 ${scale.couplingCh2}` : ""}
                  </span>
                </div>
              </>
            )}
            {statsCh1 && (
              <div className="readout-row">
                <span className="ch1-dot">CH1</span>
                <span>
                  {formatVolts(statsCh1.minV)}..{formatVolts(statsCh1.maxV)} (avg{" "}
                  {formatVolts(statsCh1.avgV)})
                </span>
              </div>
            )}
            {statsCh2 && (
              <div className="readout-row">
                <span className="ch2-dot">CH2</span>
                <span>
                  {formatVolts(statsCh2.minV)}..{formatVolts(statsCh2.maxV)} (avg{" "}
                  {formatVolts(statsCh2.avgV)})
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 14-row Auto-Measurements */}
      {(m1 || m2) && (
        <section className="panel-section">
          <h3>Auto-Measurements</h3>
          <table className="meas-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="ch1">CH1</th>
                {m2 && <th className="ch2">CH2</th>}
              </tr>
            </thead>
            <tbody>
              {[
                ["Freq", m1 ? formatFreq(m1.freqHz) : "—", m2 ? formatFreq(m2.freqHz) : "—"],
                ["Period", m1 ? formatTime(m1.periodS) : "—", m2 ? formatTime(m2.periodS) : "—"],
                ["PkPk", m1 ? formatVolts(m1.pkPkV) : "—", m2 ? formatVolts(m2.pkPkV) : "—"],
                ["Amp", m1 ? formatVolts(m1.amplitudeV) : "—", m2 ? formatVolts(m2.amplitudeV) : "—"],
                ["Max", m1 ? formatVolts(m1.maxV) : "—", m2 ? formatVolts(m2.maxV) : "—"],
                ["Min", m1 ? formatVolts(m1.minV) : "—", m2 ? formatVolts(m2.minV) : "—"],
                ["Top", m1 ? formatVolts(m1.topV) : "—", m2 ? formatVolts(m2.topV) : "—"],
                ["Base", m1 ? formatVolts(m1.baseV) : "—", m2 ? formatVolts(m2.baseV) : "—"],
                ["Avg", m1 ? formatVolts(m1.avgV) : "—", m2 ? formatVolts(m2.avgV) : "—"],
                ["RMS", m1 ? formatVolts(m1.rmsV) : "—", m2 ? formatVolts(m2.rmsV) : "—"],
                ["+Width", m1 ? formatTime(m1.posWidthS) : "—", m2 ? formatTime(m2.posWidthS) : "—"],
                ["-Width", m1 ? formatTime(m1.negWidthS) : "—", m2 ? formatTime(m2.negWidthS) : "—"],
                ["+Duty", m1 ? formatDuty(m1.posDutyPct) : "—", m2 ? formatDuty(m2.posDutyPct) : "—"],
                ["-Duty", m1 ? formatDuty(m1.negDutyPct) : "—", m2 ? formatDuty(m2.negDutyPct) : "—"],
              ].map(([label, v1, v2]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{v1}</td>
                  {m2 && <td>{v2}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </aside>
  );
}
