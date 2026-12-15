/**
 * Guided UI tour step definitions and pure viewport-clamped popover placement math.
 *
 * Audience assumption: users already understand general oscilloscope concepts, so steps
 * focus on where zeebench places controls and on non-obvious UI gestures/workflows.
 */

export type TourPlacement = "bottom" | "top" | "left" | "right" | "inside";

export interface TourBullet {
  readonly label?: string;
  readonly text: string;
  readonly preview?: boolean;
}

export interface TourStep {
  readonly id: string;
  readonly targetId: string;
  readonly title: string;
  readonly summary: string;
  readonly bullets?: readonly TourBullet[];
  readonly placement: TourPlacement;
  readonly padding?: number;
  readonly showDemoAction?: boolean;
}

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface PopoverLayout {
  readonly left: number;
  readonly top: number;
  readonly placement: TourPlacement;
}

export const UI_TOUR_STEPS: readonly TourStep[] = [
  {
    id: "usb-link",
    targetId: "usb-bar",
    title: "USB Connection & Link",
    summary:
      "Connect a Zeeweii scope over Web Serial or WebUSB, or try OpenOSC over Web Serial.",
    bullets: [
      {
        label: "Connect",
        text: "Choose your device family and connection method on first use. Reconnect uses a previously authorized device.",
      },
      {
        label: "Link Setup",
        text: "Click the Offline or Connected badge to change connection settings, check setup instructions or adjust Zeeweii baud and Gallery options.",
      },
    ],
    placement: "bottom",
    padding: 5,
  },
  {
    id: "capture-live",
    targetId: "capture-controls",
    title: "Capture & Live Streaming",
    summary:
      "Click the main button to read a waveform or start streaming. Use the arrow beside it for more options on supported scopes.",
    bullets: [
      {
        label: "Capture",
        text: "Read raw samples for zooming, math and decoding. Choose LCD Screenshot from the arrow menu for a 320×240 image instead.",
      },
      {
        label: "Live",
        text: "Choose Fast envelopes, full 60k waveforms or Live LCD. Use Freeze to Gallery to keep a preview.",
      },
      {
        label: "Passive capture",
        text: "Zeeweii Gallery pushes and stock ASCII dumps arrive automatically.",
      },
    ],
    placement: "bottom",
    padding: 6,
  },
  {
    id: "tools-demos",
    targetId: "tools-controls",
    title: "Scope Tools & Offline Demos",
    summary:
      "Open Tools for flash extraction, backups, firmware checks and built-in sample waveforms.",
    bullets: [
      {
        label: "Arb Wave",
        text: "Draw waveforms, evaluate math formulas, or replay a captured trace live into the signal generator via 0x14 SET_GEN_WAVE.",
      },
      {
        label: "Scope Gallery",
        text: "Bulk-reads saved on-scope Gallery slots over USB or from a .zwflsh/.bin backup to preview, import, or batch-save PNGs.",
      },
      {
        label: "Flash Backup & Firmware",
        text: "Back up persistent calibration/settings, or validate and flash app-region .fls images.",
      },
      {
        label: "Demo Traces",
        text: "Load synthetic Phosphor, Sinc, XY Lissajous, UART/PWM, I²C, or FFT Spectrum captures to explore the workbench without hardware.",
      },
    ],
    placement: "bottom",
    padding: 6,
    showDemoAction: true,
  },
  {
    id: "more",
    targetId: "more-controls",
    title: "More options",
    summary: "Open More (⋯) for this tour, keyboard shortcuts, the DSO3D12 key guide, appearance and capture preferences.",
    bullets: [
      { label: "What’s New", text: "A dot marks unread updates. Enable Preview features here to try experimental features." },
      { label: "App and resources", text: "Find GitHub, Disclaimer and Privacy here. Install app appears when your browser offers it." },
    ],
    placement: "bottom",
  },
  {
    id: "stage-gestures",
    targetId: "stage",
    title: "Waveform Stage & Mouse Gestures",
    summary:
      "The plot supports smooth zooming, panning, direct cursor dragging, and file drag-and-drop.",
    bullets: [
      {
        label: "Zoom",
        text: "Scroll wheel zooms time (X) at the pointer; Alt + wheel (or scrolling on the left/right voltage margins) zooms voltage (Y).",
      },
      {
        label: "Pan & Reset",
        text: "Drag the plot when zoomed (or middle/right-drag, Shift + wheel, or use the top minimap). Double-click anywhere to reset zoom to 1×.",
      },
      {
        label: "Cursors & Files",
        text: "Drag pink X1/X2 and Y1/Y2 handles directly on the grid. Drop .zbs, .sr, .zwcap, .bin, .txt, .zwshot, .zwdump, .zwflsh, or .fls files here to open them.",
      },
      {
        label: "Focus & Fullscreen",
        text: "Click Focus in the viewport bar to expand the stage. Use Fullscreen to fill the screen. Exit Focus or press Escape to return to the workbench.",
      },
    ],
    placement: "inside",
    padding: 0,
  },
  {
    id: "viewport-controls",
    targetId: "viewport-controls",
    title: "Display, Cursors & Plot Modes",
    summary:
      "Toggle traces and switch between Y-T, XY, and FFT from the waveform toolbar.",
    bullets: [
      {
        label: "Channels & Colors",
        text: "Toggle CH1, CH2, and Math traces. Click the color dot beside any channel to customize its trace color.",
      },
      {
        label: "Cursors",
        text: "Open Cursors to enable the draggable pink X and Y cursors. Use Display → Dev X / Dev Y to show the green cursors stored in a scope capture.",
      },
      {
        label: "Display & Decode",
        text: "Open Display for rendering, persistence, scales, pinned readouts, and mode-specific settings. Use Screen Window there to switch between the scope LCD window and the full FPGA buffer. Decode toggles the protocol overlay in Y-T.",
      },
      {
        label: "Waveform Density",
        preview: true,
        text: "In Y-T, open Display and choose View → Density to see how often a raw sweep visited each voltage. Areas fills between nearby samples within the measured range. Switch it off for dots, or zoom in to see the Line trace.",
      },
    ],
    placement: "top",
    padding: 5,
  },
  {
    id: "inspector",
    targetId: "inspector",
    title: "Inspector: Scales, Math, Decode & Metrics",
    summary:
      "Use Inspector in the top bar to show or hide these controls. On narrow screens the panel opens over the waveform.",
    bullets: [
      {
        label: "Other panels",
        text: "Use DMM for the multimeter view. Supported scopes also offer Remote controls and a Mini-DMM strip in the top bar.",
      },
      {
        label: "Scales",
        text: "Auto-populated from capture metadata; editable for uncalibrated stock ASCII dumps.",
      },
      {
        label: "Math & Protocol Decoder",
        text: "Expand these sections to add filtered/derived math traces (M1–M6) or decode UART, I²C, SPI, and PWM — click any decoded packet to zoom straight to it.",
      },
      {
        label: "Cursors & Auto-Measurements",
        text: "Fine-tune cursors via sliders, inspect X1–X2 gated stats, and click any Auto-Measurement row (★) to pin it to the large readout bar above the plot.",
      },
    ],
    placement: "left",
    padding: 4,
  },
  {
    id: "bottom-bar",
    targetId: "bottom-bar",
    title: "Session Gallery, Export & Diagnostic Log",
    summary:
      "Manage saved captures and export results from the bottom bar.",
    bullets: [
      {
        label: "Local Gallery",
        text: "Open Gallery to browse and filter saved captures in a multi-column popover, or use ‹ and › in the dock to step through them. Each capture keeps its own zoom. Use × to remove a capture and Undo to restore it.",
      },
      {
        label: "Export & Open",
        text: "Use Open File to import captures. Save uses your default format. Open Export to choose .zbs, .sr, or .zwcap, change the default, save or copy PNGs, or export CSV.",
      },
      {
        label: "Diagnostic Log",
        text: "Use Log to open the USB and protocol event log. The dock shows the current status and RX byte count.",
      },
    ],
    placement: "top",
    padding: 5,
  },
];

