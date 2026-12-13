/**
 * Configurable keyboard shortcut definitions, normalization, matching, and conflict resolution.
 */

export type ShortcutCategory =
  | "capture"
  | "view"
  | "overlays"
  | "remote"
  | "workbench";

export type ShortcutActionId =
  | "captureOrFreeze"
  | "toggleLiveWaveform"
  | "captureLcd"
  | "toggleLiveLcd"
  | "toggleDmm"
  | "toggleMiniDmm"
  | "resetZoom"
  | "zoomIn"
  | "zoomOut"
  | "panLeft"
  | "panRight"
  | "toggleFft"
  | "toggleXy"
  | "cycleViewMode"
  | "toggleCh1"
  | "toggleCh2"
  | "toggleCursors"
  | "toggleXCursors"
  | "toggleYCursors"
  | "toggleProtocol"
  | "clearPersistence"
  | "remoteRunStop"
  | "remoteSingle"
  | "remoteAuto"
  | "remoteTimebaseFaster"
  | "remoteTimebaseSlower"
  | "toggleRemoteBar"
  | "prevCapture"
  | "nextCapture"
  | "savePng"
  | "copyPng"
  | "toggleLog"
  | "toggleInspector"
  | "toggleFocusMode"
  | "cycleTheme"
  | "openShortcuts";

export interface ShortcutActionDef {
  readonly id: ShortcutActionId;
  readonly category: ShortcutCategory;
  readonly label: string;
  readonly description: string;
  readonly defaultBinding: string;
  readonly allowRepeat?: boolean;
}

export interface KeyboardShortcutsConfig {
  readonly enabled: boolean;
  readonly bindings: Partial<Record<ShortcutActionId, string>>;
}

export const DEFAULT_SHORTCUTS_CONFIG: KeyboardShortcutsConfig = {
  enabled: true,
  bindings: {},
};

export const SHORTCUT_CATEGORY_LABELS: Record<ShortcutCategory, string> = {
  capture: "Capture & Live",
  view: "View & Zoom",
  overlays: "Channels & Overlays",
  remote: "Remote Scope Control",
  workbench: "Gallery, Export & Workbench",
};

export const SHORTCUT_CATEGORY_ORDER: readonly ShortcutCategory[] = [
  "capture",
  "view",
  "overlays",
  "remote",
  "workbench",
];

