import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTCUTS_CONFIG,
  SHORTCUT_ACTIONS,
  assignShortcutBinding,
  eventToShortcut,
  formatShortcutForDisplay,
  getEffectiveBinding,
  hasAnyCustomBindings,
  isActionCustomized,
  isEditableEventTarget,
  matchShortcutAction,
  normalizeShortcutString,
  normalizeShortcutsConfig,
  resetShortcutBinding,
} from "./shortcuts.ts";

describe("keyboard shortcuts model", () => {
  it("adds the inspector shortcut without taking over an existing custom binding", () => {
    expect(matchShortcutAction(DEFAULT_SHORTCUTS_CONFIG, "I")?.id).toBe("toggleInspector");
    const config = normalizeShortcutsConfig({ bindings: { cycleTheme: "i" } });
    expect(matchShortcutAction(config, "I")?.id).toBe("cycleTheme");
    expect(getEffectiveBinding(config, "toggleInspector")).toBe("");
  });

  it("adds the focus mode shortcut without taking over an existing custom binding", () => {
    expect(matchShortcutAction(DEFAULT_SHORTCUTS_CONFIG, "Shift+F")?.id).toBe("toggleFocusMode");
    const config = normalizeShortcutsConfig({ bindings: { toggleFft: "shift+f" } });
    expect(matchShortcutAction(config, "Shift+F")?.id).toBe("toggleFft");
    expect(getEffectiveBinding(config, "toggleFocusMode")).toBe("");
  });

  it("defines unique, non-empty, canonical defaults for every action", () => {
    const seen = new Set<string>();
    for (const def of SHORTCUT_ACTIONS) {
      expect(def.defaultBinding.length).toBeGreaterThan(0);
      expect(normalizeShortcutString(def.defaultBinding)).toBe(def.defaultBinding);
      expect(seen.has(def.defaultBinding)).toBe(false);
      seen.add(def.defaultBinding);
    }
  });

  it("converts KeyboardEvents to canonical shortcut strings", () => {
    expect(eventToShortcut({ key: " " })).toBe("Space");
    expect(eventToShortcut({ key: " ", shiftKey: true })).toBe("Shift+Space");
    expect(eventToShortcut({ key: "l" })).toBe("L");
    expect(eventToShortcut({ key: "L", shiftKey: true })).toBe("Shift+L");
    expect(eventToShortcut({ key: "?", shiftKey: true })).toBe("?");
    expect(eventToShortcut({ key: "+", shiftKey: true })).toBe("+");
    expect(eventToShortcut({ key: "s", ctrlKey: true })).toBe("Ctrl+S");
    expect(eventToShortcut({ key: "C", ctrlKey: true, shiftKey: true })).toBe("Ctrl+Shift+C");
    expect(eventToShortcut({ key: "ArrowLeft" })).toBe("ArrowLeft");
    expect(eventToShortcut({ key: "PageUp" })).toBe("PageUp");

    // Modifier-only keys return null
    expect(eventToShortcut({ key: "Shift", shiftKey: true })).toBeNull();
    expect(eventToShortcut({ key: "Control", ctrlKey: true })).toBeNull();
    expect(eventToShortcut({ key: "Alt", altKey: true })).toBeNull();
    expect(eventToShortcut({ key: "Meta", metaKey: true })).toBeNull();
  });

  it("normalizes shortcut strings including '+' and modifier ordering", () => {
    expect(normalizeShortcutString("shift+ctrl+c")).toBe("Ctrl+Shift+C");
    expect(normalizeShortcutString("Ctrl++")).toBe("Ctrl++");
    expect(normalizeShortcutString("  spacebar ")).toBe("Space");
    expect(normalizeShortcutString("esc")).toBe("Escape");
    expect(normalizeShortcutString("")).toBe("");
    expect(normalizeShortcutString("   ")).toBe("");
  });

  it("normalizes persisted config safely across legacy/invalid shapes", () => {
    expect(normalizeShortcutsConfig(undefined)).toEqual(DEFAULT_SHORTCUTS_CONFIG);
    expect(normalizeShortcutsConfig("bad")).toEqual(DEFAULT_SHORTCUTS_CONFIG);
    expect(
      normalizeShortcutsConfig({
        enabled: false,
        bindings: {
          resetZoom: "0", // custom
          toggleCh1: "1", // matches default -> stripped
          toggleCh2: "", // explicit unbind -> preserved
          unknownAction: "Q", // unknown -> ignored
        },
      }),
    ).toEqual({
      enabled: false,
      bindings: {
        resetZoom: "0",
        toggleCh2: "",
      },
    });
  });

  it("assigns custom bindings, unbinds, and resolves conflicts", () => {
    // Rebind resetZoom ("R") to "L" (which is toggleLiveWaveform's default)
    const { next, clearedAction } = assignShortcutBinding(
      DEFAULT_SHORTCUTS_CONFIG,
      "resetZoom",
      "l",
    );
    expect(clearedAction?.id).toBe("toggleLiveWaveform");
    expect(getEffectiveBinding(next, "resetZoom")).toBe("L");
    expect(getEffectiveBinding(next, "toggleLiveWaveform")).toBe("");
    expect(isActionCustomized(next, "resetZoom")).toBe(true);
    expect(hasAnyCustomBindings(next)).toBe(true);

    // Rebinding resetZoom back to its default "R" removes its override
    const restoredOne = resetShortcutBinding(next, "resetZoom");
    expect(isActionCustomized(restoredOne, "resetZoom")).toBe(false);
    expect(getEffectiveBinding(restoredOne, "toggleLiveWaveform")).toBe("");

    // Resetting toggleLiveWaveform restores "L" cleanly
    const restoredAll = resetShortcutBinding(restoredOne, "toggleLiveWaveform");
    expect(hasAnyCustomBindings(restoredAll)).toBe(false);
    expect(getEffectiveBinding(restoredAll, "toggleLiveWaveform")).toBe("L");
  });

  it("matches actions only when enabled and bound", () => {
    expect(matchShortcutAction(DEFAULT_SHORTCUTS_CONFIG, "Space")?.id).toBe("captureOrFreeze");
    expect(matchShortcutAction(DEFAULT_SHORTCUTS_CONFIG, "?")).toMatchObject({
      id: "openShortcuts",
    });

    const disabled = { ...DEFAULT_SHORTCUTS_CONFIG, enabled: false };
    expect(matchShortcutAction(disabled, "Space")).toBeNull();

    const { next: unbound } = assignShortcutBinding(DEFAULT_SHORTCUTS_CONFIG, "resetZoom", "");
    expect(matchShortcutAction(unbound, "R")).toBeNull();
  });

  it("formats bindings into display tokens", () => {
    expect(formatShortcutForDisplay("Space")).toEqual(["Space"]);
    expect(formatShortcutForDisplay("Ctrl+Shift+C")).toEqual(["Ctrl", "Shift", "C"]);
    expect(formatShortcutForDisplay("ArrowLeft")).toEqual(["←"]);
    expect(formatShortcutForDisplay("PageUp")).toEqual(["PgUp"]);
    expect(formatShortcutForDisplay("Ctrl++")).toEqual(["Ctrl", "+"]);
    expect(formatShortcutForDisplay("")).toEqual([]);
  });

  it("detects editable targets", () => {
    expect(isEditableEventTarget(null)).toBe(false);
    expect(isEditableEventTarget({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: "SELECT" } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: "TEXTAREA" } as unknown as EventTarget)).toBe(true);
    expect(
      isEditableEventTarget({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget),
    ).toBe(true);
    expect(isEditableEventTarget({ tagName: "BUTTON" } as unknown as EventTarget)).toBe(false);
  });
});
