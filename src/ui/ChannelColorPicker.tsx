import { ViewportPopover } from "./ViewportPopover.tsx";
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
  const pal = getScopePalette(theme);
  const defaultHex =
    defaultColor ?? (channel === "CH1" ? pal.ch1 : channel === "CH2" ? pal.ch2 : pal.math);
  const effectiveHex = value ?? defaultHex;

  return (
    <ViewportPopover
      label={`Change ${channel} trace color`}
      help={channel.startsWith("M") ? "math" : "viewport-channels"}
      showHelpButton={false}
      trigger={<span className="color-swatch-fill" style={{ background: effectiveHex }} />}
      buttonClassName="color-swatch-btn"
      panelClassName="color-popover"
      disabled={disabled}
      title={`${channel} trace color (${value ? value.toUpperCase() : "Theme default"}) — click to customize`}
    >
      {(close) => (
        <>
          <div className="color-popover-head">
            <span>{channel} Color</span>
            <button
              type="button"
              className={`color-default-btn ${value === null ? "primary" : ""}`}
              onClick={() => {
                onChange(null);
                close();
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
                    close();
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
        </>
      )}
    </ViewportPopover>
  );
}
