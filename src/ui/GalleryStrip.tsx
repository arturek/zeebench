import { CAPTURE_FILE_ACCEPT } from "../parsers/detect.ts";
import { useEffect, useRef, useState } from "react";
import { normalizeSaveFormat, type SaveFormat } from "../storage/db.ts";
import type { GalleryFolderStatus } from "../storage/gallery-folder.ts";
import { ViewportPopover } from "./ViewportPopover.tsx";
import { GalleryWaveformPreview } from "./GalleryWaveformPreview.tsx";
import { getSampleCount, type CaptureItem } from "../model/capture.ts";

export interface GalleryStripProps {
  hidden?: boolean;
  theme: "dark" | "light";
  ch1Color: string | null;
  ch2Color: string | null;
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
  onPrevCapture: () => void;
  onNextCapture: () => void;
  onOpenFiles: (files: FileList) => void;
  defaultSaveFormat: SaveFormat;
  onDefaultSaveFormatChange: (format: SaveFormat) => void;
  onSaveCapture: (format: SaveFormat) => void;
  onSaveAllZwCap: () => void;
  onSavePng: () => void;
  onCopyPng: () => void;
  onExportCsv: () => void;
  onToggleLog: () => void;
  folderSupported: boolean;
  folderStatus: GalleryFolderStatus;
  folderName: string | null;
  folderError: string | null;
  unsyncedLocalCount: number;
  onLinkFolder: () => void;
  onReconnectFolder: () => void;
  onRefreshFolder: () => void;
  onPushLocalToFolder: () => void;
  onUnlinkFolder: () => void;
}

