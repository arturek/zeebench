import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ARB_FORMULA_EXAMPLES,
  ARB_PRESETS,
  ARB_WAVE_LEN,
  BUILTIN_SIGGEN_NAMES,
  createWaveHistory,
  drawWaveSegment,
  evaluateFormulaWave,
  exportWaveCsv,
  extractWaveFromCapture,
  formatGenFreqHz,
  generatePresetWave,
  invertWave,
  normalizeWave,
  parseImportedWave,
  pushWaveHistory,
  redoWaveHistory,
  reverseWave,
  shiftWavePhase,
  smoothWave,
  undoWaveHistory,
  type ArbPresetId,
  type WaveHistory,
} from "../dsp/arb-wave.ts";
import type { CaptureItem } from "../model/capture.ts";
import { getScopePalette } from "../plot/scope-canvas.ts";
import type { GenWaveStatus } from "../transport/zeetweak-link.ts";

export interface ArbWaveTabProps {
  connected: boolean;
  busy: boolean;
  theme: "dark" | "light";
  ch1Color: string | null;
  ch2Color: string | null;
  supportsGenWave: boolean | null;
  activeCapture: CaptureItem | null;
  useVisibleSlice: boolean;
  cursorXRange: { start: number; end: number } | null;
  genWaveStatus: GenWaveStatus | null;
  genWaveBusy: boolean;
  genWaveProgress: { sent: number; total: number } | null;
  genWaveError: string | null;
  onQueryStatus: () => void;
  onUploadWave: (samples: Uint8Array, opts: { enable: boolean; raw: boolean }) => void;
  onSetOutput: (enabled: boolean) => void;
  onRestoreBuiltin: () => void;
  onDownloadBin: (samples: Uint8Array) => void;
  onDownloadCsv: (csv: string) => void;
}

type EditorSubTab = "presets" | "formula" | "replay" | "edit";

