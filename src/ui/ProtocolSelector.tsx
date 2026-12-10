import { useId, useState } from "react";
import { PROTOCOL_LABELS, type ProtocolKind } from "../dsp/protocol-decode.ts";

const CAPTURE_HELP: Record<ProtocolKind, { sampling: string; setup: string }> = {
  uart: {
    sampling: "Aim for at least 8 samples per bit, about 1 MSa/s at 115,200 baud.",
    setup: "Capture TX or RX on one channel. Match the frame and idle polarity, and include the beginning of a byte for its start bit.",
  },
  i2c: {
    sampling: "Aim for at least 2 samples during each SCL high and low interval. For a 100 kHz clock with 50% duty cycle, start at 400 kSa/s.",
    setup: "Capture SCL and SDA together and include the START condition so the decoder can identify the address byte.",
  },
  spi: {
    sampling: "Aim for at least 2 samples during each clock high and low interval. Use a faster capture if the data changes close to the sampling edge.",
    setup: "Capture CLK and either MOSI or MISO. Match SPI mode and bit order and include the idle gap before the first byte. ZeeBench uses gaps in the clock to align bursts.",
  },
  pwm: {
    sampling: "Aim for at least 4 samples across the shorter of the high and low pulses to measure duty cycle reliably.",
    setup: "Capture at least one full cycle between two rising edges on a single channel.",
  },
  onewire: {
    sampling: "At least 500 kSa/s for standard-speed 1-Wire. A faster capture makes short slots and the pull-up rise easier to resolve.",
    setup: "Capture the data line and include the reset and presence pulses so bytes can be aligned. Select DS18B20 to decode its scratchpad temperature.",
  },
  ws2812: {
    sampling: "At least 10 MSa/s to distinguish the short and long high pulses.",
    setup: "Use a full waveform capture and include at least 50 µs of idle low before the first pixel. Match the Color setting to the strip’s RGB or RGBW byte order.",
  },
  modbus: {
    sampling: "At least 4 samples per bit, or 76.8 kSa/s at 19,200 baud. Include the idle gaps between messages.",
    setup: "Match the serial framing and capture either receiver logic on one channel or an aligned RS-485 pair in a raw capture. Auto baud needs a complete frame with a valid CRC.",
  },
};

export function ProtocolSelector({ protocol, onChange }: {
  protocol: ProtocolKind;
  onChange: (protocol: ProtocolKind) => void;
}) {
  const [helpOpen, setHelpOpen] = useState(false);
  const helpId = useId();
  const titleId = useId();
  const help = CAPTURE_HELP[protocol];
  return (
    <>
      <span>Proto</span>
      <div className="math-inline" onKeyDown={(event) => {
        if (helpOpen && event.key === "Escape") {
          event.stopPropagation();
          setHelpOpen(false);
        }
      }}>
        <select
          aria-label="Protocol type"
          value={protocol}
          onChange={(event) => onChange(event.currentTarget.value as ProtocolKind)}
        >
          <option value="uart">UART (Serial)</option>
          <option value="i2c">I²C (SCL / SDA)</option>
          <option value="spi">SPI (CLK / DATA)</option>
          <option value="pwm">PWM (Duty / Freq)</option>
          <option value="onewire">{PROTOCOL_LABELS.onewire}</option>
          <option value="ws2812">{PROTOCOL_LABELS.ws2812}</option>
          <option value="modbus">{PROTOCOL_LABELS.modbus}</option>
        </select>
        <button
          type="button"
          className="protocol-help-button"
          aria-label={`Capture help for ${PROTOCOL_LABELS[protocol]}`}
          aria-controls={helpId}
          aria-expanded={helpOpen}
          title="Capture help"
          onClick={() => setHelpOpen((open) => !open)}
        >
          ?
        </button>
      </div>
      <div className="protocol-help" id={helpId} role="region" aria-labelledby={titleId} hidden={!helpOpen}>
        <strong id={titleId}>{PROTOCOL_LABELS[protocol]} capture</strong>
        <p><b>Sampling</b> {help.sampling}</p>
        <p><b>Setup</b> {help.setup}</p>
      </div>
    </>
  );
}