export const SHORTCUT_ACTIONS: readonly ShortcutActionDef[] = [
  // Capture & Live
  {
    id: "captureOrFreeze",
    category: "capture",
    label: "Capture FPGA / Freeze Live",
    description: "Freeze active live preview to Gallery, or trigger a single 60k FPGA capture.",
    defaultBinding: "Space",
  },
  {
    id: "toggleLiveWaveform",
    category: "capture",
    label: "Live Waveform (Start / Stop)",
    description: "Start or stop continuous live waveform streaming.",
    defaultBinding: "L",
  },
  {
    id: "captureLcd",
    category: "capture",
    label: "LCD Screenshot",
    description: "Capture a single 320×240 LCD screenshot.",
    defaultBinding: "S",
  },
  {
    id: "toggleLiveLcd",
    category: "capture",
    label: "Live LCD (Start / Stop)",
    description: "Start or stop continuous live LCD streaming.",
    defaultBinding: "Shift+L",
  },
  {
    id: "toggleDmm",
    category: "capture",
    label: "Multimeter (DMM) / Scope View",
    description: "Switch between the oscilloscope workbench and Digital Multimeter view.",
    defaultBinding: "M",
  },
  {
    id: "toggleMiniDmm",
    category: "capture",
    label: "Toggle Mini-DMM Strip",
    description: "Show or hide the live Mini-DMM overlay strip on the scope view.",
    defaultBinding: "Shift+M",
  },

  // View & Zoom
  {
    id: "resetZoom",
    category: "view",
    label: "Reset Zoom (1×)",
    description: "Reset zoom and pan to full 1× view for the active plot mode.",
    defaultBinding: "R",
  },
  {
    id: "zoomIn",
    category: "view",
    label: "Zoom In",
    description: "Zoom into the center of the active plot.",
    defaultBinding: "=",
    allowRepeat: true,
  },
  {
    id: "zoomOut",
    category: "view",
    label: "Zoom Out",
    description: "Zoom out from the center of the active plot.",
    defaultBinding: "-",
    allowRepeat: true,
  },
  {
    id: "panLeft",
    category: "view",
    label: "Pan Left",
    description: "Pan the zoomed plot view earlier in time / lower frequency.",
    defaultBinding: "ArrowLeft",
    allowRepeat: true,
  },
  {
    id: "panRight",
    category: "view",
    label: "Pan Right",
    description: "Pan the zoomed plot view later in time / higher frequency.",
    defaultBinding: "ArrowRight",
    allowRepeat: true,
  },
  {
    id: "toggleFft",
    category: "view",
    label: "Toggle FFT Spectrum Mode",
    description: "Switch between Y-T time domain and FFT spectrum view.",
    defaultBinding: "F",
  },
  {
    id: "toggleXy",
    category: "view",
    label: "Toggle XY (Lissajous) Mode",
    description: "Switch between Y-T time domain and XY Lissajous view.",
    defaultBinding: "Shift+X",
  },
  {
    id: "cycleViewMode",
    category: "view",
    label: "Cycle Render Mode",
    description: "Cycle through the render modes available in the plot’s View menu.",
    defaultBinding: "V",
  },

  // Channels & Overlays
  {
    id: "toggleCh1",
    category: "overlays",
    label: "Toggle CH1 Trace",
    description: "Show or hide Channel 1 on the plot.",
    defaultBinding: "1",
  },
  {
    id: "toggleCh2",
    category: "overlays",
    label: "Toggle CH2 Trace",
    description: "Show or hide Channel 2 on the plot.",
    defaultBinding: "2",
  },
  {
    id: "toggleCursors",
    category: "overlays",
    label: "Toggle X & Y Cursors",
    description: "Enable or disable both X and Y measurement cursors together.",
    defaultBinding: "C",
  },
  {
    id: "toggleXCursors",
    category: "overlays",
    label: "Toggle X Cursors",
    description: "Show or hide vertical X1 / X2 time or frequency cursors.",
    defaultBinding: "X",
  },
  {
    id: "toggleYCursors",
    category: "overlays",
    label: "Toggle Y Cursors",
    description: "Show or hide horizontal Y1 / Y2 voltage or level cursors.",
    defaultBinding: "Y",
  },
  {
    id: "toggleProtocol",
    category: "overlays",
    label: "Toggle Protocol Decoder",
    description: "Enable or disable the UART / I²C / SPI / PWM protocol decoder overlay.",
    defaultBinding: "D",
  },
  {
    id: "clearPersistence",
    category: "overlays",
    label: "Clear Phosphor Persistence",
    description: "Clear accumulated phosphor persistence frames.",
    defaultBinding: "P",
  },

  // Remote Scope Control
  {
    id: "remoteRunStop",
    category: "remote",
    label: "Scope Run / Stop",
    description: "Toggle oscilloscope hardware acquisition Run / Stop (0x15).",
    defaultBinding: "Shift+Space",
  },
  {
    id: "remoteSingle",
    category: "remote",
    label: "Scope Single Trigger",
    description: "Arm single-shot trigger on the oscilloscope (0x15).",
    defaultBinding: "N",
  },
  {
    id: "remoteAuto",
    category: "remote",
    label: "Scope AUTO Setup",
    description: "Trigger the oscilloscope's built-in AUTO setup (0x15).",
    defaultBinding: "A",
  },
  {
    id: "remoteTimebaseFaster",
    category: "remote",
    label: "Timebase Faster (−)",
    description: "Step oscilloscope timebase one notch faster (0x15).",
    defaultBinding: "[",
  },
  {
    id: "remoteTimebaseSlower",
    category: "remote",
    label: "Timebase Slower (+)",
    description: "Step oscilloscope timebase one notch slower (0x15).",
    defaultBinding: "]",
  },
  {
    id: "toggleRemoteBar",
    category: "remote",
    label: "Show / Hide Remote Control Bar",
    description: "Toggle the Remote Oscilloscope & Signal Generator control bar.",
    defaultBinding: "Shift+R",
  },

  // Gallery, Export & Workbench
  {
    id: "prevCapture",
    category: "workbench",
    label: "Previous Saved Capture",
    description: "Select the previous capture in the Gallery strip.",
    defaultBinding: "PageUp",
    allowRepeat: true,
  },
  {
    id: "nextCapture",
    category: "workbench",
    label: "Next Saved Capture",
    description: "Select the next capture in the Gallery strip.",
    defaultBinding: "PageDown",
    allowRepeat: true,
  },
  {
    id: "savePng",
    category: "workbench",
    label: "Save PNG",
    description: "Download the current plot or LCD screenshot as a PNG image.",
    defaultBinding: "Ctrl+S",
  },
  {
    id: "copyPng",
    category: "workbench",
    label: "Copy PNG to Clipboard",
    description: "Copy the current plot or LCD screenshot PNG to the clipboard.",
    defaultBinding: "Ctrl+Shift+C",
  },
  {
    id: "toggleLog",
    category: "workbench",
    label: "Toggle Diagnostic Log",
    description: "Open or close the bottom Diagnostic Log drawer.",
    defaultBinding: "Alt+L",
  },
  {
    id: "toggleInspector",
    category: "workbench",
    label: "Toggle Inspector",
    description: "Show or hide scales, math, decoding and measurements beside the waveform.",
    defaultBinding: "I",
  },
  {
    id: "toggleFocusMode",
    category: "view",
    label: "Toggle Focus Mode",
    description: "Expand the waveform stage and hide the workbench panels.",
    defaultBinding: "Shift+F",
  },
  {
    id: "cycleTheme",
    category: "workbench",
    label: "Cycle Theme (Dark / Light / Auto)",
    description: "Switch between Dark, Light, and Auto color themes.",
    defaultBinding: "Shift+T",
  },
  {
    id: "openShortcuts",
    category: "workbench",
    label: "Keyboard Shortcuts",
    description: "Open this Keyboard Shortcuts configuration dialog.",
    defaultBinding: "?",
  },
] as const;

