import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  UI_TOUR_STEPS,
  computeTourPopoverPosition,
  padRect,
  type Rect,
  type Size,
  type TourStep,
} from "./tour-steps.ts";

export interface UiTourProps {
  open: boolean;
  hasCapture: boolean;
  onClose: () => void;
  onLoadDemoTrace?: () => void;
}

function getViewport(): Size {
  return {
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  };
}

function findTargetElement(targetId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-tour="${targetId}"]`);
}

function resolveAvailableSteps(): readonly TourStep[] {
  const present = UI_TOUR_STEPS.filter((step) => findTargetElement(step.targetId) !== null);
  return present.length > 0 ? present : UI_TOUR_STEPS;
}

export function UiTour({ open, hasCapture, onClose, onLoadDemoTrace }: UiTourProps) {
  const [steps, setSteps] = useState<readonly TourStep[]>(UI_TOUR_STEPS);
  const [stepIndex, setStepIndex] = useState(0);
  const [viewport, setViewport] = useState<Size>(() => getViewport());
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [cardSize, setCardSize] = useState<Size>({ width: 396, height: 240 });

  const cardRef = useRef<HTMLElement | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);

  // Reset to step 0 and resolve mounted targets whenever the tour opens
  useLayoutEffect(() => {
    if (!open) return;
    setSteps(resolveAvailableSteps());
    setStepIndex(0);
    setViewport(getViewport());
  }, [open]);

  const clampedIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const step = steps[clampedIndex] ?? UI_TOUR_STEPS[0]!;
  const isFirst = clampedIndex === 0;
  const isLast = clampedIndex >= steps.length - 1;

  const measure = useCallback(() => {
    const vp = getViewport();
    setViewport(vp);

    const el = findTargetElement(step.targetId);
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setTargetRect(
          padRect(
            { left: r.left, top: r.top, width: r.width, height: r.height },
            step.padding ?? 6,
            vp,
          ),
        );
      } else {
        setTargetRect(null);
      }
    } else {
      setTargetRect(null);
    }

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
  }, [step.padding, step.targetId]);

  // Scroll offscreen target into view when step changes, then measure
  useLayoutEffect(() => {
    if (!open) return;
    const el = findTargetElement(step.targetId);
    if (el) {
      const r = el.getBoundingClientRect();
      const vp = getViewport();
      if (r.top < 0 || r.bottom > vp.height || r.left < 0 || r.right > vp.width) {
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }
    measure();
    const raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [open, clampedIndex, hasCapture, measure, step.targetId]);

  // Keep spotlight & card aligned on resize / scroll / dynamic element height changes
  useEffect(() => {
    if (!open) return;
    const onResizeOrScroll = (): void => measure();
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);

    const obs =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => measure()) : null;
    const targetEl = findTargetElement(step.targetId);
    if (obs && targetEl) obs.observe(targetEl);
    if (obs && cardRef.current) obs.observe(cardRef.current);

    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
      obs?.disconnect();
    };
  }, [open, measure, step.targetId]);

  // Keyboard shortcuts: Esc closes, Left/Right navigate steps
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setStepIndex((i) => Math.min(steps.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, steps.length]);

  // Move focus to Next/Done button when tour opens for smooth keyboard traversal
  useEffect(() => {
    if (open) {
      nextBtnRef.current?.focus({ preventScroll: true });
    }
  }, [open]);

  if (!open) return null;

  const layout = computeTourPopoverPosition(targetRect, cardSize, viewport, step.placement);

  return (
    <div className="tour-overlay">
      <div className="tour-backdrop-hit" onClick={onClose} aria-hidden="true" />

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
        aria-labelledby="tour-step-title"
        aria-describedby="tour-step-summary"
        style={{
          left: layout.left,
          top: layout.top,
        }}
      >
        <div className="tour-card-head">
          <div className="tour-title-row">
            <span className="tour-step-pill">
              {clampedIndex + 1} / {steps.length}
            </span>
            <h2 id="tour-step-title">{step.title}</h2>
          </div>
          <button
            type="button"
            className="ghost tour-close-btn"
            aria-label="Close UI tour"
            title="Close (Esc)"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <p id="tour-step-summary" className="tour-summary">
          {step.summary}
        </p>

        {step.bullets && step.bullets.length > 0 && (
          <ul className="tour-bullets">
            {step.bullets.map((b, idx) => (
              <li key={idx}>
                {b.label && <strong>{b.label}: </strong>}
                {b.text}
              </li>
            ))}
          </ul>
        )}

        {step.showDemoAction && !hasCapture && onLoadDemoTrace && (
          <div className="tour-demo-prompt">
            <span>No waveform loaded yet.</span>
            <button type="button" onClick={onLoadDemoTrace}>
              Load Phosphor Demo
            </button>
          </div>
        )}

        <div className="tour-card-foot">
          <div className="tour-dots" role="tablist" aria-label="Tour steps">
            {steps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === clampedIndex}
                aria-label={`Step ${idx + 1}: ${s.title}`}
                title={`${idx + 1}. ${s.title}`}
                className={`tour-dot ${idx === clampedIndex ? "active" : ""}`}
                onClick={() => setStepIndex(idx)}
              />
            ))}
          </div>

          <div className="tour-nav">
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
