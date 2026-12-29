import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  FFT_DB_PER_DIV_OPTIONS,
  FFT_IMPEDANCE_OPTIONS,
  FFT_SIZES,
  FFT_WINDOWS,
  fftUnitXToFreq,
  fftUnitYToValue,
  formatFftDelta,
  formatFftValue,
  sampleFftAtUnitX,
  type FftConfig,
  type FftDbPerDiv,
  type FftFreqScale,
  type FftImpedanceOhm,
  type FftResult,
  type FftSizeOption,
  type FftSourceChannel,
  type FftUnit,
  type FftWindowKind,
} from "../dsp/fft.ts";
import { computeCursorGatedMeasurements } from "../dsp/gated.ts";
import type { EresConfig } from "../dsp/eres.ts";
import {
  MATH_FILTERS,
  MATH_FILTER_WINDOWS,
  MATH_FORMULA_EXAMPLES,
  MATH_OPS,
  MAX_MATH_CHANNELS,
  estimateFilterCutoffHz,
  formatMathValue,
  getMathFormulaError,
  getMathOpDef,
  sampleMathAtUnitX,
  unitYToMathValue,
  type ComputedMathTrace,
  type MathChannelConfig,
  type MathFilter,
  type MathOp,
  type MathScaleMode,
} from "../dsp/math.ts";
import {
  DEFAULT_PROTOCOL_CONFIG,
  LED_COLOR_ORDERS,
  MODBUS_BAUD_PRESETS,
  MODBUS_FRAMINGS,
  PROTOCOL_LABELS,
  UART_STANDARD_BAUDS,
  formatDecodedForCopy,
  type DecodeChannel,
  type DecodedCopyFormat,
  type DecodedItem,
  type LedColorOrder,
  type ModbusFraming,
  type ProtocolDecodeConfig,
  type ProtocolDecodeResult,
  type SpiBitOrder,
  type SpiMode,
  type UartParity,
} from "../dsp/protocol-decode.ts";
import {
  formatPhaseRelation,
  xyUnitXToVolts,
  type PlotMode,
  type XyData,
} from "../dsp/xy.ts";
import {
  captureTimeAtUnitX,
  captureTimeSpanS,
  computeChannelStats,
  getSampleCount,
  resolveTimeZeroUnitX,
  sampleChannelAtUnitX,
  type CaptureItem,
  type ManualScale,
  type ResolvedScale,
  type TimeZeroMode,
} from "../model/capture.ts";
import {
  ALL_METRICS,
  computeChannelMeasurements,
  formatMetricValue,
  type MetricKey,
} from "../model/metrics.ts";
import {
  PIXELS_PER_DIV,
  formatDuty,
  formatFreq,
  formatSampleRate,
  formatTime,
  formatVolts,
} from "../parsers/units.ts";
import { unitYToVolts } from "../plot/decimate.ts";
import { resolveMathTraceColor, type CursorState } from "../plot/scope-canvas.ts";
import { DualRangeSlider } from "./DualRangeSlider.tsx";
import { ProtocolSelector } from "./ProtocolSelector.tsx";

export interface MeasurementPanelProps {
  open: boolean;
  drawer: boolean;
  onClose: () => void;
  capture: CaptureItem | null;
  scale: ResolvedScale;
  manualScale: ManualScale;
  plotMode: PlotMode;
  xySwapAxes: boolean;
  xyData: XyData | null;
  fftConfig: FftConfig;
  fftResult: FftResult | null;
  useVisibleSlice: boolean;
  eresConfig?: EresConfig;
  timeZeroMode?: TimeZeroMode;
  theme: "dark" | "light";
  mathChannels: readonly MathChannelConfig[];
  mathTraces: readonly ComputedMathTrace[];
  protocolConfig: ProtocolDecodeConfig;
  protocolResult: ProtocolDecodeResult | null;
  cursors: CursorState;
  localCh1ShiftPx?: number;
  localCh2ShiftPx?: number;
  showBigReadouts: boolean;
  onToggleBigReadouts: (val: boolean) => void;
  pinnedMetrics: readonly MetricKey[];
  onTogglePinnedMetric: (key: MetricKey) => void;
  onManualScaleChange: (next: ManualScale) => void;
  onToggleXySwapAxes: () => void;
  onFftConfigChange: (next: FftConfig) => void;
  onFocusFftFreq: (freqHz: number) => void;
  onExportFftCsv: () => void;
  onToggleVisibleSlice: (val: boolean) => void;
  onUpdateMathChannel: (id: string, next: MathChannelConfig) => void;
  onAddMathChannel: () => void;
  onRemoveMathChannel: (id: string) => void;
  onProtocolConfigChange: (next: ProtocolDecodeConfig) => void;
  onFocusTimeRange: (startUnitX: number, endUnitX: number) => void;
  onCursorsChange: (next: CursorState) => void;
}

