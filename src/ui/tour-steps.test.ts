import { describe, expect, it } from "vitest";
import {
  UI_TOUR_STEPS,
  computeTourPopoverPosition,
  padRect,
  resolveAvailableTourSteps,
  type Rect,
  type Size,
  type TourStep,
} from "./tour-steps.ts";

describe("UI_TOUR_STEPS", () => {
  it("defines concise, unique main-UI steps with valid anchors", () => {
    expect(UI_TOUR_STEPS.length).toBeGreaterThanOrEqual(5);
    expect(UI_TOUR_STEPS.length).toBeLessThanOrEqual(9);

    const ids = new Set(UI_TOUR_STEPS.map((s) => s.id));
    const targets = new Set(UI_TOUR_STEPS.map((s) => s.targetId));
    expect(ids.size).toBe(UI_TOUR_STEPS.length);
    expect(targets.size).toBe(UI_TOUR_STEPS.length);

    for (const step of UI_TOUR_STEPS) {
      expect(step.title.trim().length).toBeGreaterThan(0);
      expect(step.summary.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("resolveAvailableTourSteps", () => {
  const steps: readonly TourStep[] = [
    { id: "first", targetId: "hidden", title: "First", summary: "First step", placement: "bottom" },
    { id: "second", targetId: "canvas", title: "Second", summary: "Second step", placement: "top" },
    { id: "third", targetId: "controls", title: "Third", summary: "Third step", placement: "left" },
  ];

  it("uses only the supplied steps with available targets, in order", () => {
    const available = new Set(["usb-bar", "controls", "canvas"]);
    expect(resolveAvailableTourSteps(steps, (target) => available.has(target))).toEqual([
      steps[1],
      steps[2],
    ]);
  });

  it("keeps a focused tour empty when all targets are unavailable", () => {
    expect(resolveAvailableTourSteps(steps, () => false)).toEqual([]);
    expect(resolveAvailableTourSteps([], () => true)).toEqual([]);
  });

  it("preserves the full tour's behavior when no steps are supplied", () => {
    expect(resolveAvailableTourSteps(undefined, (target) => target === "usb-bar")).toEqual([
      UI_TOUR_STEPS[0],
    ]);
    expect(resolveAvailableTourSteps(undefined, () => false)).toBe(UI_TOUR_STEPS);
  });
});

describe("padRect", () => {
  it("expands a rect by padding while clamping inside the viewport", () => {
    const padded = padRect({ left: 0, top: 0, width: 100, height: 30 }, 6, {
      width: 1200,
      height: 800,
    });
    expect(padded.left).toBe(2);
    expect(padded.top).toBe(2);
    expect(padded.left + padded.width).toBe(106);
    expect(padded.top + padded.height).toBe(36);
  });
});

describe("computeTourPopoverPosition", () => {
  const viewport: Size = { width: 1280, height: 800 };
  const card: Size = { width: 380, height: 220 };

  it("places below a top toolbar when preferred='bottom' fits", () => {
    const target: Rect = { left: 20, top: 10, width: 1240, height: 36 };
    const pos = computeTourPopoverPosition(target, card, viewport, "bottom");
    expect(pos.placement).toBe("bottom");
    expect(pos.top).toBe(target.top + target.height + 12);
    expect(pos.left).toBeGreaterThanOrEqual(12);
    expect(pos.left + card.width).toBeLessThanOrEqual(viewport.width - 12);
  });

  it("places above a bottom bar when preferred='top' fits", () => {
    const target: Rect = { left: 0, top: 720, width: 1280, height: 80 };
    const pos = computeTourPopoverPosition(target, card, viewport, "top");
    expect(pos.placement).toBe("top");
    expect(pos.top + card.height).toBe(target.top - 12);
  });

  it("places to the left of the right inspector sidebar when preferred='left' fits", () => {
    const target: Rect = { left: 1002, top: 88, width: 278, height: 620 };
    const pos = computeTourPopoverPosition(target, card, viewport, "left");
    expect(pos.placement).toBe("left");
    expect(pos.left + card.width).toBe(target.left - 12);
  });

  it("centers inside large targets when preferred='inside'", () => {
    const target: Rect = { left: 0, top: 88, width: 1000, height: 560 };
    const pos = computeTourPopoverPosition(target, card, viewport, "inside");
    expect(pos.placement).toBe("inside");
    expect(pos.left).toBeCloseTo(500 - card.width / 2, 1);
    expect(pos.top).toBeCloseTo(88 + 280 - card.height / 2, 1);
  });

  it("flips to opposite side when preferred side has insufficient room", () => {
    const nearBottom: Rect = { left: 400, top: 700, width: 300, height: 50 };
    const pos = computeTourPopoverPosition(nearBottom, card, viewport, "bottom");
    expect(pos.placement).toBe("top");
    expect(pos.top).toBeGreaterThanOrEqual(12);
  });

  it("falls back to centered viewport coordinates on cramped screens", () => {
    const tinyViewport: Size = { width: 420, height: 320 };
    const fullTarget: Rect = { left: 0, top: 0, width: 420, height: 320 };
    const pos = computeTourPopoverPosition(fullTarget, card, tinyViewport, "bottom");
    expect(pos.placement).toBe("inside");
    expect(pos.left).toBeGreaterThanOrEqual(12);
    expect(pos.top).toBeGreaterThanOrEqual(12);
    expect(pos.left + card.width).toBeLessThanOrEqual(tinyViewport.width - 12);
  });

  it("centers cleanly when target is null", () => {
    const pos = computeTourPopoverPosition(null, card, viewport, "bottom");
    expect(pos.placement).toBe("inside");
    expect(pos.left).toBe((viewport.width - card.width) / 2);
    expect(pos.top).toBe((viewport.height - card.height) / 2);
  });
});
