import { useRef, useState } from "react";
import {
  PIXELS_PER_DIV,
  VDIV_BASE_UV,
  formatVolts,
  probeMultiplier,
} from "../parsers/units.ts";
import type { RemoteHandleKind } from "../plot/scope-canvas.ts";
import {
  SCOPE_ACT_CENTER_CH1,
  SCOPE_ACT_CENTER_CH2,
  SCOPE_ACT_TRIG_50PCT,
} from "../protocol/frame.ts";
import type { ScopeControlState } from "../transport/zeetweak-link.ts";

const RAIL_MAX_PX = 100;
const RAIL_DIV_TICKS = [-4, -3, -2, -1, 0, 1, 2, 3, 4] as const;

export function gridPxToRailPercent(px: number): number {
  const clamped = Math.max(-RAIL_MAX_PX, Math.min(RAIL_MAX_PX, px));
  return ((RAIL_MAX_PX - clamped) / (2 * RAIL_MAX_PX)) * 100;
}

export function railClientYToGridPx(
  clientY: number,
  trackTop: number,
  trackHeight: number,
): number {
  if (trackHeight <= 0) return 0;
  const frac = Math.max(0, Math.min(1, (clientY - trackTop) / trackHeight));
  const rawPx = RAIL_MAX_PX - frac * (2 * RAIL_MAX_PX);
  return Math.max(-RAIL_MAX_PX, Math.min(RAIL_MAX_PX, Math.round(rawPx)));
}

export function computeRailTriggerVolts(
  state: ScopeControlState,
  trigPx: number,
  ch1Px: number,
  ch2Px: number,
): string {
  const useCh2 = state.trigger.source === 1 && state.ch2Enabled;
  const ch = useCh2 ? state.ch2 : state.ch1;
  const baseUv = VDIV_BASE_UV[ch.vdivIndex] ?? 1_000_000;
  const mult = probeMultiplier(ch.probeMode);
  const vPerPx = (baseUv / 1_000_000 / PIXELS_PER_DIV) * mult;
  const chOffPx = useCh2 ? ch2Px : ch1Px;
  return formatVolts((trigPx - chOffPx) * vPerPx);
}

export interface RemoteAxisRailProps {
  side: "left" | "right";
  state: ScopeControlState;
  ch1Color: string;
  ch2Color: string;
  draft: { handle: RemoteHandleKind; px: number } | null;
  onDraftChange: (draft: { handle: RemoteHandleKind; px: number } | null) => void;
  onScheduleSend: (handle: RemoteHandleKind, px: number, immediate?: boolean) => void;
  onScheduleDraftClear: () => void;
  onCancelDraftClear: () => void;
  onRunAction?: (actionId: number) => void;
}

interface RailDragState {
  handle: RemoteHandleKind;
  startY: number;
  lastPx: number;
  moved: boolean;
}

