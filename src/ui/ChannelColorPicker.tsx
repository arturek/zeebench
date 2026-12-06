import { useEffect, useRef, useState } from "react";
import { TRACE_COLOR_PRESETS, getScopePalette } from "../plot/scope-canvas.ts";

export interface ChannelColorPickerProps {
  channel: string;
  value: string | null;
  theme: "dark" | "light";
  defaultColor?: string;
  disabled?: boolean;
  onChange: (next: string | null) => void;
}

export function ChannelColorPicker({
  channel,
  value,
  theme,
  defaultColor,
  disabled = false,
  onChange,
}: ChannelColorPickerProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const pal = getScopePalette(theme);
  const defaultHex =
    defaultColor ?? (channel === "CH1" ? pal.ch1 : channel === "CH2" ? pal.ch2 : pal.math);
  const effectiveHex = value ?? defaultHex;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="color-picker-wrap">
      <button
        type="button"
        className="color-swatch-btn"
        disabled={disabled}
        aria-label={`Change ${channel} trace color`}
        aria-expanded={open}
        title={`${channel} trace color (${value ? value.toUpperCase() : "Theme default"}) — click to customize`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="color-swatch-fill" style={{ background: effectiveHex }} />
      </button>

      {open && (
        <div
          className="color-popover"
          role="dialog"
          aria-label={`${channel} trace color picker`}
        >
          <div className="color-popover-head">
            <span>{channel} Color</span>
            <button
              type="button"
              className={`color-default-btn ${value === null ? "primary" : ""}`}
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              title={`Reset ${channel} to theme default (${defaultHex.toUpperCase()})`}
            >
              Default
            </button>
          </div>

          <div className="color-preset-grid">
            {TRACE_COLOR_PRESETS.map((preset) => {
              const selected =
                value !== null && value.toLowerCase() === preset.hex.toLowerCase();
              return (
                <button
                  key={preset.hex}
                  type="button"
                  className={`color-preset-btn ${selected ? "selected" : ""}`}
                  style={{ background: preset.hex }}
                  title={`${preset.name} (${preset.hex.toUpperCase()})`}
                  aria-label={preset.name}
                  onClick={() => {
                    onChange(preset.hex);
                    setOpen(false);
                  }}
                />
              );
            })}
          </div>

          <label className="color-custom-row">
            <span>Custom:</span>
            <input
              type="color"
              className="color-native-input"
              value={effectiveHex}
              onChange={(e) => onChange(e.target.value)}
            />
            <span className="status-mono">{effectiveHex.toUpperCase()}</span>
          </label>
        </div>
      )}
    </div>
  );
}