export function ArbWaveTab(props: ArbWaveTabProps) {
  const [history, setHistory] = useState<WaveHistory>(() =>
    createWaveHistory(generatePresetWave("ecg")),
  );
  const [draftSamples, setDraftSamples] = useState<Uint8Array | null>(null);
  const samples = draftSamples ?? history.present;
  const [activePreset, setActivePreset] = useState<ArbPresetId | null>("ecg");
  const [subTab, setSubTab] = useState<EditorSubTab>("presets");

  // Formula state
  const [formulaExpr, setFormulaExpr] = useState("sin(t) + 0.4*sin(3*t) + 0.2*sin(5*t)");
  const [formulaAutoScale, setFormulaAutoScale] = useState(true);
  const [formulaError, setFormulaError] = useState<string | null>(null);

  // Replay capture state
  const [replayChannel, setReplayChannel] = useState<1 | 2>(1);
  const [replayRangeMode, setReplayRangeMode] = useState<"visible" | "full" | "cursors">("visible");
  const [replayNormalize, setReplayNormalize] = useState(true);
  const [replayMessage, setReplayMessage] = useState<string | null>(null);

  // Hardware upload options
  const [enableOnUpload, setEnableOnUpload] = useState(true);
  const [rawDacValues, setRawDacValues] = useState(false);
  const [autoUpload, setAutoUpload] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileMessage, setFileMessage] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Drawing interaction state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const drawingRef = useRef(false);
  const dragDepthRef = useRef(0);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const samplesRef = useRef(samples);
  samplesRef.current = samples;
  const historyRef = useRef(history);
  historyRef.current = history;
  const [hoverPt, setHoverPt] = useState<{ idx: number; val: number } | null>(null);

  const canUpload =
    props.connected &&
    props.supportsGenWave === true &&
    !props.busy &&
    !props.genWaveBusy;

  // Query current SigGen status once when opening tab while connected
  const { connected, supportsGenWave, onQueryStatus } = props;
  const queriedRef = useRef(false);
  useEffect(() => {
    if (connected && supportsGenWave === true && !queriedRef.current) {
      queriedRef.current = true;
      onQueryStatus();
    }
    if (!connected) {
      queriedRef.current = false;
    }
  }, [connected, supportsGenWave, onQueryStatus]);

  const maybeAutoUpload = useCallback(
    (nextSamples: Uint8Array) => {
      if (autoUpload && canUpload) {
        props.onUploadWave(nextSamples, { enable: enableOnUpload, raw: rawDacValues });
      }
    },
    [autoUpload, canUpload, enableOnUpload, rawDacValues, props],
  );

  const commitSamples = useCallback(
    (nextSamples: Uint8Array, preset: ArbPresetId | null = null, keepFileMessage = false) => {
      setDraftSamples(null);
      setHistory((prev) => pushWaveHistory(prev, nextSamples));
      setActivePreset(preset);
      setFileError(null);
      if (!keepFileMessage) setFileMessage(null);
      maybeAutoUpload(nextSamples);
    },
    [maybeAutoUpload],
  );

  const handleUndo = useCallback(() => {
    const cur = historyRef.current;
    if (cur.past.length === 0) return;
    const next = undoWaveHistory(cur);
    setDraftSamples(null);
    setHistory(next);
    setActivePreset(null);
    setFileError(null);
    setFileMessage(null);
    maybeAutoUpload(next.present);
  }, [maybeAutoUpload]);

  const handleRedo = useCallback(() => {
    const cur = historyRef.current;
    if (cur.future.length === 0) return;
    const next = redoWaveHistory(cur);
    setDraftSamples(null);
    setHistory(next);
    setActivePreset(null);
    setFileError(null);
    setFileMessage(null);
    maybeAutoUpload(next.present);
  }, [maybeAutoUpload]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (key === "y" || (key === "z" && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  // Waveform summary stats
  const stats = useMemo(() => {
    let min = 255;
    let max = 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i]!;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    return { min, max, mean: sum / Math.max(1, samples.length) };
  }, [samples]);

  // Render HiDPI interactive 256-sample canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || 680));
    const h = Math.max(160, Math.round(rect.height || 200));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pal = getScopePalette(props.theme, props.ch1Color, props.ch2Color);
    const padL = 36;
    const padR = 10;
    const padT = 10;
    const padB = 22;
    const pw = w - padL - padR;
    const ph = h - padT - padB;

    ctx.fillStyle = pal.screenBg;
    ctx.fillRect(0, 0, w, h);

    // 8x4 divisions grid
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 0; gx <= 8; gx++) {
      const x = padL + (gx / 8) * pw;
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + ph);
    }
    for (let gy = 0; gy <= 4; gy++) {
      const y = padT + (gy / 4) * ph;
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + pw, y);
    }
    ctx.stroke();

    // Center midscale dashed axis (128)
    ctx.save();
    ctx.strokeStyle = pal.centerAxis;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, padT + ph / 2);
    ctx.lineTo(padL + pw, padT + ph / 2);
    ctx.stroke();
    ctx.restore();

    // Axis labels
    ctx.fillStyle = pal.timeLabel;
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText("255", padL - 5, padT + 4);
    ctx.fillText("128", padL - 5, padT + ph / 2);
    ctx.fillText("0", padL - 5, padT + ph - 2);

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("0", padL, padT + ph + 5);
    ctx.fillText("64", padL + pw * 0.25, padT + ph + 5);
    ctx.fillText("128", padL + pw * 0.5, padT + ph + 5);
    ctx.fillText("192", padL + pw * 0.75, padT + ph + 5);
    ctx.fillText("255", padL + pw - 6, padT + ph + 5);

    const xOf = (i: number): number => padL + (i / (ARB_WAVE_LEN - 1)) * pw;
    const yOf = (v: number): number => padT + (1 - v / 255) * ph;

    // Translucent area fill to midscale
    const midY = yOf(128);
    ctx.fillStyle = `rgba(${pal.ch1Rgb[0]}, ${pal.ch1Rgb[1]}, ${pal.ch1Rgb[2]}, 0.16)`;
    ctx.beginPath();
    ctx.moveTo(xOf(0), midY);
    for (let i = 0; i < ARB_WAVE_LEN; i++) {
      ctx.lineTo(xOf(i), yOf(samples[i]!));
    }
    ctx.lineTo(xOf(ARB_WAVE_LEN - 1), midY);
    ctx.closePath();
    ctx.fill();

    // Waveform polyline
    ctx.strokeStyle = pal.ch1;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < ARB_WAVE_LEN; i++) {
      const x = xOf(i);
      const y = yOf(samples[i]!);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Hover crosshair
    if (hoverPt) {
      const hx = xOf(hoverPt.idx);
      const hy = yOf(samples[hoverPt.idx]!);
      ctx.save();
      ctx.strokeStyle = pal.cursor;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + ph);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = pal.cursor;
      ctx.beginPath();
      ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [samples, hoverPt, props.theme, props.ch1Color, props.ch2Color]);

  const pointerToSample = (e: React.PointerEvent<HTMLCanvasElement>): { idx: number; val: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padL = 36;
    const padR = 10;
    const padT = 10;
    const padB = 22;
    const pw = Math.max(1, rect.width - padL - padR);
    const ph = Math.max(1, rect.height - padT - padB);
    const ux = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / pw));
    const uy = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top - padT) / ph));
    return {
      idx: Math.round(ux * (ARB_WAVE_LEN - 1)),
      val: Math.round(uy * 255),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = pointerToSample(e);
    drawingRef.current = true;
    const prev = e.shiftKey && lastPtRef.current ? lastPtRef.current : { x: pt.idx, y: pt.val };
    const next = drawWaveSegment(samplesRef.current, prev.x, prev.y, pt.idx, pt.val);
    lastPtRef.current = { x: pt.idx, y: pt.val };
    samplesRef.current = next;
    setDraftSamples(next);
    setActivePreset(null);
    setFileMessage(null);
    setHoverPt(pt);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const pt = pointerToSample(e);
    setHoverPt(pt);
    if (!drawingRef.current) return;
    const prev = lastPtRef.current ?? { x: pt.idx, y: pt.val };
    const next = drawWaveSegment(samplesRef.current, prev.x, prev.y, pt.idx, pt.val);
    lastPtRef.current = { x: pt.idx, y: pt.val };
    samplesRef.current = next;
    setDraftSamples(next);
  };

  const handlePointerUp = (): void => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const finalSamples = samplesRef.current;
    setHistory((prev) => pushWaveHistory(prev, finalSamples));
    setDraftSamples(null);
    maybeAutoUpload(finalSamples);
  };

  const handleApplyFormula = (expr = formulaExpr, autoScale = formulaAutoScale): void => {
    try {
      const res = evaluateFormulaWave(expr, autoScale);
      setFormulaError(null);
      commitSamples(res.samples, null);
    } catch (err) {
      setFormulaError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExtractCapture = (): void => {
    if (!props.activeCapture) return;
    try {
      const unitRange =
        replayRangeMode === "cursors" && props.cursorXRange ? props.cursorXRange : null;
      const extracted = extractWaveFromCapture(props.activeCapture, {
        channel: replayChannel,
        useVisibleSlice: replayRangeMode !== "full" && props.useVisibleSlice,
        unitRange,
        autoNormalize: replayNormalize,
      });
      setReplayMessage(
        `Extracted 256 pts from ${props.activeCapture.title} (CH${replayChannel}, ${
          unitRange ? "X1–X2 cursors" : replayRangeMode === "full" ? "full record" : "visible window"
        }).`,
      );
      commitSamples(extracted, null);
    } catch (err) {
      setReplayMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportFile = async (file: File): Promise<void> => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseImportedWave(bytes, file.name);
      setFileError(null);
      setFileMessage(`Imported ${file.name} (${bytes.length.toLocaleString()} B → 256 samples).`);
      commitSamples(parsed, null, true);
    } catch (err) {
      setFileMessage(null);
      setFileError(err instanceof Error ? err.message : String(err));
    }
  };

  const hasFiles = (e: React.DragEvent): boolean =>
    Array.from(e.dataTransfer.types).includes("Files");

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current++;
    setIsDraggingFile(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleImportFile(file);
    }
  };

  const hasCh1 = Boolean(props.activeCapture?.ch1);
  const hasCh2 = Boolean(props.activeCapture?.ch2);
  const uploadPct =
    props.genWaveProgress && props.genWaveProgress.total > 0
      ? Math.min(100, (props.genWaveProgress.sent / props.genWaveProgress.total) * 100)
      : 0;

  const st = props.genWaveStatus;
  const builtinName =
    st && st.waveformIndex >= 0 && st.waveformIndex < BUILTIN_SIGGEN_NAMES.length
      ? BUILTIN_SIGGEN_NAMES[st.waveformIndex]
      : st
        ? `#${st.waveformIndex}`
        : "—";

  return (
    <div
      className={`modal-body arb-body ${isDraggingFile ? "arb-drop-active" : ""}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <p className="hint-text">
        Design a 256-sample (0–255) waveform by <strong>freehand drawing</strong>,{" "}
        <strong>math formula</strong>, <strong>replaying a captured scope trace</strong>, or{" "}
        <strong>dropping a .bin / .csv file</strong>, then upload live to the DSO3D12 signal
        generator FPGA LUT via <code>0x14 SET_GEN_WAVE</code> (no reflashing). Hold{" "}
        <code>Shift</code> + click on the canvas to draw straight lines.
      </p>

      {/* Interactive 256-point Waveform Editor Canvas */}
      <div className="arb-canvas-card">
        <div className="arb-canvas-hud">
          <span className="status-mono">
            {hoverPt
              ? `Idx: ${hoverPt.idx} · DAC: ${samples[hoverPt.idx]} (${(((samples[hoverPt.idx]! / 255) * 2 - 1) * 100).toFixed(0)}%)`
              : "Drag on canvas to draw · Shift+click for lines · Drop .bin/.csv to import"}
          </span>
          <span className="status-mono">
            Min: {stats.min} · Max: {stats.max} · Mean: {stats.mean.toFixed(1)}
          </span>
        </div>
        <div className="arb-canvas-wrap">
          <canvas
            ref={canvasRef}
            className="arb-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={() => {
              if (!drawingRef.current) setHoverPt(null);
            }}
          />
          {isDraggingFile && (
            <div className="arb-drop-overlay" aria-hidden="true">
              <span>Drop .bin (256 B), .csv, or .txt file to import waveform</span>
            </div>
          )}
        </div>
      </div>

      {/* Editor Mode Sub-Tabs + Always-Accessible Undo / Redo */}
      <div className="arb-subtabs">
        <button
          type="button"
          className={subTab === "presets" ? "primary" : ""}
          onClick={() => setSubTab("presets")}
        >
          Presets
        </button>
        <button
          type="button"
          className={subTab === "formula" ? "primary" : ""}
          onClick={() => setSubTab("formula")}
        >
          Math Formula
        </button>
        <button
          type="button"
          className={subTab === "replay" ? "primary" : ""}
          onClick={() => setSubTab("replay")}
        >
          Replay Capture
        </button>
        <button
          type="button"
          className={subTab === "edit" ? "primary" : ""}
          onClick={() => setSubTab("edit")}
        >
          Transforms &amp; File
        </button>
        <div className="arb-history-btns">
          <button
            type="button"
            disabled={history.past.length === 0}
            title="Undo last waveform edit (Ctrl+Z)"
            onClick={handleUndo}
          >
            ↩ Undo{history.past.length > 0 ? ` (${history.past.length})` : ""}
          </button>
          <button
            type="button"
            disabled={history.future.length === 0}
            title="Redo waveform edit (Ctrl+Y / Ctrl+Shift+Z)"
            onClick={handleRedo}
          >
            ↪ Redo
          </button>
        </div>
      </div>

      {fileMessage && (
        <div className="status-mono">{fileMessage}</div>
      )}
      {fileError && (
        <div className="notice-banner error" style={{ marginBottom: 0 }}>
          <span>{fileError}</span>
        </div>
      )}

      {subTab === "presets" && (
        <div className="arb-panel">
          <div className="arb-preset-grid">
            {ARB_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={activePreset === p.id ? "active" : ""}
                title={p.description}
                onClick={() => commitSamples(generatePresetWave(p.id), p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {subTab === "formula" && (
        <div className="arb-panel">
          <div className="arb-formula-row">
            <input
              type="text"
              className="arb-formula-input"
              aria-label="Waveform math formula"
              value={formulaExpr}
              placeholder="e.g. sin(t) + 0.35*sin(3*t)"
              onChange={(e) => setFormulaExpr(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleApplyFormula();
              }}
            />
            <label className="check-label" title="Stretch formula output min..max to full 0..255 DAC range">
              <input
                type="checkbox"
                checked={formulaAutoScale}
                onChange={(e) => {
                  const next = e.target.checked;
                  setFormulaAutoScale(next);
                  handleApplyFormula(formulaExpr, next);
                }}
              />
              Auto-scale
            </label>
            <button type="button" className="primary" onClick={() => handleApplyFormula()}>
              Evaluate
            </button>
          </div>
          <div className="status-mono" style={{ marginTop: 4 }}>
            Vars: <code>x</code> [0..1), <code>t</code> [0..2π), <code>i</code> [0..255],{" "}
            <code>pi</code>, <code>tau</code>, <code>e</code> · Fns: <code>sin</code>,{" "}
            <code>cos</code>, <code>exp</code>, <code>abs</code>, <code>sinc</code>,{" "}
            <code>pulse</code>, <code>step</code>, <code>clamp</code>, <code>^</code>
          </div>
          {formulaError && (
            <div className="notice-banner error" style={{ marginTop: 6, marginBottom: 0 }}>
              <span>{formulaError}</span>
            </div>
          )}
          <div className="ctrl-group" style={{ marginTop: 8 }}>
            {ARB_FORMULA_EXAMPLES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                title={ex.expr}
                onClick={() => {
                  setFormulaExpr(ex.expr);
                  handleApplyFormula(ex.expr, formulaAutoScale);
                }}
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {subTab === "replay" && (
        <div className="arb-panel">
          {!props.activeCapture || (!hasCh1 && !hasCh2) ? (
            <div className="status-mono">
              No waveform capture currently open. Capture a trace (or load a Demo Trace) first, then
              extract it here to replay out of the signal generator.
            </div>
          ) : (
            <>
              <div className="ctrl-group">
                <span className="status-mono">
                  Source: <strong>{props.activeCapture.title}</strong>
                </span>
                <select
                  aria-label="Replay source channel"
                  value={replayChannel}
                  onChange={(e) => setReplayChannel(Number(e.target.value) as 1 | 2)}
                >
                  <option value={1} disabled={!hasCh1}>
                    CH1
                  </option>
                  <option value={2} disabled={!hasCh2}>
                    CH2{!hasCh2 ? " (absent)" : ""}
                  </option>
                </select>
                <select
                  aria-label="Replay sample slice"
                  value={replayRangeMode}
                  onChange={(e) =>
                    setReplayRangeMode(e.target.value as "visible" | "full" | "cursors")
                  }
                >
                  <option value="visible">Visible Window</option>
                  <option value="full">Full Capture Buffer</option>
                  <option value="cursors" disabled={!props.cursorXRange}>
                    X1–X2 Cursor Range{!props.cursorXRange ? " (enable Cursor X)" : ""}
                  </option>
                </select>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={replayNormalize}
                    onChange={(e) => setReplayNormalize(e.target.checked)}
                  />
                  Auto-normalize (0–255)
                </label>
                <button type="button" className="primary" onClick={handleExtractCapture}>
                  Extract Trace
                </button>
              </div>
              {replayMessage && (
                <div className="status-mono" style={{ marginTop: 6 }}>
                  {replayMessage}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {subTab === "edit" && (
        <div className="arb-panel">
          <div className="ctrl-group">
            <button type="button" onClick={() => commitSamples(normalizeWave(samples))}>
              Normalize (0–255)
            </button>
            <button type="button" onClick={() => commitSamples(invertWave(samples))}>
              Invert
            </button>
            <button type="button" onClick={() => commitSamples(reverseWave(samples))}>
              Reverse
            </button>
            <button type="button" onClick={() => commitSamples(smoothWave(samples))}>
              Smooth
            </button>
            <button type="button" onClick={() => commitSamples(shiftWavePhase(samples, -16))}>
              Shift −16
            </button>
            <button type="button" onClick={() => commitSamples(shiftWavePhase(samples, 16))}>
              Shift +16
            </button>
            <button
              type="button"
              onClick={() => commitSamples(new Uint8Array(ARB_WAVE_LEN).fill(128))}
            >
              Clear (Mid 128)
            </button>
          </div>
          <div className="ctrl-group" style={{ marginTop: 8 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".bin,.raw,.csv,.txt"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = "";
              }}
            />
            <button type="button" onClick={() => fileInputRef.current?.click()}>
              Import .bin / .csv…
            </button>
            <button type="button" onClick={() => props.onDownloadBin(samples)}>
              Export .bin (256 B)
            </button>
            <button type="button" onClick={() => props.onDownloadCsv(exportWaveCsv(samples))}>
              Export .csv
            </button>
          </div>
        </div>
      )}

      {/* Hardware Upload & Signal Generator Control Bar */}
      <div className="arb-hw-bar">
        <div className="arb-hw-status">
          <span
            className={`badge ${
              props.supportsGenWave === true
                ? "ok"
                : props.supportsGenWave === false
                  ? "warn"
                  : ""
            }`}
          >
            CAP_GEN_WAVE:{" "}
            {props.supportsGenWave === true
              ? "Supported"
              : props.supportsGenWave === false
                ? "Unavailable"
                : "Not connected"}
          </span>
          {st && (
            <>
              <span className={`badge ${st.enabled ? "ok" : ""}`}>
                SigGen: {st.enabled ? "ON" : "OFF"}
              </span>
              <span className={`badge ${st.customActive ? "live" : ""}`}>
                {st.customActive ? "Custom ARB Active" : `Built-in: ${builtinName}`}
              </span>
              <span className="status-mono">
                Freq: {formatGenFreqHz(st.freqHz)}
                {st.elapsedMs > 0 ? ` · ${st.elapsedMs.toFixed(0)} ms` : ""}
              </span>
            </>
          )}
          {props.connected && props.supportsGenWave === true && (
            <button type="button" disabled={!canUpload} onClick={props.onQueryStatus}>
              Refresh
            </button>
          )}
        </div>

        <div className="ctrl-group" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="primary"
            disabled={!canUpload}
            onClick={() =>
              props.onUploadWave(samples, { enable: enableOnUpload, raw: rawDacValues })
            }
          >
            {props.genWaveBusy ? "Uploading..." : "Upload to Scope (0x14)"}
          </button>
          <button
            type="button"
            disabled={!canUpload}
            onClick={() => props.onSetOutput(!(st?.enabled ?? false))}
          >
            {st?.enabled ? "Output OFF" : "Output ON"}
          </button>
          <button type="button" disabled={!canUpload} onClick={props.onRestoreBuiltin}>
            Restore Built-in
          </button>
          <div className="sep" />
          <label
            className="check-label"
            title="Automatically turn on the scope's signal generator output immediately after uploading this waveform (uncheck to update the waveform LUT without changing output ON/OFF state)"
          >
            <input
              type="checkbox"
              checked={enableOnUpload}
              onChange={(e) => setEnableOnUpload(e.target.checked)}
            />
            Enable on upload
          </label>
          <label
            className="check-label"
            title="Skip the scope's 2.5V/3.0V amplitude calibration scaling and load raw 0..255 DAC bytes"
          >
            <input
              type="checkbox"
              checked={rawDacValues}
              onChange={(e) => setRawDacValues(e.target.checked)}
            />
            Raw 0–255
          </label>
          <label
            className="check-label"
            title="Automatically upload to scope after each stroke, preset click, or formula evaluation"
          >
            <input
              type="checkbox"
              checked={autoUpload}
              disabled={!props.connected || props.supportsGenWave !== true}
              onChange={(e) => setAutoUpload(e.target.checked)}
            />
            Live auto-upload
          </label>
        </div>

        {props.genWaveProgress && (
          <div className="progress-wrap" style={{ marginTop: 8, marginBottom: 0 }}>
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${uploadPct}%` }} />
            </div>
            <span className="status-mono">
              {props.genWaveProgress.sent} / {props.genWaveProgress.total} B
            </span>
          </div>
        )}

        {props.genWaveError && (
          <div className="notice-banner error" style={{ marginTop: 8, marginBottom: 0 }}>
            <span>
              <strong>Error:</strong> {props.genWaveError}
            </span>
          </div>
        )}

        {props.connected && props.supportsGenWave === false && (
          <div className="notice-banner" style={{ marginTop: 8, marginBottom: 0 }}>
            <span>
              Connected firmware does not advertise <code>CAP_GEN_WAVE (0x40)</code>. Update to
              ZeeTweak with <code>0x14 SET_GEN_WAVE</code> for live upload, or use{" "}
              <strong>Transforms &amp; File → Export .bin (256 B)</strong> offline.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
