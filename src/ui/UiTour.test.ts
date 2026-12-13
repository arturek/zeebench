import { afterEach, describe, expect, it, vi } from "vitest";
import { availableTourSteps } from "./UiTour.tsx";
import type { TourStep } from "./tour-steps.ts";

describe("tour controls inside closed menus", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("only offers a focused tour when the action exists and its menu trigger is visible", () => {
    const steps: TourStep[] = [{
      id: "install", targetId: "install-app", title: "Install", summary: "Open More", placement: "bottom",
    }];
    const controls = new Map<string, unknown>();
    vi.stubGlobal("document", { querySelector: (selector: string) => controls.get(selector) ?? null });
    const trigger = {
      getBoundingClientRect: () => ({ width: 30, height: 24 }),
      checkVisibility: () => true,
    };
    controls.set('[data-tour="more-controls"]', trigger);
    expect(availableTourSteps(steps)).toEqual([]);

    controls.set('[data-tour="install-app"]', { dataset: { tourAnchor: "more-controls" } });
    expect(availableTourSteps(steps)).toEqual(steps);

    trigger.checkVisibility = () => false;
    expect(availableTourSteps(steps)).toEqual([]);
    controls.delete('[data-tour="more-controls"]');
    expect(availableTourSteps(steps)).toEqual([]);
  });
});
