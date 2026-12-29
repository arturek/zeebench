import { useEffect, useMemo, useRef, useState } from "react";
import {
  DMM_SHUNT_PRESETS,
  applyDmmTare,
  computeDmmShuntDerived,
  computeNumericStats,
  formatDmmDbm,
  formatDmmLcdValue,
  formatDmmMetricValue,
  formatDmmPower,
  formatDmmResistance,
  isTareAppliedToUnit,
  ohmsToInputString,
  parseShuntInputToOhms,
  pickShuntInputUnit,
  type DmmPlotMetric,
  type DmmShuntConfig,
  type DmmShuntUnit,
  type DmmTareState,
} from "../model/dmm-math.ts";
import {
  formatDmmSiValue,
  type DmmBaseUnit,
  type DmmPrefix,
  type DmmReading,
} from "../parsers/fs9922.ts";
import { normalizeCanvasFontScale } from "../plot/scope-canvas.ts";

export type DmmWindowSec = 60 | 300 | 0; // 0 = All

export interface DmmViewProps {
  connected: boolean;
  streaming: boolean;
  probing: boolean;
  sourceMode?: "2400" | "framed";
  currentBaud: number;
  latest: DmmReading | null;
  history: readonly DmmReading[];
  uiHold: boolean;
  tare: DmmTareState;
  shunt: DmmShuntConfig;
  theme: "dark" | "light";
  ch1Color?: string | null;
  canvasFontScale?: number;
  onToggleUiHold: () => void;
  onTareChange: (next: DmmTareState) => void;
  onShuntChange: (next: DmmShuntConfig) => void;
  onClearHistory: () => void;
  onExportCsv: () => void;
  onStartLiveDmm: () => void;
  onBackToScope: () => void;
  pipAvailable?: boolean;
  onOpenPip?: () => void;
}

const SI_PREFIX_OPTIONS: readonly { prefix: DmmPrefix; scale: number }[] = [
  { prefix: "n", scale: 1e-9 },
  { prefix: "µ", scale: 1e-6 },
  { prefix: "m", scale: 1e-3 },
  { prefix: "", scale: 1 },
  { prefix: "k", scale: 1e3 },
  { prefix: "M", scale: 1e6 },
];

function unitSupportsSiPrefix(unit: DmmBaseUnit): boolean {
  return unit === "V" || unit === "A" || unit === "Ω" || unit === "Hz" || unit === "F";
}

function prefixToScale(prefix: DmmPrefix): number {
  return SI_PREFIX_OPTIONS.find((p) => p.prefix === prefix)?.scale ?? 1;
}

function pickPrefixForSi(val: number, unit: DmmBaseUnit): DmmPrefix {
  if (!unitSupportsSiPrefix(unit) || !Number.isFinite(val)) return "";
  const abs = Math.abs(val);
  if (abs === 0) return "";
  if (abs >= 1e6) return "M";
  if (abs >= 1e3) return "k";
  if (abs >= 1) return "";
  if (abs >= 1e-3) return "m";
  if (abs >= 1e-6) return "µ";
  return "n";
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
}

