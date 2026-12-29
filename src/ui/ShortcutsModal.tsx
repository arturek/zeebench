import { Fragment, useEffect, useMemo, useState } from "react";
import { HELP_TOPICS, openHelpTopic } from "../help/topics.ts";
import {
  DEFAULT_SHORTCUTS_CONFIG,
  SHORTCUT_ACTIONS,
  SHORTCUT_CATEGORY_LABELS,
  SHORTCUT_CATEGORY_ORDER,
  assignShortcutBinding,
  eventToShortcut,
  formatShortcutForDisplay,
  getEffectiveBinding,
  hasAnyCustomBindings,
  isActionCustomized,
  resetShortcutBinding,
  type KeyboardShortcutsConfig,
  type ShortcutActionId,
} from "../model/shortcuts.ts";

export interface ShortcutsModalProps {
  config: KeyboardShortcutsConfig;
  onChange: (next: KeyboardShortcutsConfig) => void;
  onClose: () => void;
}

export function ShortcutsModal({ config, onChange, onClose }: ShortcutsModalProps) {
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [query, setQuery] = useState("");
  const [conflictNote, setConflictNote] = useState<string | null>(null);

  const anyCustom = hasAnyCustomBindings(config);

  useEffect(() => {
    if (recordingId !== null) {
      const onRecordKey = (e: KeyboardEvent): void => {
        e.preventDefault();
        e.stopPropagation();

        if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
          setRecordingId(null);
          return;
        }

        if (
          (e.key === "Backspace" || e.key === "Delete") &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.shiftKey &&
          !e.metaKey
        ) {
          const { next } = assignShortcutBinding(config, recordingId, "");
          onChange(next);
          setConflictNote(null);
          setRecordingId(null);
          return;
        }

        const binding = eventToShortcut(e);
        if (!binding) return;

        const { next, clearedAction } = assignShortcutBinding(config, recordingId, binding);
        onChange(next);
        setRecordingId(null);
        if (clearedAction) {
          setConflictNote(
            `Reassigned "${binding}" — "${clearedAction.label}" was unbound to avoid a conflict.`,
          );
        } else {
          setConflictNote(null);
        }
      };

      window.addEventListener("keydown", onRecordKey, true);
      return () => window.removeEventListener("keydown", onRecordKey, true);
    }

    const onEsc = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [config, onChange, onClose, recordingId]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SHORTCUT_CATEGORY_ORDER.map((category) => {
      const categoryLabel = SHORTCUT_CATEGORY_LABELS[category];
      const items = SHORTCUT_ACTIONS.filter((action) => {
        if (action.category !== category) return false;
        if (!q) return true;
        const binding = getEffectiveBinding(config, action.id).toLowerCase();
        return (
          action.label.toLowerCase().includes(q) ||
          action.description.toLowerCase().includes(q) ||
          categoryLabel.toLowerCase().includes(q) ||
          binding.includes(q)
        );
      });
      return { category, label: categoryLabel, items };
    }).filter((g) => g.items.length > 0);
  }, [config, query]);

  const handleResetAll = (): void => {
    setRecordingId(null);
    setConflictNote(null);
    onChange({ enabled: config.enabled, bindings: { ...DEFAULT_SHORTCUTS_CONFIG.bindings } });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      onClick={(e) => {
        if (e.target === e.currentTarget && recordingId === null) onClose();
      }}
    >
      <div className="modal-card shortcuts-modal-card" data-help="more-shortcuts">
        <div className="modal-header">
          <div className="ctrl-group">
            <strong className="shortcuts-modal-title">Keyboard Shortcuts</strong>
            <label
              className="check-label"
              title="Master switch to enable or pause all global keyboard shortcuts"
            >
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => onChange({ ...config, enabled: e.target.checked })}
              />
              Enable shortcuts
            </label>
          </div>
          <div className="ctrl-group">
            <button
              type="button"
              disabled={!anyCustom}
              onClick={handleResetAll}
              title="Restore every shortcut to its built-in default"
            >
              Reset All Defaults
            </button>
            <button
              type="button"
              className="help-icon-btn"
              title={`Open ${HELP_TOPICS["more-shortcuts"].title} help`}
              aria-label={`Open ${HELP_TOPICS["more-shortcuts"].title} help`}
              onClick={() => openHelpTopic(HELP_TOPICS["more-shortcuts"])}
            >
              ?
            </button>
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        <div className="modal-body shortcuts-body">
          <div className="shortcuts-toolbar">
            <input
              type="search"
              className="shortcuts-search"
              placeholder="Filter shortcuts by action or key (e.g. zoom, space, ctrl)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter keyboard shortcuts"
            />
            <span className="hint-text" style={{ margin: 0 }}>
              Click any key button to rebind · <code>Esc</code> cancels · <code>Backspace</code>{" "}
              unbinds
            </span>
          </div>

          {!config.enabled && (
            <div className="notice-banner" style={{ marginBottom: 10 }}>
              <span>
                Keyboard shortcuts are currently <strong>disabled</strong>. Toggle{" "}
                <strong>Enable shortcuts</strong> above to re-enable them.
              </span>
            </div>
          )}

          {conflictNote && (
            <div className="notice-banner shortcuts-conflict" role="status">
              <span>{conflictNote}</span>
              <button type="button" onClick={() => setConflictNote(null)}>
                Dismiss
              </button>
            </div>
          )}

          {filteredGroups.length === 0 ? (
            <p className="hint-text">No shortcuts match &ldquo;{query}&rdquo;.</p>
          ) : (
            <div className="shortcuts-groups">
              {filteredGroups.map((group) => (
                <section key={group.category} className="shortcuts-group">
                  <h3 className="shortcuts-group-title">{group.label}</h3>
                  <div className="shortcuts-list">
                    {group.items.map((action) => {
                      const effective = getEffectiveBinding(config, action.id);
                      const customized = isActionCustomized(config, action.id);
                      const isRecording = recordingId === action.id;
                      const tokens = formatShortcutForDisplay(effective);

                      return (
                        <div
                          key={action.id}
                          className={`shortcuts-row ${!config.enabled ? "disabled" : ""}`}
                        >
                          <div className="shortcuts-info">
                            <div className="shortcuts-label">
                              {action.label}
                              {customized && <span className="shortcuts-custom-dot">Edited</span>}
                            </div>
                            <div className="shortcuts-desc">{action.description}</div>
                          </div>

                          <div className="shortcuts-actions">
                            <button
                              type="button"
                              className={`shortcuts-key-btn ${isRecording ? "recording" : ""}`}
                              onClick={() =>
                                setRecordingId((prev) => (prev === action.id ? null : action.id))
                              }
                              title={
                                isRecording
                                  ? "Press new key combination (Esc to cancel, Backspace to unbind)"
                                  : "Click to assign a new key"
                              }
                            >
                              {isRecording ? (
                                <span className="shortcuts-recording-text">Press key…</span>
                              ) : tokens.length > 0 ? (
                                <span className="shortcuts-kbd-group">
                                  {tokens.map((tok, i) => (
                                    <Fragment key={`${tok}-${i}`}>
                                      {i > 0 && <span className="shortcuts-plus">+</span>}
                                      <kbd className="shortcuts-kbd">{tok}</kbd>
                                    </Fragment>
                                  ))}
                                </span>
                              ) : (
                                <span className="shortcuts-unbound">Unbound</span>
                              )}
                            </button>

                            <button
                              type="button"
                              className="ghost shortcuts-mini-btn"
                              disabled={!effective}
                              onClick={() => {
                                setRecordingId(null);
                                setConflictNote(null);
                                const { next } = assignShortcutBinding(config, action.id, "");
                                onChange(next);
                              }}
                              title="Unbind this shortcut"
                            >
                              Clear
                            </button>

                            <button
                              type="button"
                              className="ghost shortcuts-mini-btn"
                              disabled={!customized}
                              onClick={() => {
                                setRecordingId(null);
                                setConflictNote(null);
                                onChange(resetShortcutBinding(config, action.id));
                              }}
                              title={`Reset to default (${action.defaultBinding})`}
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}

          <p className="hint-text" style={{ marginTop: 12, marginBottom: 0 }}>
            Shortcuts automatically pause while typing in inputs, during firmware flashing, or when a
            modal or UI tour is open, and are saved locally in your browser.
          </p>
        </div>
      </div>
    </div>
  );
}
