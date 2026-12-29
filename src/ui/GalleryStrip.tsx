import { getHelpTopic, openHelpTopic } from "../help/topics.ts";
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
  projects: readonly string[];
  activeProject: string | null;
  onActiveProjectChange: (project: string | null) => void;
  onCreateProject: (name: string) => Promise<{ ok: boolean; name?: string; error?: string }>;
  onRenameCapture: (id: string, newTitle: string) => Promise<{ ok: boolean; error?: string }>;
  onMoveCapture: (id: string, targetProject: string | null) => Promise<{ ok: boolean; error?: string }>;
}

const galleryFilters = ["All", "FPGA", "LCD", "Other"] as const;
let undoHighlightShownThisSession = false;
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

function FolderIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
    </svg>
  );
}

function FolderPlusIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
      <path d="M8 7.5v3.5M6.25 9.25h3.5" />
    </svg>
  );
}

function UploadToFolderIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 11V3.5M5 6.5 8 3.5l3 3" />
      <path d="M2.5 11.5v1.2A1.3 1.3 0 0 0 3.8 14h8.4a1.3 1.3 0 0 0 1.3-1.3v-1.2" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M13.5 3v3.2h-3.2" />
    </svg>
  );
}

function FolderSwitchIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
      <path d="M6.2 9h3.6M8.3 7.4 10 9l-1.7 1.6" />
    </svg>
  );
}

function UnlinkIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.5 6.5 11.2 4.8a2.3 2.3 0 1 1 3.3 3.3l-1.7 1.7" />
      <path d="M6.5 9.5 4.8 11.2a2.3 2.3 0 1 1-3.3-3.3l1.7-1.7" />
      <path d="M3 3l10 10" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7L7.6 4.7" />
      <path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l1.2-1.2" />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 6.5H10a3.5 3.5 0 0 1 0 7H7" />
      <path d="M6 4 3.5 6.5 6 9" />
    </svg>
  );
}