export function DmmView({
  connected,
  streaming,
  probing,
  sourceMode = "2400",
  currentBaud,
  latest,
  history,
  uiHold,
  tare,
  shunt,
  theme,
  ch1Color,
  canvasFontScale = 1,
  onToggleUiHold,
  onTareChange,
  onShuntChange,
  onClearHistory,
  onExportCsv,
  onStartLiveDmm,
  onBackToScope,
  pipAvailable = false,
  onOpenPip,
}: DmmViewProps) {
  const [windowSec, setWindowSec] = useState<DmmWindowSec>(60);
  const [plotMetric, setPlotMetric] = useState<DmmPlotMetric>("primary");
  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [chartSize, setChartSize] = useState({ width: 640, height: 220 });

  // Local draft state for manual Tare offset input
  const tareTargetUnit: DmmBaseUnit = latest?.baseUnit || tare.unit || "Ω";
  const [tarePrefix, setTarePrefix] = useState<DmmPrefix>(() =>
    pickPrefixForSi(tare.referenceSi, tareTargetUnit),
  );
  const [tareDraft, setTareDraft] = useState<string>(() => {
    if (!tare.enabled) return "";
    const pref = pickPrefixForSi(tare.referenceSi, tareTargetUnit);
    return Number((tare.referenceSi / prefixToScale(pref)).toPrecision(6)).toString();
  });

  // Sync manual Tare draft whenever tare reference/enabled changes externally
  useEffect(() => {
    if (!tare.enabled) {
      setTareDraft("");
      return;
    }
    const unit = tare.unit || tareTargetUnit;
    const pref = pickPrefixForSi(tare.referenceSi, unit);
    setTarePrefix(pref);
    const scaled = tare.referenceSi / prefixToScale(pref);
    setTareDraft(Number.isFinite(scaled) ? Number(scaled.toPrecision(6)).toString() : "");
  }, [tare.enabled, tare.referenceSi, tare.unit, tareTargetUnit]);

  // Local draft state for Shunt / Load resistance input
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

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(240, Math.floor(entry.contentRect.width));
      const h = Math.max(150, Math.floor(entry.contentRect.height));
      setChartSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h },
      );
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Apply Software Relative (Δ / Tare) to latest reading
  const latestTare = useMemo(
    () =>
      latest
        ? applyDmmTare(latest, tare)
        : { applied: false, unitMismatch: false, effectiveSi: null, deltaPct: null },
    [latest, tare],
  );

  // Shunt / Load derived calculations on latest effective (post-tare) reading
  const latestShunt = useMemo(() => {
    if (!shunt.enabled || !latest) return null;
    return computeDmmShuntDerived(latestTare.effectiveSi, latest.baseUnit, shunt.resistanceOhms);
  }, [latest, latestTare.effectiveSi, shunt.enabled, shunt.resistanceOhms]);

  // Extract contiguous trailing series matching the latest reading's base unit
  const contiguousSeries = useMemo(() => {
    if (history.length === 0) return [];
    const targetUnit = history[history.length - 1]?.baseUnit ?? "";
    const sameUnit: DmmReading[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const r = history[i];
      if (!r || r.baseUnit !== targetUnit) break;
      sameUnit.push(r);
    }
    sameUnit.reverse();
    return sameUnit;
  }, [history]);

  const seriesUnit: DmmBaseUnit =
    contiguousSeries[contiguousSeries.length - 1]?.baseUnit ?? latest?.baseUnit ?? "";
  const seriesTareApplied = isTareAppliedToUnit(tare, seriesUnit);

  // Compute effective (post-tare) values for the contiguous series
  const effectiveSeries = useMemo(() => {
    return contiguousSeries.map((r) => ({
      timestampMs: r.timestampMs,
      baseUnit: r.baseUnit,
      effectiveSi: applyDmmTare(r, tare).effectiveSi,
    }));
  }, [contiguousSeries, tare]);

  // Session Min/Max/Avg over effective (post-tare) contiguous series
  const primaryStats = useMemo(() => {
    if (effectiveSeries.length === 0) return null;
    const stats = computeNumericStats(effectiveSeries.map((p) => p.effectiveSi));
    if (!stats) return null;
    return { ...stats, baseUnit: seriesUnit };
  }, [effectiveSeries, seriesUnit]);

  // Derived Shunt/Power session stats when calculator is active on V or A
  const shuntSeriesStats = useMemo(() => {
    if (!shunt.enabled || (seriesUnit !== "V" && seriesUnit !== "A")) return null;
    const derivedList = effectiveSeries.map((p) =>
      computeDmmShuntDerived(p.effectiveSi, p.baseUnit, shunt.resistanceOhms),
    );
    return {
      current: computeNumericStats(derivedList.map((d) => d.currentA)),
      voltage: computeNumericStats(derivedList.map((d) => d.voltageV)),
      power: computeNumericStats(derivedList.map((d) => d.powerW)),
    };
  }, [effectiveSeries, seriesUnit, shunt.enabled, shunt.resistanceOhms]);

  // Determine available trend plot metrics based on active mode & calculator
  const shuntCalcApplicable =
    shunt.enabled && (seriesUnit === "V" || seriesUnit === "A");

  const effectivePlotMetric: DmmPlotMetric = useMemo(() => {
    if (!shuntCalcApplicable) return "primary";
    if (seriesUnit === "V" && (plotMetric === "current" || plotMetric === "power")) {
      return plotMetric;
    }
    if (seriesUnit === "A" && (plotMetric === "voltage" || plotMetric === "power")) {
      return plotMetric;
    }
    return "primary";
  }, [plotMetric, seriesUnit, shuntCalcApplicable]);

  // Windowed series for the HiDPI trend chart
  const chartSeries = useMemo(() => {
    if (effectiveSeries.length === 0) return [];
    const windowed =
      windowSec === 0
        ? effectiveSeries
        : (() => {
            const lastTs = effectiveSeries[effectiveSeries.length - 1]?.timestampMs ?? Date.now();
            const cutoff = lastTs - windowSec * 1000;
            return effectiveSeries.filter((p) => p.timestampMs >= cutoff);
          })();

    const pts: Array<{ timestampMs: number; value: number }> = [];
    for (const p of windowed) {
      if (p.effectiveSi === null || !Number.isFinite(p.effectiveSi)) continue;
      let val: number | null = p.effectiveSi;
      if (effectivePlotMetric !== "primary") {
        const d = computeDmmShuntDerived(p.effectiveSi, p.baseUnit, shunt.resistanceOhms);
        if (effectivePlotMetric === "current") val = d.currentA;
        else if (effectivePlotMetric === "voltage") val = d.voltageV;
        else if (effectivePlotMetric === "power") val = d.powerW;
      }
      if (val !== null && Number.isFinite(val)) {
        pts.push({ timestampMs: p.timestampMs, value: val });
      }
    }
    return pts;
  }, [effectivePlotMetric, effectiveSeries, shunt.resistanceOhms, windowSec]);

  const chartUnit: DmmBaseUnit | "W" =
    effectivePlotMetric === "current"
      ? "A"
      : effectivePlotMetric === "voltage"
        ? "V"
        : effectivePlotMetric === "power"
          ? "W"
          : seriesUnit;

  // Sample rate over last ~10 readings
  const sampleHz = useMemo(() => {
    if (history.length < 2) return null;
    const tail = history.slice(-10);
    const first = tail[0];
    const last = tail[tail.length - 1];
    if (!first || !last) return null;
    const dt = (last.timestampMs - first.timestampMs) / 1000;
    return dt > 0.05 ? (tail.length - 1) / dt : null;
  }, [history]);

  // Draw HiDPI trend chart
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = chartSize;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isLight = theme === "light";
    const bg = isLight ? "#ffffff" : "#06090d";
    const grid = isLight ? "#e2e8f0" : "#1c2430";
    const border = isLight ? "#cbd5e1" : "#334155";
    const textMuted = isLight ? "#475569" : "#94a3b8";
    const zeroLineColor = isLight ? "rgba(100, 116, 139, 0.55)" : "rgba(148, 163, 184, 0.45)";

    let trace: string;
    let fill: string;
    if (effectivePlotMetric === "power") {
      trace = isLight ? "#7c3aed" : "#c084fc";
      fill = isLight ? "rgba(124, 58, 237, 0.12)" : "rgba(192, 132, 252, 0.12)";
    } else if (effectivePlotMetric === "current" || effectivePlotMetric === "voltage") {
      trace = isLight ? "#0284c7" : "#22d3ee";
      fill = isLight ? "rgba(2, 132, 199, 0.12)" : "rgba(34, 211, 238, 0.12)";
    } else {
      trace = ch1Color ?? (isLight ? "#d97706" : "#e8e800");
      fill = isLight ? "rgba(217, 119, 6, 0.12)" : "rgba(232, 232, 0, 0.10)";
    }

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const fs = normalizeCanvasFontScale(canvasFontScale);
    const padL = Math.round(78 * fs);
    const padR = 16;
    const padT = 14;
    const padB = Math.round(26 * fs);
    const plotW = Math.max(40, width - padL - padR);
    const plotH = Math.max(40, height - padT - padB);

    // Gridlines (4 horizontal, 6 vertical)
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = Math.round(padT + (plotH * i) / 4) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
    }
    for (let i = 0; i <= 6; i++) {
      const x = Math.round(padL + (plotW * i) / 6) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
    }

    ctx.strokeStyle = border;
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW, plotH);

    if (chartSeries.length === 0) {
      ctx.fillStyle = textMuted;
      ctx.font = "12px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        connected
          ? "Waiting for numeric FS9922 readings (press Shift + DMM on scope)…"
          : "Connect scope via WebUSB and switch to fullscreen DMM mode (Shift + DMM)",
        padL + plotW / 2,
        padT + plotH / 2,
      );
      return;
    }

    let vMin = Number.POSITIVE_INFINITY;
    let vMax = Number.NEGATIVE_INFINITY;
    for (const p of chartSeries) {
      if (p.value < vMin) vMin = p.value;
      if (p.value > vMax) vMax = p.value;
    }
    if (vMin === vMax) {
      const pad = Math.abs(vMin) > 1e-12 ? Math.abs(vMin) * 0.05 : 0.1;
      vMin -= pad;
      vMax += pad;
    } else {
      const span = vMax - vMin;
      vMin -= span * 0.08;
      vMax += span * 0.08;
    }

    const tEnd = chartSeries[chartSeries.length - 1]!.timestampMs;
    const tStart =
      windowSec > 0
        ? Math.min(chartSeries[0]!.timestampMs, tEnd - windowSec * 1000)
        : chartSeries[0]!.timestampMs;
    const tSpan = Math.max(1000, tEnd - tStart);

    const mapX = (t: number): number => padL + ((t - tStart) / tSpan) * plotW;
    const mapY = (v: number): number => padT + (1 - (v - vMin) / (vMax - vMin)) * plotH;

    // Y labels
    ctx.fillStyle = textMuted;
    ctx.font = `${+(11 * fs).toFixed(1)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i++) {
      const frac = i / 4;
      const val = vMax - frac * (vMax - vMin);
      const y = padT + frac * plotH;
      ctx.fillText(formatDmmMetricValue(val, chartUnit), padL - 6, y);
    }

    // X time labels
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= 6; i++) {
      const frac = i / 6;
      const secAgo = ((1 - frac) * tSpan) / 1000;
      const label =
        i === 6
          ? "now"
          : `-${secAgo >= 60 ? `${(secAgo / 60).toFixed(1)}m` : `${Math.round(secAgo)}s`}`;
      ctx.fillText(label, padL + frac * plotW, padT + plotH + 6);
    }

    // Clip to plot box
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL + 1, padT + 1, plotW - 2, plotH - 2);
    ctx.clip();

    // Dashed 0 reference line when plot crosses zero (helpful for Δ / Tare & bipolar DC)
    if (vMin < 0 && vMax > 0) {
      const yZero = Math.round(mapY(0)) + 0.5;
      ctx.save();
      ctx.strokeStyle = zeroLineColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, yZero);
      ctx.lineTo(padL + plotW, yZero);
      ctx.stroke();
      ctx.restore();
    }

    // Area fill (anchored to 0 when crossing zero, else plot bottom)
    const baselineY = vMin < 0 && vMax > 0 ? mapY(0) : padT + plotH;
    ctx.beginPath();
    chartSeries.forEach((p, idx) => {
      const x = mapX(p.timestampMs);
      const y = mapY(p.value);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    const lastPt = chartSeries[chartSeries.length - 1]!;
    const firstPt = chartSeries[0]!;
    ctx.lineTo(mapX(lastPt.timestampMs), baselineY);
    ctx.lineTo(mapX(firstPt.timestampMs), baselineY);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    // Trace stroke
    ctx.beginPath();
    chartSeries.forEach((p, idx) => {
      const x = mapX(p.timestampMs);
      const y = mapY(p.value);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = trace;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Latest point dot
    ctx.beginPath();
    ctx.arc(mapX(lastPt.timestampMs), mapY(lastPt.value), 3.5, 0, Math.PI * 2);
    ctx.fillStyle = trace;
    ctx.fill();

    ctx.restore();
  }, [
    chartSize,
    chartSeries,
    chartUnit,
    theme,
    ch1Color,
    canvasFontScale,
    connected,
    windowSec,
    effectivePlotMetric,
  ]);

  // Handlers for Software Relative (Δ / Tare)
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
    onTareChange({
      enabled: false,
      referenceSi: 0,
      unit: "",
    });
  };

  const commitManualTare = (rawText: string, prefix: DmmPrefix): void => {
    const cleaned = rawText.trim().replace(",", ".");
    if (cleaned.length === 0) {
      handleClearTare();
      return;
    }
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed)) return;
    const scale = unitSupportsSiPrefix(tareTargetUnit) ? prefixToScale(prefix) : 1;
    onTareChange({
      enabled: true,
      referenceSi: parsed * scale,
      unit: tareTargetUnit,
    });
  };

  // Handlers for Shunt / Load Power Calculator
  const handleShuntInputChange = (nextText: string): void => {
    setShuntDraft(nextText);
    const parsed = parseShuntInputToOhms(nextText, shunt.inputUnit);
    if (parsed !== null) {
      onShuntChange({ ...shunt, resistanceOhms: parsed });
    }
  };

  const handleShuntInputBlur = (): void => {
    const parsed = parseShuntInputToOhms(shuntDraft, shunt.inputUnit);
    if (parsed === null) {
      setShuntDraft(ohmsToInputString(shunt.resistanceOhms, shunt.inputUnit));
    } else {
      setShuntDraft(ohmsToInputString(parsed, shunt.inputUnit));
    }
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
    onShuntChange({
      enabled: true,
      resistanceOhms: ohms,
      inputUnit: unit,
    });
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
    onShuntChange({
      enabled: true,
      resistanceOhms: measuredOhmsCandidate,
      inputUnit: unit,
    });
  };

  // LCD display formatting (tared vs raw)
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

  const barPct = latest ? Math.max(0, Math.min(100, (latest.barCount / 60) * 100)) : 0;
  const durationMs =
    history.length >= 2
      ? history[history.length - 1]!.timestampMs - history[0]!.timestampMs
      : 0;
  const deltaSi =
    primaryStats && Number.isFinite(primaryStats.max) && Number.isFinite(primaryStats.min)
      ? primaryStats.max - primaryStats.min
      : Number.NaN;

  const flagItems: Array<{ label: string; active: boolean; warn?: boolean; accent?: boolean }> = [
    { label: "AUTO", active: Boolean(latest?.flags.auto) },
    { label: "DC", active: Boolean(latest?.flags.dc) },
    { label: "AC", active: Boolean(latest?.flags.ac) },
    { label: "HOLD", active: Boolean(latest?.flags.hold) || uiHold },
    { label: "REL", active: Boolean(latest?.flags.rel) },
    { label: "SW Δ", active: latestTare.applied, accent: true },
    { label: "MAX", active: Boolean(latest?.flags.max) },
    { label: "MIN", active: Boolean(latest?.flags.min) },
    { label: "BEEP", active: Boolean(latest?.flags.beep) },
    { label: "DIODE", active: Boolean(latest?.flags.diode) },
    { label: "APO", active: Boolean(latest?.flags.apo) },
    { label: "LOW BAT", active: Boolean(latest?.flags.lowBattery), warn: true },
  ];

  const chartTitle =
    effectivePlotMetric === "current"
      ? `TREND LOG · I = V / ${formatDmmResistance(shunt.resistanceOhms)} (A)`
      : effectivePlotMetric === "voltage"
        ? `TREND LOG · V = I × ${formatDmmResistance(shunt.resistanceOhms)} (V)`
        : effectivePlotMetric === "power"
          ? `TREND LOG · P (${seriesUnit === "V" ? "V²/R" : "I²·R"}, W)`
          : `TREND LOG${seriesUnit ? ` (${seriesTareApplied ? `Δ${seriesUnit}` : seriesUnit})` : ""}`;

  const isFramed = sourceMode === "framed";
  const baudLabel = currentBaud >= 1_000_000 ? `${currentBaud / 1_000_000}M` : `${currentBaud}`;

  return (
    <section className="dmm-workbench" aria-label="Digital Multimeter view" data-help="dmm">
      <div className="dmm-toolbar">
        <div className="dmm-toolbar-left">
          <span className="dmm-title">
            {isFramed ? "DIGITAL MULTIMETER · ZEETWEAK" : "DIGITAL MULTIMETER · FS9922"}
          </span>
          <span className={`badge ${streaming && latest ? "live" : streaming ? "warn" : ""}`}>
            {probing
              ? "Probing 2400 baud…"
              : streaming && latest
                ? isFramed
                  ? `LIVE · ${baudLabel} baud${sampleHz ? ` · ${sampleHz.toFixed(1)} Hz` : ""}`
                  : `LIVE · ${currentBaud} baud${sampleHz ? ` · ${sampleHz.toFixed(1)} Hz` : ""}`
                : streaming
                  ? isFramed
                    ? `POLLING @ ${baudLabel} baud`
                    : `LISTENING @ ${currentBaud} baud`
                  : connected
                    ? "PAUSED · Scope mode"
                    : "OFFLINE"}
          </span>
          {history.length > 0 && (
            <span className="status-mono">
              {history.length.toLocaleString()} samples · {formatDuration(durationMs)}
            </span>
          )}
        </div>

        <div className="dmm-toolbar-right">
          {connected && (!streaming || isFramed) && (
            <button
              className={isFramed ? "" : "primary"}
              onClick={onStartLiveDmm}
              disabled={probing}
              title="Switch CH340 to 2400 baud for fullscreen DMM mode (Shift + DMM)"
            >
              Listen @ 2400
            </button>
          )}
          <button
            className={latestTare.applied ? "active" : ""}
            onClick={handleZeroCurrent}
            disabled={!canZeroLatest}
            title="Capture current reading as Software Relative (Δ / Tare) zero reference"
          >
            {latestTare.applied ? "Δ Re-Zero" : "Δ Zero"}
          </button>
          <button
            className={uiHold ? "active" : ""}
            onClick={onToggleUiHold}
            title="Freeze displayed reading & trend logging without pausing the meter"
          >
            {uiHold ? "Resume" : "Hold"}
          </button>
          <button onClick={onClearHistory} disabled={history.length === 0}>
            Clear Log
          </button>
          <button onClick={onExportCsv} disabled={history.length === 0}>
            Export CSV
          </button>
          {pipAvailable && onOpenPip && (
            <button
              type="button"
              onClick={onOpenPip}
              title="Open floating Picture-in-Picture window"
              data-tour="pip-pop-out"
            >
              Pop out
            </button>
          )}
          <button className="primary" onClick={onBackToScope}>
            ← Back to Scope
          </button>
        </div>
      </div>

      <div className="dmm-main">
        <div className="dmm-readout-card">
          <div className="dmm-mode-row">
            <span className="dmm-mode-label">
              {latest
                ? `${latest.modeLabel}${latestTare.applied ? " · Software Relative (Δ)" : ""}`
                : "Waiting for FS9922 stream"}
            </span>
            <span className="status-mono">
              {latest ? `RAW: ${latest.rawHex}` : "Press Shift + DMM on scope for fullscreen DMM"}
            </span>
          </div>

          <div className={`dmm-lcd ${latest?.overload ? "overload" : ""}`}>
            {lcdDisplay.isDelta && (
              <span className="dmm-delta-tag" title="Software Relative (Δ / Tare) active">
                Δ
              </span>
            )}
            <span className="dmm-value">{lcdDisplay.digits}</span>
            <span className="dmm-unit">{lcdDisplay.unitLabel}</span>
          </div>

          {latestTare.applied && latest && (
            <div className="dmm-rel-subrow" aria-label="Relative tare details">
              <span>
                RAW: <strong>{latest.displayDigits} {latest.unitLabel}</strong>
              </span>
              <span>
                REF (Tare): <strong>{formatDmmSiValue(tare.referenceSi, tare.unit)}</strong>
              </span>
              {latestTare.deltaPct !== null && (
                <span>
                  Δ%:{" "}
                  <strong>
                    {latestTare.deltaPct >= 0 ? "+" : ""}
                    {latestTare.deltaPct.toFixed(2)}%
                  </strong>
                </span>
              )}
            </div>
          )}

          {latestTare.unitMismatch && latest && (
            <div className="dmm-tare-mismatch" role="status">
              <span>
                Software Tare ({formatDmmSiValue(tare.referenceSi, tare.unit)}) applies to{" "}
                <strong>{tare.unit}</strong> only — meter is currently in{" "}
                <strong>{latest.baseUnit}</strong>.
              </span>
              <div className="dmm-tare-mismatch-actions">
                <button onClick={handleZeroCurrent} disabled={!canZeroLatest}>
                  Re-Zero for {latest.baseUnit}
                </button>
                <button onClick={handleClearTare}>Clear Tare</button>
              </div>
            </div>
          )}

          <div className="dmm-flags" role="list" aria-label="Multimeter flags">
            {flagItems.map((f) => (
              <span
                key={f.label}
                role="listitem"
                className={`dmm-flag ${
                  f.active ? (f.warn ? "warn" : f.accent ? "delta" : "on") : ""
                }`}
              >
                {f.label}
              </span>
            ))}
          </div>

          <div className="dmm-bar-wrap" aria-label="Analog bar graph">
            <span className="dmm-bar-sign">{latest?.barNegative ? "−" : "+"}</span>
            <div className="dmm-bar-track">
              <div className="dmm-bar-fill" style={{ width: `${barPct}%` }} />
            </div>
            <span className="dmm-bar-count">{latest ? `${latest.barCount}/60` : "0/60"}</span>
          </div>
        </div>

        {/* Bench Math: Software Relative (Δ / Tare) & Shunt / Load Power Calculator */}
        <div className="dmm-tools-grid">
          <div className="dmm-tool-card" aria-label="Software Relative and Tare controls">
            <div className="dmm-tool-head">
              <span className="dmm-stat-label">SOFTWARE RELATIVE (Δ / TARE)</span>
              <span className={`dmm-pill ${latestTare.applied ? "on" : tare.enabled ? "warn" : ""}`}>
                {latestTare.applied
                  ? `ACTIVE · ${formatDmmSiValue(tare.referenceSi, tare.unit)}`
                  : tare.enabled
                    ? `STANDBY (${tare.unit})`
                    : "OFF"}
              </span>
            </div>

            <div className="dmm-tool-row">
              <button
                className={latestTare.applied ? "active" : "primary"}
                onClick={handleZeroCurrent}
                disabled={!canZeroLatest}
                title="Zero out lead resistance or DC offset using the current reading"
              >
                {latestTare.applied ? "Re-Zero Current" : "Zero / Tare"}
              </button>
              <button onClick={handleClearTare} disabled={!tare.enabled}>
                Clear
              </button>

              <div className="dmm-inline-input">
                <label className="dmm-inline-label" htmlFor="dmm-tare-input">
                  Ref:
                </label>
                <input
                  id="dmm-tare-input"
                  type="text"
                  inputMode="decimal"
                  className="dmm-num-input"
                  placeholder="0.00"
                  value={tareDraft}
                  onChange={(e) => setTareDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      commitManualTare(tareDraft, tarePrefix);
                    }
                  }}
                  onBlur={() => {
                    if (tareDraft.trim().length > 0) {
                      commitManualTare(tareDraft, tarePrefix);
                    }
                  }}
                  aria-label="Manual tare offset value"
                />
                {unitSupportsSiPrefix(tareTargetUnit) ? (
                  <select
                    aria-label="Tare offset unit"
                    value={tarePrefix}
                    onChange={(e) => {
                      const nextPref = e.target.value as DmmPrefix;
                      setTarePrefix(nextPref);
                      if (tareDraft.trim().length > 0) {
                        commitManualTare(tareDraft, nextPref);
                      }
                    }}
                  >
                    {SI_PREFIX_OPTIONS.map((opt) => (
                      <option key={opt.prefix || "base"} value={opt.prefix}>
                        {opt.prefix}
                        {tareTargetUnit}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="dmm-unit-chip">{tareTargetUnit}</span>
                )}
              </div>
            </div>

            <p className="dmm-tool-hint">
              Nulls probe lead resistance (Ω) or DC zero offset in software. Derived shunt
              calculations, session stats, and trend logs use the tared Δ reading.
            </p>
          </div>

          <div className="dmm-tool-card" aria-label="Shunt and Power Calculator">
            <div className="dmm-tool-head">
              <label className="dmm-tool-toggle">
                <input
                  type="checkbox"
                  checked={shunt.enabled}
                  onChange={(e) => onShuntChange({ ...shunt, enabled: e.target.checked })}
                />
                <span className="dmm-stat-label">SHUNT / LOAD POWER CALCULATOR</span>
              </label>
              <span className={`dmm-pill ${shunt.enabled ? "on" : ""}`}>
                {shunt.enabled ? `R = ${formatDmmResistance(shunt.resistanceOhms)}` : "OFF"}
              </span>
            </div>

            <div className="dmm-tool-row">
              <div className="dmm-inline-input">
                <label className="dmm-inline-label" htmlFor="dmm-shunt-input">
                  R:
                </label>
                <input
                  id="dmm-shunt-input"
                  type="text"
                  inputMode="decimal"
                  className="dmm-num-input"
                  value={shuntDraft}
                  onChange={(e) => handleShuntInputChange(e.target.value)}
                  onBlur={handleShuntInputBlur}
                  aria-label="Shunt or load resistance value"
                />
                <select
                  aria-label="Shunt or load resistance unit"
                  value={shunt.inputUnit}
                  onChange={(e) => handleShuntUnitChange(e.target.value as DmmShuntUnit)}
                >
                  <option value="mΩ">mΩ</option>
                  <option value="Ω">Ω</option>
                  <option value="kΩ">kΩ</option>
                </select>
              </div>

              {measuredOhmsCandidate !== null && (
                <button
                  className="primary"
                  onClick={handleUseMeasuredResistance}
                  title="Capture the meter's current resistance reading as R and enable calculator"
                >
                  Use {formatDmmResistance(measuredOhmsCandidate)}
                </button>
              )}
            </div>

            <div className="dmm-preset-row" role="group" aria-label="Common shunt and load presets">
              {DMM_SHUNT_PRESETS.map((preset) => {
                const isSelected =
                  shunt.enabled &&
                  Math.abs(shunt.resistanceOhms - preset.ohms) <= preset.ohms * 1e-6;
                return (
                  <button
                    key={preset.label}
                    className={`dmm-preset-btn ${isSelected ? "active" : ""}`}
                    onClick={() => handleSelectShuntPreset(preset.ohms, preset.unit)}
                    title={preset.hint}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {shunt.enabled && latestShunt && latestShunt.mode !== "unsupported" ? (
              <div className="dmm-derived-grid">
                {latestShunt.mode === "voltage" ? (
                  <div className="dmm-derived-box current">
                    <div className="dmm-derived-head">
                      <span className="dmm-stat-label">CURRENT (I = V / R)</span>
                      <span className="dmm-formula-chip">
                        R = {formatDmmResistance(shunt.resistanceOhms)}
                      </span>
                    </div>
                    <div className="dmm-derived-val">
                      {latestShunt.currentA !== null
                        ? formatDmmSiValue(latestShunt.currentA, "A")
                        : "—"}
                    </div>
                    {shuntSeriesStats?.current && shuntSeriesStats.current.validCount > 0 && (
                      <div className="dmm-derived-sub">
                        <span>Min {formatDmmSiValue(shuntSeriesStats.current.min, "A")}</span>
                        <span>Max {formatDmmSiValue(shuntSeriesStats.current.max, "A")}</span>
                        <span>Avg {formatDmmSiValue(shuntSeriesStats.current.avg, "A")}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="dmm-derived-box current">
                    <div className="dmm-derived-head">
                      <span className="dmm-stat-label">VOLTAGE DROP (V = I × R)</span>
                      <span className="dmm-formula-chip">
                        R = {formatDmmResistance(shunt.resistanceOhms)}
                      </span>
                    </div>
                    <div className="dmm-derived-val">
                      {latestShunt.voltageV !== null
                        ? formatDmmSiValue(latestShunt.voltageV, "V")
                        : "—"}
                    </div>
                    {shuntSeriesStats?.voltage && shuntSeriesStats.voltage.validCount > 0 && (
                      <div className="dmm-derived-sub">
                        <span>Min {formatDmmSiValue(shuntSeriesStats.voltage.min, "V")}</span>
                        <span>Max {formatDmmSiValue(shuntSeriesStats.voltage.max, "V")}</span>
                        <span>Avg {formatDmmSiValue(shuntSeriesStats.voltage.avg, "V")}</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="dmm-derived-box power">
                  <div className="dmm-derived-head">
                    <span className="dmm-stat-label">
                      POWER ({latestShunt.mode === "voltage" ? "P = V² / R" : "P = I² × R"})
                    </span>
                    {latestShunt.powerDbm !== null && (
                      <span className="dmm-formula-chip">
                        {formatDmmDbm(latestShunt.powerDbm)}
                      </span>
                    )}
                  </div>
                  <div className="dmm-derived-val">{formatDmmPower(latestShunt.powerW)}</div>
                  {shuntSeriesStats?.power && shuntSeriesStats.power.validCount > 0 && (
                    <div className="dmm-derived-sub">
                      <span>Min {formatDmmPower(shuntSeriesStats.power.min)}</span>
                      <span>Max {formatDmmPower(shuntSeriesStats.power.max)}</span>
                      <span>Avg {formatDmmPower(shuntSeriesStats.power.avg)}</span>
                    </div>
                  )}
                </div>
              </div>
            ) : shunt.enabled ? (
              <p className="dmm-tool-hint">
                {latest
                  ? `Switch meter to Voltage (V) for I = V/R & P = V²/R, or Current (A) for V = I·R & P = I²·R (currently ${latest.modeLabel}).`
                  : "Waiting for Voltage (V) or Current (A) readings to compute live I = V/R and P = V²/R."}
              </p>
            ) : (
              <p className="dmm-tool-hint">
                Enter a known shunt or load resistance (or click a preset) to display live I = V/R,
                V = I·R, and P = V²/R alongside the meter.
              </p>
            )}
          </div>
        </div>

        <div className="dmm-stats-grid">
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">{seriesTareApplied ? "MIN (Δ)" : "MIN"}</span>
            <span className="dmm-stat-value">
              {primaryStats ? formatDmmSiValue(primaryStats.min, primaryStats.baseUnit) : "—"}
            </span>
          </div>
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">{seriesTareApplied ? "MAX (Δ)" : "MAX"}</span>
            <span className="dmm-stat-value">
              {primaryStats ? formatDmmSiValue(primaryStats.max, primaryStats.baseUnit) : "—"}
            </span>
          </div>
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">{seriesTareApplied ? "AVG (Δ)" : "AVG"}</span>
            <span className="dmm-stat-value">
              {primaryStats ? formatDmmSiValue(primaryStats.avg, primaryStats.baseUnit) : "—"}
            </span>
          </div>
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">Δ (MAX − MIN)</span>
            <span className="dmm-stat-value">
              {primaryStats ? formatDmmSiValue(deltaSi, primaryStats.baseUnit) : "—"}
            </span>
          </div>
        </div>

        <div className="dmm-chart-card">
          <div className="dmm-chart-head">
            <span className="dmm-stat-label">{chartTitle}</span>
            <div className="dmm-chart-controls">
              {shuntCalcApplicable && (
                <div className="dmm-window-group" role="group" aria-label="Trend plot metric">
                  <button
                    className={effectivePlotMetric === "primary" ? "active" : ""}
                    onClick={() => setPlotMetric("primary")}
                  >
                    {seriesTareApplied ? `Δ${seriesUnit}` : seriesUnit}
                  </button>
                  {seriesUnit === "V" ? (
                    <button
                      className={effectivePlotMetric === "current" ? "active" : ""}
                      onClick={() => setPlotMetric("current")}
                    >
                      I (V/R)
                    </button>
                  ) : (
                    <button
                      className={effectivePlotMetric === "voltage" ? "active" : ""}
                      onClick={() => setPlotMetric("voltage")}
                    >
                      V (I·R)
                    </button>
                  )}
                  <button
                    className={effectivePlotMetric === "power" ? "active" : ""}
                    onClick={() => setPlotMetric("power")}
                  >
                    P (W)
                  </button>
                </div>
              )}
              <div className="dmm-window-group" role="group" aria-label="Trend time window">
                {(
                  [
                    [60, "1m"],
                    [300, "5m"],
                    [0, "All"],
                  ] as const
                ).map(([sec, label]) => (
                  <button
                    key={sec}
                    className={windowSec === sec ? "active" : ""}
                    onClick={() => setWindowSec(sec)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div ref={chartWrapRef} className="dmm-chart-stage">
            <canvas ref={canvasRef} className="dmm-chart-canvas" />
          </div>
        </div>
      </div>
    </section>
  );
}
