import { useId, useRef } from "react";
import { getSampleCount, type CaptureItem } from "../model/capture.ts";
import type { LegalTab } from "./LegalModal.tsx";

const PREVIEW_DESCRIPTION = "Try experimental features that may change or be removed.";

export interface GalleryStripProps {
  captures: readonly CaptureItem[];
  waveformCount: number;
  selectedId: string | null;
  liveActive: boolean;
  canExportWaveform: boolean;
  canExportZwCap: boolean;
  canExportAny: boolean;
  beepEnabled: boolean;
  previewFeaturesEnabled: boolean;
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
  onToggleBeep: (val: boolean) => void;
  onTogglePreviewFeatures: (enabled: boolean) => void;
  onToggleLog: () => void;
  onOpenLegal: (tab: LegalTab) => void;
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
  const previewDescriptionId = useId();
  const unread = props.unreadFpgaDiagnostics;
  const unreadLabel = unread ? `${unread} unread FPGA transfer ${unread === 1 ? "diagnostic" : "diagnostics"}` : undefined;

  return (
    <footer className="bottom-bar" data-tour="bottom-bar">
      <div className="gallery-strip">
        {props.captures.length === 0 ? (
          <span className="gallery-empty">
            No saved captures yet — capture from USB, trigger a Gallery push, or open a file.
          </span>
        ) : (
          props.captures.map((cap, idx) => {
            const tag = tagFor(cap);
            const selected = !props.liveActive && cap.id === props.selectedId;
            return (
              <div
                key={cap.id}
                className={`thumb-chip ${selected ? "selected" : ""}`}
                onClick={() => props.onSelect(cap.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") props.onSelect(cap.id);
                }}
              >
                <span className={`thumb-tag ${tag.cls}`}>{tag.label}</span>
                <span>
                  #{idx + 1} {cap.title} ({tag.detail})
                </span>
                <button
                  className="thumb-del"
                  title="Remove capture"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onDelete(cap.id);
                  }}
                >
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="action-bar">
        <div className="ctrl-group">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".zwcap,.bin,.txt,.zwshot,.zwdump,.zwenv,.zwflsh,.zflsh,.fls,.dat,.zwhist,.zip"
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                props.onOpenFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
          <button onClick={() => fileInputRef.current?.click()}>Open File…</button>
          <button
            disabled={!props.canExportZwCap}
            onClick={props.onSaveZwCap}
            title="Save the currently selected waveform capture to .zwcap"
          >
            Save .zwcap
          </button>
          {props.waveformCount > 1 && (
            <button
              onClick={props.onSaveAllZwCap}
              title={`Export all ${props.waveformCount} waveform captures into one .zwcap archive`}
            >
              Save All ({props.waveformCount})
            </button>
          )}

          <div className="sep" />

          <button disabled={!props.canExportAny} onClick={props.onSavePng}>
            Save PNG
          </button>
          <button disabled={!props.canExportAny} onClick={props.onCopyPng}>
            Copy PNG
          </button>
          <button disabled={!props.canExportWaveform} onClick={props.onExportCsv}>
            Export CSV
          </button>

          {props.undoLabel && (
            <span className="undo-toast">
              Removed {props.undoLabel}
              <button onClick={props.onUndoDelete}>Undo</button>
            </span>
          )}
        </div>

        <div className="ctrl-group">
          <label className="check-label">
            <input
              type="checkbox"
              checked={props.beepEnabled}
              onChange={(e) => props.onToggleBeep(e.target.checked)}
            />
            Beep on capture
          </label>
          <button
            onClick={props.onToggleLog}
            className={unread ? "diag-toggle-unread" : undefined}
            aria-label={unreadLabel ? `Diagnostic Log · ${unreadLabel}` : undefined}
            title={unreadLabel ? `${unreadLabel}. Open Diagnostic Log to inspect the marked entries.` : undefined}
          >
            {props.logOpen ? "Hide Log" : "Diagnostic Log"}
            {unread > 0 && <span className="diag-unread-count" aria-hidden="true">{unread}</span>}
          </button>
          {import.meta.env.DEV && <span className="diag-announcement" role="status">{unreadLabel}</span>}
          <label className="check-label" title={PREVIEW_DESCRIPTION}>
            <input
              type="checkbox"
              checked={props.previewFeaturesEnabled}
              aria-describedby={previewDescriptionId}
              onChange={(e) => props.onTogglePreviewFeatures(e.target.checked)}
            />
            Preview features
          </label>
          <span id={previewDescriptionId} hidden>{PREVIEW_DESCRIPTION}</span>
          <div className="sep" />
          <div className="legal-footer-links">
            <button
              type="button"
              className="ghost legal-link-btn"
              title="Use at your own risk — view Disclaimer & Terms of Use"
              onClick={() => props.onOpenLegal("disclaimer")}
            >
              Disclaimer
            </button>
            <span className="stage-welcome-sep" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              className="ghost legal-link-btn"
              title="Local storage & Cloudflare Web Analytics privacy notice"
              onClick={() => props.onOpenLegal("privacy")}
            >
              Privacy
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
