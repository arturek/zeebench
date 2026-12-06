import { useEffect, useRef, useState } from "react";
import { mathValueToUnitY, type ComputedMathTrace } from "../dsp/math.ts";
import type { CaptureItem, WaveformChannel } from "../model/capture.ts";
import {
  UNIT_VIEW,
  X_LIMITS,
  Y_LIMITS,
  axisSpan,
  columnSpans,
  columnSpansFloat,
  isUnitAxis,
  panAxis,
  screenByteToUnitY,
  type PlotView,
} from "../plot/decimate.ts";
import {
  getScopePalette,
  resolveMathTraceColor,
  type CursorState,
} from "../plot/scope-canvas.ts";

export interface ZoomMinimapProps {
  capture: CaptureItem;
  view: PlotView;
  showCh1: boolean;
  showCh2: boolean;
  useVisibleSlice: boolean;
  cursors: CursorState;
  theme: "dark" | "light";
  ch1Color?: string | null;
  ch2Color?: string | null;
  mathTraces?: readonly ComputedMathTrace[];
  onViewChange: (next: PlotView) => void;
}

function getSlice(
  ch: WaveformChannel,
  capture: CaptureItem,
  useVisibleSlice: boolean,
): WaveformChannel {
  if (ch.kind === "envelope" || !useVisibleSlice || !capture.visibleRange) {
    return ch;
  }
  return {
    kind: "raw",
    samples: ch.samples.subarray(capture.visibleRange.start, capture.visibleRange.end),
  };
}

