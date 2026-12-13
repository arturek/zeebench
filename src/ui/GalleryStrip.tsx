import { useId, useRef, useState } from "react";
import { ViewportPopover } from "./ViewportPopover.tsx";
import { getSampleCount, type CaptureItem } from "../model/capture.ts";

export interface GalleryStripProps {
  hidden?: boolean;
  captures: readonly CaptureItem[];
  waveformCount: number;
  selectedId: string | null;
  liveActive: boolean;
  canExportWaveform: boolean;
  canExportZwCap: boolean;
  canExportAny: boolean;
  statusText: string;
  rxBytes: number;
  logOpen: boolean;
  unreadFpgaDiagnostics: number;
  undoLabel: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onUndoDelete: () => void;
  onOpenFiles: (files: FileList) => void;
  onSaveZwCap: () => void;
  onSaveAllZwCap: () => void;
  onSavePng: () => void;
  onCopyPng: () => void;
  onExportCsv: () => void;
  onToggleLog: () => void;
}

function tagFor(cap: CaptureItem): { label: string; cls: string; detail: string } {
  if (cap.kind === "lcd-screenshot") {
    return {
      label: "LCD",
      cls: "lcd",
      detail: cap.lcd ? `${cap.lcd.width}×${cap.lcd.height}` : "LCD",
    };
  }
  if (cap.kind === "live-envelope") {
    return { label: "ENV", cls: "gallery", detail: `${getSampleCount(cap)} px` };
  }
  if (cap.kind === "gallery-screenshot") {
    return { label: "GAL", cls: "gallery", detail: `${getSampleCount(cap)} px` };
  }
  if (cap.kind === "ascii-dump") {
    return { label: "ASC", cls: "ascii", detail: `${getSampleCount(cap).toLocaleString()} pts` };
  }
  return { label: "FPGA", cls: "", detail: `${getSampleCount(cap).toLocaleString()} pts` };
}

export function GalleryStrip(props: GalleryStripProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const galleryId = useId();
  const [galleryOpen, setGalleryOpen] = useState(false);
  const unread = props.unreadFpgaDiagnostics;
  const rx = `RX: ${props.rxBytes.toLocaleString()} B`;
  const status = `${props.statusText} · ${rx}`;
  const unreadLabel = unread ? `${unread} unread FPGA transfer ${unread === 1 ? "diagnostic" : "diagnostics"}` : undefined;

  return (
    <footer className="bottom-bar" data-tour="bottom-bar" hidden={props.hidden}>
      <div className="action-bar">
        <button
          type="button"
          aria-expanded={galleryOpen}
          aria-controls={galleryId}
          onClick={() => setGalleryOpen((open) => !open)}
        >
          Gallery ({props.captures.length}) <span aria-hidden="true">{galleryOpen ? "▾" : "▴"}</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".zwcap,.bin,.txt,.zwshot,.zwdump,.zwenv,.zwflsh,.zflsh,.fls,.dat,.zwhist,.zip"
          hidden
          onChange={(e) => {
            if (e.target.files?.length) {
              props.onOpenFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />
        <button type="button" onClick={() => fileInputRef.current?.click()}>Open File…</button>
        <ViewportPopover label="Export" trigger={<>Export <span aria-hidden="true">▾</span></>} panelClassName="export-popover">
          {(close) => (
            <>
              <button
                type="button"
                disabled={!props.canExportZwCap}
                onClick={() => { props.onSaveZwCap(); close(); }}
                title="Save the currently selected waveform capture to .zwcap"
              >
                Save .zwcap
              </button>
              {props.waveformCount > 1 && (
                <button
                  type="button"
                  onClick={() => { props.onSaveAllZwCap(); close(); }}
                  title={`Export all ${props.waveformCount} waveform captures into one .zwcap archive`}
                >
                  Save All ({props.waveformCount})
                </button>
              )}
              <button type="button" disabled={!props.canExportAny} onClick={() => { props.onSavePng(); close(); }}>
                Save PNG
              </button>
              <button type="button" disabled={!props.canExportAny} onClick={() => { props.onCopyPng(); close(); }}>
                Copy PNG
              </button>
              <button type="button" disabled={!props.canExportWaveform} onClick={() => { props.onExportCsv(); close(); }}>
                Export CSV
              </button>
            </>
          )}
        </ViewportPopover>
        <button
          type="button"
          onClick={props.onToggleLog}
          className={unread ? "diag-toggle-unread" : undefined}
          aria-expanded={props.logOpen}
          aria-label={unreadLabel ? `Diagnostic Log · ${unreadLabel}` : "Diagnostic Log"}
          title={unreadLabel ?? "Diagnostic Log"}
        >
          {props.logOpen ? "Hide Log" : "Log"}
          {unread > 0 && <span className="diag-unread-count" aria-hidden="true">{unread}</span>}
        </button>
        {import.meta.env.DEV && <span className="diag-announcement" role="status">{unreadLabel}</span>}
        <span className="status-mono footer-status" title={status}>
          <span>{props.statusText}</span>
          <span>{rx}</span>
        </span>
      </div>

      <div className="gallery-strip" id={galleryId} role="region" aria-label="Saved captures" hidden={!galleryOpen}>
        {props.captures.length === 0 ? (
          <span className="gallery-empty">
            No saved captures yet. Capture from USB, trigger a Gallery push, or open a file.
          </span>
        ) : (
          props.captures.map((cap, idx) => {
            const tag = tagFor(cap);
            const selected = !props.liveActive && cap.id === props.selectedId;
            return (
              <div key={cap.id} className={`thumb-chip ${selected ? "selected" : ""}`}>
                <button type="button" className="thumb-select" aria-pressed={selected} onClick={() => props.onSelect(cap.id)}>
                  <span className={`thumb-tag ${tag.cls}`}>{tag.label}</span>
                  <span>#{idx + 1} {cap.title} ({tag.detail})</span>
                </button>
                <button
                  type="button"
                  className="thumb-del"
                  aria-label={`Remove ${cap.title}`}
                  onClick={() => props.onDelete(cap.id)}
                >
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>

      {props.undoLabel && (
        <div className="undo-toast">
          <span role="status" title={props.undoLabel}>Removed {props.undoLabel}</span>
          <button type="button" onClick={props.onUndoDelete}>Undo</button>
        </div>
      )}
    </footer>
  );
}
