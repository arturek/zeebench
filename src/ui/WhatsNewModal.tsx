import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  RELEASE_DEVICES,
  featureIds,
  type Feature,
  type Release,
  type ReleaseDevice,
} from "../releases/catalogue.ts";
import { DEVICE_FAMILY_LABELS } from "../transport/platform.ts";
import { availableTourSteps, UiTour } from "./UiTour.tsx";

interface WhatsNewProps {
  enabledDevices: readonly ReleaseDevice[];
  available: readonly Release[];
  relevant: readonly Release[];
  seen: readonly string[];
  onToggleDevice: (device: ReleaseDevice) => void;
  onSeen: (ids: string[]) => void;
  onClose: () => void;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

function renderWhatsNewIcon(token: string, key: string): ReactNode | null {
  const svgProps = {
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (token) {
    case ":folder-ok:":
      return (
        <svg key={key} className="whats-new-inline-icon ok" {...svgProps}>
          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
        </svg>
      );
    case ":db:":
      return (
        <svg key={key} className="whats-new-inline-icon muted" {...svgProps}>
          <ellipse cx="8" cy="4" rx="5" ry="2" />
          <path d="M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4" />
          <path d="M3 8c0 1.1 2.24 2 5 2s5-.9 5-2" />
        </svg>
      );
    case ":folder-plus:":
      return (
        <svg key={key} className="whats-new-inline-icon" {...svgProps}>
          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
          <path d="M8 7.5v3.5M6.25 9.25h3.5" />
        </svg>
      );
    case ":pencil:":
      return (
        <svg key={key} className="whats-new-inline-icon" {...svgProps}>
          <path d="M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L5.2 13 2 14l1-3.2z" />
        </svg>
      );
    case ":folder-move:":
      return (
        <svg key={key} className="whats-new-inline-icon" {...svgProps}>
          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
          <path d="M6.5 9h3.5M8.5 7.5 10 9l-1.5 1.5" />
        </svg>
      );
    case ":upload:":
      return (
        <svg key={key} className="whats-new-inline-icon" {...svgProps}>
          <path d="M8 11V3.5M5 6.5 8 3.5l3 3" />
          <path d="M2.5 11.5v1.2A1.3 1.3 0 0 0 3.8 14h8.4a1.3 1.3 0 0 0 1.3-1.3v-1.2" />
        </svg>
      );
    case ":refresh:":
      return (
        <svg key={key} className="whats-new-inline-icon" {...svgProps}>
          <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
          <path d="M13.5 3v3.2h-3.2" />
        </svg>
      );
    case ":link:":
      return (
        <svg key={key} className="whats-new-inline-icon" {...svgProps}>
          <path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7L7.6 4.7" />
          <path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l1.2-1.2" />
        </svg>
      );
    case ":unlink:":
      return (
        <svg key={key} className="whats-new-inline-icon" {...svgProps}>
          <path d="M9.5 6.5 11.2 4.8a2.3 2.3 0 1 1 3.3 3.3l-1.7 1.7" />
          <path d="M6.5 9.5 4.8 11.2a2.3 2.3 0 1 1-3.3-3.3l1.7-1.7" />
          <path d="M3 3l10 10" />
        </svg>
      );
    default:
      return null;
  }
}

function renderWhatsNewText(text: string): ReactNode {
  if (!text.includes(":")) return text;
  const parts = text.split(/(:[a-z-]+:)/g);
  return parts.map((part, idx) => renderWhatsNewIcon(part, `icon-${idx}`) ?? part);
}

function streamsSummary(enabledDevices: readonly ReleaseDevice[]): string {
  const active = RELEASE_DEVICES.filter((device) => enabledDevices.includes(device));
  if (active.length === 0) return "Streams: General";
  if (active.length === RELEASE_DEVICES.length) return "Streams: All";
  return `Streams: ${active.map((device) => DEVICE_FAMILY_LABELS[device]).join(", ")}`;
}

export function WhatsNewModal({
  enabledDevices,
  available,
  relevant,
  seen,
  onToggleDevice,
  onSeen,
  onClose,
}: WhatsNewProps) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [tour, setTour] = useState<Feature | null>(null);
  const [availableTours, setAvailableTours] = useState<ReadonlySet<string>>(new Set());
  const dialog = useRef<HTMLDialogElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const tourTrigger = useRef<HTMLButtonElement>(null);
  const seenOnOpen = useRef(seen);
  const hasDeviceUpdates = available.some(({ features }) => features.some((feature) => feature.devices));

  // Conditional controls such as Install app can appear after the list opens.
  useLayoutEffect(() => {
    if (tour) return;
    const refresh = () => {
      const ids = new Set<string>();
      for (const { features } of relevant) {
        for (const feature of features) {
          if (feature.tour && availableTourSteps(feature.tour).length) ids.add(feature.id);
        }
      }
      setAvailableTours(ids);
    };
    refresh();
    const observer = new MutationObserver((records) => {
      const changed = records.some(({ addedNodes, removedNodes }) =>
        [...addedNodes, ...removedNodes].some((node) =>
          node instanceof Element && (node.matches("[data-tour]") || node.querySelector("[data-tour]"))));
      if (changed) refresh();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", refresh);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }, [tour, relevant]);

  // Keep the list mounted so its scroll position, disclosures and filter survive a tour.
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element || tour) return;
    element.showModal();
    tourTrigger.current?.focus({ preventScroll: true });
    return () => element.close();
  }, [tour]);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) {
        setFilterOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [filterOpen]);

  useEffect(() => {
    if (!tour) onSeen(featureIds(relevant));
  }, [onSeen, relevant, tour]);

  return (
    <>
      <dialog
        ref={dialog}
        className="whats-new-dialog"
        aria-labelledby="whats-new-title"
        onCancel={(event) => {
          event.preventDefault();
          if (filterOpen) setFilterOpen(false);
          else onClose();
        }}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="modal-card" data-help="more">
          <div className="modal-header">
            <h2 id="whats-new-title">What's New</h2>
            {hasDeviceUpdates && (
              <div className="whats-new-filter" ref={filterRef}>
                <button
                  type="button"
                  className="whats-new-filter-trigger"
                  aria-haspopup="menu"
                  aria-expanded={filterOpen}
                  onClick={() => setFilterOpen((open) => !open)}
                >
                  {streamsSummary(enabledDevices)} <span aria-hidden="true">▾</span>
                </button>
                {filterOpen && (
                  <div className="whats-new-filter-menu" role="menu" aria-label="Release streams">
                    <label className="whats-new-stream-option muted">
                      <input type="checkbox" checked disabled />
                      <span>General</span>
                      <span className="whats-new-stream-hint">always on</span>
                    </label>
                    {RELEASE_DEVICES.map((device) => (
                      <label key={device} className="whats-new-stream-option">
                        <input
                          type="checkbox"
                          checked={enabledDevices.includes(device)}
                          onChange={() => onToggleDevice(device)}
                        />
                        <span>{DEVICE_FAMILY_LABELS[device]}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button type="button" className="ghost" onClick={onClose} aria-label="Close What's New">
              ×
            </button>
          </div>
          <div className="modal-body">
            {!relevant.length && (
              <p>{hasDeviceUpdates ? "Enable a device stream above to browse device updates." : "No updates yet."}</p>
            )}
            {relevant.map(({ date, features }) => (
              <section key={date} className="release">
                <time dateTime={date}>{dateFormat.format(new Date(date))}</time>
                {features.map((feature) => (
                  <article key={feature.id}>
                    <h3>
                      {feature.title}
                      {feature.preview && <span className="badge">Preview</span>}
                      {feature.devices?.map((device) =>
                        <span className="badge" key={device}>{DEVICE_FAMILY_LABELS[device]}</span>)}
                      {!seenOnOpen.current.includes(feature.id) && <span className="release-new">New</span>}
                    </h3>
                    <p>{renderWhatsNewText(feature.summary)}</p>
                    {availableTours.has(feature.id) && (
                      <button
                        type="button"
                        onClick={(event) => {
                          tourTrigger.current = event.currentTarget;
                          setTour(feature);
                        }}
                      >
                        Show me where
                      </button>
                    )}
                    {feature.tour && !availableTours.has(feature.id) ? (
                      feature.details?.map((text) => <p key={text}>{renderWhatsNewText(text)}</p>)
                    ) : !!feature.details?.length && (
                      <details>
                        <summary>Learn more</summary>
                        {feature.details.map((text) => <p key={text}>{renderWhatsNewText(text)}</p>)}
                      </details>
                    )}
                  </article>
                ))}
              </section>
            ))}
          </div>
        </div>
      </dialog>
      {tour && (
        <UiTour open steps={tour.tour} title={tour.title} hasCapture={false} onClose={() => setTour(null)} />
      )}
    </>
  );
}
