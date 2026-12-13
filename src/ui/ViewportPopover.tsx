import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface ViewportPopoverProps {
  label: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  buttonClassName?: string;
  panelClassName?: string;
  align?: "left" | "right";
  disabled?: boolean;
  title?: string;
  tour?: string;
}

export function ViewportPopover({
  label, trigger, children, buttonClassName, panelClassName, align = "right", disabled, title, tour,
}: ViewportPopoverProps) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const button = triggerRef.current;
    const panel = panelRef.current;
    if (!open || !button || !panel) return;
    const position = () => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const placeAbove = top >= height - bottom;
      if (bottom < 0 || top > height || right < 0 || left > width) {
        panel.hidePopover();
        return;
      }
      panel.style.setProperty("--popover-available-height", `${Math.max(0, (placeAbove ? top : height - bottom) - 12)}px`);
      const panelWidth = panel.offsetWidth;
      const anchorLeft = align === "left" ? left : right - panelWidth;
      panel.style.left = `${Math.max(6, Math.min(anchorLeft, width - panelWidth - 6))}px`;
      panel.style.top = `${placeAbove ? top - panel.offsetHeight - 6 : bottom + 6}px`;
    };
    position();
    const first = panel.querySelector<HTMLElement>(
      "button:enabled, a[href], input:enabled, select:enabled",
    );
    (first ?? panel).focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [align, open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={buttonClassName}
        popoverTarget={id}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        title={title}
        data-tour={tour}
      >
        {trigger}
      </button>
      <div
        ref={panelRef}
        id={id}
        className={`viewport-popover ${panelClassName ?? ""}`}
        popover="auto"
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        onToggle={(event) => setOpen(event.newState === "open")}
        onKeyDown={(event) => {
          // Space activates the focused popover control instead of triggering Capture / Freeze.
          if (event.key === " " && !event.shiftKey) {
            event.stopPropagation();
            event.nativeEvent.stopPropagation();
          }
        }}
      >
        {children(() => panelRef.current?.hidePopover())}
      </div>
    </>
  );
}