function drawMiniTrace(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  ch: WaveformChannel,
  color: string,
): void {
  const mapY = (raw: number): number => {
    const u = screenByteToUnitY(raw);
    return Math.max(1, Math.min(h - 1, u * h));
  };

  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();

  if (ch.kind === "envelope") {
    const n = Math.min(ch.min.length, ch.max.length);
    if (n === 0) return;
    const denom = Math.max(1, n - 1);
    for (let i = 0; i < n; i++) {
      const x = (i / denom) * w;
      const y1 = mapY(ch.min[i] ?? 127);
      const y2 = mapY(ch.max[i] ?? 127);
      ctx.moveTo(x, Math.min(y1, y2));
      ctx.lineTo(x, Math.max(y1, y2) + 0.5);
    }
    ctx.stroke();
    return;
  }

  const samples = ch.samples;
  if (samples.length === 0) return;
  const cols = Math.max(1, Math.floor(w));
  if (samples.length <= cols) {
    const denom = Math.max(1, samples.length - 1);
    for (let i = 0; i < samples.length; i++) {
      const x = (i / denom) * w;
      const y = mapY(samples[i] ?? 127);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  } else {
    const spans = columnSpans(samples, cols);
    for (let c = 0; c < spans.length; c++) {
      const s = spans[c];
      if (!s) continue;
      const x = (c + 0.5) * (w / spans.length);
      const yLo = mapY(s.min);
      const yHi = mapY(s.max);
      ctx.moveTo(x, Math.min(yLo, yHi));
      ctx.lineTo(x, Math.max(yLo, yHi) + 0.5);
    }
  }
  ctx.stroke();
}

function drawMiniMathTrace(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  mathTrace: ComputedMathTrace,
  color: string,
): void {
  const samples = mathTrace.samples;
  if (samples.length === 0) return;
  const mapY = (val: number): number => {
    const u = mathValueToUnitY(val, mathTrace.scalePerDiv, mathTrace.offset);
    return Math.max(1, Math.min(h - 1, u * h));
  };

  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();

  const cols = Math.max(1, Math.floor(w));
  if (samples.length <= cols) {
    const denom = Math.max(1, samples.length - 1);
    for (let i = 0; i < samples.length; i++) {
      const x = (i / denom) * w;
      const y = mapY(samples[i] ?? 0);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  } else {
    const spans = columnSpansFloat(samples, cols);
    for (let c = 0; c < spans.length; c++) {
      const s = spans[c];
      if (!s) continue;
      const x = (c + 0.5) * (w / spans.length);
      const yLo = mapY(s.min);
      const yHi = mapY(s.max);
      ctx.moveTo(x, Math.min(yLo, yHi));
      ctx.lineTo(x, Math.max(yLo, yHi) + 0.5);
    }
  }
  ctx.stroke();
}

export function ZoomMinimap({
  capture,
  view,
  showCh1,
  showCh2,
  useVisibleSlice,
  cursors,
  theme,
  ch1Color,
  ch2Color,
  mathTraces = [],
  onViewChange,
}: ZoomMinimapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{
    mode: "move" | "jump";
    startX: number;
    startY: number;
    startView: PlotView;
  } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const [width, setWidth] = useState(600);
  const height = 42;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextW = Math.max(120, Math.floor(entry.contentRect.width));
      setWidth((prev) => (prev === nextW ? prev : nextW));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pal = getScopePalette(theme, ch1Color, ch2Color);

    // Background + center line
    ctx.fillStyle = pal.screenBg;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(height / 2) + 0.5);
    ctx.lineTo(width, Math.round(height / 2) + 0.5);
    ctx.stroke();

    // Full capture traces
    if (showCh2 && capture.ch2) {
      drawMiniTrace(ctx, width, height, getSlice(capture.ch2, capture, useVisibleSlice), pal.ch2);
    }
    if (showCh1 && capture.ch1) {
      drawMiniTrace(ctx, width, height, getSlice(capture.ch1, capture, useVisibleSlice), pal.ch1);
    }
    for (const mt of mathTraces) {
      const mc = resolveMathTraceColor(mt.color, mt.slotIndex, theme);
      drawMiniMathTrace(ctx, width, height, mt, mc.hex);
    }

    // Pink measurement cursor markers in full overview
    if (cursors.xEnabled) {
      ctx.strokeStyle = pal.cursor;
      ctx.lineWidth = 1;
      for (const cx of [cursors.x1, cursors.x2]) {
        const px = Math.round(cx * width) + 0.5;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
        ctx.stroke();
      }
    }

    // Viewport highlight box
    const vx0 = Math.max(0, Math.min(width, view.x.lo * width));
    const vx1 = Math.max(0, Math.min(width, view.x.hi * width));
    const vy0 = Math.max(0, Math.min(height, view.y.lo * height));
    const vy1 = Math.max(0, Math.min(height, view.y.hi * height));
    const boxW = Math.max(4, vx1 - vx0);
    const boxH = Math.max(4, vy1 - vy0);

    // Dim everything outside the visible viewport box
    ctx.fillStyle = theme === "light" ? "rgba(15, 23, 42, 0.22)" : "rgba(6, 9, 13, 0.68)";
    ctx.fillRect(0, 0, vx0, height);
    ctx.fillRect(vx0 + boxW, 0, Math.max(0, width - (vx0 + boxW)), height);
    ctx.fillRect(vx0, 0, boxW, vy0);
    ctx.fillRect(vx0, vy0 + boxH, boxW, Math.max(0, height - (vy0 + boxH)));

    // Highlight box border + subtle fill
    ctx.fillStyle = "rgba(56, 139, 253, 0.14)";
    ctx.fillRect(vx0, vy0, boxW, boxH);
    ctx.strokeStyle = pal.zoomBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx0 + 0.75, vy0 + 0.75, Math.max(2, boxW - 1.5), Math.max(2, boxH - 1.5));
  }, [
    width,
    height,
    capture,
    view,
    showCh1,
    showCh2,
    useVisibleSlice,
    cursors,
    theme,
    ch1Color,
    ch2Color,
    mathTraces,
  ]);

  const jumpToPoint = (px: number, py: number, baseView: PlotView): PlotView => {
    const ux = Math.max(0, Math.min(1, px / Math.max(1, width)));
    const uy = Math.max(0, Math.min(1, py / Math.max(1, height)));
    const xSpan = axisSpan(baseView.x);
    const ySpan = axisSpan(baseView.y);
    const dx = ux - xSpan / 2 - baseView.x.lo;
    const dy = isUnitAxis(baseView.y) ? 0 : uy - ySpan / 2 - baseView.y.lo;
    return {
      x: panAxis(baseView.x, dx, X_LIMITS),
      y: panAxis(baseView.y, dy, Y_LIMITS),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const cur = viewRef.current;

    const vx0 = cur.x.lo * width;
    const vx1 = cur.x.hi * width;
    const insideX = px >= vx0 - 4 && px <= vx1 + 4;

    if (insideX) {
      dragRef.current = { mode: "move", startX: px, startY: py, startView: cur };
    } else {
      const jumped = jumpToPoint(px, py, cur);
      viewRef.current = jumped;
      onViewChange(jumped);
      dragRef.current = { mode: "move", startX: px, startY: py, startView: jumped };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current;
    if (!drag) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;

    const dx = (px - drag.startX) / Math.max(1, width);
    const dy = isUnitAxis(drag.startView.y) ? 0 : (py - drag.startY) / Math.max(1, height);
    const next: PlotView = {
      x: panAxis(drag.startView.x, dx, X_LIMITS),
      y: panAxis(drag.startView.y, dy, Y_LIMITS),
    };
    viewRef.current = next;
    onViewChange(next);
  };

  const handlePointerUp = (): void => {
    dragRef.current = null;
  };

  const zoomParts: string[] = [];
  if (!isUnitAxis(view.x)) zoomParts.push(`X ×${(1 / axisSpan(view.x)).toFixed(1)}`);
  if (!isUnitAxis(view.y)) zoomParts.push(`Y ×${(1 / axisSpan(view.y)).toFixed(1)}`);

  return (
    <div className="minimap-bar" aria-label="Zoom overview minimap">
      <div className="minimap-meta">
        <span className="minimap-title">ZOOM MAP</span>
        <span className="status-mono">{zoomParts.join(" · ")}</span>
        <button
          className="minimap-reset"
          onClick={() => onViewChange(UNIT_VIEW)}
          title="Reset zoom to 1×"
        >
          1×
        </button>
      </div>
      <div ref={wrapRef} className="minimap-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="minimap-canvas"
          title="Click or drag viewport box to pan across full capture · Double-click to reset zoom"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={() => onViewChange(UNIT_VIEW)}
        />
      </div>
    </div>
  );
}
