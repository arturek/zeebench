import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
                    <p>{feature.summary}</p>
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
                      feature.details?.map((text) => <p key={text}>{text}</p>)
                    ) : !!feature.details?.length && (
                      <details>
                        <summary>Learn more</summary>
                        {feature.details.map((text) => <p key={text}>{text}</p>)}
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
