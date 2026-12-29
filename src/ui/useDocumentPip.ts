import { useCallback, useEffect, useRef, useState } from "react";

interface DocumentPictureInPictureOptions {
  width?: number;
  height?: number;
}

interface DocumentPictureInPictureApi {
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
  readonly window: Window | null;
}

interface WindowWithDocumentPip {
  documentPictureInPicture?: DocumentPictureInPictureApi;
}

export function isDocumentPipSupported(
  win: unknown = typeof window !== "undefined" ? window : undefined,
): boolean {
  if (!win || typeof win !== "object") return false;
  const candidate = (win as WindowWithDocumentPip).documentPictureInPicture;
  return Boolean(candidate && typeof candidate.requestWindow === "function");
}

export function syncThemeToDocument(
  targetDoc: Document,
  theme: "dark" | "light",
  ch1Color: string | null,
  ch2Color: string | null,
  primaryMathColor: string | null,
): void {
  const root = targetDoc.documentElement;
  root.dataset.theme = theme;
  if (ch1Color) root.style.setProperty("--ch1", ch1Color);
  else root.style.removeProperty("--ch1");
  if (ch2Color) root.style.setProperty("--ch2", ch2Color);
  else root.style.removeProperty("--ch2");
  if (primaryMathColor) root.style.setProperty("--math", primaryMathColor);
  else root.style.removeProperty("--math");
}

export function copyStylesToDocument(sourceDoc: Document, targetDoc: Document): void {
  const nodes = sourceDoc.querySelectorAll('link[rel="stylesheet"], style');
  for (const node of Array.from(nodes)) {
    if (node instanceof HTMLLinkElement && node.href) {
      const link = targetDoc.createElement("link");
      link.rel = "stylesheet";
      link.href = node.href;
      targetDoc.head.appendChild(link);
      continue;
    }
    if (node instanceof HTMLStyleElement) {
      const style = targetDoc.createElement("style");
      const text = node.textContent?.trim();
      if (text) {
        style.textContent = text;
        targetDoc.head.appendChild(style);
        continue;
      }
      try {
        const sheet = node.sheet;
        if (sheet && sheet.cssRules.length > 0) {
          style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
          targetDoc.head.appendChild(style);
        }
      } catch {
        // Ignore cross-origin or unreadable stylesheets
      }
    }
  }
}

export interface UseDocumentPipOptions {
  theme: "dark" | "light";
  ch1Color: string | null;
  ch2Color: string | null;
  primaryMathColor: string | null;
  title?: string;
}

export interface UseDocumentPipResult {
  supported: boolean;
  pipWindow: Window | null;
  pipContainer: HTMLDivElement | null;
  openPip: (dims?: DocumentPictureInPictureOptions) => Promise<Window | null>;
  closePip: () => void;
}

export function useDocumentPip(options: UseDocumentPipOptions): UseDocumentPipResult {
  const supported = isDocumentPipSupported();
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [pipContainer, setPipContainer] = useState<HTMLDivElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const closePip = useCallback(() => {
    const existing = pipWindowRef.current;
    pipWindowRef.current = null;
    setPipWindow(null);
    setPipContainer(null);
    if (existing && !existing.closed) {
      try {
        existing.close();
      } catch {
        // Window may already be closing
      }
    }
  }, []);

  const openPip = useCallback(
    async (dims?: DocumentPictureInPictureOptions): Promise<Window | null> => {
      if (!isDocumentPipSupported()) return null;
      const api = (window as unknown as WindowWithDocumentPip).documentPictureInPicture!;
      const existing = pipWindowRef.current;
      if (existing && !existing.closed) {
        existing.focus();
        return existing;
      }

      const pipWin = await api.requestWindow({
        width: dims?.width ?? 720,
        height: dims?.height ?? 440,
      });

      const opts = optionsRef.current;
      pipWin.document.title = opts.title ?? "zeebench";
      pipWin.document.head.innerHTML = "";
      copyStylesToDocument(document, pipWin.document);
      syncThemeToDocument(
        pipWin.document,
        opts.theme,
        opts.ch1Color,
        opts.ch2Color,
        opts.primaryMathColor,
      );

      pipWin.document.body.innerHTML = "";
      pipWin.document.body.className = "pip-body";
      const container = pipWin.document.createElement("div");
      container.className = "pip-root";
      pipWin.document.body.appendChild(container);

      const handlePageHide = (): void => {
        if (pipWindowRef.current === pipWin) {
          pipWindowRef.current = null;
          setPipWindow(null);
          setPipContainer(null);
        }
      };
      pipWin.addEventListener("pagehide", handlePageHide, { once: true });

      pipWindowRef.current = pipWin;
      setPipWindow(pipWin);
      setPipContainer(container);
      return pipWin;
    },
    [],
  );

  useEffect(() => {
    if (!pipWindow || pipWindow.closed) return;
    syncThemeToDocument(
      pipWindow.document,
      options.theme,
      options.ch1Color,
      options.ch2Color,
      options.primaryMathColor,
    );
  }, [pipWindow, options.theme, options.ch1Color, options.ch2Color, options.primaryMathColor]);

  useEffect(() => {
    return () => {
      const existing = pipWindowRef.current;
      pipWindowRef.current = null;
      if (existing && !existing.closed) {
        try {
          existing.close();
        } catch {
          // Ignore close errors during unmount
        }
      }
    };
  }, []);

  return { supported, pipWindow, pipContainer, openPip, closePip };
}
