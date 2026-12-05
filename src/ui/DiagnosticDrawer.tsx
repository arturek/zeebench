import { useEffect, useRef } from "react";

export interface LogEntry {
  id: number;
  time: string;
  level: "info" | "ok" | "warn" | "err" | "dim";
  message: string;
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
          <button onClick={onCopy}>Copy</button>
          <button onClick={onClear}>Clear</button>
          <button onClick={onClose}>Hide</button>
        </div>
      </div>
      <div ref={scrollRef} className="diag-log">
        {entries.map((entry) => (
          <div key={entry.id} className={`log-${entry.level}`}>
            [{entry.time}] {entry.message}
          </div>
        ))}
      </div>
    </section>
  );
}
