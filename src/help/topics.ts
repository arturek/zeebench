/**
 * Help topic registry for contextual Help Mode.
 *
 * UI elements opt in with `data-help="<topicId>"`. In Help Mode (the `?` button in the top bar)
 * clicking an element opens the topic's page in the reusable "zeebench-help" tab.
 *
 * HOW TO ADD A HELP PAGE (4 steps):
 *  1. Create `public/help/<slug>.html` (copy `public/help/connection.html` as a template;
 *     it shares `help.css` / `help.js`). Give each section an `id` for anchors.
 *  2. Add or update the entry in `HELP_TOPICS` below (`ready: true`, `path: "/help/<slug>.html#anchor"`).
 *     Planned topics (`ready: false`) point to `/help/index.html#planned-<id>`; replace that interim
 *     section in `public/help/index.html` with a card linking to the new page.
 *  3. Add `"help/<slug>.html"` to `publicFiles` in `scripts/offline-workbench.ts`
 *     (and the sidebar link in every help page) so the page works offline.
 *  4. Tag the relevant UI elements with `data-help="<topicId>"` (or the `help` prop of
 *     `HeaderPopover` / `ViewportPopover`). `src/help/topics.test.ts` checks steps 2 and 3.
 */

export type HelpTopicId =
  | "index"
  | "connection"
  | "capture"
  | "capture-live"
  | "viewport"
  | "viewport-gestures"
  | "viewport-channels"
  | "viewport-cursors"
  | "viewport-modes"
  | "viewport-display"
  | "math"
  | "math-formula"
  | "math-filter"
  | "protocol-decoder"
  | "tools"
  | "transfer-window"
  | "tools-upload"
  | "tools-slot-zero"
  | "tools-arb-wave"
  | "tools-scope-gallery"
  | "tools-flash-backup"
  | "tools-firmware"
  | "tools-demos"
  | "inspector"
  | "inspector-scales"
  | "inspector-measurements"
  | "inspector-pinned-metrics"
  | "gallery"
  | "dmm"
  | "dmm-mini"
  | "remote"
  | "more"
  | "more-shortcuts";

export interface HelpTopic {
  readonly id: HelpTopicId;
  readonly title: string;
  readonly summary: string;
  /** Site-absolute path, optionally with a `#anchor`. */
  readonly path: string;
  /** False while only an interim overview exists on the help index. */
  readonly ready: boolean;
}

