import { useEffect, useRef } from "react";

export interface LogEntry {
  id: number;
  time: string;
  level: "info" | "ok" | "warn" | "err" | "dim";
  message: string;
  fpgaTransferAnomaly?: true;
}

interface DiagnosticDrawerProps {
  entries: readonly LogEntry[];
  rxBytes: number;
  onClear: () => void;
  onCopy: () => void;
  onClose: () => void;
}

export function DiagnosticDrawer({
  entries,
  rxBytes,
  onClear,
  onCopy,
  onClose,
}: DiagnosticDrawerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const latestDiagnosticRef = useRef<HTMLDivElement | null>(null);
  const latestDiagnostic = import.meta.env.DEV
    ? entries.filter((entry) => entry.fpgaTransferAnomaly).at(-1)
    : undefined;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries]);

  return (
    <section className="diag-drawer" aria-label="Diagnostic log">
      <div className="diag-header">
        <span>Diagnostic Log · RX: {rxBytes.toLocaleString()} B</span>
        <div className="ctrl-group">
          {latestDiagnostic && (
            <button onClick={() => latestDiagnosticRef.current?.scrollIntoView({ block: "center" })}>
              Latest FPGA diagnostic
            </button>
          )}
          <button onClick={onCopy}>Copy</button>
          <button onClick={onClear}>Clear</button>
          <button onClick={onClose}>Hide</button>
        </div>
      </div>
      <div ref={scrollRef} className="diag-log">
        {entries.map((entry) => {
          const diagnostic = import.meta.env.DEV && entry.fpgaTransferAnomaly;
          return (
            <div
              key={entry.id}
              ref={entry === latestDiagnostic ? latestDiagnosticRef : undefined}
              className={`log-${entry.level}${diagnostic ? " log-fpga-anomaly" : ""}`}
            >
              {diagnostic && <strong>FPGA diagnostic · </strong>}
              [{entry.time}] {entry.message}
            </div>
          );
        })}
      </div>
    </section>
  );
}
