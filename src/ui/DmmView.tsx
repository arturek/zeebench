import { useEffect, useMemo, useRef, useState } from "react";
import {
  computeDmmStats,
  formatDmmSiValue,
  type DmmReading,
} from "../parsers/fs9922.ts";

export type DmmWindowSec = 60 | 300 | 0; // 0 = All

export interface DmmViewProps {
  connected: boolean;
  streaming: boolean;
  probing: boolean;
  currentBaud: number;
  latest: DmmReading | null;
  history: readonly DmmReading[];
  uiHold: boolean;
  theme: "dark" | "light";
  ch1Color?: string | null;
  onToggleUiHold: () => void;
  onClearHistory: () => void;
  onExportCsv: () => void;
  onStartLiveDmm: () => void;
  onBackToScope: () => void;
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
  currentBaud,
  latest,
  history,
  uiHold,
  theme,
  ch1Color,
  onToggleUiHold,
  onClearHistory,
  onExportCsv,
  onStartLiveDmm,
  onBackToScope,
}: DmmViewProps) {
  const [windowSec, setWindowSec] = useState<DmmWindowSec>(60);
  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [chartSize, setChartSize] = useState({ width: 640, height: 220 });

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(240, Math.floor(entry.contentRect.width));
      const h = Math.max(150, Math.floor(entry.contentRect.height));
      setChartSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const stats = useMemo(() => computeDmmStats(history), [history]);

  // Extract contiguous trailing series matching the latest reading's base unit
  const series = useMemo(() => {
    if (history.length === 0) return [];
    const targetUnit = history[history.length - 1]?.baseUnit ?? "";
    const sameUnit: DmmReading[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const r = history[i];
      if (!r || r.baseUnit !== targetUnit) break;
      sameUnit.push(r);
    }
    sameUnit.reverse();
    if (windowSec === 0 || sameUnit.length === 0) return sameUnit;
    const cutoff = (sameUnit[sameUnit.length - 1]?.timestampMs ?? Date.now()) - windowSec * 1000;
    return sameUnit.filter((r) => r.timestampMs >= cutoff);
  }, [history, windowSec]);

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
    const trace = ch1Color ?? (isLight ? "#d97706" : "#e8e800");
    const fill = isLight ? "rgba(217, 119, 6, 0.12)" : "rgba(232, 232, 0, 0.10)";

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const padL = 74;
    const padR = 16;
    const padT = 14;
    const padB = 26;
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

    const validPts = series.filter((r) => r.value !== null && Number.isFinite(r.value));
    if (validPts.length === 0) {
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

    const baseUnit = validPts[validPts.length - 1]?.baseUnit ?? "";
    let vMin = Number.POSITIVE_INFINITY;
    let vMax = Number.NEGATIVE_INFINITY;
    for (const p of validPts) {
      const v = p.value!;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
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

    const tEnd = validPts[validPts.length - 1]!.timestampMs;
    const tStart =
      windowSec > 0
        ? Math.min(validPts[0]!.timestampMs, tEnd - windowSec * 1000)
        : validPts[0]!.timestampMs;
    const tSpan = Math.max(1000, tEnd - tStart);

    const mapX = (t: number): number => padL + ((t - tStart) / tSpan) * plotW;
    const mapY = (v: number): number => padT + (1 - (v - vMin) / (vMax - vMin)) * plotH;

    // Y labels
    ctx.fillStyle = textMuted;
    ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i++) {
      const frac = i / 4;
      const val = vMax - frac * (vMax - vMin);
      const y = padT + frac * plotH;
      ctx.fillText(formatDmmSiValue(val, baseUnit), padL - 6, y);
    }

    // X time labels
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= 6; i++) {
      const frac = i / 6;
      const secAgo = ((1 - frac) * tSpan) / 1000;
      const label = i === 6 ? "now" : `-${secAgo >= 60 ? `${(secAgo / 60).toFixed(1)}m` : `${Math.round(secAgo)}s`}`;
      ctx.fillText(label, padL + frac * plotW, padT + plotH + 6);
    }

    // Clip to plot box
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL + 1, padT + 1, plotW - 2, plotH - 2);
    ctx.clip();

    // Area fill
    ctx.beginPath();
    validPts.forEach((p, idx) => {
      const x = mapX(p.timestampMs);
      const y = mapY(p.value!);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    const lastPt = validPts[validPts.length - 1]!;
    const firstPt = validPts[0]!;
    ctx.lineTo(mapX(lastPt.timestampMs), padT + plotH);
    ctx.lineTo(mapX(firstPt.timestampMs), padT + plotH);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    // Trace stroke
    ctx.beginPath();
    validPts.forEach((p, idx) => {
      const x = mapX(p.timestampMs);
      const y = mapY(p.value!);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = trace;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Latest point dot
    ctx.beginPath();
    ctx.arc(mapX(lastPt.timestampMs), mapY(lastPt.value!), 3.5, 0, Math.PI * 2);
    ctx.fillStyle = trace;
    ctx.fill();

    ctx.restore();
  }, [chartSize, series, theme, ch1Color, connected, windowSec]);

  const barPct = latest ? Math.max(0, Math.min(100, (latest.barCount / 60) * 100)) : 0;
  const durationMs =
    history.length >= 2
      ? (history[history.length - 1]!.timestampMs - history[0]!.timestampMs)
      : 0;
  const deltaSi =
    stats && Number.isFinite(stats.maxSi) && Number.isFinite(stats.minSi)
      ? stats.maxSi - stats.minSi
      : Number.NaN;

  const flagItems: Array<{ label: string; active: boolean; warn?: boolean }> = [
    { label: "AUTO", active: Boolean(latest?.flags.auto) },
    { label: "DC", active: Boolean(latest?.flags.dc) },
    { label: "AC", active: Boolean(latest?.flags.ac) },
    { label: "HOLD", active: Boolean(latest?.flags.hold) || uiHold },
    { label: "REL", active: Boolean(latest?.flags.rel) },
    { label: "MAX", active: Boolean(latest?.flags.max) },
    { label: "MIN", active: Boolean(latest?.flags.min) },
    { label: "BEEP", active: Boolean(latest?.flags.beep) },
    { label: "DIODE", active: Boolean(latest?.flags.diode) },
    { label: "APO", active: Boolean(latest?.flags.apo) },
    { label: "LOW BAT", active: Boolean(latest?.flags.lowBattery), warn: true },
  ];

  return (
    <section className="dmm-workbench" aria-label="Digital Multimeter view">
      <div className="dmm-toolbar">
        <div className="dmm-toolbar-left">
          <span className="dmm-title">DIGITAL MULTIMETER · FS9922</span>
          <span className={`badge ${streaming && latest ? "live" : streaming ? "warn" : ""}`}>
            {probing
              ? "Probing 2400 baud…"
              : streaming && latest
                ? `LIVE · ${currentBaud} baud${sampleHz ? ` · ${sampleHz.toFixed(1)} Hz` : ""}`
                : streaming
                  ? `LISTENING @ ${currentBaud} baud`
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
          {connected && !streaming && (
            <button className="primary" onClick={onStartLiveDmm} disabled={probing}>
              Listen @ 2400
            </button>
          )}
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
          <button className="primary" onClick={onBackToScope}>
            ← Back to Scope
          </button>
        </div>
      </div>

      <div className="dmm-main">
        <div className="dmm-readout-card">
          <div className="dmm-mode-row">
            <span className="dmm-mode-label">
              {latest ? latest.modeLabel : "Waiting for FS9922 stream"}
            </span>
            <span className="status-mono">
              {latest ? `RAW: ${latest.rawHex}` : "Press Shift + DMM on scope for fullscreen DMM"}
            </span>
          </div>

          <div className={`dmm-lcd ${latest?.overload ? "overload" : ""}`}>
            <span className="dmm-value">
              {latest ? latest.displayDigits : "—.———"}
            </span>
            <span className="dmm-unit">{latest?.unitLabel ?? ""}</span>
          </div>

          <div className="dmm-flags" role="list" aria-label="Multimeter flags">
            {flagItems.map((f) => (
              <span
                key={f.label}
                role="listitem"
                className={`dmm-flag ${f.active ? (f.warn ? "warn" : "on") : ""}`}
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

        <div className="dmm-stats-grid">
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">MIN</span>
            <span className="dmm-stat-value">
              {stats ? formatDmmSiValue(stats.minSi, stats.baseUnit) : "—"}
            </span>
          </div>
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">MAX</span>
            <span className="dmm-stat-value">
              {stats ? formatDmmSiValue(stats.maxSi, stats.baseUnit) : "—"}
            </span>
          </div>
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">AVG</span>
            <span className="dmm-stat-value">
              {stats ? formatDmmSiValue(stats.avgSi, stats.baseUnit) : "—"}
            </span>
          </div>
          <div className="dmm-stat-card">
            <span className="dmm-stat-label">Δ (MAX − MIN)</span>
            <span className="dmm-stat-value">
              {stats ? formatDmmSiValue(deltaSi, stats.baseUnit) : "—"}
            </span>
          </div>
        </div>

        <div className="dmm-chart-card">
          <div className="dmm-chart-head">
            <span className="dmm-stat-label">
              TREND LOG{stats?.baseUnit ? ` (${stats.baseUnit})` : ""}
            </span>
            <div className="dmm-window-group">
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
          <div ref={chartWrapRef} className="dmm-chart-stage">
            <canvas ref={canvasRef} className="dmm-chart-canvas" />
          </div>
        </div>
      </div>
    </section>
  );
}