const galleryFilters = ["All", "FPGA", "LCD", "Other"] as const;
const captureTimeFormat = new Intl.DateTimeFormat(undefined, {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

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
  if (cap.kind === "sigrok") {
    return { label: "SR", cls: "ascii", detail: [cap.ch1?.label, cap.ch2?.label].filter(Boolean).join(" / ") };
  }
  if (cap.kind === "ascii-dump") {
    return { label: "ASC", cls: "ascii", detail: `${getSampleCount(cap).toLocaleString()} pts` };
  }
  return { label: "FPGA", cls: "", detail: `${getSampleCount(cap).toLocaleString()} pts` };
}

function StorageLocationIcon({ folderFilename }: { folderFilename?: string }) {
  if (folderFilename) {
    const label = `Saved in linked folder (${folderFilename})`;
    return (
      <span className="gallery-storage-icon folder" title={label} aria-label={label}>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
        </svg>
      </span>
    );
  }
  const label = "Stored in temporary browser memory (IndexedDB)";
  return (
    <span className="gallery-storage-icon browser" title={label} aria-label={label}>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <ellipse cx="8" cy="4" rx="5" ry="2" />
        <path d="M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4" />
        <path d="M3 8c0 1.1 2.24 2 5 2s5-.9 5-2" />
      </svg>
    </span>
  );
}

export function GalleryStrip(props: GalleryStripProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const closeGalleryRef = useRef<HTMLButtonElement>(null);
  const [filter, setFilter] = useState<(typeof galleryFilters)[number]>("All");
  const [search, setSearch] = useState("");
  const { captures } = props;
  const showSearch = captures.length > 6;
  const query = showSearch ? search.trim().toLowerCase() : "";
  const selectedIndex = props.liveActive ? -1 : captures.findIndex((cap) => cap.id === props.selectedId);
  const galleryLabel = selectedIndex < 0
    ? `Gallery (${captures.length})`
    : `Gallery (${selectedIndex + 1}/${captures.length})`;
  const visibleCaptures = captures.map((cap, index) => ({ cap, index })).filter(({ cap }) => {
    const type = cap.kind === "fpga-dump" ? "FPGA" : cap.kind === "lcd-screenshot" ? "LCD" : "Other";
    return (filter === "All" || type === filter) &&
      (!query || cap.title.toLowerCase().includes(query) || cap.deviceModel.toLowerCase().includes(query));
  });
  const unread = props.unreadFpgaDiagnostics;
  const rx = `RX: ${props.rxBytes.toLocaleString()} B`;
  const status = `${props.statusText} · ${rx}`;
  const unreadLabel = unread ? `${unread} unread FPGA transfer ${unread === 1 ? "diagnostic" : "diagnostics"}` : undefined;

  useEffect(() => {
    if (!showSearch) setSearch("");
    if (captures.length === 0) setFilter("All");
  }, [captures.length, showSearch]);

  const renderUndoControls = (onUndo: () => void) => props.undoLabel && (
    <>
      <span role="status" title={props.undoLabel}>Removed {props.undoLabel}</span>
      <button type="button" onClick={onUndo}>Undo</button>
    </>
  );

  return (
    <footer className="bottom-bar" data-tour="bottom-bar" data-help="gallery" hidden={props.hidden}>
      <div className="action-bar">
        <div className="gallery-step-group">
          <ViewportPopover
            label={galleryLabel}
            help="gallery"
            tour={props.folderSupported || props.folderStatus !== "unlinked" ? "gallery-folder" : undefined}
            trigger={<>{galleryLabel} <span aria-hidden="true">▴</span></>}
            panelClassName="gallery-popover"
            align="left"
          >
            {(close) => (
              <>
                <div className="gallery-popover-head">
                  <h2>Saved Captures ({captures.length})</h2>
                  {captures.length > 0 && (
                    <div className="gallery-filter-bar" role="group" aria-label="Capture type" data-help="gallery">
                      {galleryFilters.map((type) => (
                        <button key={type} type="button" aria-pressed={filter === type} onClick={() => setFilter(type)}>
                          {type}
                        </button>
                      ))}
                    </div>
                  )}
                  {showSearch && (
                    <input
                      type="search"
                      aria-label="Search captures by title or device model"
                      placeholder="Search…"
                      value={search}
                      onChange={(event) => setSearch(event.currentTarget.value)}
                    />
                  )}
                  <button ref={closeGalleryRef} type="button" aria-label="Close Gallery" onClick={close}>×</button>
                  {props.undoLabel && (
                    <div className="gallery-undo">
                      {renderUndoControls(() => {
                        closeGalleryRef.current?.focus();
                        props.onUndoDelete();
                      })}
                    </div>
                  )}
                </div>
                <div className="gallery-grid">
                  {captures.length === 0 ? (
                    <p className="gallery-empty">
                      No saved captures yet. Capture from USB, trigger a Gallery push, or open a file.
                    </p>
                  ) : visibleCaptures.length === 0 ? (
                    <div className="gallery-empty">
                      No captures match the current filters.
                      <button type="button" onClick={() => {
                        closeGalleryRef.current?.focus();
                        setFilter("All");
                        setSearch("");
                      }}>Clear filter</button>
                    </div>
                  ) : visibleCaptures.map(({ cap, index }) => {
                    const tag = tagFor(cap);
                    const selected = index === selectedIndex;
                    const timestamp = new Date(cap.createdAt);
                    return (
                      <div key={cap.id} className={`gallery-card${selected ? " selected" : ""}`}>
                        <button
                          type="button"
                          className="gallery-card-select"
                          aria-pressed={selected}
                          onClick={() => props.onSelect(cap.id)}
                        >
                          <span className="gallery-card-text">
                            <span className="gallery-card-title">
                              <span className={`thumb-tag ${tag.cls}`}>{tag.label}</span>
                              <StorageLocationIcon folderFilename={cap.folderFilename} />
                              <span>#{index + 1}</span>
                              <span title={cap.folderFilename ? `${cap.title} (${cap.folderFilename})` : cap.title}>{cap.title}</span>
                            </span>
                            <span className="gallery-card-detail">
                              {tag.detail}
                              {!Number.isNaN(timestamp.getTime()) && (
                                <> · <time dateTime={timestamp.toISOString()}>{captureTimeFormat.format(timestamp)}</time></>
                              )}
                            </span>
                          </span>
                          {cap.kind !== "lcd-screenshot" && getSampleCount(cap) > 0 && (
                            <GalleryWaveformPreview capture={cap} theme={props.theme}
                              ch1Color={props.ch1Color} ch2Color={props.ch2Color} />
                          )}
                        </button>
                        <button type="button" className="thumb-del" aria-label={`Remove ${cap.title}`} onClick={() => {
                          closeGalleryRef.current?.focus();
                          props.onDelete(cap.id);
                        }}>×</button>
                      </div>
                    );
                  })}
                </div>
                {props.folderStatus === "connected" || props.folderStatus === "syncing" ? (
                  <div className="gallery-folder-bar connected" role="status">
                    <span className="gallery-folder-label">
                      Folder: <strong title={props.folderName ?? undefined}>{props.folderName ?? "Linked"}</strong>
                      {props.folderStatus === "syncing" && " · Syncing…"}
                    </span>
                    <div className="gallery-folder-actions">
                      {props.unsyncedLocalCount > 0 && (
                        <button
                          type="button"
                          disabled={props.folderStatus === "syncing"}
                          onClick={props.onPushLocalToFolder}
                          title="Save browser-only captures into the linked folder"
                        >
                          Save {props.unsyncedLocalCount} local
                        </button>
                      )}
                      <button type="button" disabled={props.folderStatus === "syncing"} onClick={props.onRefreshFolder}>
                        Refresh
                      </button>
                      <button type="button" disabled={props.folderStatus === "syncing"} onClick={props.onLinkFolder}>
                        Change…
                      </button>
                      <button type="button" disabled={props.folderStatus === "syncing"} onClick={props.onUnlinkFolder}>
                        Unlink
                      </button>
                    </div>
                    {props.folderError && (
                      <p className="gallery-folder-error" role="alert">{props.folderError}</p>
                    )}
                  </div>
                ) : props.folderStatus === "needs-permission" ? (
                  <div className="gallery-folder-bar pending" role="status">
                    <span className="gallery-folder-label">
                      Folder: <strong title={props.folderName ?? undefined}>{props.folderName ?? "Linked"}</strong> — reconnect to sync
                    </span>
                    <div className="gallery-folder-actions">
                      <button type="button" onClick={props.onReconnectFolder}>Reconnect</button>
                      <button type="button" onClick={props.onUnlinkFolder}>Unlink</button>
                    </div>
                    {props.folderError && (
                      <p className="gallery-folder-error" role="alert">{props.folderError}</p>
                    )}
                  </div>
                ) : (
                  <div className="gallery-storage-row">
                    <p className="gallery-storage-note" role="note">
                      Temporary browser storage — captures are stored locally in IndexedDB and may be evicted or cleared by the browser. Export important captures to disk.
                    </p>
                    {props.folderSupported && (
                      <button
                        type="button"
                        onClick={props.onLinkFolder}
                        title="Link a local, Google Drive, or OneDrive folder to save and load gallery captures"
                      >
                        Link Folder…
                      </button>
                    )}
                    {props.folderError && (
                      <p className="gallery-folder-error" role="alert">{props.folderError}</p>
                    )}
                  </div>
                )}
              </>
            )}
          </ViewportPopover>
          <button type="button" aria-label="Previous saved capture" title="Previous saved capture"
            disabled={captures.length <= 1} onClick={props.onPrevCapture}>‹</button>
          <button type="button" aria-label="Next saved capture" title="Next saved capture"
            disabled={captures.length <= 1} onClick={props.onNextCapture}>›</button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={CAPTURE_FILE_ACCEPT}
          hidden
          onChange={(e) => {
            if (e.target.files?.length) {
              props.onOpenFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />
        <button type="button" onClick={() => fileInputRef.current?.click()}>Open File…</button>
        <button
          type="button"
          disabled={!props.canExportWaveform || (props.defaultSaveFormat === "zwcap" && !props.canExportZwCap)}
          title={props.defaultSaveFormat === "zwcap" && !props.canExportZwCap
            ? "This capture cannot be saved as .zwcap. Choose another format under Export."
            : "Save Capture"}
          onClick={() => props.onSaveCapture(props.defaultSaveFormat)}
        >
          Save .{props.defaultSaveFormat}
        </button>
        <ViewportPopover label="Export" trigger={<>Export <span aria-hidden="true">▾</span></>} panelClassName="export-popover" help="gallery">
          {(close) => (
            <>
              <label>
                Default Save Format
                <select
                  value={props.defaultSaveFormat}
                  onChange={(e) => props.onDefaultSaveFormatChange(normalizeSaveFormat(e.target.value))}
                >
                  <option value="zbs">Extensible (.zbs)</option>
                  <option value="sr">sigrok (.sr)</option>
                  <option value="zwcap">wm-tools (.zwcap)</option>
                </select>
              </label>
              {(["zbs", "sr", "zwcap"] as const).map((format) => (
                <button
                  key={format}
                  type="button"
                  disabled={format === "zwcap" ? !props.canExportZwCap : !props.canExportWaveform}
                  onClick={() => { props.onSaveCapture(format); close(); }}
                >
                  Export .{format}
                </button>
              ))}
              {props.waveformCount > 1 && (
                <button
                  type="button"
                  onClick={() => { props.onSaveAllZwCap(); close(); }}
                  title={`Export all ${props.waveformCount} waveform captures into one .zwcap archive`}
                >
                  Save All .zwcap ({props.waveformCount})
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
    </footer>
  );
}
