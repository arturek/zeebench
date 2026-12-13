import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { featureIds, type Feature, type Release } from "../releases/catalogue.ts";
import { DEVICE_FAMILY_LABELS, type DeviceFamily } from "../transport/platform.ts";
import { availableTourSteps, UiTour } from "./UiTour.tsx";

interface WhatsNewProps {
  family: DeviceFamily;
  available: readonly Release[];
  relevant: readonly Release[];
  seen: readonly string[];
  onSeen: (ids: string[]) => void;
  onClose: () => void;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

export function WhatsNewModal({ family, available, relevant, seen, onSeen, onClose }: WhatsNewProps) {
  const [all, setAll] = useState(false);
  const [tour, setTour] = useState<Feature | null>(null);
  const [availableTours, setAvailableTours] = useState<ReadonlySet<string>>(new Set());
  const dialog = useRef<HTMLDialogElement>(null);
  const tourTrigger = useRef<HTMLButtonElement>(null);
  const seenOnOpen = useRef(seen);
  const visible = all ? available : relevant;
  const hasDeviceUpdates = available.some(({ features }) => features.some((feature) => feature.devices));

  // Conditional controls such as Install app can appear after the list opens.
  useLayoutEffect(() => {
    if (tour) return;
    const refresh = () => {
      const ids = new Set<string>();
      for (const { features } of visible) {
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
  }, [tour, visible]);

  // Keep the list mounted so its scroll position, disclosures and filter survive a tour.
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element || tour) return;
    element.showModal();
    tourTrigger.current?.focus({ preventScroll: true });
    return () => element.close();
  }, [tour]);

  useEffect(() => {
    if (!tour) onSeen(featureIds(visible));
  }, [onSeen, visible, tour]);

  return (
    <>
      <dialog
        ref={dialog}
        className="whats-new-dialog"
        aria-labelledby="whats-new-title"
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="modal-card">
          <div className="modal-header">
            <h2 id="whats-new-title">What's New</h2>
            {hasDeviceUpdates && (
              <select
                aria-label="Filter updates"
                value={all ? "all" : "device"}
                onChange={(event) => setAll(event.target.value === "all")}
              >
                <option value="device">
                  {family === "auto" ? "General updates" : `For ${DEVICE_FAMILY_LABELS[family]}`}
                </option>
                <option value="all">All updates</option>
              </select>
            )}
            <button type="button" className="ghost" onClick={onClose} aria-label="Close What's New">
              ×
            </button>
          </div>
          <div className="modal-body">
            {!visible.length && (
              <p>{hasDeviceUpdates ? "Choose All updates to browse other devices." : "No updates yet."}</p>
            )}
            {visible.map(({ date, features }) => (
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