export const HELP_TOPICS: Readonly<Record<HelpTopicId, HelpTopic>> = {
  index: {
    id: "index",
    title: "Help Index",
    summary: "All ZeeBench help topics.",
    path: "/help/index.html",
    ready: true,
  },
  connection: {
    id: "connection",
    title: "USB Connection & Link",
    summary: "Connect over WebUSB or Web Serial, reconnect and set up the link.",
    path: "/help/connection.html",
    ready: true,
  },
  capture: {
    id: "capture",
    title: "Capture",
    summary: "Read a waveform or LCD screenshot from the scope.",
    path: "/help/capture.html",
    ready: true,
  },
  "capture-live": {
    id: "capture-live",
    title: "Live Streaming",
    summary: "Stream waveforms or the LCD continuously and freeze to the Gallery.",
    path: "/help/capture.html#live-streaming",
    ready: true,
  },
  viewport: {
    id: "viewport",
    title: "Waveform Toolbar & Display",
    summary: "Channels, cursors, plot modes and display options.",
    path: "/help/viewport.html",
    ready: true,
  },
  "viewport-gestures": {
    id: "viewport-gestures",
    title: "Waveform Stage Gestures",
    summary: "Zoom, pan, reset, drag cursors and drop files.",
    path: "/help/viewport.html#gestures",
    ready: true,
  },
  "viewport-channels": {
    id: "viewport-channels",
    title: "Channels & Colors",
    summary: "Show or hide CH1, CH2 and Math traces and change their colors.",
    path: "/help/viewport.html#channels",
    ready: true,
  },
  "viewport-cursors": {
    id: "viewport-cursors",
    title: "Cursors",
    summary: "Draggable X and Y measurement cursors.",
    path: "/help/viewport.html#cursors",
    ready: true,
  },
  "viewport-modes": {
    id: "viewport-modes",
    title: "Plot Modes (Y-T, XY, FFT)",
    summary: "Switch between time domain, Lissajous and spectrum views.",
    path: "/help/viewport.html#plot-modes",
    ready: true,
  },
  "viewport-display": {
    id: "viewport-display",
    title: "Display & ERES Filter",
    summary: "Rendering modes, persistence, ERES smoothing and display options.",
    path: "/help/viewport.html#display-options",
    ready: true,
  },
  math: {
    id: "math",
    title: "Math Channels",
    summary: "Derived traces, custom formulas, zero-phase filters and scaling (M1–M6).",
    path: "/help/math.html",
    ready: true,
  },
  "math-formula": {
    id: "math-formula",
    title: "Math Formula Functions",
    summary: "Write custom expressions using t, f, ch1, ch2 and m1–m6.",
    path: "/help/math.html#formulas",
    ready: true,
  },
  "math-filter": {
    id: "math-filter",
    title: "Math Channel Filters",
    summary: "Zero-phase moving-average and IIR low-pass smoothing.",
    path: "/help/math.html#filters",
    ready: true,
  },
  "protocol-decoder": {
    id: "protocol-decoder", title: "Protocol Decoder",
    summary: "Decode UART, I²C, SPI, PWM, 1-Wire, LED and Modbus frames.",
    path: "/help/protocol-decoder.html", ready: true,
  },
  tools: { id: "tools", title: "Tools", summary: "Arb Wave, Scope Gallery, flash backup, firmware and demos.", path: "/help/tools.html", ready: true },
  "transfer-window": { id: "transfer-window", title: "Window > 1 · Experimental firmware", summary: "Send multiple packets before waiting for acknowledgement.", path: "/help/connection.html#transfer-window", ready: true },
  "tools-upload": { id: "tools-upload", title: "Upload · Experimental firmware", summary: "Send a waveform or control generator output.", path: "/help/tools.html#hardware-upload", ready: true },
  "tools-slot-zero": { id: "tools-slot-zero", title: "Slot 0 · Experimental v5.1-exp-1", summary: "Back up Slot 0 directly over USB.", path: "/help/tools.html#slot-zero", ready: true },
  "tools-arb-wave": { id: "tools-arb-wave", title: "Arb Wave", summary: "Create or replay arbitrary signal-generator waveforms.", path: "/help/tools.html#arb-wave", ready: true },
  "tools-scope-gallery": { id: "tools-scope-gallery", title: "Scope Gallery Tool", summary: "Read waveform slots from scope flash or backups.", path: "/help/tools.html#scope-gallery", ready: true },
  "tools-flash-backup": { id: "tools-flash-backup", title: "Flash Backup Tool", summary: "Read and export a scope flash backup.", path: "/help/tools.html#flash-backup", ready: true },
  "tools-firmware": { id: "tools-firmware", title: "Firmware Tool", summary: "Validate and flash firmware files.", path: "/help/tools.html#firmware", ready: true },
  "tools-demos": { id: "tools-demos", title: "Demo Traces", summary: "Load built-in example captures.", path: "/help/tools.html#demos", ready: true },
  inspector: { id: "inspector", title: "Inspector", summary: "Scales, measurements, math channels and protocol decoder.", path: "/help/inspector.html", ready: true },
  "inspector-scales": { id: "inspector-scales", title: "Capture Scales", summary: "Inspect or edit capture timebase and channel scales.", path: "/help/inspector.html#scales", ready: true },
  "inspector-measurements": { id: "inspector-measurements", title: "Measurements", summary: "Read automatic waveform measurements.", path: "/help/inspector.html#measurements", ready: true },
  "inspector-pinned-metrics": { id: "inspector-pinned-metrics", title: "Pinned Metrics", summary: "Keep selected measurements visible above the viewport.", path: "/help/inspector.html#pinned-metrics", ready: true },
  gallery: { id: "gallery", title: "Gallery & Export", summary: "Saved captures, projects, linked folder sync, saving, copying and exporting.", path: "/help/gallery.html", ready: true },
  dmm: { id: "dmm", title: "Multimeter (DMM)", summary: "DMM view and the Mini-DMM strip.", path: "/help/dmm.html", ready: true },
  "dmm-mini": { id: "dmm-mini", title: "Mini-DMM · Experimental firmware", summary: "Live readings and controls in the compact DMM strip.", path: "/help/dmm.html#mini-dmm", ready: true },
  remote: { id: "remote", title: "Remote · Experimental firmware", summary: "Remote oscilloscope and signal generator controls.", path: "/help/remote.html", ready: true },
  more: { id: "more", title: "More Menu", summary: "Tour, shortcuts, theme, preview features and legal.", path: "/help/more.html", ready: true },
  "more-shortcuts": { id: "more-shortcuts", title: "Keyboard Shortcuts", summary: "Search, customize, pause, or reset keyboard bindings.", path: "/help/more.html#shortcuts", ready: true },
};

const FALLBACK: HelpTopic = HELP_TOPICS.index;

export function getHelpTopic(id: string | null | undefined): HelpTopic {
  if (!id) return FALLBACK;
  return Object.hasOwn(HELP_TOPICS, id) ? HELP_TOPICS[id as HelpTopicId] : FALLBACK;
}

/** Topic of the nearest `[data-help]` ancestor, or null when none (or the element is Help-Mode chrome). */
export function resolveHelpTopicFromElement(target: EventTarget | null): HelpTopic | null {
  if (!(target instanceof Element)) return null;
  if (target.closest("[data-help-ignore]")) return null;
  const el = target.closest<HTMLElement>("[data-help]");
  return el ? getHelpTopic(el.dataset.help) : null;
}

export const WORKBENCH_WINDOW_NAME = "zeebench-workbench";

if (typeof window !== "undefined" && !window.name) {
  window.name = WORKBENCH_WINDOW_NAME;
}

export function openHelpTopic(topic: HelpTopic): void {
  if (typeof window !== "undefined" && !window.name) {
    window.name = WORKBENCH_WINDOW_NAME;
  }
  window.open(topic.path, "zeebench-help");
}
