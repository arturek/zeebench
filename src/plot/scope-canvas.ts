/**
 * HiDPI HTML5 2D Canvas oscilloscope waveform renderer & PNG export engine.
 */

import {
  getSampleCount,
  sampleChannelAtUnitX,
  type CaptureItem,
  type ResolvedScale,
  type WaveformChannel,
} from "../model/capture.ts";
import {
  HORIZONTAL_DIVS,
  VERTICAL_DIVS,
  formatFreq,
  formatTime,
  formatVolts,
} from "../parsers/units.ts";
import {
  axisSpan,
  axisToData,
  axisToScreen,
  columnSpans,
  distinctValues,
  isUnitAxis,
  isUnitView,
  screenByteToUnitY,
  smoothSamples,
  unitYToVolts,
  type PlotView,
} from "./decimate.ts";
import {
  buildPhosphorDensity,
  interpolateSincCurve,
  shadePhosphorRgba,
} from "./dsp.ts";

export type ViewMode = "line" | "dot" | "smooth" | "sinc" | "phosphor";

export interface CursorState {
  xEnabled: boolean;
  yEnabled: boolean;
  x1: number; // unit coordinate [0..1]
  x2: number;
  y1: number; // unit coordinate [0..1] (0 = top grid, 1 = bottom grid)
  y2: number;
}

export interface PlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface HoveredCursor {
  xWhich?: "x1" | "x2";
  yWhich?: "y1" | "y2";
}

export interface ScopeRenderOptions {
  capture: CaptureItem | null;
  scale: ResolvedScale;
  view: PlotView;
  viewMode: ViewMode;
  showCh1: boolean;
  showCh2: boolean;
  showScales: boolean;
  showDeviceX: boolean;
  showDeviceY: boolean;
  useVisibleSlice: boolean;
  cursors: CursorState;
  hoveredCursor?: HoveredCursor | null;
}

export const CH1_COLOR = "#e8e800";
export const CH2_COLOR = "#22d3ee";
export const CH1_RGB: readonly [number, number, number] = [232, 232, 0];
export const CH2_RGB: readonly [number, number, number] = [34, 211, 238];
export const MEAS_CURSOR_COLOR = "#f472b6";
export const DEVICE_CURSOR_COLOR = "#4ade80";

export function computePlotRect(width: number, height: number, showScales: boolean): PlotRect {
  const left = showScales ? 64 : 16;
  const rightPad = showScales ? 58 : 16;
  const top = 16;
  const bottomPad = showScales ? 28 : 16;
  const w = Math.max(40, width - left - rightPad);
  const h = Math.max(40, height - top - bottomPad);
  return {
    left,
    top,
    width: w,
    height: h,
    right: left + w,
    bottom: top + h,
  };
}

function getSlice(
  ch: WaveformChannel,
  capture: CaptureItem,
  useVisibleSlice: boolean,
): WaveformChannel {
  if (ch.kind === "envelope" || !useVisibleSlice || !capture.visibleRange) {
    return ch;
  }
  const { start, end } = capture.visibleRange;
  return { kind: "raw", samples: ch.samples.subarray(start, end) };
}

