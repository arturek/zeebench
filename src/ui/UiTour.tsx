import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  UI_TOUR_STEPS,
  computeTourPopoverPosition,
  padRect,
  resolveAvailableTourSteps,
  type Rect,
  type Size,
  type TourStep,
} from "./tour-steps.ts";

export interface UiTourProps {
  open: boolean;
  hasCapture: boolean;
  onClose: () => void;
  onLoadDemoTrace?: () => void;
  previewFeaturesEnabled?: boolean;
  steps?: readonly TourStep[];
  title?: string;
}

function getViewport(): Size {
  return {
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  };
}

function findControl(targetId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-tour="${targetId}"]`);
}

function findTargetElement(targetId: string): HTMLElement | null {
  const control = findControl(targetId);
  // Only offer the walkthrough when the control exists, even if its menu is closed.
  const anchor = control?.dataset.tourAnchor;
  return anchor ? findControl(anchor) : control;
}

function getTargetRect(el: HTMLElement, requireVisible: boolean): DOMRect | null {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  if (
    requireVisible &&
    !(el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ??
      window.getComputedStyle(el).visibility === "visible")
  ) {
    return null;
  }
  return rect;
}

export function availableTourSteps(steps: readonly TourStep[] | undefined): readonly TourStep[] {
  return resolveAvailableTourSteps(steps, (targetId) => {
    const el = findTargetElement(targetId);
    return el !== null && (steps === undefined || getTargetRect(el, true) !== null);
  });
}

export function UiTour({
  open,
  hasCapture,
  onClose,
  onLoadDemoTrace,
  previewFeaturesEnabled = false,
  steps: requestedSteps,
  title,
}: UiTourProps) {
  const isFocusedTour = requestedSteps !== undefined;
  const [steps, setSteps] = useState<readonly TourStep[]>(isFocusedTour ? [] : UI_TOUR_STEPS);
  const [stepIndex, setStepIndex] = useState(0);
  const [viewport, setViewport] = useState<Size>(() => getViewport());
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [cardSize, setCardSize] = useState<Size>({ width: 396, height: 240 });

  const cardRef = useRef<HTMLElement | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const summaryId = useId();

  // Reset to step 0 and resolve mounted targets whenever the tour opens
  useLayoutEffect(() => {
    if (!open) return;
    setSteps(availableTourSteps(requestedSteps));
    setStepIndex(0);
  }, [open, requestedSteps]);

  const clampedIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const step = steps[clampedIndex];
  const isUnavailable = isFocusedTour && (!step || !targetRect);
  const showProgress = !isUnavailable && steps.length > 1;
  const isFirst = clampedIndex === 0;
  const isLast = isUnavailable || clampedIndex >= steps.length - 1;

  const measure = useCallback(() => {
    const vp = getViewport();
    setViewport((prev) => (prev.width === vp.width && prev.height === vp.height ? prev : vp));

    const el = step ? findTargetElement(step.targetId) : null;
    const rect = el ? getTargetRect(el, isFocusedTour) : null;
    const padded = rect ? padRect(rect, step?.padding ?? 6, vp) : null;
    setTargetRect((prev) =>
      prev &&
      padded &&
      prev.left === padded.left &&
      prev.top === padded.top &&
      prev.width === padded.width &&
      prev.height === padded.height
        ? prev
        : padded,
    );

    const cardEl = cardRef.current;
    if (cardEl) {
      const cr = cardEl.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) {
        setCardSize((prev) =>
          Math.abs(prev.width - cr.width) < 1 && Math.abs(prev.height - cr.height) < 1
            ? prev
            : { width: cr.width, height: cr.height },
        );
      }
    }
  }, [isFocusedTour, step]);

  // Scroll offscreen target into view when step changes, then measure
  useLayoutEffect(() => {
    if (!open) return;
    const el = step ? findTargetElement(step.targetId) : null;
    const r = el ? getTargetRect(el, isFocusedTour) : null;
    if (el && r) {
      const vp = getViewport();
      // A focused control can be clipped by a scrolling toolbar even when it is within the viewport.
      if (isFocusedTour || el.closest(".top-bar") || r.top < 0 || r.bottom > vp.height || r.left < 0 || r.right > vp.width) {
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
    measure();
    const raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [open, hasCapture, isFocusedTour, measure, step]);

  // Keep spotlight & card aligned on resize / scroll / dynamic element height changes
  useEffect(() => {
    if (!open) return;
    const onResizeOrScroll = (): void => measure();
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);

    const obs =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => measure()) : null;
    const targetEl = step ? findTargetElement(step.targetId) : null;
    const control = step ? findControl(step.targetId) : null;
    if (obs && targetEl) obs.observe(targetEl);
    if (obs && control && control !== targetEl) obs.observe(control);
    if (obs && cardRef.current) obs.observe(cardRef.current);

    // Watch only the target's path. Live capture updates elsewhere in the
    // workbench shouldn't force a layout measurement on every frame.
    let frame: number | null = null;
    const mutations =
      isFocusedTour && targetEl && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            if (frame !== null) return;
            frame = requestAnimationFrame(() => {
              frame = null;
              measure();
            });
          })
        : null;
    for (let node = control; mutations && node; node = node.parentElement) {
      mutations.observe(node, {
        childList: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "open", "data-tour", "data-tour-anchor"],
      });
    }

    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
      obs?.disconnect();
      mutations?.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [open, isFocusedTour, measure, step]);

  // Keyboard shortcuts: Esc closes, Left/Right navigate steps
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (showProgress && e.key === "ArrowRight") {
        e.preventDefault();
        setStepIndex((i) => Math.min(steps.length - 1, i + 1));
      } else if (showProgress && e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      } else if (e.key === "Tab") {
        const card = cardRef.current;
        const buttons = card?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
        if (!buttons?.length) return;
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        const active = document.activeElement;
        if (!card?.contains(active) || active === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, showProgress, steps.length]);

  // Keep focus inside if a step change removes or disables the focused control.
  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    if (!cardRef.current?.contains(active) || active?.matches(":disabled")) {
      nextBtnRef.current?.focus({ preventScroll: true });
    }
  }, [open, hasCapture, clampedIndex, isUnavailable]);

  if (!open) return null;

  const layout = computeTourPopoverPosition(targetRect, cardSize, viewport, step?.placement ?? "inside");
  const bullets = step?.bullets?.filter((bullet) => previewFeaturesEnabled || !bullet.preview);

  return (
    <div className="tour-overlay">
      <div className="tour-backdrop-hit" onPointerDown={onClose} aria-hidden="true" />

      {targetRect ? (
        <div
          className="tour-spotlight"
          aria-hidden="true"
          style={{
            left: targetRect.left,
            top: targetRect.top,
            width: targetRect.width,
            height: targetRect.height,
          }}
        />
      ) : (
        <div className="tour-dim-full" aria-hidden="true" />
      )}

      <section
        ref={cardRef}
        className="tour-card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-labelledby={title ? undefined : titleId}
        aria-describedby={summaryId}
        onPointerDown={(event) => event.stopPropagation()}
        style={{
          left: layout.left,
          top: layout.top,
        }}
      >
        <div className="tour-card-head">
          <div className="tour-title-row">
            {showProgress && (
              <span className="tour-step-pill">
                {clampedIndex + 1} / {steps.length}
              </span>
            )}
            <h2 id={titleId} aria-live="polite">
              {isUnavailable ? (title ?? "Walkthrough unavailable") : step?.title}
            </h2>
          </div>
          <button
            type="button"
            className="ghost tour-close-btn"
            aria-label={`Close ${title ?? "UI tour"}`}
            title="Close (Esc)"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <p id={summaryId} className="tour-summary">
          {isUnavailable
            ? "The controls for this walkthrough are unavailable in the current view."
            : step?.summary}
        </p>

        {!isUnavailable && bullets && bullets.length > 0 && (
          <ul className="tour-bullets">
            {bullets.map((b, idx) => (
              <li key={idx}>
                {b.label && <strong>{b.label}: </strong>}
                {b.text}
              </li>
            ))}
          </ul>
        )}

        {!isUnavailable && step?.showDemoAction && !hasCapture && onLoadDemoTrace && (
          <div className="tour-demo-prompt">
            <span>No waveform loaded yet.</span>
            <button type="button" onClick={onLoadDemoTrace}>
              Load Phosphor Demo
            </button>
          </div>
        )}

        <div className="tour-card-foot">
          {showProgress && (
            <div className="tour-dots" role="group" aria-label="Tour steps">
              {steps.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={idx === clampedIndex ? "step" : undefined}
                  aria-label={`Step ${idx + 1}: ${s.title}`}
                  title={`${idx + 1}. ${s.title}`}
                  className={`tour-dot ${idx === clampedIndex ? "active" : ""}`}
                  onClick={() => setStepIndex(idx)}
                />
              ))}
            </div>
          )}

          <div className="tour-nav" style={showProgress ? undefined : { marginInlineStart: "auto" }}>
            {showProgress && (
              <>
                <span className="tour-kbd-hint" aria-hidden="true">
                  ←/→ · Esc
                </span>
                <button
                  type="button"
                  disabled={isFirst}
                  onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                >
                  Back
                </button>
              </>
            )}
            <button
              ref={nextBtnRef}
              type="button"
              className="primary"
              onClick={() => {
                if (isLast) onClose();
                else setStepIndex((i) => Math.min(steps.length - 1, i + 1));
              }}
            >
              {isLast ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
