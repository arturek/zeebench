import { useEffect, useRef, useState } from "react";
import { mathValueToUnitY, type ComputedMathTrace } from "../dsp/math.ts";
import { getSampleCount, toScreenChannel, type CaptureItem, type WaveformChannel } from "../model/capture.ts";
import {
  UNIT_VIEW,
  X_LIMITS,
  Y_LIMITS,
  axisSpan,
  columnSpans,
  columnSpansFloat,
  isUnitAxis,
  panAxis,
  resizeAxisEdge,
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
  triggerUnitX?: number | null;
  triggerColor?: string;
  onViewChange: (next: PlotView) => void;
}

function getSlice(
  ch: WaveformChannel,
  capture: CaptureItem,
  useVisibleSlice: boolean,
): WaveformChannel {
  ch = toScreenChannel(ch);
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

type DragMode = "move" | "resize-left" | "resize-right";
type HoverZone = DragMode | "outside";

const EDGE_HIT_PX = 7;

function computeBoxBounds(
  view: PlotView,
  width: number,
  height: number,
): { vx0: number; vx1: number; boxW: number; vy0: number; boxH: number } {
  const raw0 = Math.max(0, Math.min(width, view.x.lo * width));
  const raw1 = Math.max(0, Math.min(width, view.x.hi * width));
  const rawW = raw1 - raw0;
  let vx0 = raw0;
  let boxW = rawW;
  if (rawW < 4) {
    boxW = 4;
    const mid = (raw0 + raw1) / 2;
    vx0 = Math.max(0, Math.min(width - boxW, mid - boxW / 2));
  }
  const vx1 = vx0 + boxW;
  const vy0 = Math.max(0, Math.min(height, view.y.lo * height));
  const vy1 = Math.max(0, Math.min(height, view.y.hi * height));
  const boxH = Math.max(4, vy1 - vy0);
  return { vx0, vx1, boxW, vy0, boxH };
}

function hitTestMinimapX(px: number, view: PlotView, width: number, height: number): HoverZone {
  const { vx0, vx1, boxW } = computeBoxBounds(view, width, height);
  // Keep inner center grabbable for panning even when zoomed deeply into a narrow box
  const innerHit = boxW <= 6 ? 0 : Math.min(EDGE_HIT_PX, Math.max(2, boxW * 0.28));
  const onLeft = px >= vx0 - EDGE_HIT_PX && px <= vx0 + innerHit;
  const onRight = px >= vx1 - innerHit && px <= vx1 + EDGE_HIT_PX;

  if (onLeft && onRight) {
    return Math.abs(px - vx0) <= Math.abs(px - vx1) ? "resize-left" : "resize-right";
  }
  if (onLeft) return "resize-left";
  if (onRight) return "resize-right";
  if (px > vx0 && px < vx1) return "move";
  return "outside";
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
  triggerUnitX = null,
  triggerColor,
  onViewChange,
}: ZoomMinimapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startView: PlotView;
    edgeOffsetPx: number;
  } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const [width, setWidth] = useState(600);
  const [hoverZone, setHoverZone] = useState<HoverZone>("outside");
  const [activeDragMode, setActiveDragMode] = useState<DragMode | null>(null);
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

  // Render static trace overview into cached offscreen canvas so zooming/panning never
  // rescans 60k-sample captures on every wheel frame.
  useEffect(() => {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    let bg = bgCanvasRef.current;
    if (!bg) {
      bg = document.createElement("canvas");
      bgCanvasRef.current = bg;
    }
    if (bg.width !== targetW) bg.width = targetW;
    if (bg.height !== targetH) bg.height = targetH;
    const ctx = bg.getContext("2d");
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
  }, [width, height, capture, showCh1, showCh2, useVisibleSlice, theme, ch1Color, ch2Color, mathTraces]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pal = getScopePalette(theme, ch1Color, ch2Color);

    if (bgCanvasRef.current && bgCanvasRef.current.width > 0 && bgCanvasRef.current.height > 0) {
      ctx.drawImage(bgCanvasRef.current, 0, 0, width, height);
    } else {
      ctx.fillStyle = pal.screenBg;
      ctx.fillRect(0, 0, width, height);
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
    const { vx0, vx1, boxW, vy0, boxH } = computeBoxBounds(view, width, height);

    // Dim everything outside the visible viewport box
    ctx.fillStyle = theme === "light" ? "rgba(15, 23, 42, 0.22)" : "rgba(6, 9, 13, 0.68)";
    ctx.fillRect(0, 0, vx0, height);
    ctx.fillRect(vx1, 0, Math.max(0, width - vx1), height);
    ctx.fillRect(vx0, 0, boxW, vy0);
    ctx.fillRect(vx0, vy0 + boxH, boxW, Math.max(0, height - (vy0 + boxH)));

    // Highlight box border + subtle fill
    ctx.fillStyle = "rgba(56, 139, 253, 0.14)";
    ctx.fillRect(vx0, vy0, boxW, boxH);
    ctx.strokeStyle = pal.zoomBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx0 + 0.75, vy0 + 0.75, Math.max(2, boxW - 1.5), Math.max(2, boxH - 1.5));

    // Left / right resize grab handles
    const activeEdge = activeDragMode ?? hoverZone;
    const handleH = Math.min(18, Math.max(8, boxH - 8));
    const handleY = vy0 + (boxH - handleH) / 2;
    const drawEdgeHandle = (edgeX: number, active: boolean): void => {
      const hw = active ? 4 : 3;
      const hx = Math.max(0, Math.min(width - hw, edgeX - hw / 2));
      if (active) {
        ctx.strokeStyle = pal.zoomText;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(edgeX, vy0);
        ctx.lineTo(edgeX, vy0 + boxH);
        ctx.stroke();
      }
      ctx.fillStyle = active ? pal.zoomText : pal.zoomBorder;
      ctx.beginPath();
      ctx.roundRect(hx, handleY, hw, handleH, 1.5);
      ctx.fill();
    };
    drawEdgeHandle(vx0, activeEdge === "resize-left");
    drawEdgeHandle(vx1, activeEdge === "resize-right");

    // Trigger time position tick & top caret (drawn above dim overlay so it stays visible)
    if (triggerUnitX !== null && Number.isFinite(triggerUnitX) && triggerUnitX >= 0 && triggerUnitX <= 1) {
      const tx = Math.max(1, Math.min(width - 1, triggerUnitX * width));
      const tLineX = Math.round(tx) + 0.5;
      const tCol = triggerColor ?? pal.ch1;
      ctx.save();
      ctx.strokeStyle = tCol;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(tLineX, 0);
      ctx.lineTo(tLineX, height);
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.fillStyle = tCol;
      ctx.beginPath();
      ctx.moveTo(tx - 4, 0);
      ctx.lineTo(tx + 4, 0);
      ctx.lineTo(tx, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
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
    triggerUnitX,
    triggerColor,
    hoverZone,
    activeDragMode,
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

  const minXSpan = Math.min(1, 10 / Math.max(10, getSampleCount(capture)));

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const cur = viewRef.current;

    const zone = hitTestMinimapX(px, cur, width, height);
    if (zone === "resize-left") {
      dragRef.current = {
        mode: "resize-left",
        startX: px,
        startY: py,
        startView: cur,
        edgeOffsetPx: cur.x.lo * width - px,
      };
      setActiveDragMode("resize-left");
    } else if (zone === "resize-right") {
      dragRef.current = {
        mode: "resize-right",
        startX: px,
        startY: py,
        startView: cur,
        edgeOffsetPx: cur.x.hi * width - px,
      };
      setActiveDragMode("resize-right");
    } else if (zone === "move") {
      dragRef.current = {
        mode: "move",
        startX: px,
        startY: py,
        startView: cur,
        edgeOffsetPx: 0,
      };
      setActiveDragMode("move");
    } else {
      const jumped = jumpToPoint(px, py, cur);
      viewRef.current = jumped;
      onViewChange(jumped);
      dragRef.current = {
        mode: "move",
        startX: px,
        startY: py,
        startView: jumped,
        edgeOffsetPx: 0,
      };
      setActiveDragMode("move");
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const drag = dragRef.current;

    if (!drag) {
      const nextZone = hitTestMinimapX(px, viewRef.current, width, height);
      setHoverZone((prev) => (prev === nextZone ? prev : nextZone));
      return;
    }

    const safeW = Math.max(1, width);
    if (drag.mode === "resize-left" || drag.mode === "resize-right") {
      const target = (px + drag.edgeOffsetPx) / safeW;
      const nextX = resizeAxisEdge(
        drag.startView.x,
        drag.mode === "resize-left" ? "lo" : "hi",
        target,
        minXSpan,
        X_LIMITS,
      );
      const next: PlotView = { ...drag.startView, x: nextX };
      viewRef.current = next;
      onViewChange(next);
      return;
    }

    const dx = (px - drag.startX) / safeW;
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
    setActiveDragMode(null);
  };

  const handlePointerLeave = (): void => {
    if (!dragRef.current) {
      setHoverZone("outside");
    }
  };

  const canvasCursor =
    activeDragMode === "resize-left" || activeDragMode === "resize-right"
      ? "ew-resize"
      : activeDragMode === "move"
        ? "grabbing"
        : hoverZone === "resize-left" || hoverZone === "resize-right"
          ? "ew-resize"
          : hoverZone === "move"
            ? "grab"
            : "pointer";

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
          style={{ cursor: canvasCursor }}
          title="Drag viewport box to pan · Drag left/right edges to resize zoom · Click outside to jump · Double-click to reset zoom"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onDoubleClick={() => onViewChange(UNIT_VIEW)}
        />
      </div>
    </div>
  );
}
