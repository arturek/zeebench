import { useEffect, useRef, useState } from "react";
import { openHelpTopic, resolveHelpTopicFromElement, type HelpTopic } from "../help/topics.ts";
import "../styles/help-mode.css";

export interface HelpModeOverlayProps {
  active: boolean;
  onExit: () => void;
}

interface Hover {
  readonly topic: HelpTopic;
  readonly rect: { left: number; top: number; width: number; height: number };
}

const isChrome = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest("[data-help-ignore]") !== null;

function hoverAt(target: EventTarget | null): Hover | null {
  const topic = resolveHelpTopicFromElement(target);
  if (!topic || !(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>("[data-help]");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { topic, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };
}

/** Contextual "What's this?" mode: pick any `[data-help]` element to open its help page. */
export function HelpModeOverlay({ active, onExit }: HelpModeOverlayProps) {
  const [hover, setHover] = useState<Hover | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!active || !layer || typeof layer.showPopover !== "function") return;
    try {
      layer.showPopover();
    } catch {
      // ignore if already open or unsupported
    }
    return () => {
      try {
        if (layer.matches(":popover-open")) layer.hidePopover();
      } catch {
        // ignore if already closed or unmounted
      }
    };
  }, [active]);

  useEffect(() => {
    if (!active) {
      setHover(null);
      return;
    }
    const root = document.documentElement;
    root.classList.add("help-mode");

    const swallow = (event: Event) => {
      if (isChrome(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onMove = (event: PointerEvent) => setHover(isChrome(event.target) ? null : hoverAt(event.target));
    const onLeave = () => setHover(null);
    const onClick = (event: MouseEvent) => {
      if (isChrome(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      const topic = resolveHelpTopicFromElement(event.target);
      if (topic) openHelpTopic(topic);
      onExit();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onExit();
    };
    const onContext = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      onExit();
    };

    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerdown", swallow, true);
    document.addEventListener("mousedown", swallow, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("contextmenu", onContext, true);
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      root.classList.remove("help-mode");
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerdown", swallow, true);
      document.removeEventListener("mousedown", swallow, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("contextmenu", onContext, true);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [active, onExit]);

  if (!active) return null;

  const pillTop = hover ? Math.max(4, hover.rect.top - 28) : 0;
  const pillLeft = hover ? Math.max(4, Math.min(hover.rect.left, window.innerWidth - 260)) : 0;

  return (
    <div ref={layerRef} className="help-overlay-layer" popover="manual">
      {hover && (
        <>
          <div
            className="help-highlight"
            aria-hidden="true"
            style={{ left: hover.rect.left, top: hover.rect.top, width: hover.rect.width, height: hover.rect.height }}
          />
          <div className="help-pill" aria-hidden="true" style={{ left: pillLeft, top: pillTop }}>
            ? {hover.topic.title}
            {hover.topic.ready ? "" : " · Overview"}
          </div>
        </>
      )}
      <div className="help-banner" role="status" data-help-ignore="true">
        <span>Help Mode — click any control for help (Esc or F1 to exit)</span>
        <a href="/help/index.html" target="zeebench-help" rel="opener" onClick={onExit}>Help Index</a>
        <button type="button" onClick={onExit}>Exit</button>
      </div>
    </div>
  );
}