const ACTION_BY_ID: ReadonlyMap<ShortcutActionId, ShortcutActionDef> = new Map(
  SHORTCUT_ACTIONS.map((a) => [a.id, a]),
);

const MODIFIER_ONLY_KEYS = new Set([
  "Control",
  "Shift",
  "Alt",
  "Meta",
  "OS",
  "Dead",
  "Unidentified",
  "AltGraph",
  "CapsLock",
  "NumLock",
  "ScrollLock",
]);

const NAMED_KEY_MAP = new Map<string, string>([
  [" ", "Space"],
  ["space", "Space"],
  ["spacebar", "Space"],
  ["arrowleft", "ArrowLeft"],
  ["arrowright", "ArrowRight"],
  ["arrowup", "ArrowUp"],
  ["arrowdown", "ArrowDown"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
  ["home", "Home"],
  ["end", "End"],
  ["enter", "Enter"],
  ["tab", "Tab"],
  ["escape", "Escape"],
  ["esc", "Escape"],
  ["backspace", "Backspace"],
  ["delete", "Delete"],
  ["del", "Delete"],
  ["insert", "Insert"],
]);

const DISPLAY_KEY_MAP: ReadonlyMap<string, string> = new Map([
  ["ArrowLeft", "←"],
  ["ArrowRight", "→"],
  ["ArrowUp", "↑"],
  ["ArrowDown", "↓"],
  ["PageUp", "PgUp"],
  ["PageDown", "PgDn"],
  ["Escape", "Esc"],
  ["Backspace", "Bksp"],
  ["Delete", "Del"],
]);

export interface ShortcutKeyEventLike {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
  readonly metaKey?: boolean;
}

export function getShortcutActionDef(id: ShortcutActionId): ShortcutActionDef | undefined {
  return ACTION_BY_ID.get(id);
}

/**
 * Normalize a raw KeyboardEvent.key or key token into a canonical key name.
 * Returns `null` for modifier-only or unrecognized empty keys.
 */
export function normalizeKeyName(key: string): string | null {
  if (!key) return null;
  if (MODIFIER_ONLY_KEYS.has(key)) return null;

  const lower = key.toLowerCase();
  const named = NAMED_KEY_MAP.get(lower);
  if (named) return named;

  if (/^f([1-9]|1[0-2])$/i.test(key)) {
    return key.toUpperCase();
  }

  if (key.length === 1) {
    if (key >= "a" && key <= "z") return key.toUpperCase();
    return key;
  }

  return key;
}

function isShiftElidedKey(canonicalKey: string): boolean {
  // Single non-letter, non-digit printable characters (e.g. "?", "+", "!") already encode Shift
  // in KeyboardEvent.key and vary across keyboard layouts, so omit "Shift+" for them.
  if (canonicalKey.length !== 1) return false;
  if (canonicalKey >= "A" && canonicalKey <= "Z") return false;
  if (canonicalKey >= "0" && canonicalKey <= "9") return false;
  return true;
}

function formatCanonicalCombo(
  ctrl: boolean,
  alt: boolean,
  shift: boolean,
  meta: boolean,
  canonicalKey: string,
): string {
  const parts: string[] = [];
  if (ctrl) parts.push("Ctrl");
  if (alt) parts.push("Alt");
  if (shift && !isShiftElidedKey(canonicalKey)) parts.push("Shift");
  if (meta) parts.push("Meta");
  parts.push(canonicalKey);
  return parts.join("+");
}

/**
 * Convert a KeyboardEvent (or test stub) into a canonical shortcut string, or `null` if
 * only modifier keys were pressed.
 */
export function eventToShortcut(e: ShortcutKeyEventLike): string | null {
  const canonicalKey = normalizeKeyName(e.key);
  if (!canonicalKey) return null;
  return formatCanonicalCombo(
    Boolean(e.ctrlKey),
    Boolean(e.altKey),
    Boolean(e.shiftKey),
    Boolean(e.metaKey),
    canonicalKey,
  );
}

/**
 * Parse and canonicalize a stored shortcut string. Returns `""` for empty/invalid inputs.
 */
export function normalizeShortcutString(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let rest = trimmed;

  // Peel known modifier prefixes from the front so a trailing "+" key (e.g. "Ctrl++") stays intact.
  while (rest.length > 0) {
    const plusIdx = rest.indexOf("+");
    if (plusIdx <= 0) break;
    const prefix = rest.slice(0, plusIdx).trim().toLowerCase();
    if (prefix === "ctrl" || prefix === "control") {
      ctrl = true;
      rest = rest.slice(plusIdx + 1);
    } else if (prefix === "alt" || prefix === "option") {
      alt = true;
      rest = rest.slice(plusIdx + 1);
    } else if (prefix === "shift") {
      shift = true;
      rest = rest.slice(plusIdx + 1);
    } else if (prefix === "meta" || prefix === "cmd" || prefix === "command" || prefix === "win") {
      meta = true;
      rest = rest.slice(plusIdx + 1);
    } else {
      break;
    }
  }

  const keyToken = rest === " " ? " " : rest.trim();
  const canonicalKey = normalizeKeyName(keyToken);
  if (!canonicalKey) return "";
  return formatCanonicalCombo(ctrl, alt, shift, meta, canonicalKey);
}

export function normalizeShortcutsConfig(raw: unknown): KeyboardShortcutsConfig {
  if (!raw || typeof raw !== "object") {
    return { enabled: true, bindings: {} };
  }
  const obj = raw as { enabled?: unknown; bindings?: unknown };
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : true;
  const bindings: Partial<Record<ShortcutActionId, string>> = {};

  if (obj.bindings && typeof obj.bindings === "object") {
    const rawBindings = obj.bindings as Record<string, unknown>;
    for (const def of SHORTCUT_ACTIONS) {
      if (!Object.prototype.hasOwnProperty.call(rawBindings, def.id)) continue;
      const val = rawBindings[def.id];
      if (typeof val !== "string") continue;
      const normalized = normalizeShortcutString(val);
      if (normalized === "") {
        // Explicit unbind
        bindings[def.id] = "";
      } else if (normalized !== def.defaultBinding) {
        bindings[def.id] = normalized;
      }
    }
  }

  // Preserve custom bindings that predate these actions.
  for (const actionId of ["toggleInspector", "toggleFocusMode"] as const) {
    const binding = ACTION_BY_ID.get(actionId)?.defaultBinding;
    if (binding && bindings[actionId] === undefined && Object.values(bindings).includes(binding)) {
      bindings[actionId] = "";
    }
  }
  return { enabled, bindings };
}

export function getEffectiveBinding(
  config: KeyboardShortcutsConfig,
  actionId: ShortcutActionId,
): string {
  const override = config.bindings[actionId];
  if (typeof override === "string") return override;
  return ACTION_BY_ID.get(actionId)?.defaultBinding ?? "";
}

export function isActionCustomized(
  config: KeyboardShortcutsConfig,
  actionId: ShortcutActionId,
): boolean {
  const def = ACTION_BY_ID.get(actionId);
  if (!def) return false;
  return getEffectiveBinding(config, actionId) !== def.defaultBinding;
}

export function hasAnyCustomBindings(config: KeyboardShortcutsConfig): boolean {
  return SHORTCUT_ACTIONS.some((def) => isActionCustomized(config, def.id));
}

export function findConflictingAction(
  config: KeyboardShortcutsConfig,
  binding: string,
  excludeId?: ShortcutActionId,
): ShortcutActionDef | null {
  const normalized = normalizeShortcutString(binding);
  if (!normalized) return null;
  for (const def of SHORTCUT_ACTIONS) {
    if (def.id === excludeId) continue;
    if (getEffectiveBinding(config, def.id) === normalized) {
      return def;
    }
  }
  return null;
}

export function assignShortcutBinding(
  config: KeyboardShortcutsConfig,
  actionId: ShortcutActionId,
  binding: string,
): { next: KeyboardShortcutsConfig; clearedAction: ShortcutActionDef | null } {
  const def = ACTION_BY_ID.get(actionId);
  if (!def) return { next: config, clearedAction: null };

  const normalized = normalizeShortcutString(binding);
  const nextBindings: Partial<Record<ShortcutActionId, string>> = { ...config.bindings };

  if (normalized === "") {
    if (def.defaultBinding === "") {
      delete nextBindings[actionId];
    } else {
      nextBindings[actionId] = "";
    }
    return { next: { ...config, bindings: nextBindings }, clearedAction: null };
  }

  const conflict = findConflictingAction(config, normalized, actionId);
  if (conflict) {
    nextBindings[conflict.id] = "";
  }

  if (normalized === def.defaultBinding) {
    delete nextBindings[actionId];
  } else {
    nextBindings[actionId] = normalized;
  }

  return {
    next: { ...config, bindings: nextBindings },
    clearedAction: conflict,
  };
}

export function resetShortcutBinding(
  config: KeyboardShortcutsConfig,
  actionId: ShortcutActionId,
): KeyboardShortcutsConfig {
  const def = ACTION_BY_ID.get(actionId);
  if (!def) return config;
  return assignShortcutBinding(config, actionId, def.defaultBinding).next;
}

export function matchShortcutAction(
  config: KeyboardShortcutsConfig,
  binding: string,
): ShortcutActionDef | null {
  if (!config.enabled) return null;
  const normalized = normalizeShortcutString(binding);
  if (!normalized) return null;
  for (const def of SHORTCUT_ACTIONS) {
    if (getEffectiveBinding(config, def.id) === normalized) {
      return def;
    }
  }
  return null;
}

/**
 * Split a canonical shortcut binding into display tokens for `<kbd>` badges.
 */
export function formatShortcutForDisplay(binding: string): string[] {
  const normalized = normalizeShortcutString(binding);
  if (!normalized) return [];

  const tokens: string[] = [];
  let rest = normalized;
  while (rest.length > 0) {
    const plusIdx = rest.indexOf("+");
    if (plusIdx <= 0) break;
    const prefix = rest.slice(0, plusIdx);
    if (prefix === "Ctrl" || prefix === "Alt" || prefix === "Shift" || prefix === "Meta") {
      tokens.push(prefix);
      rest = rest.slice(plusIdx + 1);
    } else {
      break;
    }
  }

  if (rest) {
    tokens.push(DISPLAY_KEY_MAP.get(rest) ?? rest);
  }
  return tokens;
}

/**
 * Return true if the keyboard event target is an editable form control or contentEditable region.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  };
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function" && el.closest('[contenteditable="true"]')) {
    return true;
  }
  return false;
}