export function RemoteAxisRail({
  side,
  state,
  ch1Color,
  ch2Color,
  draft,
  onDraftChange,
  onScheduleSend,
  onScheduleDraftClear,
  onCancelDraftClear,
  onRunAction,
}: RemoteAxisRailProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<RailDragState | null>(null);
  const lastClickRef = useRef<{ handle: RemoteHandleKind; time: number } | null>(null);

  const [hoveredHandle, setHoveredHandle] = useState<RemoteHandleKind | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<RemoteHandleKind | null>(null);

  const ch1Px = draft?.handle === "ch1" ? draft.px : state.ch1.vertOffsetPx;
  const ch2Px = draft?.handle === "ch2" ? draft.px : state.ch2.vertOffsetPx;
  const trigPx = draft?.handle === "trig" ? draft.px : state.trigger.levelPx;

  const ch1Pct = gridPxToRailPercent(ch1Px);
  const ch2Pct = gridPxToRailPercent(ch2Px);
  const trigPct = gridPxToRailPercent(trigPx);

  const chOverlap = state.ch2Enabled && Math.abs(ch1Pct - ch2Pct) < 6;
  const trigSrcLabel = state.trigger.source === 1 && state.ch2Enabled ? "CH2" : "CH1";
  const trigColor = trigSrcLabel === "CH2" ? ch2Color : ch1Color;

  const runCenterAction = (handle: RemoteHandleKind): void => {
    onCancelDraftClear();
    onDraftChange(null);
    if (handle === "ch1") onRunAction?.(SCOPE_ACT_CENTER_CH1);
    else if (handle === "ch2") onRunAction?.(SCOPE_ACT_CENTER_CH2);
    else onRunAction?.(SCOPE_ACT_TRIG_50PCT);
  };

  const handlePointerDown = (
    handle: RemoteHandleKind,
    currentPx: number,
    e: React.PointerEvent<HTMLButtonElement>,
  ): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const now = performance.now();
    const prev = lastClickRef.current;
    if (prev && prev.handle === handle && now - prev.time <= 320) {
      lastClickRef.current = null;
      runCenterAction(handle);
      return;
    }
    lastClickRef.current = { handle, time: now };

    onCancelDraftClear();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      handle,
      startY: e.clientY,
      lastPx: currentPx,
      moved: false,
    };
    setDraggingHandle(handle);
    setHoveredHandle(handle);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    const track = trackRef.current;
    if (!drag || !track) return;
    if (!drag.moved && Math.abs(e.clientY - drag.startY) < 2) {
      return;
    }
    drag.moved = true;
    const rect = track.getBoundingClientRect();
    const nextPx = railClientYToGridPx(e.clientY, rect.top, rect.height);
    if (nextPx !== drag.lastPx) {
      drag.lastPx = nextPx;
      onDraftChange({ handle: drag.handle, px: nextPx });
      onScheduleSend(drag.handle, nextPx, false);
    }
  };

  const handlePointerUp = (): void => {
    const prev = dragRef.current;
    dragRef.current = null;
    setDraggingHandle(null);
    if (!prev) return;
    if (prev.moved) {
      onScheduleSend(prev.handle, prev.lastPx, true);
      onScheduleDraftClear();
    } else {
      onDraftChange(null);
    }
  };

  const handleKeyDown = (
    handle: RemoteHandleKind,
    currentPx: number,
    e: React.KeyboardEvent<HTMLButtonElement>,
  ): void => {
    let nextPx: number | null = null;
    const step = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowUp") nextPx = Math.min(RAIL_MAX_PX, currentPx + step);
    else if (e.key === "ArrowDown") nextPx = Math.max(-RAIL_MAX_PX, currentPx - step);
    else if (e.key === "Home" || e.key === "0") {
      e.preventDefault();
      runCenterAction(handle);
      return;
    }
    if (nextPx === null) return;
    e.preventDefault();
    onCancelDraftClear();
    onDraftChange({ handle, px: nextPx });
    onScheduleSend(handle, nextPx, true);
    onScheduleDraftClear();
  };

  const activeHandle = draggingHandle ?? hoveredHandle;
  const tooltipInfo: { pct: number; color: string; text: string } | null = (() => {
    if (!activeHandle) return null;
    if (side === "left") {
      if (activeHandle === "ch1") {
        const divs = ch1Px / PIXELS_PER_DIV;
        return {
          pct: ch1Pct,
          color: ch1Color,
          text: `Device CH1 0V (${divs >= 0 ? "+" : ""}${divs.toFixed(2)} div)`,
        };
      }
      if (activeHandle === "ch2" && state.ch2Enabled) {
        const divs = ch2Px / PIXELS_PER_DIV;
        return {
          pct: ch2Pct,
          color: ch2Color,
          text: `Device CH2 0V (${divs >= 0 ? "+" : ""}${divs.toFixed(2)} div)`,
        };
      }
      return null;
    }
    if (activeHandle === "trig") {
      return {
        pct: trigPct,
        color: trigColor,
        text: `Device T: ${computeRailTriggerVolts(state, trigPx, ch1Px, ch2Px)} (${trigSrcLabel})`,
      };
    }
    return null;
  })();

  const renderHandle = (
    handle: RemoteHandleKind,
    label: string,
    pct: number,
    pxValue: number,
    color: string,
    xShiftPx: number,
    ariaLabel: string,
    title: string,
  ) => {
    const isActive = activeHandle === handle;
    return (
      <button
        key={handle}
        type="button"
        role="slider"
        aria-label={ariaLabel}
        aria-orientation="vertical"
        aria-valuemin={-RAIL_MAX_PX}
        aria-valuemax={RAIL_MAX_PX}
        aria-valuenow={pxValue}
        title={title}
        className={`remote-axis-handle ${isActive ? "active" : ""}`}
        style={{
          top: `${pct}%`,
          borderColor: color,
          color,
          transform: `translate(calc(-50% + ${xShiftPx}px), -50%)`,
          zIndex: isActive ? 4 : handle === "ch1" ? 3 : 2,
        }}
        onPointerDown={(e) => handlePointerDown(handle, pxValue, e)}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerEnter={() => setHoveredHandle(handle)}
        onPointerLeave={() => {
          if (!dragRef.current) setHoveredHandle((prev) => (prev === handle ? null : prev));
        }}
        onKeyDown={(e) => handleKeyDown(handle, pxValue, e)}
      >
        {label}
      </button>
    );
  };

  return (
    <div
      className={`remote-axis-rail remote-axis-rail-${side}`}
      data-help="remote"
      aria-label={side === "left" ? "Device vertical offset rail" : "Device trigger level rail"}
    >
      <div
        className="remote-axis-rail-head"
        title={
          side === "left"
            ? "Device 0 V vertical offset (Live View off — drag to move on scope, double-click to center)"
            : "Device trigger level (Live View off — drag to move on scope, double-click for 50%)"
        }
      >
        {side === "left" ? "0V" : "T"}
      </div>
      <div ref={trackRef} className="remote-axis-rail-track">
        {RAIL_DIV_TICKS.map((div) => (
          <span
            key={div}
            className={`remote-axis-tick ${div === 0 ? "remote-axis-tick-zero" : ""}`}
            style={{ top: `${gridPxToRailPercent(div * PIXELS_PER_DIV)}%` }}
          />
        ))}
        {side === "left" ? (
          <>
            {state.ch2Enabled &&
              renderHandle(
                "ch2",
                "2",
                ch2Pct,
                ch2Px,
                ch2Color,
                chOverlap ? 4 : 0,
                "Device CH2 vertical offset",
                "Drag to move CH2 0 V on scope (double-click to center)",
              )}
            {renderHandle(
              "ch1",
              "1",
              ch1Pct,
              ch1Px,
              ch1Color,
              chOverlap ? -4 : 0,
              "Device CH1 vertical offset",
              "Drag to move CH1 0 V on scope (double-click to center)",
            )}
          </>
        ) : (
          renderHandle(
            "trig",
            "T",
            trigPct,
            trigPx,
            trigColor,
            0,
            "Device trigger level",
            "Drag to move trigger level on scope (double-click for 50%)",
          )
        )}
        {tooltipInfo && (
          <div
            className={`remote-axis-tooltip remote-axis-tooltip-${side}`}
            style={{
              top: `${tooltipInfo.pct}%`,
              borderColor: tooltipInfo.color,
              color: tooltipInfo.color,
            }}
          >
            {tooltipInfo.text}
          </div>
        )}
      </div>
    </div>
  );
}