export function resolveAvailableTourSteps(
  steps: readonly TourStep[] | undefined,
  hasTarget: (targetId: string) => boolean,
): readonly TourStep[] {
  const present = (steps ?? UI_TOUR_STEPS).filter((step) => hasTarget(step.targetId));
  return steps === undefined && present.length === 0 ? UI_TOUR_STEPS : present;
}

const EDGE_MARGIN = 12;
const TARGET_GAP = 12;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

export function padRect(rect: Rect, padding: number, viewport: Size): Rect {
  const left = clamp(rect.left - padding, 2, Math.max(2, viewport.width - 4));
  const top = clamp(rect.top - padding, 2, Math.max(2, viewport.height - 4));
  const right = clamp(rect.left + rect.width + padding, left + 4, viewport.width - 2);
  const bottom = clamp(rect.top + rect.height + padding, top + 4, viewport.height - 2);
  return {
    left,
    top,
    width: Math.max(4, right - left),
    height: Math.max(4, bottom - top),
  };
}

/**
 * Compute viewport-clamped (left, top) coordinates for the tour popover card relative to
 * a spotlighted target rect, automatically falling back if the preferred side cannot fit.
 */
export function computeTourPopoverPosition(
  target: Rect | null,
  card: Size,
  viewport: Size,
  preferred: TourPlacement,
): PopoverLayout {
  const maxLeft = Math.max(EDGE_MARGIN, viewport.width - card.width - EDGE_MARGIN);
  const maxTop = Math.max(EDGE_MARGIN, viewport.height - card.height - EDGE_MARGIN);

  if (!target) {
    return {
      left: clamp((viewport.width - card.width) / 2, EDGE_MARGIN, maxLeft),
      top: clamp((viewport.height - card.height) / 2, EDGE_MARGIN, maxTop),
      placement: "inside",
    };
  }

  const targetRight = target.left + target.width;
  const targetBottom = target.top + target.height;
  const targetCenterX = target.left + target.width / 2;
  const targetCenterY = target.top + target.height / 2;

  if (preferred === "inside") {
    const insideLeft = clamp(targetCenterX - card.width / 2, EDGE_MARGIN, maxLeft);
    const insideTop = clamp(targetCenterY - card.height / 2, EDGE_MARGIN, maxTop);
    return { left: insideLeft, top: insideTop, placement: "inside" };
  }

  const spaceBottom = viewport.height - targetBottom - EDGE_MARGIN;
  const spaceTop = target.top - EDGE_MARGIN;
  const spaceLeft = target.left - EDGE_MARGIN;
  const spaceRight = viewport.width - targetRight - EDGE_MARGIN;

  const fits = (side: Exclude<TourPlacement, "inside">): boolean => {
    switch (side) {
      case "bottom":
        return spaceBottom >= card.height + TARGET_GAP;
      case "top":
        return spaceTop >= card.height + TARGET_GAP;
      case "left":
        return spaceLeft >= card.width + TARGET_GAP;
      case "right":
        return spaceRight >= card.width + TARGET_GAP;
    }
  };

  const fallbackOrder: Record<
    Exclude<TourPlacement, "inside">,
    readonly Exclude<TourPlacement, "inside">[]
  > = {
    bottom: ["bottom", "top", "right", "left"],
    top: ["top", "bottom", "right", "left"],
    left: ["left", "right", "bottom", "top"],
    right: ["right", "left", "bottom", "top"],
  };

  const chosen = fallbackOrder[preferred].find(fits) ?? null;

  if (chosen === "bottom") {
    return {
      left: clamp(targetCenterX - card.width / 2, EDGE_MARGIN, maxLeft),
      top: clamp(targetBottom + TARGET_GAP, EDGE_MARGIN, maxTop),
      placement: "bottom",
    };
  }
  if (chosen === "top") {
    return {
      left: clamp(targetCenterX - card.width / 2, EDGE_MARGIN, maxLeft),
      top: clamp(target.top - card.height - TARGET_GAP, EDGE_MARGIN, maxTop),
      placement: "top",
    };
  }
  if (chosen === "left") {
    return {
      left: clamp(target.left - card.width - TARGET_GAP, EDGE_MARGIN, maxLeft),
      top: clamp(targetCenterY - card.height / 2, EDGE_MARGIN, maxTop),
      placement: "left",
    };
  }
  if (chosen === "right") {
    return {
      left: clamp(targetRight + TARGET_GAP, EDGE_MARGIN, maxLeft),
      top: clamp(targetCenterY - card.height / 2, EDGE_MARGIN, maxTop),
      placement: "right",
    };
  }

  // Tight viewport fallback: center card within viewport bounds
  return {
    left: clamp((viewport.width - card.width) / 2, EDGE_MARGIN, maxLeft),
    top: clamp((viewport.height - card.height) / 2, EDGE_MARGIN, maxTop),
    placement: "inside",
  };
}