function ModbusBaudControl({ baud, auto, detectedBaud, onChange }: {
  baud: number;
  auto: boolean;
  detectedBaud: number | null;
  onChange: (baud: number, auto: boolean) => void;
}) {
  const [custom, setCustom] = useState(false);
  const customId = useId();
  const showCustom = !auto && (custom || !MODBUS_BAUD_PRESETS.includes(baud));
  return (
    <>
      <span>Baud</span>
      <select
        aria-label="Modbus baud rate"
        value={auto ? "auto" : showCustom ? "custom" : String(baud)}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setCustom(value === "custom");
          onChange(value === "auto" || value === "custom" ? baud : Number(value), value === "auto");
        }}
      >
        <option value="auto">Auto{auto && detectedBaud ? ` (${detectedBaud.toLocaleString()})` : ""}</option>
        {MODBUS_BAUD_PRESETS.map((rate) => (
          <option key={rate} value={rate}>{rate.toLocaleString()}</option>
        ))}
        <option value="custom">Custom</option>
      </select>
      {showCustom && (
        <>
          <label htmlFor={customId}>Custom</label>
          <input
            key={baud}
            id={customId}
            type="number"
            step="any"
            aria-label="Custom Modbus baud rate"
            defaultValue={baud}
            onBlur={(event) => {
              const input = event.currentTarget;
              const rate = input.valueAsNumber;
              if (Number.isFinite(rate) && rate > 0) {
                if (rate !== baud) onChange(rate, false);
              } else {
                input.value = String(baud);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </>
      )}
    </>
  );
}

function ModbusPacketFields({ packet, direction }: {
  packet: NonNullable<DecodedItem["modbus"]>;
  direction: DecodedItem["direction"];
}) {
  const arrow = direction === "request" ? "→" : direction === "response" ? "←" : "↔";
  return (
    <span className="proto-row-value proto-modbus-fields">
      <span className="proto-modbus-direction" title={packet.role ?? "Direction undetermined"}>{arrow}</span>
      {packet.unit !== undefined && (
        <span className="proto-modbus-unit" title={`Unit ${packet.unit}`}>U{packet.unit}</span>
      )}
      {packet.warning && <span className="proto-modbus-warning" title={packet.warning}>!</span>}
      {packet.functionCode && (
        <span className="proto-modbus-function" title={packet.functionName}>{packet.functionCode}</span>
      )}
      <span className="proto-val">{packet.summary}</span>
    </span>
  );
}

export function MeasurementPanel({
  open,
  drawer,
  onClose,
  capture,
  scale,
  manualScale,
  plotMode,
  xySwapAxes,
  xyData,
  fftConfig,
  fftResult,
  useVisibleSlice,
  eresConfig,
  timeZeroMode = "trigger",
  theme,
  mathChannels,
  mathTraces,
  protocolConfig,
  protocolResult,
  cursors,
  localCh1ShiftPx = 0,
  localCh2ShiftPx = 0,
  showBigReadouts,
  onToggleBigReadouts,
  pinnedMetrics,
  onTogglePinnedMetric,
  onManualScaleChange,
  onToggleXySwapAxes,
  onFftConfigChange,
  onFocusFftFreq,
  onExportFftCsv,
  onToggleVisibleSlice,
  onUpdateMathChannel,
  onAddMathChannel,
  onRemoveMathChannel,
  onProtocolConfigChange,
  onFocusTimeRange,
  onCursorsChange,
}: MeasurementPanelProps) {
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const enabledMathCount = mathChannels.filter((m) => m.enabled).length;
  const anyMathEnabled = enabledMathCount > 0;
  const [mathOpen, setMathOpen] = useState<boolean>(() => anyMathEnabled);
  const [protocolOpen, setProtocolOpen] = useState<boolean>(() => protocolConfig.enabled);
  const anyCursorEnabled = cursors.xEnabled || cursors.yEnabled;
  const [cursorsOpen, setCursorsOpen] = useState<boolean>(() => anyCursorEnabled);
  const [autoMeasOpen, setAutoMeasOpen] = useState<boolean>(true);

  const prevCursorEnabledRef = useRef(anyCursorEnabled);
  useEffect(() => {
    if (anyCursorEnabled && !prevCursorEnabledRef.current) {
      setCursorsOpen(true);
    }
    prevCursorEnabledRef.current = anyCursorEnabled;
  }, [anyCursorEnabled]);

  const prevMathEnabledRef = useRef(anyMathEnabled);
  useEffect(() => {
    if (anyMathEnabled && !prevMathEnabledRef.current) {
      setMathOpen(true);
    }
    prevMathEnabledRef.current = anyMathEnabled;
  }, [anyMathEnabled]);

  const prevProtocolEnabledRef = useRef(protocolConfig.enabled);
  useEffect(() => {
    if (protocolConfig.enabled && !prevProtocolEnabledRef.current) {
      setProtocolOpen(true);
    }
    prevProtocolEnabledRef.current = protocolConfig.enabled;
  }, [protocolConfig.enabled]);

  const copyTextWithFeedback = (text: string, tag: string): void => {
    if (!text) return;
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedTag(tag);
      setTimeout(() => setCopiedTag((prev) => (prev === tag ? null : prev)), 1400);
    });
  };

  const readonly = scale.fromMetadata;
  const totalTimeS = captureTimeSpanS(capture, scale);
  const timeZeroUnitX = resolveTimeZeroUnitX(capture, scale, useVisibleSlice, timeZeroMode);
  const t1S = captureTimeAtUnitX(capture, scale, cursors.x1, timeZeroUnitX);
  const t2S = captureTimeAtUnitX(capture, scale, cursors.x2, timeZeroUnitX);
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

  const effVOffCh1 = scale.vOffCh1 - (localCh1ShiftPx / PIXELS_PER_DIV) * scale.vPerDivCh1;
  const effVOffCh2 = scale.vOffCh2 - (localCh2ShiftPx / PIXELS_PER_DIV) * scale.vPerDivCh2;
  const y1Ch1 = unitYToVolts(cursors.y1, scale.vPerDivCh1, effVOffCh1);
  const y2Ch1 = unitYToVolts(cursors.y2, scale.vPerDivCh1, effVOffCh1);
  const dvCh1 = Math.abs(y2Ch1 - y1Ch1);

  const y1Ch2 = unitYToVolts(cursors.y1, scale.vPerDivCh2, effVOffCh2);
  const y2Ch2 = unitYToVolts(cursors.y2, scale.vPerDivCh2, effVOffCh2);
  const dvCh2 = Math.abs(y2Ch2 - y1Ch2);

  const isXy = plotMode === "xy";
  const isFft = plotMode === "fft";
  const xyXVDiv = xySwapAxes ? scale.vPerDivCh2 : scale.vPerDivCh1;
  const xyXVOff = xySwapAxes ? scale.vOffCh2 : scale.vOffCh1;
  const xyYVDiv = xySwapAxes ? scale.vPerDivCh1 : scale.vPerDivCh2;
  const xyYVOff = xySwapAxes ? scale.vOffCh1 : scale.vOffCh2;
  const xyX1V = xyUnitXToVolts(cursors.x1, xyXVDiv, xyXVOff);
  const xyX2V = xyUnitXToVolts(cursors.x2, xyXVDiv, xyXVOff);
  const xyDvX = Math.abs(xyX2V - xyX1V);
  const xyY1V = unitYToVolts(cursors.y1, xyYVDiv, xyYVOff);
  const xyY2V = unitYToVolts(cursors.y2, xyYVDiv, xyYVOff);
  const xyDvY = Math.abs(xyY2V - xyY1V);
  const xyXName = xySwapAxes ? "CH2" : "CH1";
  const xyYName = xySwapAxes ? "CH1" : "CH2";

  const traceById = new Map<string, ComputedMathTrace>(mathTraces.map((t) => [t.id, t]));

  const gatedCh1 = useMemo(
    () =>
      !isXy && !isFft && cursors.xEnabled && capture
        ? computeCursorGatedMeasurements(
            capture,
            capture.ch1,
            cursors.x1,
            cursors.x2,
            useVisibleSlice,
            scale.vPerDivCh1,
            scale.vOffCh1,
            totalTimeS,
          )
        : null,
    [
      isXy,
      isFft,
      cursors.xEnabled,
      cursors.x1,
      cursors.x2,
      capture,
      useVisibleSlice,
      scale.vPerDivCh1,
      scale.vOffCh1,
      totalTimeS,
    ],
  );

  const gatedCh2 = useMemo(
    () =>
      !isXy && !isFft && cursors.xEnabled && capture?.ch2
        ? computeCursorGatedMeasurements(
            capture,
            capture.ch2,
            cursors.x1,
            cursors.x2,
            useVisibleSlice,
            scale.vPerDivCh2,
            scale.vOffCh2,
            totalTimeS,
          )
        : null,
    [
      isXy,
      isFft,
      cursors.xEnabled,
      cursors.x1,
      cursors.x2,
      capture,
      useVisibleSlice,
      scale.vPerDivCh2,
      scale.vOffCh2,
      totalTimeS,
    ],
  );

  const statsCh1 = capture
    ? computeChannelStats(capture.ch1, scale.vPerDivCh1, scale.vOffCh1)
    : null;
  const statsCh2 = capture
    ? computeChannelStats(capture.ch2, scale.vPerDivCh2, scale.vOffCh2)
    : null;

  const st = capture?.scopeState ?? null;
  const ch1EresMeas = Boolean(
    capture && eresConfig?.applyToMeasurements && eresConfig.ch1Bits > 0 && capture.ch1?.kind === "raw",
  );
  const ch2EresMeas = Boolean(
    capture && eresConfig?.applyToMeasurements && eresConfig.ch2Bits > 0 && capture.ch2?.kind === "raw",
  );
  const m1 = useMemo(
    () =>
      capture && ch1EresMeas
        ? computeChannelMeasurements(
            capture,
            capture.ch1,
            useVisibleSlice,
            scale.vPerDivCh1,
            scale.vOffCh1,
            totalTimeS,
          )
        : (st?.ch1?.measurements ?? null),
    [capture, ch1EresMeas, useVisibleSlice, scale.vPerDivCh1, scale.vOffCh1, totalTimeS, st],
  );
  const m2 = useMemo(
    () =>
      capture && ch2EresMeas
        ? computeChannelMeasurements(
            capture,
            capture.ch2,
            useVisibleSlice,
            scale.vPerDivCh2,
            scale.vOffCh2,
            totalTimeS,
          )
        : (st?.ch2?.measurements ?? null),
    [capture, ch2EresMeas, useVisibleSlice, scale.vPerDivCh2, scale.vOffCh2, totalTimeS, st],
  );

  const updateNum = (field: keyof ManualScale, raw: string): void => {
    const val = Number.parseFloat(raw);
    if (!Number.isFinite(val)) return;
    if ((field === "vPerDivCh1" || field === "vPerDivCh2" || field === "tPerDivMs") && val <= 0) {
      return;
    }
    onManualScaleChange({ ...manualScale, [field]: val });
  };

  return (
    <aside
      id="measurement-panel"
      hidden={!open}
      className={drawer ? "inspector inspector-drawer" : "inspector"}
      aria-label="Measurements and scales"
      data-tour="inspector"
      data-help="inspector"
      data-tour-anchor={open ? undefined : "inspector-toggle"}
    >
      {drawer && open && (
        <div className="inspector-heading">
          <strong>Inspector</strong>
          <button type="button" autoFocus aria-label="Close inspector" onClick={onClose}>×</button>
        </div>
      )}
      {/* Scale Configuration */}
      <section className="panel-section" data-help="inspector-scales">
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
            ? `Scales from capture metadata (${st?.timebaseLabel ?? formatTime(scale.tPerDivMs / 1000)}/div)`
            : "Manual scales (applies to uncalibrated ASCII dumps)"}
        </div>
      </section>

      {/* XY (Lissajous) Analysis */}
      {isXy && (
        <section className="panel-section">
          <h3>
            <span className="ch1-dot">XY (Lissajous)</span>
            <button type="button" className="math-add-btn" onClick={onToggleXySwapAxes}>
              Swap X↔Y
            </button>
          </h3>
          {xyData ? (
            <div className="readout-list">
              <div className="readout-row">
                <span className="k">Axes (X / Y)</span>
                <span>
                  <span className={xySwapAxes ? "ch2-dot" : "ch1-dot"}>{xyData.xLabel}</span>
                  {" vs "}
                  <span className={xySwapAxes ? "ch1-dot" : "ch2-dot"}>{xyData.yLabel}</span>
                </span>
              </div>
              <div className="readout-row">
                <span className="k">Phase shift</span>
                <span>{formatPhaseRelation(xyData)}</span>
              </div>
              <div className="readout-row">
                <span className="k">Correlation r</span>
                <span>
                  {Number.isFinite(xyData.correlation)
                    ? `${xyData.correlation >= 0 ? "+" : ""}${xyData.correlation.toFixed(4)}`
                    : "—"}
                </span>
              </div>
              <div className="readout-row">
                <span className="k">X ({xyData.xLabel}) span</span>
                <span>
                  {formatVolts(xyData.xMinV)}..{formatVolts(xyData.xMaxV)}
                </span>
              </div>
              <div className="readout-row">
                <span className="k">Y ({xyData.yLabel}) span</span>
                <span>
                  {formatVolts(xyData.yMinV)}..{formatVolts(xyData.yMaxV)}
                </span>
              </div>
              <div className="readout-row">
                <span className="k">Samples</span>
                <span>{xyData.count.toLocaleString()} pts</span>
              </div>
            </div>
          ) : (
            <div className="meta-note">Requires both CH1 and CH2 to plot an XY Lissajous figure.</div>
          )}
        </section>
      )}

      {/* FFT Spectrum Analyzer */}
      {isFft && (
        <section className="panel-section">
          <h3>
            <span className={fftConfig.analysisChannel === "ch2" ? "ch2-dot" : "ch1-dot"}>
              FFT Spectrum Analyzer
            </span>
            {fftResult?.primary && (
              <span>
                {fftResult.primary.fftSize.toLocaleString()} pt
              </span>
            )}
          </h3>

          <div className="math-grid">
            {capture?.ch2 && (
              <>
                <span>Analyze</span>
                <div className="proto-src-row" role="radiogroup" aria-label="FFT analysis channel">
                  {(["ch1", "ch2"] as const).map((ch) => {
                    const active = fftConfig.analysisChannel === ch;
                    return (
                      <button
                        key={ch}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`proto-src-btn ${active ? "active-src" : ""}`}
                        onClick={() =>
                          onFftConfigChange({ ...fftConfig, analysisChannel: ch as FftSourceChannel })
                        }
                      >
                        <span
                          className="ch-swatch"
                          style={{ background: ch === "ch1" ? "var(--ch1)" : "var(--ch2)" }}
                        />
                        {ch.toUpperCase()}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <span>Window</span>
            <select
              aria-label="FFT window"
              value={fftConfig.window}
              onChange={(e) =>
                onFftConfigChange({ ...fftConfig, window: e.target.value as FftWindowKind })
              }
            >
              {FFT_WINDOWS.map((w) => (
                <option key={w.kind} value={w.kind}>
                  {w.label}
                </option>
              ))}
            </select>

            <span>Scale</span>
            <div className="math-inline">
              <select
                aria-label="FFT magnitude unit"
                value={fftConfig.unit}
                onChange={(e) =>
                  onFftConfigChange({ ...fftConfig, unit: e.target.value as FftUnit })
                }
              >
                <option value="dbv">dBV</option>
                <option value="dbm">dBm</option>
                <option value="vrms">Vrms</option>
              </select>
              {fftConfig.unit === "dbm" && (
                <select
                  aria-label="dBm reference impedance"
                  value={fftConfig.impedanceOhm}
                  onChange={(e) =>
                    onFftConfigChange({
                      ...fftConfig,
                      impedanceOhm: Number(e.target.value) as FftImpedanceOhm,
                    })
                  }
                >
                  {FFT_IMPEDANCE_OPTIONS.map((ohm) => (
                    <option key={ohm} value={ohm}>
                      {ohm} Ω
                    </option>
                  ))}
                </select>
              )}
              {fftConfig.unit !== "vrms" && (
                <select
                  aria-label="dB per division"
                  value={fftConfig.dbPerDiv}
                  onChange={(e) =>
                    onFftConfigChange({
                      ...fftConfig,
                      dbPerDiv: Number(e.target.value) as FftDbPerDiv,
                    })
                  }
                >
                  {FFT_DB_PER_DIV_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d} dB/div
                    </option>
                  ))}
                </select>
              )}
            </div>

            <span>Axis</span>
            <div className="math-inline">
              <select
                aria-label="FFT frequency scale"
                value={fftConfig.freqScale}
                onChange={(e) =>
                  onFftConfigChange({
                    ...fftConfig,
                    freqScale: e.target.value as FftFreqScale,
                  })
                }
              >
                <option value="linear">Linear Hz</option>
                <option value="log">Log Hz</option>
              </select>
              <select
                aria-label="FFT size"
                value={fftConfig.fftSize}
                onChange={(e) =>
                  onFftConfigChange({
                    ...fftConfig,
                    fftSize: Number(e.target.value) as FftSizeOption,
                  })
                }
              >
                {FFT_SIZES.map((sz) => (
                  <option key={sz.value} value={sz.value}>
                    {sz.value === 0 ? "N: Auto" : `${sz.label} pt`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="fft-check-row">
            <label className="check-label" title="Subtract mean DC offset before windowing">
              <input
                type="checkbox"
                checked={fftConfig.removeDc}
                onChange={(e) => onFftConfigChange({ ...fftConfig, removeDc: e.target.checked })}
              />
              Remove DC
            </label>
            <label className="check-label" title="Show peak frequency markers on the spectrum">
              <input
                type="checkbox"
                checked={fftConfig.showPeaks}
                onChange={(e) => onFftConfigChange({ ...fftConfig, showPeaks: e.target.checked })}
              />
              Peaks
            </label>
            <label className="check-label" title="Highlight fundamental & harmonics H1..H10">
              <input
                type="checkbox"
                checked={fftConfig.showHarmonics}
                onChange={(e) =>
                  onFftConfigChange({ ...fftConfig, showHarmonics: e.target.checked })
                }
              />
              Harmonics
            </label>
          </div>

          {capture?.visibleRange && useVisibleSlice && (
            <div className="meta-note math-hint" style={{ marginTop: 6 }}>
              <span>Using LCD window slice.</span>
              <button type="button" onClick={() => onToggleVisibleSlice(false)}>
                Full {getSampleCount(capture).toLocaleString()} pts
              </button>
            </div>
          )}

          {fftResult?.primary ? (
            <>
              <div className="readout-list" style={{ marginTop: 8 }}>
                <div className="readout-row">
                  <span className="k">Sample rate</span>
                  <span>
                    {formatSampleRate(fftResult.sampleRateHz)}
                    {fftResult.fromEnvelope ? " (300px)" : fftResult.exactSampleRate ? "" : " (est)"}
                  </span>
                </div>
                <div className="readout-row">
                  <span className="k">RBW / Bin Δf</span>
                  <span>
                    {formatFreq(fftResult.primary.rbwHz)} / {formatFreq(fftResult.primary.binWidthHz)}
                  </span>
                </div>
                <div className="readout-row">
                  <span className="k">Nyquist</span>
                  <span>{formatFreq(fftResult.nyquistHz)}</span>
                </div>
                <div className="readout-row">
                  <span className="k">Noise floor</span>
                  <span>{formatFftValue(fftResult.primary.noiseFloor, fftConfig.unit)}</span>
                </div>
                <div className="readout-row">
                  <span className="k">DC offset</span>
                  <span>{formatVolts(fftResult.primary.dcOffsetV)}</span>
                </div>
              </div>

              {/* Harmonics & THD Analysis */}
              {fftResult.primary.harmonics && (
                <div className="fft-subblock">
                  <div className="fft-subhead">
                    <span>Harmonics &amp; THD</span>
                    <span className="status-mono">
                      f₁ {formatFreq(fftResult.primary.harmonics.fundamental.freqHz)}
                    </span>
                  </div>
                  <div className="readout-list">
                    <div className="readout-row">
                      <span className="k">Fundamental</span>
                      <span>
                        {formatFftValue(
                          fftResult.primary.harmonics.fundamental.value,
                          fftConfig.unit,
                        )}
                      </span>
                    </div>
                    <div className="readout-row">
                      <span className="k">THD (H2–H{fftResult.primary.harmonics.harmonics.length})</span>
                      <span>
                        {Number.isFinite(fftResult.primary.harmonics.thdPct)
                          ? `${fftResult.primary.harmonics.thdPct.toFixed(2)}%`
                          : "—"}
                        {Number.isFinite(fftResult.primary.harmonics.thdDb)
                          ? ` (${fftResult.primary.harmonics.thdDb.toFixed(1)} dB)`
                          : ""}
                      </span>
                    </div>
                    <div className="readout-row">
                      <span className="k">SFDR</span>
                      <span>
                        {Number.isFinite(fftResult.primary.harmonics.sfdrDbc)
                          ? `${fftResult.primary.harmonics.sfdrDbc.toFixed(1)} dBc`
                          : "—"}
                        {Number.isFinite(fftResult.primary.harmonics.sfdrSpurFreqHz)
                          ? ` @ ${formatFreq(fftResult.primary.harmonics.sfdrSpurFreqHz)}`
                          : ""}
                      </span>
                    </div>
                  </div>

                  <table className="meas-table fft-table" style={{ marginTop: 6 }}>
                    <thead>
                      <tr>
                        <th>H#</th>
                        <th>Freq</th>
                        <th>Level</th>
                        <th>dBc</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fftResult.primary.harmonics.harmonics.map((h) => (
                        <tr
                          key={h.order}
                          className={`meas-row ${h.aboveFloor ? "" : "fft-dim-row"}`}
                          title={`Click to zoom FFT onto H${h.order} (${formatFreq(h.freqHz)})`}
                          onClick={() => onFocusFftFreq(h.freqHz)}
                        >
                          <td>H{h.order}</td>
                          <td>{formatFreq(h.freqHz)}</td>
                          <td>{formatFftValue(h.value, fftConfig.unit)}</td>
                          <td>{h.order === 1 ? "0.0" : h.dbc.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Top Peaks list */}
              {fftResult.primary.peaks.length > 0 && (
                <div className="fft-subblock">
                  <div className="fft-subhead">
                    <span>Top Peaks (click to zoom)</span>
                    <div className="fft-btn-pair">
                      <button
                        type="button"
                        className="ghost"
                        title="Copy detected peak frequencies & levels"
                        onClick={() => {
                          const lines = [
                            `Rank\tTag\tFreq_Hz\t${fftResult.unitLabel}\tVrms`,
                            ...fftResult.primary!.peaks.map((pk) => {
                              const tag = pk.harmonicOrder ? `H${pk.harmonicOrder}` : `P${pk.rank}`;
                              return `${pk.rank}\t${tag}\t${pk.freqHz.toFixed(2)}\t${pk.value.toFixed(2)}\t${pk.vRms.toExponential(4)}`;
                            }),
                          ].join("\n");
                          copyTextWithFeedback(lines, "fft-peaks");
                        }}
                      >
                        {copiedTag === "fft-peaks" ? "Copied ✓" : "Copy"}
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        title="Download full FFT spectrum bins as CSV"
                        onClick={onExportFftCsv}
                      >
                        CSV
                      </button>
                    </div>
                  </div>
                  <div className="fft-peak-list">
                    {fftResult.primary.peaks.slice(0, 8).map((pk) => (
                      <button
                        key={pk.rank}
                        type="button"
                        className="fft-peak-row"
                        title={`Click to zoom onto ${formatFreq(pk.freqHz)}`}
                        onClick={() => onFocusFftFreq(pk.freqHz)}
                      >
                        <span className={pk.harmonicOrder ? "math-dot" : "ch1-dot"}>
                          {pk.harmonicOrder ? `H${pk.harmonicOrder}` : `P${pk.rank}`}
                        </span>
                        <span className="fft-peak-freq">{formatFreq(pk.freqHz)}</span>
                        <span className="fft-peak-val">
                          {formatFftValue(pk.value, fftConfig.unit)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="meta-note" style={{ marginTop: 6 }}>
              Load or capture a waveform to compute its FFT spectrum.
            </div>
          )}
        </section>
      )}

      {/* Software Math Channels */}
      {!isXy && !isFft && (
      <section className={`panel-section ${mathOpen ? "" : "collapsed"}`} data-help="math">
        <h3>
          <button
            type="button"
            className="panel-toggle-btn"
            aria-expanded={mathOpen}
            data-tour="math-channels"
            data-tour-anchor={open ? undefined : "inspector-toggle"}
            title={mathOpen ? "Collapse Math panel" : "Expand Math panel"}
            onClick={() => setMathOpen((v) => !v)}
          >
            <span className="panel-chevron" aria-hidden="true">
              {mathOpen ? "▾" : "▸"}
            </span>
            <span className="math-dot">
              {mathChannels.length > 1 ? `Math Channels (${mathChannels.length})` : "Math Channel"}
            </span>
            {!mathOpen && enabledMathCount > 0 && (
              <span className="panel-collapsed-badge">{enabledMathCount} on</span>
            )}
          </button>
          {mathOpen && (
            <button
              type="button"
              className="math-add-btn"
              disabled={mathChannels.length >= MAX_MATH_CHANNELS}
              title={`Add another math waveform (up to ${MAX_MATH_CHANNELS})`}
              onClick={onAddMathChannel}
            >
              + Add
            </button>
          )}
        </h3>

        {mathOpen && (
        <div className="math-list">
          {mathChannels.map((mc, idx) => {
            const trace = traceById.get(mc.id) ?? null;
            const color = resolveMathTraceColor(mc.color, idx, theme).hex;
            const opDef = getMathOpDef(mc.op);
            const isVoltageOp = opDef.unit === "V";
            const missingCh2 = Boolean(
              capture && capture.kind !== "lcd-screenshot" && opDef.needsCh2 && !capture.ch2,
            );
            const isFormula = mc.op === "func";
            const formulaError = isFormula ? getMathFormulaError(mc.formula) : null;
            const cutoffHz = estimateFilterCutoffHz(
              mc.filter,
              mc.filterWindow,
              capture?.scopeState?.sampleRateHz ?? 0,
            );

            return (
              <div
                key={mc.id}
                className={`math-card ${mc.enabled ? "enabled" : ""}`}
                style={{ borderLeftColor: color }}
              >
                <div className="math-card-head">
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={mc.enabled}
                      onChange={(e) =>
                        onUpdateMathChannel(mc.id, { ...mc, enabled: e.target.checked })
                      }
                    />
                    <span className="math-dot" style={{ color }}>
                      {mc.name}
                    </span>
                  </label>
                  <span className="status-mono math-scale-pill">
                    {trace
                      ? `${formatMathValue(trace.scalePerDiv, trace.unit)}/div${trace.scaleSyncTag ? ` ${trace.scaleSyncTag}` : ""}`
                      : mc.enabled
                        ? "—"
                        : "Off"}
                  </span>
                  {mathChannels.length > 1 && (
                    <button
                      type="button"
                      className="ghost math-remove-btn"
                      aria-label={`Remove ${mc.name}`}
                      title={`Remove ${mc.name}`}
                      onClick={() => onRemoveMathChannel(mc.id)}
                    >
                      ×
                    </button>
                  )}
                </div>

                <div className="math-grid">
                  <span>Op</span>
                  <select
                    aria-label={`${mc.name} operation`}
                    value={mc.op}
                    onChange={(e) => {
                      const op = e.target.value as MathOp;
                      const nextFilter: MathFilter =
                        (op === "ch1" || op === "ch2") && mc.filter === "none"
                          ? "lowpass"
                          : mc.filter;
                      let nextScaleMode: MathScaleMode = mc.scaleMode;
                      if (op === "func" && mc.scaleMode !== "manual") {
                        nextScaleMode = "match-ch1";
                      } else if (op === "ch1" && mc.scaleMode !== "manual") {
                        nextScaleMode = "match-ch1";
                      } else if (op === "ch2" && mc.scaleMode !== "manual") {
                        nextScaleMode = "match-ch2";
                      } else if (
                        op === "mul" &&
                        (mc.scaleMode === "match-ch1" || mc.scaleMode === "match-ch2")
                      ) {
                        nextScaleMode = "auto";
                      }
                      onUpdateMathChannel(mc.id, {
                        ...mc,
                        enabled: true,
                        op,
                        filter: nextFilter,
                        scaleMode: nextScaleMode,
                      });
                    }}
                  >
                    {MATH_OPS.map((def) => (
                      <option key={def.op} value={def.op}>
                        {def.label}
                      </option>
                    ))}
                  </select>

                  {isFormula && (
                    <>
                      <span>Formula</span>
                      <input
                        type="text"
                        className="status-mono math-formula-input"
                        spellCheck={false}
                        autoComplete="off"
                        aria-label={`${mc.name} formula`}
                        data-help="math-formula"
                        value={mc.formula}
                        onChange={(e) => onUpdateMathChannel(mc.id, { ...mc, formula: e.target.value })}
                      />
                      <span>Preset</span>
                      <select
                        aria-label={`${mc.name} formula examples`}
                        data-help="math-formula"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) {
                            onUpdateMathChannel(mc.id, { ...mc, enabled: true, formula: e.target.value });
                          }
                        }}
                      >
                        <option value="">Insert example…</option>
                        {MATH_FORMULA_EXAMPLES.map((ex) => (
                          <option key={ex.label} value={ex.expr}>
                            {ex.label}: {ex.expr}
                          </option>
                        ))}
                      </select>
                      <span>f (Hz)</span>
                      <input
                        type="number"
                        step="any"
                        min={0}
                        aria-label={`${mc.name} formula frequency in hertz`}
                        data-help="math-formula"
                        value={mc.freqHz}
                        onChange={(e) => {
                          const v = Number.parseFloat(e.target.value);
                          if (Number.isFinite(v) && v > 0) {
                            onUpdateMathChannel(mc.id, { ...mc, freqHz: v });
                          }
                        }}
                      />
                    </>
                  )}

                  <span>Filter</span>
                  <select
                    aria-label={`${mc.name} filter`}
                    data-help="math-filter"
                    value={mc.filter}
                    onChange={(e) =>
                      onUpdateMathChannel(mc.id, {
                        ...mc,
                        enabled: true,
                        filter: e.target.value as MathFilter,
                      })
                    }
                  >
                    {MATH_FILTERS.map((f) => (
                      <option key={f.filter} value={f.filter}>
                        {f.label}
                      </option>
                    ))}
                  </select>

                  {mc.filter !== "none" && (
                    <>
                      <span>Window</span>
                      <div className="math-inline">
                        <select
                          aria-label={`${mc.name} filter window`}
                          value={mc.filterWindow}
                          onChange={(e) =>
                            onUpdateMathChannel(mc.id, {
                              ...mc,
                              filterWindow: Number.parseInt(e.target.value, 10) || 17,
                            })
                          }
                        >
                          {MATH_FILTER_WINDOWS.map((w) => (
                            <option key={w} value={w}>
                              {w} pts
                            </option>
                          ))}
                        </select>
                        {cutoffHz !== null && (
                          <span className="status-mono" title="Estimated -3 dB cutoff frequency">
                            fc ≈ {formatFreq(cutoffHz)}
                          </span>
                        )}
                      </div>
                    </>
                  )}

                  <span>Scale</span>
                  <select
                    aria-label={`${mc.name} vertical scale mode`}
                    value={mc.scaleMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as MathScaleMode;
                      if (nextMode === "manual" && trace) {
                        onUpdateMathChannel(mc.id, {
                          ...mc,
                          scaleMode: "manual",
                          scalePerDiv: trace.scalePerDiv,
                          offset: trace.offset,
                        });
                      } else {
                        onUpdateMathChannel(mc.id, { ...mc, scaleMode: nextMode });
                      }
                    }}
                  >
                    <option value="auto">Auto (1-2-5)</option>
                    <option value="match-ch1" disabled={!isVoltageOp}>
                      Sync to CH1{!isVoltageOp ? " (V only)" : ""}
                    </option>
                    <option value="match-ch2" disabled={!isVoltageOp}>
                      Sync to CH2{!isVoltageOp ? " (V only)" : ""}
                    </option>
                    <option value="manual">Manual</option>
                  </select>

                  {mc.scaleMode === "manual" && (
                    <>
                      <span>{opDef.unit}/div</span>
                      <div className="math-inline">
                        <input
                          type="number"
                          step="any"
                          aria-label={`${mc.name} scale per division`}
                          value={Number(mc.scalePerDiv.toPrecision(4))}
                          onChange={(e) => {
                            const v = Number.parseFloat(e.target.value);
                            if (Number.isFinite(v) && v > 0) {
                              onUpdateMathChannel(mc.id, { ...mc, scalePerDiv: v });
                            }
                          }}
                        />
                        <span className="status-mono">off</span>
                        <input
                          type="number"
                          step="any"
                          aria-label={`${mc.name} vertical offset`}
                          value={Number(mc.offset.toPrecision(4))}
                          onChange={(e) => {
                            const v = Number.parseFloat(e.target.value);
                            if (Number.isFinite(v)) {
                              onUpdateMathChannel(mc.id, { ...mc, offset: v });
                            }
                          }}
                        />
                      </div>
                    </>
                  )}
                </div>

                {isFormula && (
                  <div className="meta-note math-hint">
                    {formulaError ? (
                      <span>⚠ {formulaError}</span>
                    ) : mc.enabled && !trace && capture && capture.kind !== "lcd-screenshot" ? (
                      <span>
                        Formula references an unavailable source (missing CH1/CH2, a disabled
                        M-channel, or a circular reference).
                      </span>
                    ) : null}
                    <div>Variables: t (s), x (0–1), i, n, dt, f, ch1, ch2, m1–m6; pi, tau, e</div>
                  </div>
                )}

                {mc.enabled && missingCh2 && (
                  <div className="meta-note math-hint">
                    <span>Requires CH2.</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateMathChannel(mc.id, {
                          ...mc,
                          op: "ch1",
                          filter: mc.filter === "none" ? "lowpass" : mc.filter,
                          scaleMode: mc.scaleMode === "manual" ? "manual" : "match-ch1",
                        })
                      }
                    >
                      Filter CH1
                    </button>
                  </div>
                )}

                {trace && (
                  <div className="readout-list" style={{ marginTop: 6 }}>
                    <div className="readout-row">
                      <span className="k">Min..Max</span>
                      <span>
                        {formatMathValue(trace.stats.min, trace.unit)}..
                        {formatMathValue(trace.stats.max, trace.unit)}
                      </span>
                    </div>
                    <div className="readout-row">
                      <span className="k">PkPk / RMS</span>
                      <span>
                        {formatMathValue(trace.stats.pkPk, trace.unit)} /{" "}
                        {formatMathValue(trace.stats.rms, trace.unit)}
                      </span>
                    </div>
                    <div className="readout-row">
                      <span className="k">Average</span>
                      <span>{formatMathValue(trace.stats.avg, trace.unit)}</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        )}
      </section>
      )}

      {/* Protocol Decoder (UART / I²C / SPI / PWM — works on raw & Gallery captures) */}
      {!isXy && !isFft && !(capture?.timing && capture.kind === "live-envelope") && (
        <section className={`panel-section ${protocolOpen ? "" : "collapsed"}`} data-help="protocol-decoder">
          <h3>
            <button
              type="button"
              className="panel-toggle-btn"
              aria-expanded={protocolOpen}
              title={protocolOpen ? "Collapse Protocol Decoder panel" : "Expand Protocol Decoder panel"}
              onClick={() => setProtocolOpen((v) => !v)}
            >
              <span className="panel-chevron" aria-hidden="true">
                {protocolOpen ? "▾" : "▸"}
              </span>
              <span className="ch2-dot">Protocol Decoder</span>
              {!protocolOpen && protocolConfig.enabled && (
                <span className="panel-collapsed-badge">
                  {PROTOCOL_LABELS[protocolConfig.protocol]}
                  {protocolResult ? ` · ${protocolResult.items.length}` : ""}
                </span>
              )}
            </button>
            <label className="check-label" style={{ textTransform: "none", letterSpacing: 0 }}>
              <input
                type="checkbox"
                checked={protocolConfig.enabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  if (enabled) setProtocolOpen(true);
                  onProtocolConfigChange({ ...protocolConfig, enabled });
                }}
              />
              On
            </label>
          </h3>

          {protocolOpen && (
          <>
          <div className="math-grid">
            <ProtocolSelector
              protocol={protocolConfig.protocol}
              onChange={(protocol) => onProtocolConfigChange({ ...protocolConfig, enabled: true, protocol })}
            />

            <span>Source</span>
            {protocolConfig.protocol === "i2c" || protocolConfig.protocol === "spi" ? (
              <div className="proto-src-stack" role="radiogroup" aria-label="Protocol source channels">
                {(["ch1", "ch2"] as const).map((clkCh) => {
                  const active = protocolConfig.channel === clkCh;
                  const clkLabel = protocolConfig.protocol === "i2c" ? "SCL" : "CLK";
                  const dataLabel = protocolConfig.protocol === "i2c" ? "SDA" : "DATA";
                  const firstCh = clkCh === "ch1" ? "CH1" : "CH2";
                  const secondCh = clkCh === "ch1" ? "CH2" : "CH1";
                  const firstVar = clkCh === "ch1" ? "var(--ch1)" : "var(--ch2)";
                  const secondVar = clkCh === "ch1" ? "var(--ch2)" : "var(--ch1)";
                  return (
                    <button
                      key={clkCh}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`proto-src-btn ${active ? "active-src" : ""}`}
                      onClick={() =>
                        onProtocolConfigChange({ ...protocolConfig, channel: clkCh as DecodeChannel })
                      }
                    >
                      <span className="proto-src-pair">
                        <span className="ch-swatch" style={{ background: firstVar }} />
                        <span>
                          {firstCh}={clkLabel}
                        </span>
                      </span>
                      <span className="proto-src-sep">·</span>
                      <span className="proto-src-pair">
                        <span className="ch-swatch" style={{ background: secondVar }} />
                        <span>
                          {secondCh}={dataLabel}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="proto-src-row" role="radiogroup" aria-label="Protocol source channel">
                {(["ch1", "ch2"] as const).map((ch) => {
                  const active = protocolConfig.channel === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`proto-src-btn ${active ? "active-src" : ""}`}
                      onClick={() =>
                        onProtocolConfigChange({ ...protocolConfig, channel: ch as DecodeChannel })
                      }
                    >
                      <span
                        className="ch-swatch"
                        style={{ background: ch === "ch1" ? "var(--ch1)" : "var(--ch2)" }}
                      />
                      <span>
                        {protocolConfig.protocol === "modbus" && protocolConfig.modbusDifferential
                          ? (ch === "ch1" ? "CH1 − CH2" : "CH2 − CH1")
                          : ch.toUpperCase()}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {protocolConfig.protocol === "uart" && (
              <>
                <span>Baud</span>
                <select
                  aria-label="UART baud rate"
                  value={protocolConfig.uartAutoBaud ? "auto" : String(protocolConfig.uartBaud)}
                  onChange={(e) => {
                    if (e.target.value === "auto") {
                      onProtocolConfigChange({ ...protocolConfig, uartAutoBaud: true });
                    } else {
                      const b = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(b) && b > 0) {
                        onProtocolConfigChange({
                          ...protocolConfig,
                          uartAutoBaud: false,
                          uartBaud: b,
                        });
                      }
                    }
                  }}
                >
                  <option value="auto">
                    Auto
                    {protocolResult?.detectedBaud
                      ? ` (${protocolResult.detectedBaud.toLocaleString()})`
                      : ""}
                  </option>
                  {UART_STANDARD_BAUDS.map((b) => (
                    <option key={b} value={String(b)}>
                      {b.toLocaleString()}
                    </option>
                  ))}
                </select>

                <span>Frame</span>
                <div className="math-inline">
                  <select
                    aria-label="UART parity"
                    value={protocolConfig.uartParity}
                    onChange={(e) =>
                      onProtocolConfigChange({
                        ...protocolConfig,
                        uartParity: e.target.value as UartParity,
                      })
                    }
                  >
                    <option value="none">8N1</option>
                    <option value="even">8E1</option>
                    <option value="odd">8O1</option>
                  </select>
                  <select
                    aria-label="UART idle polarity"
                    value={protocolConfig.uartIdleHigh ? "high" : "low"}
                    onChange={(e) =>
                      onProtocolConfigChange({
                        ...protocolConfig,
                        uartIdleHigh: e.target.value === "high",
                      })
                    }
                  >
                    <option value="high">Idle High</option>
                    <option value="low">Inverted</option>
                  </select>
                </div>
              </>
            )}

            {protocolConfig.protocol === "onewire" && (
              <>
                <span>Device</span>
                <select
                  aria-label="1-Wire device profile"
                  value={protocolConfig.oneWireDs18b20 ? "ds18b20" : "generic"}
                  onChange={(e) => onProtocolConfigChange({
                    ...protocolConfig, oneWireDs18b20: e.target.value === "ds18b20",
                  })}
                >
                  <option value="generic">Generic</option>
                  <option value="ds18b20">DS18B20</option>
                </select>
              </>
            )}

            {protocolConfig.protocol === "ws2812" && (
              <>
                <span>Color</span>
                <select
                  aria-label="LED byte order"
                  value={protocolConfig.ledColorOrder ?? DEFAULT_PROTOCOL_CONFIG.ledColorOrder}
                  onChange={(e) => onProtocolConfigChange({
                    ...protocolConfig, ledColorOrder: e.target.value as LedColorOrder,
                  })}
                >
                  {LED_COLOR_ORDERS.map((order) => <option key={order}>{order}</option>)}
                </select>
              </>
            )}

            {protocolConfig.protocol === "modbus" && (
              <>
                <span>Input</span>
                <select
                  aria-label="Modbus input"
                  value={protocolConfig.modbusDifferential ? "differential" : "logic"}
                  onChange={(e) => onProtocolConfigChange({
                    ...protocolConfig, modbusDifferential: e.target.value === "differential",
                  })}
                >
                  <option value="logic">Logic (UART / RXD)</option>
                  <option value="differential">RS-485 pair</option>
                </select>
                <ModbusBaudControl
                  baud={protocolConfig.modbusBaud ?? DEFAULT_PROTOCOL_CONFIG.modbusBaud}
                  auto={protocolConfig.modbusAutoBaud === true}
                  detectedBaud={protocolResult?.detectedBaud ?? null}
                  onChange={(modbusBaud, modbusAutoBaud) => onProtocolConfigChange({
                    ...protocolConfig, modbusBaud, modbusAutoBaud,
                  })}
                />
                <span>Frame</span>
                <div className="math-inline">
                  <select
                    aria-label="Modbus framing"
                    value={protocolConfig.modbusFraming ?? DEFAULT_PROTOCOL_CONFIG.modbusFraming}
                    onChange={(e) => onProtocolConfigChange({
                      ...protocolConfig, modbusFraming: e.target.value as ModbusFraming,
                    })}
                  >
                    {MODBUS_FRAMINGS.map((frame) => <option key={frame}>{frame}</option>)}
                  </select>
                  <select
                    aria-label="Modbus idle polarity"
                    value={protocolConfig.modbusIdleHigh !== false ? "high" : "low"}
                    onChange={(e) => onProtocolConfigChange({
                      ...protocolConfig, modbusIdleHigh: e.target.value === "high",
                    })}
                  >
                    <option value="high">Idle High</option>
                    <option value="low">Inverted</option>
                  </select>
                </div>
              </>
            )}

            {protocolConfig.protocol === "spi" && (
              <>
                <span>SPI</span>
                <div className="math-inline">
                  <select
                    aria-label="SPI mode"
                    value={String(protocolConfig.spiMode)}
                    onChange={(e) =>
                      onProtocolConfigChange({
                        ...protocolConfig,
                        spiMode: Number.parseInt(e.target.value, 10) as SpiMode,
                      })
                    }
                  >
                    <option value="0">Mode 0 (Rise)</option>
                    <option value="1">Mode 1 (Fall)</option>
                    <option value="2">Mode 2 (Fall)</option>
                    <option value="3">Mode 3 (Rise)</option>
                  </select>
                  <select
                    aria-label="SPI bit order"
                    value={protocolConfig.spiBitOrder}
                    onChange={(e) =>
                      onProtocolConfigChange({
                        ...protocolConfig,
                        spiBitOrder: e.target.value as SpiBitOrder,
                      })
                    }
                  >
                    <option value="msb">MSB</option>
                    <option value="lsb">LSB</option>
                  </select>
                </div>
              </>
            )}

            <span>Thr</span>
            <div className="math-inline">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={protocolConfig.autoThreshold}
                  onChange={(e) => {
                    const autoThreshold = e.target.checked;
                    if (!autoThreshold && protocolResult) {
                      onProtocolConfigChange({
                        ...protocolConfig,
                        autoThreshold: false,
                        thresholdCh1V: protocolResult.thresholdCh1V ?? protocolConfig.thresholdCh1V,
                        thresholdCh2V: protocolResult.thresholdCh2V ?? protocolConfig.thresholdCh2V,
                        modbusThresholdV: protocolResult.thresholdDifferentialV ?? protocolConfig.modbusThresholdV,
                      });
                    } else {
                      onProtocolConfigChange({ ...protocolConfig, autoThreshold });
                    }
                  }}
                />
                Auto
              </label>
              {protocolConfig.autoThreshold ? (
                <span className="status-mono">
                  {protocolResult?.thresholdDifferentialV !== undefined
                    ? `Δ:${formatVolts(protocolResult.thresholdDifferentialV)}` : ""}
                  {protocolResult?.thresholdCh1V !== null && protocolResult?.thresholdCh1V !== undefined
                    ? `1:${formatVolts(protocolResult.thresholdCh1V)}`
                    : ""}
                  {protocolResult?.thresholdCh1V !== null &&
                  protocolResult?.thresholdCh2V !== null &&
                  protocolResult
                    ? " "
                    : ""}
                  {protocolResult?.thresholdCh2V !== null && protocolResult?.thresholdCh2V !== undefined
                    ? `2:${formatVolts(protocolResult.thresholdCh2V)}`
                    : ""}
                </span>
              ) : protocolConfig.protocol === "modbus" && protocolConfig.modbusDifferential ? (
                <input
                  type="number"
                  step="any"
                  aria-label="Differential threshold voltage"
                  value={Number((protocolConfig.modbusThresholdV ?? DEFAULT_PROTOCOL_CONFIG.modbusThresholdV).toPrecision(3))}
                  onChange={(e) => {
                    const modbusThresholdV = e.target.valueAsNumber;
                    if (Number.isFinite(modbusThresholdV)) onProtocolConfigChange({ ...protocolConfig, modbusThresholdV });
                  }}
                />
              ) : (
                <>
                  <input
                    type="number"
                    step="any"
                    aria-label="CH1 threshold voltage"
                    title="CH1 logic threshold (V)"
                    value={Number(protocolConfig.thresholdCh1V.toPrecision(3))}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      if (Number.isFinite(v)) {
                        onProtocolConfigChange({ ...protocolConfig, thresholdCh1V: v });
                      }
                    }}
                  />
                  {(protocolConfig.protocol === "i2c" ||
                    protocolConfig.protocol === "spi" ||
                    protocolConfig.channel === "ch2") && (
                    <input
                      type="number"
                      step="any"
                      aria-label="CH2 threshold voltage"
                      title="CH2 logic threshold (V)"
                      value={Number(protocolConfig.thresholdCh2V.toPrecision(3))}
                      onChange={(e) => {
                        const v = Number.parseFloat(e.target.value);
                        if (Number.isFinite(v)) {
                          onProtocolConfigChange({ ...protocolConfig, thresholdCh2V: v });
                        }
                      }}
                    />
                  )}
                </>
              )}
            </div>
          </div>

          {protocolResult && (
            <div style={{ marginTop: 7 }}>
              <div className="readout-row status-mono" style={{ marginBottom: 4 }}>
                <span>{protocolResult.summary}</span>
                {protocolResult.fromEnvelope && (
                  <span title="Decoded from 300-column 2048 B Gallery screenshot">300px GAL</span>
                )}
              </div>

              {protocolResult.warning && (
                <div className="meta-note" style={{ marginBottom: 4 }}>
                  {protocolResult.warning}
                </div>
              )}

              {protocolResult.textPreview && (
                <div className="proto-preview" title="Decoded text / hex sequence">
                  <span>{protocolResult.textPreview}</span>
                  <button
                    type="button"
                    className="ghost"
                    title="Copy preview text"
                    onClick={() =>
                      copyTextWithFeedback(protocolResult.textPreview ?? "", "preview")
                    }
                  >
                    {copiedTag === "preview" ? "Copied ✓" : "Copy"}
                  </button>
                </div>
              )}

              {protocolResult.items.length > 0 && (
                <>
                  <div className="proto-copy-bar">
                    <button
                      type="button"
                      title="Copy decoded values to clipboard"
                      onClick={() =>
                        copyTextWithFeedback(
                          formatDecodedForCopy(protocolResult, "values" satisfies DecodedCopyFormat),
                          "values",
                        )
                      }
                    >
                      {copiedTag === "values" ? "Copied ✓" : "Copy Values"}
                    </button>
                    {protocolResult.items.some((item) => item.bytes?.length || (item.value !== undefined && item.kind !== "pwm")) && (
                      <button
                        type="button"
                        title="Copy decoded bytes as space-separated hex"
                        onClick={() =>
                          copyTextWithFeedback(
                            formatDecodedForCopy(protocolResult, "hex" satisfies DecodedCopyFormat),
                            "hex",
                          )
                        }
                      >
                        {copiedTag === "hex" ? "Copied ✓" : "Copy Hex"}
                      </button>
                    )}
                    <button
                      type="button"
                      title="Copy full timestamped decode table (TSV)"
                      onClick={() =>
                        copyTextWithFeedback(
                          formatDecodedForCopy(protocolResult, "table" satisfies DecodedCopyFormat),
                          "table",
                        )
                      }
                    >
                      {copiedTag === "table" ? "Copied ✓" : "Copy Table"}
                    </button>
                  </div>

                  <div className="proto-list" role="list" aria-label="Decoded packets">
                    {protocolResult.items.slice(0, 120).map((item) => (
                      <div key={item.index} className={`proto-row-wrap kind-${item.kind}`} data-direction={item.direction}>
                        <button
                          type="button"
                          className={`proto-row-main${item.modbus ? " proto-row-modbus" : ""}`}
                          aria-label={item.modbus ? `${formatTime(item.startTimeS)} · ${item.detail}` : undefined}
                          title={item.modbus ? item.detail : "Click to zoom viewport onto this packet"}
                          onClick={() => onFocusTimeRange(item.startUnitX, item.endUnitX)}
                        >
                          <span className="proto-time">{formatTime(item.startTimeS)}</span>
                          {item.modbus ? <ModbusPacketFields packet={item.modbus} direction={item.direction} /> : (
                            <span className="proto-row-value">
                              {item.swatch && (
                                <span
                                  aria-hidden="true"
                                  className="proto-color-swatch"
                                  style={{ backgroundColor: item.swatch }}
                                />
                              )}
                              <span className="proto-val" title={item.detail}>{item.detail}</span>
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          className="ghost proto-row-copy"
                          aria-label={`Copy ${item.label}`}
                          title={`Copy "${item.label}"`}
                          onClick={() => copyTextWithFeedback(item.label, `item-${item.index}`)}
                        >
                          {copiedTag === `item-${item.index}` ? "✓" : "⧉"}
                        </button>
                      </div>
                    ))}
                    {protocolResult.items.length > 120 && (
                      <div className="meta-note">
                        Showing first 120 of {protocolResult.items.length} decoded events.
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
          </>
          )}
        </section>
      )}

      {/* Interactive Measurement Cursors */}
      <section className={`panel-section ${cursorsOpen ? "" : "collapsed"}`} data-help="viewport-cursors">
        <h3>
          <button
            type="button"
            className="panel-toggle-btn"
            aria-expanded={cursorsOpen}
            title={cursorsOpen ? "Collapse Measurement Cursors panel" : "Expand Measurement Cursors panel"}
            onClick={() => setCursorsOpen((v) => !v)}
          >
            <span className="panel-chevron" aria-hidden="true">
              {cursorsOpen ? "▾" : "▸"}
            </span>
            <span className="pink-dot">Measurement Cursors</span>
            {!cursorsOpen && anyCursorEnabled && (
              <span className="panel-collapsed-badge">
                {[cursors.xEnabled ? "X" : null, cursors.yEnabled ? "Y" : null]
                  .filter(Boolean)
                  .join("+")}
              </span>
            )}
          </button>
        </h3>

        {cursorsOpen && (
        <div className="cursor-controls">
        <label className="check-label">
          <input
            type="checkbox"
            checked={cursors.xEnabled}
            onChange={(e) => onCursorsChange({ ...cursors, xEnabled: e.target.checked })}
          />
          {isXy
            ? `Cursor X (${xyXName} Voltage)`
            : isFft
              ? "Cursor X (Frequency)"
              : "Cursor X (Time)"}
        </label>
        {cursors.xEnabled && (
          <>
          <DualRangeSlider
            lo={Math.min(cursors.x1, cursors.x2)}
            hi={Math.max(cursors.x1, cursors.x2)}
            onChange={(lo, hi) => onCursorsChange({ ...cursors, x1: lo, x2: hi })}
          />
          <div className="readout-list" style={{ marginBottom: 8 }}>
            {isXy ? (
              <>
                <div className="readout-row">
                  <span className={xySwapAxes ? "ch2-dot" : "ch1-dot"}>X1 / X2</span>
                  <span>
                    {formatVolts(xyX1V)} / {formatVolts(xyX2V)}
                  </span>
                </div>
                <div className="readout-row">
                  <span className="k">ΔX ({xyXName})</span>
                  <span>{formatVolts(xyDvX)}</span>
                </div>
              </>
            ) : isFft && fftResult ? (
              (() => {
                const f1 = fftUnitXToFreq(cursors.x1, fftResult);
                const f2 = fftUnitXToFreq(cursors.x2, fftResult);
                const df = Math.abs(f2 - f1);
                const s1Ch1 = sampleFftAtUnitX(fftResult.ch1, cursors.x1, fftResult);
                const s2Ch1 = sampleFftAtUnitX(fftResult.ch1, cursors.x2, fftResult);
                const s1Ch2 = sampleFftAtUnitX(fftResult.ch2, cursors.x1, fftResult);
                const s2Ch2 = sampleFftAtUnitX(fftResult.ch2, cursors.x2, fftResult);
                return (
                  <>
                    <div className="readout-row">
                      <span className="k">f1 / f2</span>
                      <span>
                        {formatFreq(f1)} / {formatFreq(f2)}
                      </span>
                    </div>
                    <div className="readout-row">
                      <span className="k">Δf</span>
                      <span>{formatFreq(df)}</span>
                    </div>
                    {s1Ch1 && s2Ch1 && (
                      <div className="readout-row">
                        <span className="ch1-dot">CH1 @ f</span>
                        <span>
                          {formatFftValue(s1Ch1.value, fftConfig.unit)} →{" "}
                          {formatFftValue(s2Ch1.value, fftConfig.unit)} (Δ{" "}
                          {formatFftDelta(s2Ch1.value - s1Ch1.value, fftConfig.unit)})
                        </span>
                      </div>
                    )}
                    {s1Ch2 && s2Ch2 && (
                      <div className="readout-row">
                        <span className="ch2-dot">CH2 @ f</span>
                        <span>
                          {formatFftValue(s1Ch2.value, fftConfig.unit)} →{" "}
                          {formatFftValue(s2Ch2.value, fftConfig.unit)} (Δ{" "}
                          {formatFftDelta(s2Ch2.value - s1Ch2.value, fftConfig.unit)})
                        </span>
                      </div>
                    )}
                  </>
                );
              })()
            ) : (
              <>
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
                {mathTraces.map((mt) => {
                  const p1 = sampleMathAtUnitX(mt, cursors.x1);
                  const p2 = sampleMathAtUnitX(mt, cursors.x2);
                  if (!p1 || !p2) return null;
                  const color = resolveMathTraceColor(mt.color, mt.slotIndex, theme).hex;
                  return (
                    <div key={mt.id} className="readout-row">
                      <span className="math-dot" style={{ color }}>
                        {mt.name} @ X
                      </span>
                      <span>
                        {formatMathValue(p1.value, mt.unit)} → {formatMathValue(p2.value, mt.unit)}{" "}
                        (Δ {formatMathValue(p2.value - p1.value, mt.unit)})
                      </span>
                    </div>
                  );
                })}
              </>
            )}
          </div>
          </>
        )}

        <label className="check-label">
          <input
            type="checkbox"
            checked={cursors.yEnabled}
            onChange={(e) => onCursorsChange({ ...cursors, yEnabled: e.target.checked })}
          />
          {isXy
            ? `Cursor Y (${xyYName} Voltage)`
            : isFft
              ? `Cursor Y (${fftResult?.unitLabel ?? "dBV"})`
              : "Cursor Y (Voltage)"}
        </label>
        {cursors.yEnabled && (
          <>
          <DualRangeSlider
            lo={Math.min(cursors.y1, cursors.y2)}
            hi={Math.max(cursors.y1, cursors.y2)}
            onChange={(lo, hi) => onCursorsChange({ ...cursors, y1: lo, y2: hi })}
          />
          <div className="readout-list">
            {isXy ? (
              <>
                <div className="readout-row">
                  <span className={xySwapAxes ? "ch1-dot" : "ch2-dot"}>Y1 / Y2</span>
                  <span>
                    {formatVolts(xyY1V)} / {formatVolts(xyY2V)}
                  </span>
                </div>
                <div className="readout-row">
                  <span className="k">ΔY ({xyYName})</span>
                  <span>{formatVolts(xyDvY)}</span>
                </div>
                {cursors.xEnabled && xyDvX > 1e-12 && (
                  <div className="readout-row">
                    <span className="k">Slope ΔY/ΔX</span>
                    <span>{(xyDvY / xyDvX).toPrecision(4)} V/V</span>
                  </div>
                )}
              </>
            ) : isFft && fftResult ? (
              (() => {
                const v1 = fftUnitYToValue(cursors.y1, fftResult);
                const v2 = fftUnitYToValue(cursors.y2, fftResult);
                return (
                  <>
                    <div className="readout-row">
                      <span className="k">Y1 / Y2</span>
                      <span>
                        {formatFftValue(v1, fftConfig.unit)} / {formatFftValue(v2, fftConfig.unit)}
                      </span>
                    </div>
                    <div className="readout-row">
                      <span className="k">Δ Level</span>
                      <span>{formatFftDelta(Math.abs(v2 - v1), fftConfig.unit)}</span>
                    </div>
                  </>
                );
              })()
            ) : (
              <>
                {(!capture || capture.ch1) && (
                  <div className="readout-row">
                    <span className="ch1-dot">CH1 ΔV</span>
                    <span>
                      {formatVolts(dvCh1)} ({formatVolts(y1Ch1)} / {formatVolts(y2Ch1)})
                    </span>
                  </div>
                )}
                {capture?.ch2 && (
                  <div className="readout-row">
                    <span className="ch2-dot">CH2 ΔV</span>
                    <span>
                      {formatVolts(dvCh2)} ({formatVolts(y1Ch2)} / {formatVolts(y2Ch2)})
                    </span>
                  </div>
                )}
                {mathTraces.map((mt) => {
                  const y1M = unitYToMathValue(cursors.y1, mt.scalePerDiv, mt.offset);
                  const y2M = unitYToMathValue(cursors.y2, mt.scalePerDiv, mt.offset);
                  const dvM = Math.abs(y2M - y1M);
                  const color = resolveMathTraceColor(mt.color, mt.slotIndex, theme).hex;
                  return (
                    <div key={mt.id} className="readout-row">
                      <span className="math-dot" style={{ color }}>
                        {mt.name} Δ
                      </span>
                      <span>
                        {formatMathValue(dvM, mt.unit)} ({formatMathValue(y1M, mt.unit)} /{" "}
                        {formatMathValue(y2M, mt.unit)})
                      </span>
                    </div>
                  );
                })}
              </>
            )}
          </div>
          </>
        )}
        </div>
        )}
      </section>

      {/* Cursor-Gated Measurements (strictly between X1–X2) */}
      {(gatedCh1 || gatedCh2) && (
        <section className="panel-section">
          <h3>
            <span className="pink-dot">Gated (X1–X2)</span>
            <span>{(gatedCh1 ?? gatedCh2)!.sampleCount.toLocaleString()} pts</span>
          </h3>
          <table className="meas-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="ch1">CH1</th>
                {gatedCh2 && <th className="ch2">CH2</th>}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Span</td>
                <td>{gatedCh1 ? formatTime(gatedCh1.spanS) : "—"}</td>
                {gatedCh2 && <td>{formatTime(gatedCh2.spanS)}</td>}
              </tr>
              <tr>
                <td>Vpp</td>
                <td>{gatedCh1 ? formatVolts(gatedCh1.pkPkV) : "—"}</td>
                {gatedCh2 && <td>{formatVolts(gatedCh2.pkPkV)}</td>}
              </tr>
              <tr>
                <td>RMS</td>
                <td>{gatedCh1 ? formatVolts(gatedCh1.rmsV) : "—"}</td>
                {gatedCh2 && <td>{formatVolts(gatedCh2.rmsV)}</td>}
              </tr>
              <tr>
                <td>Mean</td>
                <td>{gatedCh1 ? formatVolts(gatedCh1.meanV) : "—"}</td>
                {gatedCh2 && <td>{formatVolts(gatedCh2.meanV)}</td>}
              </tr>
              <tr>
                <td>Max</td>
                <td>{gatedCh1 ? formatVolts(gatedCh1.maxV) : "—"}</td>
                {gatedCh2 && <td>{formatVolts(gatedCh2.maxV)}</td>}
              </tr>
              <tr>
                <td>Min</td>
                <td>{gatedCh1 ? formatVolts(gatedCh1.minV) : "—"}</td>
                {gatedCh2 && <td>{formatVolts(gatedCh2.minV)}</td>}
              </tr>
              <tr>
                <td>Freq</td>
                <td>{gatedCh1 ? formatFreq(gatedCh1.freqHz) : "—"}</td>
                {gatedCh2 && <td>{formatFreq(gatedCh2.freqHz)}</td>}
              </tr>
              <tr>
                <td>Period</td>
                <td>{gatedCh1 ? formatTime(gatedCh1.periodS) : "—"}</td>
                {gatedCh2 && <td>{formatTime(gatedCh2.periodS)}</td>}
              </tr>
              <tr>
                <td>+Duty</td>
                <td>{gatedCh1 ? formatDuty(gatedCh1.dutyPct) : "—"}</td>
                {gatedCh2 && <td>{formatDuty(gatedCh2.dutyPct)}</td>}
              </tr>
              <tr>
                <td>+Pulses</td>
                <td>{gatedCh1 && Number.isFinite(gatedCh1.pulseCount) ? gatedCh1.pulseCount : "—"}</td>
                {gatedCh2 && <td>{Number.isFinite(gatedCh2.pulseCount) ? gatedCh2.pulseCount : "—"}</td>}
              </tr>
              <tr>
                <td>Rise 10–90%</td>
                <td>{gatedCh1 ? formatTime(gatedCh1.riseTimeS) : "—"}</td>
                {gatedCh2 && <td>{formatTime(gatedCh2.riseTimeS)}</td>}
              </tr>
              <tr>
                <td>Fall 90–10%</td>
                <td>{gatedCh1 ? formatTime(gatedCh1.fallTimeS) : "—"}</td>
                {gatedCh2 && <td>{formatTime(gatedCh2.fallTimeS)}</td>}
              </tr>
            </tbody>
          </table>
        </section>
      )}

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
            {capture.timing && capture.kind !== "live-envelope" && (
              <div className="readout-row">
                <span className="k">Sample rate</span>
                <span>{formatSampleRate(1 / capture.timing.stepS)}</span>
              </div>
            )}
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
        <section className={`panel-section ${autoMeasOpen ? "" : "collapsed"}`} data-help="inspector-measurements">
          <h3>
            <button
              type="button"
              className="panel-toggle-btn"
              aria-expanded={autoMeasOpen}
              title={autoMeasOpen ? "Collapse Auto-Measurements panel" : "Expand Auto-Measurements panel"}
              onClick={() => setAutoMeasOpen((v) => !v)}
            >
              <span className="panel-chevron" aria-hidden="true">
                {autoMeasOpen ? "▾" : "▸"}
              </span>
              <span>Auto-Measurements</span>
            </button>
            <label
              className="check-label"
              style={{ textTransform: "none", letterSpacing: 0 }}
              title="Show or hide big measurement readouts above the waveform"
            >
              <input
                type="checkbox"
                checked={showBigReadouts}
                onChange={(e) => onToggleBigReadouts(e.target.checked)}
              />
              Readouts
            </label>
          </h3>
          {autoMeasOpen && (
          <table className="meas-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="ch1">CH1{ch1EresMeas ? " (ERES)" : ""}</th>
                {m2 && <th className="ch2">CH2{ch2EresMeas ? " (ERES)" : ""}</th>}
              </tr>
            </thead>
            <tbody>
              {ALL_METRICS.map((def) => {
                const pinned = pinnedMetrics.includes(def.key);
                return (
                  <tr
                    key={def.key}
                    className={`meas-row ${pinned ? "pinned" : ""}`}
                    onClick={() => onTogglePinnedMetric(def.key)}
                    title={
                      pinned
                        ? `Unpin ${def.label} from big readouts`
                        : `Pin ${def.label} to big readouts`
                    }
                  >
                    <td>
                      <span className="pin-star">{pinned ? "★" : "☆"}</span> {def.label}
                    </td>
                    <td>{formatMetricValue(def.key, m1)}</td>
                    {m2 && <td>{formatMetricValue(def.key, m2)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          )}
        </section>
      )}
    </aside>
  );
}
