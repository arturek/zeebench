import { memo, useEffect, useRef } from "react";
import type { CaptureItem, WaveformChannel } from "../model/capture.ts";
import { ADC_VALUE_MAX } from "../parsers/units.ts";
import { columnSpans } from "../plot/decimate.ts";
import { getScopePalette } from "../plot/scope-canvas.ts";

const WIDTH = 68;
const HEIGHT = 30;
const tracesByCapture = new WeakMap<CaptureItem, readonly [Uint8Array, Uint8Array]>();
const visibilityCallbacks = new WeakMap<Element, (visible: boolean) => void>();
let previewObserver: IntersectionObserver | undefined;

function getTrace(channel: WaveformChannel | null, range: CaptureItem["visibleRange"]): Uint8Array {
  if (!channel) return new Uint8Array();
  const raw = channel.kind === "raw";
  const length = raw ? channel.samples.length : Math.min(channel.min.length, channel.max.length);
  const slice = raw && range && range.start >= 0 && range.end > range.start && range.end <= length ? range : null;
  const start = slice?.start ?? 0;
  const end = slice?.end ?? length;
  const lows = columnSpans((raw ? channel.samples : channel.min).subarray(start, end), WIDTH);
  const highs = raw ? lows : columnSpans(channel.max.subarray(0, length), WIDTH);
  const trace = new Uint8Array(lows.length * 2);
  for (let i = 0; i < lows.length; i++) {
    const low = lows[i]!.min;
    const high = highs[i]!.max;
    trace[i * 2] = channel.calibration ? ADC_VALUE_MAX - high : low;
    trace[i * 2 + 1] = channel.calibration ? ADC_VALUE_MAX - low : high;
  }
  return trace;
}

function drawPreview(canvas: HTMLCanvasElement, capture: CaptureItem, palette: ReturnType<typeof getScopePalette>): void {
  let traces = tracesByCapture.get(capture);
  if (!traces) {
    traces = [getTrace(capture.ch1, capture.visibleRange), getTrace(capture.ch2, capture.visibleRange)];
    tracesByCapture.set(capture, traces);
  }
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(WIDTH * scale);
  canvas.height = Math.round(HEIGHT * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(canvas.width / WIDTH, canvas.height / HEIGHT);
  ctx.fillStyle = palette.screenBg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = palette.grid;
  ctx.fillRect(0, HEIGHT / 2, WIDTH, 1);
  ctx.fillRect(WIDTH / 2, 0, 1, HEIGHT);

  let min = ADC_VALUE_MAX;
  let max = 0;
  for (const trace of traces) {
    for (const value of trace) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  const midpoint = (min + max) / 2;
  const span = Math.max(32, max - min);
  const y = (value: number) => HEIGHT / 2 + (value - midpoint) * (HEIGHT - 6) / span;
  const colors = [palette.ch1, palette.ch2];

  traces.forEach((trace, channel) => {
    const columns = trace.length / 2;
    if (!columns) return;
    const x = (column: number) => 1 + column * (WIDTH - 2) / Math.max(1, columns - 1);
    ctx.strokeStyle = colors[channel]!;
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    for (let i = 0; i < columns; i++) {
      ctx.moveTo(x(i), y(trace[i * 2]!));
      ctx.lineTo(x(i), y(trace[i * 2 + 1]!));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    for (let i = 0; i < columns; i++) {
      const center = y((trace[i * 2]! + trace[i * 2 + 1]!) / 2);
      if (i === 0) ctx.moveTo(x(i), center);
      else ctx.lineTo(x(i), center);
      if (columns === 1) ctx.lineTo(WIDTH - 1, center);
    }
    ctx.stroke();
  });
}

interface GalleryWaveformPreviewProps {
  capture: CaptureItem;
  theme: "dark" | "light";
  ch1Color: string | null;
  ch2Color: string | null;
}

export const GalleryWaveformPreview = memo(function GalleryWaveformPreview({
  capture, theme, ch1Color, ch2Color,
}: GalleryWaveformPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const update = (visible: boolean) => {
      if (visible) drawPreview(canvas, capture, getScopePalette(theme, ch1Color, ch2Color));
      else if (canvas.width !== 1) {
        canvas.width = 1;
        canvas.height = 1;
      }
    };
    const observer = previewObserver ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        visibilityCallbacks.get(entry.target)?.(entry.isIntersecting);
      }
    });
    visibilityCallbacks.set(canvas, update);
    observer.observe(canvas);
    return () => {
      observer.unobserve(canvas);
      visibilityCallbacks.delete(canvas);
    };
  }, [capture, theme, ch1Color, ch2Color]);

  return <canvas ref={canvasRef} className="gallery-waveform-preview" width={1} height={1} aria-hidden="true" />;
});
