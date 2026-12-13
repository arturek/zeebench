import { useEffect, useRef, useState } from "react";
import {
  PIXELS_PER_DIV,
  TIMEBASE_LABELS,
  VDIV_BASE_UV,
  formatFreq,
  formatMicrovolts,
  formatVolts,
  probeMultiplier,
} from "../parsers/units.ts";
import {
  SCOPE_ACT_AUTO,
  SCOPE_ACT_CENTER_CH1,
  SCOPE_ACT_CENTER_CH2,
  SCOPE_ACT_TRIG_50PCT,
} from "../protocol/frame.ts";
import type {
  ScopeControlState,
  SetChannelOptions,
  SetSiggenOptions,
  SetTriggerOptions,
} from "../transport/zeetweak-link.ts";

const TIMEBASE_INDICES = Array.from({ length: 29 }, (_, i) => i + 2); // 2..30 (5ns..10s)
const VDIV_INDICES = Array.from({ length: 10 }, (_, i) => i + 4); // 4..13 (10mV..10V base)
const SIGGEN_PATTERN_NAMES = [
  "Sine",
  "Square",
  "Triangle",
  "Sawtooth",
  "Half-Wave",
  "Full-Wave",
  "Sinc",
  "Noise",
] as const;

type FreqUnit = "Hz" | "kHz" | "MHz";

function pickFreqUnit(hz: number): { value: string; unit: FreqUnit } {
  if (hz >= 1_000_000) {
    return { value: Number((hz / 1_000_000).toFixed(4)).toString(), unit: "MHz" };
  }
  if (hz >= 1_000) {
    return { value: Number((hz / 1_000).toFixed(3)).toString(), unit: "kHz" };
  }
  return { value: Number(hz.toFixed(1)).toString(), unit: "Hz" };
}

function freqUnitMult(unit: FreqUnit): number {
  return unit === "MHz" ? 1_000_000 : unit === "kHz" ? 1_000 : 1;
}

export interface ScopeControlBarProps {
  state: ScopeControlState | null;
  busy: boolean;
  error: string | null;
  onRefresh: () => void;
  onSetTimebase: (idx: number) => void;
  onSetVdiv: (ch: 0 | 1, idx: number) => void;
  onSetChannel: (ch: 0 | 1, opts: SetChannelOptions) => void;
  onSetVertOffset: (ch: 0 | 1, px: number) => void;
  onSetTrigger: (opts: SetTriggerOptions) => void;
  onSetTriggerLevelPx: (px: number) => void;
  onSetRunState: (state: 0 | 1 | 2) => void;
  onRunAction: (actionId: number) => void;
  onSetSiggen: (opts: SetSiggenOptions) => void;
  onHide: () => void;
}

