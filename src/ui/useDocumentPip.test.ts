import { describe, expect, it, vi } from "vitest";
import { isDocumentPipSupported, syncThemeToDocument } from "./useDocumentPip.ts";

describe("isDocumentPipSupported", () => {
  it("returns false for undefined or plain objects", () => {
    expect(isDocumentPipSupported(undefined)).toBe(false);
    expect(isDocumentPipSupported(null)).toBe(false);
    expect(isDocumentPipSupported({})).toBe(false);
    expect(isDocumentPipSupported({ documentPictureInPicture: {} })).toBe(false);
  });

  it("returns true when documentPictureInPicture.requestWindow is a function", () => {
    expect(
      isDocumentPipSupported({
        documentPictureInPicture: {
          requestWindow: vi.fn(),
          window: null,
        },
      }),
    ).toBe(true);
  });
});

describe("syncThemeToDocument", () => {
  function createMockDocument(): Document {
    const props = new Map<string, string>();
    const dataset: Record<string, string> = {};
    return {
      documentElement: {
        dataset,
        style: {
          setProperty: (key: string, value: string) => {
            props.set(key, value);
          },
          removeProperty: (key: string) => {
            props.delete(key);
          },
          getPropertyValue: (key: string) => props.get(key) ?? "",
        },
      },
    } as unknown as Document;
  }

  it("sets dataset theme and custom trace color CSS variables", () => {
    const doc = createMockDocument();
    syncThemeToDocument(doc, "dark", "#ffaa00", "#00ccff", "#ff44cc");

    expect(doc.documentElement.dataset.theme).toBe("dark");
    expect(doc.documentElement.style.getPropertyValue("--ch1")).toBe("#ffaa00");
    expect(doc.documentElement.style.getPropertyValue("--ch2")).toBe("#00ccff");
    expect(doc.documentElement.style.getPropertyValue("--math")).toBe("#ff44cc");
  });

  it("removes CSS variables when colors are null", () => {
    const doc = createMockDocument();
    syncThemeToDocument(doc, "light", "#ffaa00", "#00ccff", "#ff44cc");
    syncThemeToDocument(doc, "light", null, null, null);

    expect(doc.documentElement.dataset.theme).toBe("light");
    expect(doc.documentElement.style.getPropertyValue("--ch1")).toBe("");
    expect(doc.documentElement.style.getPropertyValue("--ch2")).toBe("");
    expect(doc.documentElement.style.getPropertyValue("--math")).toBe("");
  });
});