function StorageLocationIcon({ folderFilename }: { folderFilename?: string }) {
  if (folderFilename) {
    const label = `Saved in linked folder (${folderFilename})`;
    return (
      <span className="gallery-storage-icon folder" title={label} aria-label={label}>
        <FolderIcon />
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
  const [projectFilter, setProjectFilter] = useState<string>(() => props.activeProject ?? "__all__");
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [projectActionError, setProjectActionError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [highlightUndo, setHighlightUndo] = useState(false);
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
    const matchesProject =
      projectFilter === "__all__"
        ? true
        : projectFilter === "__root__"
          ? !cap.project
          : cap.project === projectFilter;
    return matchesProject &&
      (filter === "All" || type === filter) &&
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

  useEffect(() => {
    if (projectFilter !== "__all__" && projectFilter !== "__root__" && !props.projects.includes(projectFilter)) {
      setProjectFilter("__all__");
    }
  }, [projectFilter, props.projects]);

  useEffect(() => {
    if (!props.undoLabel || undoHighlightShownThisSession) return;
    undoHighlightShownThisSession = true;
    setHighlightUndo(true);
    const timer = window.setTimeout(() => setHighlightUndo(false), 1600);
    return () => window.clearTimeout(timer);
  }, [props.undoLabel]);

  const submitNewProject = async (): Promise<void> => {
    setProjectActionError(null);
    const res = await props.onCreateProject(newProjectName);
    if (!res.ok) {
      setProjectActionError(res.error ?? "Failed to create project.");
      return;
    }
    if (res.name) setProjectFilter(res.name);
    setNewProjectName("");
    setCreatingProject(false);
  };

  const submitRename = async (id: string): Promise<void> => {
    if (renameBusy) return;
    setProjectActionError(null);
    setRenameBusy(true);
    try {
      const res = await props.onRenameCapture(id, renameDraft);
      if (!res.ok) {
        setProjectActionError(res.error ?? "Failed to rename capture.");
        return;
      }
      setRenamingId(null);
      setRenameDraft("");
    } finally {
      setRenameBusy(false);
    }
  };

  const submitMove = async (id: string, value: string): Promise<void> => {
    if (moveBusy) return;
    setProjectActionError(null);
    setMoveBusy(true);
    try {
      const targetProject = value === "__root__" ? null : value;
      const res = await props.onMoveCapture(id, targetProject);
      if (!res.ok) {
        setProjectActionError(res.error ?? "Failed to move capture.");
        return;
      }
      setMovingId(null);
    } finally {
      setMoveBusy(false);
    }
  };

  const renderUndoControls = (onUndo: () => void) => props.undoLabel && (
    <>
      <span role="status" title={props.undoLabel}>Removed {props.undoLabel}</span>
      <button type="button" className="gallery-icon-btn" onClick={onUndo}>
        <UndoIcon />
        <span>Undo</span>
      </button>
    </>
  );

  return (
    <footer className="bottom-bar" data-tour="bottom-bar" data-help="gallery" hidden={props.hidden}>
      <div className="action-bar">
        <div className="gallery-step-group">
          <ViewportPopover
            label={galleryLabel}
            help="gallery"
            showHelpButton={false}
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
                  <div className="gallery-popover-head-actions">
                    <button
                      type="button"
                      className="popover-help-btn"
                      title={`Open ${getHelpTopic("gallery").title} help`}
                      onClick={() => openHelpTopic(getHelpTopic("gallery"))}
                    >
                      ? Help
                    </button>
                    <button ref={closeGalleryRef} type="button" aria-label="Close Gallery" onClick={close}>×</button>
                  </div>
                  {props.undoLabel && (
                    <div className={highlightUndo ? "gallery-undo gallery-undo-flash" : "gallery-undo"}>
                      {renderUndoControls(() => {
                        closeGalleryRef.current?.focus();
                        props.onUndoDelete();
                      })}
                    </div>
                  )}
                </div>
                <div className="gallery-project-bar">
                  <label className="gallery-project-field">
                    <FolderIcon />
                    <span>Project</span>
                    <select
                      aria-label="Project (filters list and sets destination for new traces)"
                      title="Filter by project; when a project is selected, new traces are saved into it"
                      value={projectFilter}
                      onChange={(event) => {
                        const v = event.currentTarget.value;
                        setProjectFilter(v);
                        props.onActiveProjectChange(v === "__all__" || v === "__root__" ? null : v);
                      }}
                    >
                      <option value="__all__">All projects</option>
                      <option value="__root__">Root (unfiled)</option>
                      {props.projects.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </label>
                  {creatingProject ? (
                    <div className="gallery-project-create">
                      <input
                        type="text"
                        autoFocus
                        aria-label="New project name"
                        placeholder="Project name…"
                        value={newProjectName}
                        onChange={(event) => setNewProjectName(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void submitNewProject();
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            setCreatingProject(false);
                            setNewProjectName("");
                            setProjectActionError(null);
                          }
                        }}
                      />
                      <button type="button" onClick={() => void submitNewProject()}>Add</button>
                      <button
                        type="button"
                        onClick={() => {
                          setCreatingProject(false);
                          setNewProjectName("");
                          setProjectActionError(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="gallery-icon-btn"
                      onClick={() => {
                        setCreatingProject(true);
                        setProjectActionError(null);
                      }}
                      title="Create a new project (subfolder in a linked folder)"
                    >
                      <FolderPlusIcon />
                      <span>Project</span>
                    </button>
                  )}
                  {projectActionError && (
                    <p className="gallery-folder-error" role="alert">{projectActionError}</p>
                  )}
                </div>
                <div className="gallery-grid">
                  {captures.length === 0 ? (
                    <p className="gallery-empty">
                      No saved captures yet. Capture from USB, trigger a Gallery push, or open a file.
                    </p>
                  ) : visibleCaptures.length === 0 ? (
                    <div className="gallery-empty">
                      {projectFilter !== "__all__" && filter === "All" && !query ? (
                        <>
                          {projectFilter === "__root__"
                            ? "No unfiled captures in Root."
                            : `No captures in "${projectFilter}" yet. New traces will be saved here.`}
                          <button type="button" onClick={() => {
                            closeGalleryRef.current?.focus();
                            setProjectFilter("__all__");
                            props.onActiveProjectChange(null);
                          }}>Show all projects</button>
                        </>
                      ) : (
                        <>
                          No captures match the current filters.
                          <button type="button" onClick={() => {
                            closeGalleryRef.current?.focus();
                            setFilter("All");
                            setProjectFilter("__all__");
                            props.onActiveProjectChange(null);
                            setSearch("");
                          }}>Clear filter</button>
                        </>
                      )}
                    </div>
                  ) : visibleCaptures.map(({ cap, index }) => {
                    const tag = tagFor(cap);
                    const selected = index === selectedIndex;
                    const timestamp = new Date(cap.createdAt);
                    const isRenaming = renamingId === cap.id;
                    const isMoving = movingId === cap.id;
                    return (
                      <div key={cap.id} className={`gallery-card${selected ? " selected" : ""}`}>
                        {isRenaming ? (
                          <div className="gallery-inline-edit">
                            <input
                              type="text"
                              autoFocus
                              disabled={renameBusy}
                              aria-label={`New name for ${cap.title}`}
                              value={renameDraft}
                              onChange={(event) => setRenameDraft(event.currentTarget.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  void submitRename(cap.id);
                                } else if (event.key === "Escape") {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  setRenamingId(null);
                                  setRenameDraft("");
                                  setProjectActionError(null);
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="gallery-card-action"
                              disabled={renameBusy}
                              aria-label="Save name"
                              title="Save name"
                              onClick={() => void submitRename(cap.id)}
                            >
                              ✓
                            </button>
                            <button
                              type="button"
                              className="gallery-card-action"
                              disabled={renameBusy}
                              aria-label="Cancel rename"
                              title="Cancel rename"
                              onClick={() => {
                                setRenamingId(null);
                                setRenameDraft("");
                                setProjectActionError(null);
                              }}
                            >
                              ×
                            </button>
                          </div>
                        ) : isMoving ? (
                          <div className="gallery-inline-edit">
                            <select
                              autoFocus
                              disabled={moveBusy}
                              aria-label={`Move ${cap.title} to project`}
                              value={cap.project ?? "__root__"}
                              onChange={(event) => void submitMove(cap.id, event.currentTarget.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  setMovingId(null);
                                  setProjectActionError(null);
                                }
                              }}
                            >
                              <option value="__root__">Root (unfiled)</option>
                              {props.projects.map((p) => (
                                <option key={p} value={p}>{p}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="gallery-card-action"
                              disabled={moveBusy}
                              aria-label="Cancel move"
                              title="Cancel move"
                              onClick={() => {
                                setMovingId(null);
                                setProjectActionError(null);
                              }}
                            >
                              ×
                            </button>
                          </div>
                        ) : (
                          <>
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
                                  {cap.project && <span className="gallery-project-pill">{cap.project}</span>}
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
                            <div className="gallery-card-actions">
                              <button
                                type="button"
                                className="gallery-card-action"
                                aria-label={`Rename ${cap.title}`}
                                title="Rename"
                                onClick={() => {
                                  setMovingId(null);
                                  setRenamingId(cap.id);
                                  setRenameDraft(cap.title);
                                  setProjectActionError(null);
                                }}
                              >
                                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M11.5 2.5a1.5 1.5 0 0 1 2.1 2.1L5.2 13 2 14l1-3.2z" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className="gallery-card-action"
                                aria-label={`Move ${cap.title} to project`}
                                title="Move to project"
                                onClick={() => {
                                  setRenamingId(null);
                                  setMovingId(cap.id);
                                  setProjectActionError(null);
                                }}
                              >
                                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.8h4.5A1.5 1.5 0 0 1 14 6.3v5.2A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
                                  <path d="M6.5 9h3.5M8.5 7.5 10 9l-1.5 1.5" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className="thumb-del"
                                aria-label={`Remove ${cap.title}`}
                                title={cap.folderFilename ? "Remove (also deletes file from linked folder)" : "Remove"}
                                onClick={() => {
                                  closeGalleryRef.current?.focus();
                                  props.onDelete(cap.id);
                                }}
                              >×</button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                {props.folderStatus === "connected" || props.folderStatus === "syncing" ? (
                  <div className="gallery-folder-bar connected" role="status">
                    <span className="gallery-folder-label">
                      <span className="gallery-storage-icon folder"><FolderIcon /></span>
                      <strong title={props.folderName ?? undefined}>{props.folderName ?? "Linked"}</strong>
                      {props.folderStatus === "syncing" && " · Syncing…"}
                    </span>
                    <div className="gallery-folder-actions">
                      {props.unsyncedLocalCount > 0 && (
                        <button
                          type="button"
                          className="gallery-icon-btn"
                          disabled={props.folderStatus === "syncing"}
                          onClick={props.onPushLocalToFolder}
                          title="Save browser-only captures into the linked folder"
                        >
                          <UploadToFolderIcon />
                          <span>Save {props.unsyncedLocalCount} local</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="gallery-icon-btn"
                        disabled={props.folderStatus === "syncing"}
                        aria-label="Refresh linked folder"
                        title="Refresh folder"
                        onClick={props.onRefreshFolder}
                      >
                        <RefreshIcon />
                      </button>
                      <button
                        type="button"
                        className="gallery-icon-btn"
                        disabled={props.folderStatus === "syncing"}
                        aria-label="Change linked folder"
                        title="Change folder…"
                        onClick={props.onLinkFolder}
                      >
                        <FolderSwitchIcon />
                      </button>
                      <button
                        type="button"
                        className="gallery-icon-btn"
                        disabled={props.folderStatus === "syncing"}
                        aria-label="Unlink folder"
                        title="Unlink folder (keeps files on disk)"
                        onClick={props.onUnlinkFolder}
                      >
                        <UnlinkIcon />
                      </button>
                    </div>
                    {props.folderError && (
                      <p className="gallery-folder-error" role="alert">{props.folderError}</p>
                    )}
                  </div>
                ) : props.folderStatus === "needs-permission" ? (
                  <div className="gallery-folder-bar pending" role="status">
                    <span className="gallery-folder-label">
                      <span className="gallery-storage-icon"><FolderIcon /></span>
                      <strong title={props.folderName ?? undefined}>{props.folderName ?? "Linked"}</strong> — reconnect to sync
                    </span>
                    <div className="gallery-folder-actions">
                      <button type="button" className="gallery-icon-btn" onClick={props.onReconnectFolder}>
                        <LinkIcon />
                        <span>Reconnect</span>
                      </button>
                      <button
                        type="button"
                        className="gallery-icon-btn"
                        aria-label="Unlink folder"
                        title="Unlink folder (keeps files on disk)"
                        onClick={props.onUnlinkFolder}
                      >
                        <UnlinkIcon />
                      </button>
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
                        className="gallery-icon-btn"
                        onClick={props.onLinkFolder}
                        title="Link a local, Google Drive, or OneDrive folder to save and load gallery captures"
                      >
                        <LinkIcon />
                        <span>Link Folder…</span>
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