export function ScopeControlBar({
  state,
  busy,
  error,
  onRefresh,
  onSetTimebase,
  onSetVdiv,
  onSetChannel,
  onSetVertOffset,
  onSetTrigger,
  onSetTriggerLevelPx,
  onSetRunState,
  onRunAction,
  onSetSiggen,
  onHide,
}: ScopeControlBarProps) {
  const [siggenOpen, setSiggenOpen] = useState(false);
  const [trigDraftPx, setTrigDraftPx] = useState<number | null>(null);
  const lastTrigSendAtRef = useRef(0);
  const trigPendingRef = useRef<number | null>(null);
  const trigTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [freqDraft, setFreqDraft] = useState("1");
  const [freqUnit, setFreqUnit] = useState<FreqUnit>("kHz");
  const [dutyDraft, setDutyDraft] = useState("50");

  useEffect(() => {
    if (!state) return;
    const picked = pickFreqUnit(state.siggen.freqHz);
    setFreqDraft(picked.value);
    setFreqUnit(picked.unit);
    setDutyDraft(Number((state.siggen.dutyPermille / 10).toFixed(1)).toString());
  }, [state?.siggen.freqHz, state?.siggen.dutyPermille]);

  useEffect(() => {
    return () => {
      if (trigTimerRef.current !== null) clearTimeout(trigTimerRef.current);
    };
  }, []);

  const canEdit = Boolean(
    state && state.systemState === 1 && !state.menuOpen && !busy,
  );
  const isAutoRunning = Boolean(state && state.systemState === 4);
  const isStopped = Boolean(state && state.runState === 0);

  const minTb = state?.ch2Enabled ? 3 : 2;
  const activeTrigCh = state
    ? state.trigger.source === 1 && state.ch2Enabled
      ? state.ch2
      : state.ch1
    : null;
  const displayedTrigPx = trigDraftPx ?? state?.trigger.levelPx ?? 0;

  const trigDisplayVolts = (() => {
    if (!activeTrigCh) return "—";
    const baseUv = VDIV_BASE_UV[activeTrigCh.vdivIndex] ?? 1_000_000;
    const mult = probeMultiplier(activeTrigCh.probeMode);
    const vPerPx = (baseUv / 1_000_000 / PIXELS_PER_DIV) * mult;
    // Trigger voltage relative to active channel's 0 V baseline
    const relPx = displayedTrigPx - activeTrigCh.vertOffsetPx;
    return formatVolts(relPx * vPerPx);
  })();

  const flushTrigLevel = (px: number): void => {
    if (trigTimerRef.current !== null) {
      clearTimeout(trigTimerRef.current);
      trigTimerRef.current = null;
    }
    trigPendingRef.current = null;
    lastTrigSendAtRef.current = performance.now();
    onSetTriggerLevelPx(px);
  };

  const handleTrigSliderChange = (px: number): void => {
    setTrigDraftPx(px);
    const now = performance.now();
    const dt = now - lastTrigSendAtRef.current;
    if (dt >= 90) {
      flushTrigLevel(px);
    } else {
      trigPendingRef.current = px;
      if (trigTimerRef.current === null) {
        trigTimerRef.current = setTimeout(() => {
          trigTimerRef.current = null;
          if (trigPendingRef.current !== null) {
            flushTrigLevel(trigPendingRef.current);
          }
        }, 90 - dt);
      }
    }
  };

  const handleTrigSliderCommit = (px: number): void => {
    flushTrigLevel(px);
    setTrigDraftPx(null);
  };

  const handleApplySiggenFreqDuty = (): void => {
    if (!state) return;
    const parsedFreq = Number.parseFloat(freqDraft);
    const parsedDuty = Number.parseFloat(dutyDraft);
    const opts: SetSiggenOptions = {};
    if (Number.isFinite(parsedFreq) && parsedFreq > 0) {
      opts.freqHz = parsedFreq * freqUnitMult(freqUnit);
    }
    if (Number.isFinite(parsedDuty) && parsedDuty >= 1 && parsedDuty <= 99) {
      opts.dutyPermille = Math.round(parsedDuty * 10);
    }
    if (opts.freqHz !== undefined || opts.dutyPermille !== undefined) {
      onSetSiggen(opts);
    }
  };

  const statusBadgeClass = !state
    ? ""
    : isAutoRunning || state.menuOpen
      ? "warn"
      : state.runState === 1
        ? "ok"
        : state.runState === 2
          ? "live"
          : "";
  const statusBadgeText = !state
    ? "REMOTE · SYNC…"
    : isAutoRunning
      ? "AUTO-SET…"
      : state.menuOpen
        ? "SCOPE MENU OPEN"
        : state.systemState !== 1
          ? `MODE ${state.systemState}`
          : state.runState === 0
            ? "STOPPED"
            : state.runState === 2
              ? "SINGLE WAIT"
              : "REMOTE · 0x15";

  return (
    <div className="scope-ctrl-bar" aria-label="Remote oscilloscope control">
      <div className="scope-ctrl-row">
        <div className="scope-ctrl-group">
          <span
            className={`badge ${statusBadgeClass}`}
            title="Live bidirectional oscilloscope control over ZeeTweak 0x15 / 0x95"
          >
            {statusBadgeText}
          </span>
          <button
            type="button"
            className={state?.runState === 1 ? "active" : ""}
            disabled={!canEdit}
            onClick={() => onSetRunState(state?.runState === 0 ? 1 : 0)}
            title="Toggle scope acquisition Run / Stop"
          >
            {state?.runState === 0 ? "Run" : "Stop"}
          </button>
          <button
            type="button"
            className={state?.runState === 2 ? "active" : ""}
            disabled={!canEdit || Boolean(state?.rollActive)}
            onClick={() => onSetRunState(2)}
            title={
              state?.rollActive
                ? "Single trigger unavailable in roll mode"
                : "Arm single-shot trigger"
            }
          >
            Single
          </button>
          <button
            type="button"
            className={isAutoRunning ? "primary" : ""}
            disabled={!canEdit}
            onClick={() => onRunAction(SCOPE_ACT_AUTO)}
            title="Run oscilloscope built-in AUTO setup"
          >
            {isAutoRunning ? "AUTO…" : "AUTO"}
          </button>
        </div>

        <div className="scope-ctrl-sep" />

        <div className="scope-ctrl-group">
          <span className="scope-ctrl-lbl">TIME</span>
          <button
            type="button"
            className="scope-ctrl-step"
            disabled={!canEdit || !state || state.timebaseIndex <= minTb}
            onClick={() => state && onSetTimebase(Math.max(minTb, state.timebaseIndex - 1))}
            title="Faster timebase"
            aria-label="Decrease timebase"
          >
            −
          </button>
          <select
            aria-label="Timebase per division"
            disabled={!canEdit || !state}
            value={state?.timebaseIndex ?? 12}
            onChange={(e) => onSetTimebase(Number(e.target.value))}
          >
            {TIMEBASE_INDICES.map((idx) => (
              <option key={idx} value={idx} disabled={idx < minTb}>
                {TIMEBASE_LABELS[idx]}/div
              </option>
            ))}
          </select>
          <button
            type="button"
            className="scope-ctrl-step"
            disabled={!canEdit || !state || state.timebaseIndex >= 30}
            onClick={() => state && onSetTimebase(Math.min(30, state.timebaseIndex + 1))}
            title="Slower timebase"
            aria-label="Increase timebase"
          >
            +
          </button>
        </div>

        <div className="scope-ctrl-sep" />

        <div className="scope-ctrl-group scope-ctrl-trig">
          <span className="scope-ctrl-lbl">TRIG</span>
          <button
            type="button"
            disabled={!canEdit || !state || !state.ch2Enabled}
            className={state?.trigger.source === 1 ? "ch2-pill" : "ch1-pill"}
            onClick={() =>
              state && onSetTrigger({ source: state.trigger.source === 0 ? 1 : 0 })
            }
            title="Toggle trigger source (CH1 / CH2)"
          >
            {state?.trigger.source === 1 ? "CH2" : "CH1"}
          </button>
          <button
            type="button"
            disabled={!canEdit || !state}
            onClick={() => state && onSetTrigger({ edge: state.trigger.edge === 0 ? 1 : 0 })}
            title="Toggle trigger edge (Rising / Falling)"
          >
            {state?.trigger.edge === 1 ? "↓ Fall" : "↑ Rise"}
          </button>
          <button
            type="button"
            disabled={!canEdit || !state}
            onClick={() => state && onSetTrigger({ mode: state.trigger.mode === 0 ? 1 : 0 })}
            title="Toggle trigger mode (Auto / Normal)"
          >
            {state?.trigger.mode === 1 ? "Norm" : "Auto"}
          </button>
          <button
            type="button"
            className={state && !state.trigManual ? "active" : ""}
            disabled={!canEdit || !state}
            onClick={() => onRunAction(SCOPE_ACT_TRIG_50PCT)}
            title="Enable automatic 50% midpoint trigger level"
          >
            50%
          </button>
          <label className="scope-ctrl-slider-wrap" title="Drag to set manual trigger level">
            <input
              type="range"
              min={-100}
              max={100}
              step={1}
              disabled={!canEdit || !state}
              value={displayedTrigPx}
              onChange={(e) => handleTrigSliderChange(Number(e.target.value))}
              onPointerUp={(e) => handleTrigSliderCommit(Number(e.currentTarget.value))}
              onKeyUp={(e) => handleTrigSliderCommit(Number(e.currentTarget.value))}
            />
            <span className="scope-ctrl-mono">{trigDisplayVolts}</span>
          </label>
        </div>

        <div className="scope-ctrl-right">
          <button
            type="button"
            className="ghost scope-ctrl-step"
            disabled={busy}
            onClick={onRefresh}
            title="Refresh live scope state (0x15 QUERY)"
            aria-label="Refresh scope state"
          >
            ↻
          </button>
          <button
            type="button"
            className="ghost scope-ctrl-step"
            onClick={onHide}
            title="Hide Remote Control bar (re-open anytime from top bar)"
            aria-label="Hide Remote Control bar"
          >
            ×
          </button>
        </div>
      </div>

      <div className="scope-ctrl-row scope-ctrl-channels">
        <div className="scope-ctrl-group scope-ctrl-ch1">
          <span className="scope-ctrl-ch-tag ch1">CH1</span>
          <button
            type="button"
            className="scope-ctrl-step"
            disabled={!canEdit || !state || isStopped || state.ch1.vdivIndex <= 4}
            onClick={() => state && onSetVdiv(0, Math.max(4, state.ch1.vdivIndex - 1))}
            title={isStopped ? "Resume Run to change V/div" : "Smaller V/div (higher sensitivity)"}
          >
            −
          </button>
          <select
            aria-label="CH1 volts per division"
            disabled={!canEdit || !state || isStopped}
            value={state?.ch1.vdivIndex ?? 10}
            onChange={(e) => onSetVdiv(0, Number(e.target.value))}
          >
            {VDIV_INDICES.map((idx) => (
              <option key={idx} value={idx}>
                {formatMicrovolts(VDIV_BASE_UV[idx] ?? 1_000_000, state?.ch1.probeMode ?? 0)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="scope-ctrl-step"
            disabled={!canEdit || !state || isStopped || state.ch1.vdivIndex >= 13}
            onClick={() => state && onSetVdiv(0, Math.min(13, state.ch1.vdivIndex + 1))}
            title={isStopped ? "Resume Run to change V/div" : "Larger V/div"}
          >
            +
          </button>
          <button
            type="button"
            disabled={!canEdit || !state}
            onClick={() =>
              state && onSetChannel(0, { coupling: state.ch1.coupling === 0 ? 1 : 0 })
            }
            title="Toggle CH1 DC / AC coupling"
          >
            {state?.ch1.coupling === 1 ? "AC" : "DC"}
          </button>
          <button
            type="button"
            disabled={!canEdit || !state}
            onClick={() =>
              state &&
              onSetChannel(0, { probeMode: (((state.ch1.probeMode + 1) % 3) as 0 | 1 | 2) })
            }
            title="Cycle CH1 probe attenuation (×1 / ×10 / ×100)"
          >
            ×{probeMultiplier(state?.ch1.probeMode ?? 0)}
          </button>
          <button
            type="button"
            className={state?.ch1.bw20M ? "active" : ""}
            disabled={!canEdit || !state}
            onClick={() => state && onSetChannel(0, { bw20M: !state.ch1.bw20M })}
            title="Toggle CH1 20 MHz bandwidth limit"
          >
            20M
          </button>
          <button
            type="button"
            className="scope-ctrl-step"
            disabled={!canEdit || !state}
            onClick={() => state && onSetVertOffset(0, Math.max(-100, state.ch1.vertOffsetPx - 10))}
            title="Move CH1 vertical offset down"
          >
            ▼
          </button>
          <button
            type="button"
            disabled={!canEdit || !state}
            onClick={() => onRunAction(SCOPE_ACT_CENTER_CH1)}
            title={`Center CH1 trace (current offset: ${state?.ch1.vertOffsetPx ?? 0} px)`}
          >
            0V
          </button>
          <button
            type="button"
            className="scope-ctrl-step"
            disabled={!canEdit || !state}
            onClick={() => state && onSetVertOffset(0, Math.min(100, state.ch1.vertOffsetPx + 10))}
            title="Move CH1 vertical offset up"
          >
            ▲
          </button>
        </div>

        <div className="scope-ctrl-sep" />

        <div className="scope-ctrl-group scope-ctrl-ch2">
          <button
            type="button"
            className={`scope-ctrl-ch-btn ch2 ${state?.ch2Enabled ? "on" : ""}`}
            disabled={!canEdit || !state}
            onClick={() => state && onSetChannel(1, { enable: !state.ch2Enabled })}
            title="Enable / disable CH2"
          >
            CH2 {state?.ch2Enabled ? "ON" : "OFF"}
          </button>
          {state?.ch2Enabled && (
            <>
              <button
                type="button"
                className="scope-ctrl-step"
                disabled={!canEdit || isStopped || state.ch2.vdivIndex <= 4}
                onClick={() => onSetVdiv(1, Math.max(4, state.ch2.vdivIndex - 1))}
                title={isStopped ? "Resume Run to change V/div" : "Smaller CH2 V/div"}
              >
                −
              </button>
              <select
                aria-label="CH2 volts per division"
                disabled={!canEdit || isStopped}
                value={state.ch2.vdivIndex}
                onChange={(e) => onSetVdiv(1, Number(e.target.value))}
              >
                {VDIV_INDICES.map((idx) => (
                  <option key={idx} value={idx}>
                    {formatMicrovolts(VDIV_BASE_UV[idx] ?? 1_000_000, state.ch2.probeMode)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="scope-ctrl-step"
                disabled={!canEdit || isStopped || state.ch2.vdivIndex >= 13}
                onClick={() => onSetVdiv(1, Math.min(13, state.ch2.vdivIndex + 1))}
                title={isStopped ? "Resume Run to change V/div" : "Larger CH2 V/div"}
              >
                +
              </button>
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => onSetChannel(1, { coupling: state.ch2.coupling === 0 ? 1 : 0 })}
                title="Toggle CH2 DC / AC coupling"
              >
                {state.ch2.coupling === 1 ? "AC" : "DC"}
              </button>
              <button
                type="button"
                disabled={!canEdit}
                onClick={() =>
                  onSetChannel(1, {
                    probeMode: (((state.ch2.probeMode + 1) % 3) as 0 | 1 | 2),
                  })
                }
                title="Cycle CH2 probe attenuation (×1 / ×10 / ×100)"
              >
                ×{probeMultiplier(state.ch2.probeMode)}
              </button>
              <button
                type="button"
                className={state.ch2.bw20M ? "active" : ""}
                disabled={!canEdit}
                onClick={() => onSetChannel(1, { bw20M: !state.ch2.bw20M })}
                title="Toggle CH2 20 MHz bandwidth limit"
              >
                20M
              </button>
              <button
                type="button"
                className="scope-ctrl-step"
                disabled={!canEdit}
                onClick={() => onSetVertOffset(1, Math.max(-100, state.ch2.vertOffsetPx - 10))}
                title="Move CH2 vertical offset down"
              >
                ▼
              </button>
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => onRunAction(SCOPE_ACT_CENTER_CH2)}
                title={`Center CH2 trace (current offset: ${state.ch2.vertOffsetPx} px)`}
              >
                0V
              </button>
              <button
                type="button"
                className="scope-ctrl-step"
                disabled={!canEdit}
                onClick={() => onSetVertOffset(1, Math.min(100, state.ch2.vertOffsetPx + 10))}
                title="Move CH2 vertical offset up"
              >
                ▲
              </button>
            </>
          )}
        </div>

        {error && <span className="scope-ctrl-err">{error}</span>}
        <div className="scope-ctrl-right">
          <button
            type="button"
            className={state?.siggen.enabled ? "active" : siggenOpen ? "primary" : ""}
            disabled={!state}
            onClick={() => setSiggenOpen((v) => !v)}
            title="Show/hide built-in Signal Generator controls (frequency, duty, pattern, output)"
          >
            SigGen{state ? `: ${state.siggen.enabled ? formatFreq(state.siggen.freqHz) : "OFF"}` : ""}
          </button>
        </div>
      </div>

      {siggenOpen && state && (
        <div className="scope-ctrl-row scope-ctrl-siggen">
          <div className="scope-ctrl-group">
            <span className="scope-ctrl-lbl">SIGGEN</span>
            <button
              type="button"
              className={state.siggen.enabled ? "active" : ""}
              disabled={state.systemState !== 1 || busy}
              onClick={() => onSetSiggen({ enable: !state.siggen.enabled })}
            >
              {state.siggen.enabled ? "Output ON" : "Output OFF"}
            </button>
            <select
              aria-label="Signal generator waveform pattern"
              disabled={state.systemState !== 1 || busy}
              value={state.siggen.pattern}
              onChange={(e) => onSetSiggen({ pattern: Number(e.target.value) })}
            >
              {SIGGEN_PATTERN_NAMES.map((name, idx) => (
                <option key={name} value={idx}>
                  {name}
                </option>
              ))}
            </select>
            {state.siggen.customActive && (
              <span className="badge live" title="Custom arbitrary LUT loaded via 0x14">
                ARB LUT
              </span>
            )}
          </div>

          <div className="scope-ctrl-group">
            <span className="scope-ctrl-lbl">FREQ</span>
            <input
              type="text"
              inputMode="decimal"
              className="scope-ctrl-input"
              aria-label="Signal generator frequency"
              value={freqDraft}
              onChange={(e) => setFreqDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleApplySiggenFreqDuty();
              }}
            />
            <select
              aria-label="Signal generator frequency unit"
              value={freqUnit}
              onChange={(e) => setFreqUnit(e.target.value as FreqUnit)}
            >
              <option value="Hz">Hz</option>
              <option value="kHz">kHz</option>
              <option value="MHz">MHz</option>
            </select>
            <span className="scope-ctrl-lbl">DUTY</span>
            <input
              type="text"
              inputMode="decimal"
              className="scope-ctrl-input short"
              aria-label="Signal generator duty cycle percent"
              value={dutyDraft}
              onChange={(e) => setDutyDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleApplySiggenFreqDuty();
              }}
            />
            <span className="scope-ctrl-mono">%</span>
            <button
              type="button"
              className="primary"
              disabled={state.systemState !== 1 || busy}
              onClick={handleApplySiggenFreqDuty}
            >
              Apply
            </button>
          </div>

          <div className="scope-ctrl-group">
            {[
              { label: "1 kHz", hz: 1_000 },
              { label: "10 kHz", hz: 10_000 },
              { label: "100 kHz", hz: 100_000 },
              { label: "1 MHz", hz: 1_000_000 },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                disabled={state.systemState !== 1 || busy}
                onClick={() => onSetSiggen({ freqHz: p.hz })}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