function drawTrace(
  ctx: CanvasRenderingContext2D,
  rect: PlotRect,
  channel: WaveformChannel,
  view: PlotView,
  viewMode: ViewMode,
  color: string,
  rgb: readonly [number, number, number],
): void {
  const mapX = (u: number): number => rect.left + axisToScreen(view.x, u) * rect.width;
  const mapY = (rawScreenByte: number): number =>
    rect.top + axisToScreen(view.y, screenByteToUnitY(rawScreenByte)) * rect.height;

  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (channel.kind === "envelope") {
    const n = Math.min(channel.min.length, channel.max.length);
    if (n === 0) return;
    const denom = Math.max(1, n - 1);
    const i0 = Math.max(0, Math.floor(view.x.lo * denom) - 1);
    const i1 = Math.min(n - 1, Math.ceil(view.x.hi * denom) + 1);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let prevX: number | null = null;
    let prevMidY: number | null = null;
    for (let i = i0; i <= i1; i++) {
      const x = mapX(i / denom);
      const yMin = mapY(channel.min[i] ?? 127);
      const yMax = mapY(channel.max[i] ?? 127);
      const midY = (yMin + yMax) / 2;
      if (prevX !== null && prevMidY !== null) {
        ctx.moveTo(prevX, prevMidY);
        ctx.lineTo(x, midY);
      }
      ctx.moveTo(x, Math.min(yMin, yMax));
      ctx.lineTo(x, Math.max(yMin, yMax) + 0.75);
      prevX = x;
      prevMidY = midY;
    }
    ctx.stroke();
    return;
  }

  const samples =
    viewMode === "smooth" ? smoothSamples(channel.samples, 3) : channel.samples;
  const n = samples.length;
  if (n === 0) return;
  const denom = Math.max(1, n - 1);
  const startIdx = Math.max(0, Math.floor(view.x.lo * denom) - 1);
  const endIdx = Math.min(n, Math.ceil(view.x.hi * denom) + 2);
  const visible = samples.subarray(startIdx, endIdx);
  if (visible.length === 0) return;

  const pixelCols = Math.max(1, Math.floor(rect.width));

  if (viewMode === "phosphor") {
    const pw = Math.max(1, Math.floor(rect.width));
    const ph = Math.max(1, Math.floor(rect.height));
    const density = buildPhosphorDensity(samples, view, pw, ph);
    if (density.maxCount > 0) {
      const rgba = shadePhosphorRgba(density, rgb);
      const off = document.createElement("canvas");
      off.width = pw;
      off.height = ph;
      const offCtx = off.getContext("2d");
      if (offCtx) {
        const img = offCtx.createImageData(pw, ph);
        img.data.set(rgba);
        offCtx.putImageData(img, 0, 0);
        ctx.drawImage(off, rect.left, rect.top, rect.width, rect.height);
      }
    }
    return;
  }

  if (viewMode === "sinc" && visible.length < pixelCols) {
    const curve = interpolateSincCurve(samples, view.x.lo, view.x.hi, pixelCols, 7);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < curve.length; i++) {
      const x = rect.left + (i / Math.max(1, curve.length - 1)) * rect.width;
      const y = mapY(curve[i] ?? 127);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Subtle dots at actual sample locations when zoomed way in
    if (visible.length <= 80) {
      for (let i = 0; i < visible.length; i++) {
        const x = mapX((startIdx + i) / denom);
        const y = mapY(visible[i] ?? 127);
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  if (viewMode === "dot") {
    const dotSize = visible.length <= pixelCols / 2 ? 2.5 : 1.5;
    if (visible.length <= pixelCols) {
      for (let i = 0; i < visible.length; i++) {
        const x = mapX((startIdx + i) / denom);
        const y = mapY(visible[i] ?? 127);
        ctx.fillRect(x - dotSize / 2, y - dotSize / 2, dotSize, dotSize);
      }
    } else {
      const spans = columnSpans(visible, pixelCols);
      for (let c = 0; c < spans.length; c++) {
        const span = spans[c];
        if (!span) continue;
        const x = mapX((startIdx + (span.start + span.end) / 2) / denom);
        const vals = distinctValues(visible, span.start, span.end);
        for (const v of vals) {
          const y = mapY(v);
          ctx.fillRect(x - dotSize / 2, y - dotSize / 2, dotSize, dotSize);
        }
      }
    }
    return;
  }

  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (visible.length <= pixelCols) {
    for (let i = 0; i < visible.length; i++) {
      const x = mapX((startIdx + i) / denom);
      const y = mapY(visible[i] ?? 127);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  } else {
    const spans = columnSpans(visible, pixelCols);
    let started = false;
    for (let c = 0; c < spans.length; c++) {
      const span = spans[c];
      if (!span) continue;
      const x = mapX((startIdx + (span.start + span.end) / 2) / denom);
      const yA = mapY(span.rising ? span.min : span.max);
      const yB = mapY(span.rising ? span.max : span.min);
      if (!started) {
        ctx.moveTo(x, yA);
        started = true;
      } else {
        ctx.lineTo(x, yA);
      }
      if (yB !== yA) {
        ctx.lineTo(x, yB);
      }
    }
  }
  ctx.stroke();
}

export function renderScopeCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: ScopeRenderOptions,
): PlotRect {
  const { capture, scale, view, viewMode, showCh1, showCh2, showScales } = opts;
  const rect = computePlotRect(width, height, showScales);

  // Outer background
  ctx.fillStyle = "#0a0e14";
  ctx.fillRect(0, 0, width, height);

  // Plot screen background
  ctx.fillStyle = "#06090d";
  ctx.fillRect(rect.left, rect.top, rect.width, rect.height);

  // 12x8 graticule grid
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#1c2430";
  ctx.beginPath();
  for (let i = 0; i <= HORIZONTAL_DIVS; i++) {
    const x = Math.round(rect.left + (i / HORIZONTAL_DIVS) * rect.width) + 0.5;
    ctx.moveTo(x, rect.top);
    ctx.lineTo(x, rect.bottom);
  }
  for (let j = 0; j <= VERTICAL_DIVS; j++) {
    const y = Math.round(rect.top + (j / VERTICAL_DIVS) * rect.height) + 0.5;
    ctx.moveTo(rect.left, y);
    ctx.lineTo(rect.right, y);
  }
  ctx.stroke();

  // Center axes
  const midX = Math.round(rect.left + rect.width / 2) + 0.5;
  const midY = Math.round(rect.top + rect.height / 2) + 0.5;
  ctx.strokeStyle = "#334155";
  ctx.beginPath();
  ctx.moveTo(midX, rect.top);
  ctx.lineTo(midX, rect.bottom);
  ctx.moveTo(rect.left, midY);
  ctx.lineTo(rect.right, midY);
  ctx.stroke();

  // Subtle sub-division ticks along center axes
  ctx.strokeStyle = "#475569";
  ctx.beginPath();
  for (let i = 1; i < HORIZONTAL_DIVS * 5; i++) {
    const x = rect.left + (i / (HORIZONTAL_DIVS * 5)) * rect.width;
    ctx.moveTo(x, midY - 3);
    ctx.lineTo(x, midY + 3);
  }
  for (let j = 1; j < VERTICAL_DIVS * 5; j++) {
    const y = rect.top + (j / (VERTICAL_DIVS * 5)) * rect.height;
    ctx.moveTo(midX - 3, y);
    ctx.lineTo(midX + 3, y);
  }
  ctx.stroke();

  // Clipped interior: ADC boundary lines, traces, cursors
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.left, rect.top, rect.width, rect.height);
  ctx.clip();

  // Orange screen boundary lines when zoomed out past 200-px screen window
  if (view.y.lo < 0 || view.y.hi > 1) {
    ctx.strokeStyle = "#f97316";
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    for (const bound of [0, 1]) {
      const y = rect.top + axisToScreen(view.y, bound) * rect.height;
      ctx.beginPath();
      ctx.moveTo(rect.left, y);
      ctx.lineTo(rect.right, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Traces (CH2 underneath CH1)
  if (capture) {
    if (showCh2 && capture.ch2) {
      drawTrace(
        ctx,
        rect,
        getSlice(capture.ch2, capture, opts.useVisibleSlice),
        view,
        viewMode,
        CH2_COLOR,
        CH2_RGB,
      );
    }
    if (showCh1 && capture.ch1) {
      drawTrace(
        ctx,
        rect,
        getSlice(capture.ch1, capture, opts.useVisibleSlice),
        view,
        viewMode,
        CH1_COLOR,
        CH1_RGB,
      );
    }
  }

  // Green read-only device cursors (from scopeState)
  const st = capture?.scopeState ?? null;
  if (st) {
    ctx.strokeStyle = DEVICE_CURSOR_COLOR;
    ctx.fillStyle = DEVICE_CURSOR_COLOR;
    ctx.lineWidth = 1;
    ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

    if (opts.showDeviceX && st.cursorsXEnable) {
      ctx.setLineDash([3, 3]);
      for (const frac of [st.cursorX1Frac, st.cursorX2Frac]) {
        const sx = axisToScreen(view.x, frac);
        if (sx < 0 || sx > 1) continue;
        const x = Math.round(rect.left + sx * rect.width) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, rect.top);
        ctx.lineTo(x, rect.bottom);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    if (opts.showDeviceY && st.cursorsYEnable) {
      ctx.setLineDash([3, 3]);
      for (const frac of [st.cursorY1Frac, st.cursorY2Frac]) {
        // Device cursor Y frac is in 0..256 ADC coords; convert to unit Y
        const unitY = screenByteToUnitY(frac * 256);
        const sy = axisToScreen(view.y, unitY);
        if (sy < 0 || sy > 1) continue;
        const y = Math.round(rect.top + sy * rect.height) + 0.5;
        ctx.beginPath();
        ctx.moveTo(rect.left, y);
        ctx.lineTo(rect.right, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }

  // Pink interactive measurement cursors
  const { cursors, hoveredCursor } = opts;
  const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;

  if (cursors.xEnabled) {
    const sx1 = axisToScreen(view.x, cursors.x1);
    const sx2 = axisToScreen(view.x, cursors.x2);
    const x1 = rect.left + sx1 * rect.width;
    const x2 = rect.left + sx2 * rect.width;
    ctx.fillStyle = "rgba(244, 114, 182, 0.09)";
    ctx.fillRect(Math.min(x1, x2), rect.top, Math.abs(x2 - x1), rect.height);

    for (const [which, label, sx, px, unitX] of [
      ["x1", "X1", sx1, x1, cursors.x1],
      ["x2", "X2", sx2, x2, cursors.x2],
    ] as const) {
      if (sx < 0 || sx > 1) continue;
      const active = hoveredCursor?.xWhich === which;
      ctx.strokeStyle = active ? "#fbcfe8" : MEAS_CURSOR_COLOR;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedX = Math.round(px) + 0.5;
      ctx.beginPath();
      ctx.moveTo(snappedX, rect.top);
      ctx.lineTo(snappedX, rect.bottom);
      ctx.stroke();
      ctx.setLineDash([]);

      // Top grab handle pill
      ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      const tag = `${label} ${formatTime(unitX * totalTimeS)}`;
      const tw = ctx.measureText(tag).width + 8;
      const hx = Math.max(rect.left + 2, Math.min(rect.right - tw - 2, px - tw / 2));
      ctx.fillStyle = active ? "#f472b6" : "rgba(244, 114, 182, 0.85)";
      ctx.beginPath();
      ctx.roundRect(hx, rect.top + 2, tw, 15, 3);
      ctx.fill();
      ctx.fillStyle = "#0b0f14";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, hx + tw / 2, rect.top + 10);

      // Trace intersection markers on CH1 / CH2
      if (capture) {
        const drawMarker = (
          ch: WaveformChannel | null,
          visible: boolean,
          vDiv: number,
          vOff: number,
          fill: string,
        ): void => {
          if (!visible || !ch) return;
          const pt = sampleChannelAtUnitX(capture, ch, unitX, opts.useVisibleSlice, vDiv, vOff);
          if (!pt) return;
          const sy = axisToScreen(view.y, screenByteToUnitY(pt.screenByte));
          if (sy < 0 || sy > 1) return;
          const py = rect.top + sy * rect.height;
          ctx.fillStyle = fill;
          ctx.strokeStyle = "#0b0f14";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(px, py, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        };
        drawMarker(capture.ch2, showCh2, scale.vPerDivCh2, scale.vOffCh2, CH2_COLOR);
        drawMarker(capture.ch1, showCh1, scale.vPerDivCh1, scale.vOffCh1, CH1_COLOR);
      }
    }
  }

  if (cursors.yEnabled) {
    const sy1 = axisToScreen(view.y, cursors.y1);
    const sy2 = axisToScreen(view.y, cursors.y2);
    const y1 = rect.top + sy1 * rect.height;
    const y2 = rect.top + sy2 * rect.height;
    ctx.fillStyle = "rgba(244, 114, 182, 0.09)";
    ctx.fillRect(rect.left, Math.min(y1, y2), rect.width, Math.abs(y2 - y1));

    for (const [which, label, sy, py, unitY] of [
      ["y1", "Y1", sy1, y1, cursors.y1],
      ["y2", "Y2", sy2, y2, cursors.y2],
    ] as const) {
      if (sy < 0 || sy > 1) continue;
      const active = hoveredCursor?.yWhich === which;
      ctx.strokeStyle = active ? "#fbcfe8" : MEAS_CURSOR_COLOR;
      ctx.lineWidth = active ? 2 : 1.25;
      ctx.setLineDash(active ? [] : [6, 4]);
      const snappedY = Math.round(py) + 0.5;
      ctx.beginPath();
      ctx.moveTo(rect.left, snappedY);
      ctx.lineTo(rect.right, snappedY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Left grab handle pill
      ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      const v1 = unitYToVolts(unitY, scale.vPerDivCh1, scale.vOffCh1);
      const tag = `${label} ${formatVolts(v1)}`;
      const tw = ctx.measureText(tag).width + 8;
      const hy = Math.max(rect.top + 2, Math.min(rect.bottom - 17, py - 7.5));
      ctx.fillStyle = active ? "#f472b6" : "rgba(244, 114, 182, 0.85)";
      ctx.beginPath();
      ctx.roundRect(rect.left + 2, hy, tw, 15, 3);
      ctx.fill();
      ctx.fillStyle = "#0b0f14";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, rect.left + 6, hy + 8);
    }
  }

  ctx.restore();

  // Plot border
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 1;
  ctx.strokeRect(rect.left + 0.5, rect.top + 0.5, rect.width - 1, rect.height - 1);

  // Trigger level marker on right border (when metadata present)
  if (st) {
    const trigCh = st.triggerSource === "CH2" ? scale.vPerDivCh2 : scale.vPerDivCh1;
    const trigOff = st.triggerSource === "CH2" ? scale.vOffCh2 : scale.vOffCh1;
    if (trigCh > 0) {
      const unitY = 0.5 - (st.triggerLevelV - trigOff) / (8 * trigCh);
      const sy = axisToScreen(view.y, unitY);
      if (sy >= 0 && sy <= 1) {
        const ty = rect.top + sy * rect.height;
        ctx.fillStyle = st.triggerSource === "CH2" ? CH2_COLOR : CH1_COLOR;
        ctx.beginPath();
        ctx.moveTo(rect.right, ty);
        ctx.lineTo(rect.right + 8, ty - 4);
        ctx.lineTo(rect.right + 8, ty + 4);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // Optional axis scales
  if (showScales) {
    ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textBaseline = "middle";

    // CH1 Voltage labels (left)
    if (showCh1) {
      ctx.fillStyle = CH1_COLOR;
      ctx.textAlign = "right";
      for (let j = 0; j <= VERTICAL_DIVS; j += 2) {
        const sy = j / VERTICAL_DIVS;
        const unitY = axisToData(view.y, sy);
        const v = unitYToVolts(unitY, scale.vPerDivCh1, scale.vOffCh1);
        ctx.fillText(formatVolts(v), rect.left - 6, rect.top + sy * rect.height);
      }
    }

    // CH2 Voltage labels (right)
    if (showCh2 && capture?.ch2) {
      ctx.fillStyle = CH2_COLOR;
      ctx.textAlign = "left";
      for (let j = 0; j <= VERTICAL_DIVS; j += 2) {
        const sy = j / VERTICAL_DIVS;
        const unitY = axisToData(view.y, sy);
        const v = unitYToVolts(unitY, scale.vPerDivCh2, scale.vOffCh2);
        ctx.fillText(formatVolts(v), rect.right + 6, rect.top + sy * rect.height);
      }
    }

    // Time labels (bottom)
    ctx.fillStyle = "#94a3b8";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const totalTimeS = (scale.tPerDivMs / 1000) * HORIZONTAL_DIVS;
    for (let i = 0; i <= HORIZONTAL_DIVS; i += 2) {
      const sx = i / HORIZONTAL_DIVS;
      const t = axisToData(view.x, sx) * totalTimeS;
      ctx.fillText(formatTime(t), rect.left + sx * rect.width, rect.bottom + 7);
    }
  }

  // Zoom indicator badge
  if (!isUnitView(view)) {
    const parts: string[] = [];
    if (!isUnitAxis(view.x)) parts.push(`X ×${(1 / axisSpan(view.x)).toFixed(1)}`);
    if (!isUnitAxis(view.y)) parts.push(`Y ×${(1 / axisSpan(view.y)).toFixed(1)}`);
    const label = parts.join("  ");
    ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    const tw = ctx.measureText(label).width;
    const bx = rect.right - tw - 18;
    const by = rect.top + 8;
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
    ctx.strokeStyle = "#388bfd";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw + 12, 20, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#93c5fd";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + 6, by + 10);
  }

  // Inline cursor delta pill in bottom-right inside plot (stays clear of top X1/X2 and left Y1/Y2 handles)
  if (cursors.xEnabled || cursors.yEnabled) {
    const lines: string[] = [];
    if (cursors.xEnabled) {
      const dt = Math.abs(cursors.x2 - cursors.x1) * totalTimeS;
      const freq = dt > 0 ? formatFreq(1 / dt) : "—";
      let xLine = `Δt ${formatTime(dt)} (${freq})`;
      if (capture?.ch1 && showCh1) {
        const p1 = sampleChannelAtUnitX(
          capture,
          capture.ch1,
          cursors.x1,
          opts.useVisibleSlice,
          scale.vPerDivCh1,
          scale.vOffCh1,
        );
        const p2 = sampleChannelAtUnitX(
          capture,
          capture.ch1,
          cursors.x2,
          opts.useVisibleSlice,
          scale.vPerDivCh1,
          scale.vOffCh1,
        );
        if (p1 && p2) {
          xLine += ` · CH1 ΔV ${formatVolts(p2.volts - p1.volts)}`;
        }
      }
      lines.push(xLine);
    }
    if (cursors.yEnabled) {
      const dv1 = Math.abs(
        unitYToVolts(cursors.y2, scale.vPerDivCh1, scale.vOffCh1) -
          unitYToVolts(cursors.y1, scale.vPerDivCh1, scale.vOffCh1),
      );
      let yText = `Y ΔV1 ${formatVolts(dv1)}`;
      if (capture?.ch2 && showCh2) {
        const dv2 = Math.abs(
          unitYToVolts(cursors.y2, scale.vPerDivCh2, scale.vOffCh2) -
            unitYToVolts(cursors.y1, scale.vPerDivCh2, scale.vOffCh2),
        );
        yText += `  ΔV2 ${formatVolts(dv2)}`;
      }
      lines.push(yText);
    }
    ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    let maxW = 0;
    for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
    const bw = maxW + 14;
    const bh = lines.length * 16 + 8;
    const bx = rect.right - bw - 8;
    const by = rect.bottom - bh - 8;
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.strokeStyle = "rgba(244, 114, 182, 0.65)";
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fbcfe8";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    lines.forEach((l, idx) => {
      ctx.fillText(l, bx + 7, by + 5 + idx * 16);
    });
  }

  // Empty state hint card (high contrast, cleanly masking center grid ticks)
  if (!capture || getSampleCount(capture) === 0) {
    const title = "Connect a Zeeweii scope via WebUSB or drop a capture file here";
    const sub = "Supports .zwcap · .bin · .txt · .zwshot · .zwdump · .zwflsh · .fls  —  or click Demo Traces";
    ctx.font = "600 14px system-ui, -apple-system, Segoe UI, sans-serif";
    const titleW = ctx.measureText(title).width;
    ctx.font = "12px system-ui, -apple-system, Segoe UI, sans-serif";
    const subW = ctx.measureText(sub).width;

    const cardW = Math.min(rect.width - 24, Math.max(titleW, subW) + 36);
    const cardH = 62;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
    ctx.strokeStyle = "#3b4c63";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx - cardW / 2, cy - cardH / 2, cardW, cardH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#e6edf3";
    ctx.font = "600 14px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(title, cx, cy - 10, cardW - 20);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "12px system-ui, -apple-system, Segoe UI, sans-serif";
    ctx.fillText(sub, cx, cy + 12, cardW - 20);
  }

  return rect;
}

/**
 * Render an LCD screenshot or waveform capture to a crisp PNG Blob.
 */
export async function renderCapturePngBlob(
  capture: CaptureItem,
  opts: Omit<ScopeRenderOptions, "capture" | "view"> & { view?: PlotView },
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  if (capture.kind === "lcd-screenshot" && capture.lcd) {
    canvas.width = capture.lcd.width;
    canvas.height = capture.lcd.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    const img = ctx.createImageData(capture.lcd.width, capture.lcd.height);
    img.data.set(capture.lcd.rgba);
    ctx.putImageData(img, 0, 0);
  } else {
    canvas.width = 1200;
    canvas.height = 600;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    renderScopeCanvas(ctx, 1200, 600, {
      ...opts,
      capture,
      view: opts.view ?? { x: { lo: 0, hi: 1 }, y: { lo: 0, hi: 1 } },
    });
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("canvas.toBlob returned null"));
    }, "image/png");
  });
}
