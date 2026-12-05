import { useRef } from "react";

interface DualRangeSliderProps {
  lo: number;
  hi: number;
  disabled?: boolean;
  onChange: (lo: number, hi: number) => void;
}

export function DualRangeSlider({ lo, hi, disabled, onChange }: DualRangeSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activeThumb = useRef<"lo" | "hi" | null>(null);

  const fracFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const f = fracFromClientX(e.clientX);
    const distLo = Math.abs(f - lo);
    const distHi = Math.abs(f - hi);
    activeThumb.current = distLo <= distHi ? "lo" : "hi";
    if (activeThumb.current === "lo") {
      onChange(Math.min(f, hi), hi);
    } else {
      onChange(lo, Math.max(f, lo));
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (disabled || !activeThumb.current) return;
    const f = fracFromClientX(e.clientX);
    if (activeThumb.current === "lo") {
      if (f <= hi) onChange(f, hi);
      else {
        activeThumb.current = "hi";
        onChange(hi, f);
      }
    } else {
      if (f >= lo) onChange(lo, f);
      else {
        activeThumb.current = "lo";
        onChange(f, lo);
      }
    }
  };

  const handlePointerUp = (): void => {
    activeThumb.current = null;
  };

  const minP = Math.min(lo, hi) * 100;
  const maxP = Math.max(lo, hi) * 100;

  return (
    <div
      ref={trackRef}
      className="dual-slider"
      style={{ opacity: disabled ? 0.4 : 1 }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      role="group"
      aria-label="Dual cursor range"
    >
      <div className="dual-slider-track" />
      <div
        className="dual-slider-fill"
        style={{ left: `${minP}%`, width: `${Math.max(0, maxP - minP)}%` }}
      />
      <div className="dual-slider-thumb" style={{ left: `${lo * 100}%` }} />
      <div className="dual-slider-thumb" style={{ left: `${hi * 100}%` }} />
    </div>
  );
}
