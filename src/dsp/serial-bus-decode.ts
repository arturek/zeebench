import type { DecodedItem, DecodedItemKind, LedColorOrder } from "./protocol-decode.ts";

type BusDecode = { items: DecodedItem[]; summary: string; warning?: string };

function hex(value: number, digits = 2): string {
  return value.toString(16).toUpperCase().padStart(digits, "0");
}

function crcLsb(bytes: readonly number[], initial: number, polynomial: number): number {
  let crc = initial;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? polynomial : 0);
    }
  }
  return crc;
}

function eventWriter(length: number, dtS: number, items: DecodedItem[]) {
  const duration = Math.max(1, length - 1);
  return (
    start: number, end: number, kind: DecodedItemKind, label: string,
    detail = label, bytes?: number[], swatch?: string, shortLabel = label,
  ) => {
    start = Math.max(0, start);
    end = Math.min(end, duration);
    const item: DecodedItem = {
      index: items.length, kind, label, shortLabel, detail, bytes, swatch,
      startUnitX: start / duration, endUnitX: end / duration,
      startTimeS: start * dtS, endTimeS: end * dtS,
    };
    items.push(item);
    return item;
  };
}

function* pulses(bits: Uint8Array, level: 0 | 1) {
  let start = -1;
  for (let i = 1; i < bits.length; i++) {
    if (bits[i] === bits[i - 1]) continue;
    if (bits[i] === level) start = i;
    else if (start >= 0) yield { start, end: i };
  }
}

const ROM_COMMANDS: Readonly<Record<number, string>> = {
  0x33: "Read ROM", 0x55: "Match ROM", 0xCC: "Skip ROM", 0xF0: "Search ROM",
  0xEC: "Alarm Search", 0xA5: "Resume",
};

const DS18B20_COMMANDS: Readonly<Record<number, string>> = {
  0x44: "Convert T", 0xBE: "Read Scratchpad", 0x4E: "Write Scratchpad",
  0x48: "Copy Scratchpad", 0xB8: "Recall E²", 0xB4: "Read Power Supply",
};

export function decodeOneWire(bits: Uint8Array, dtS: number, ds18b20: boolean): BusDecode {
  if (!(dtS > 0) || dtS > 2e-6) {
    return { items: [], summary: "Insufficient 1-Wire samples", warning: "Use a shorter timebase for standard-speed 1-Wire." };
  }
  const items: DecodedItem[] = [];
  const emit = eventWriter(bits.length, dtS, items);
  const us = dtS * 1e6;
  let state: "wait" | "presence" | "rom-command" | "rom" | "search" | "function" | "scratchpad" | "data" = "wait";
  let resetEnd = 0;
  let resets = 0;
  let presences = 0;
  let wordStart = 0;
  let groupStart = 0;
  let bitIndex = 0;
  let searchSlot = 0;
  let readingRom = false;
  let previousSlot = -Infinity;
  let value = 0;
  let bytes: number[] = [];

  for (const { start, end } of pulses(bits, 0)) {
    const lowUs = (end - start) * us;
    if (lowUs >= 480 - us) {
      emit(start, end, "start", "Reset");
      resets++;
      resetEnd = end;
      state = "presence";
      bitIndex = 0;
      searchSlot = 0;
      previousSlot = -Infinity;
      bytes = [];
      value = 0;
      continue;
    }

    if (state === "presence") {
      const delay = (start - resetEnd) * us;
      const present = delay >= 15 - us && delay <= 60 + us && lowUs >= 60 - us && lowUs <= 240 + us;
      emit(start, end, present ? "ack" : "error", present ? "Presence" : "Invalid presence pulse");
      if (present) presences++;
      state = present ? "rom-command" : "wait";
      continue;
    }
    if (state === "wait") continue;
    if (lowUs > 120 + us || (start - previousSlot) * us < 60 - us) {
      emit(start, end, "error", "Invalid 1-Wire slot");
      state = "wait";
      continue;
    }
    previousSlot = start;

    // Slave reads must be sampled within 15 µs. Master writes can use the slot length.
    const reading = state === "scratchpad" || (state === "rom" && readingRom) ||
      (state === "search" && searchSlot < 2);
    const bit = Number(reading ? lowUs <= Math.floor(14 / us) * us : lowUs <= 15 + us);
    if (bitIndex === 0 && searchSlot === 0) wordStart = start;
    if (state === "search") {
      // Each search triplet carries the ID bit, its complement, then the selected branch.
      searchSlot = (searchSlot + 1) % 3;
      if (searchSlot !== 0) continue;
    }
    value |= bit << bitIndex++;
    if (bitIndex < 8) continue;
    bitIndex = 0;
    const byte = value;
    value = 0;
    const slotEnd = Math.max(end, start + 60 / us);

    if (state === "rom-command") {
      const label = ROM_COMMANDS[byte] ?? `ROM command 0x${hex(byte)}`;
      emit(wordStart, slotEnd, "data", label, `${label} · 0x${hex(byte)}`, [byte], undefined, hex(byte));
      readingRom = byte === 0x33;
      if (byte === 0xF0 || byte === 0xEC) state = "search";
      else if (byte === 0x33 || byte === 0x55) state = "rom";
      else state = (byte === 0xCC || byte === 0xA5) && ds18b20 ? "function" : "data";
      continue;
    }

    if (state === "rom" || state === "search" || state === "scratchpad") {
      if (bytes.length === 0) groupStart = wordStart;
      bytes.push(byte);
      const scratchpad = state === "scratchpad";
      if (bytes.length !== (scratchpad ? 9 : 8)) continue;
      const ok = crcLsb(bytes, 0, 0x8c) === 0;
      const byteHex = bytes.map((b) => hex(b)).join(" ");
      const resolution = (bytes[4]! >> 5) & 3;
      const rawTemperature = ((bytes[1]! << 8) | bytes[0]!) & (0xffff << (3 - resolution));
      const temperature = ((rawTemperature << 16) >> 16) / 16;
      const label = scratchpad ? (ok ? `${temperature} °C` : "Scratchpad") : `ROM ${byteHex}`;
      const detail = `${label} · ${ok ? "CRC OK" : "CRC error"}${scratchpad ? ` · ${byteHex}` : ""}`;
      emit(groupStart, slotEnd, ok ? "data" : "error", label, detail, bytes, undefined, scratchpad ? label : "ROM");
      state = state === "rom" && !readingRom && ds18b20 && ok && bytes[0] === 0x28 ? "function" : "data";
      bytes = [];
      continue;
    }

    const label = state === "function" ? DS18B20_COMMANDS[byte] ?? `Function 0x${hex(byte)}` : `0x${hex(byte)}`;
    emit(wordStart, slotEnd, "data", label, `${label} · 0x${hex(byte)}`, [byte], undefined, hex(byte));
    if (state === "function") state = byte === 0xBE ? "scratchpad" : "data";
  }

  const warning = resets === 0 ? "Include a reset pulse to align the 1-Wire bytes." :
    presences === 0 ? "No valid presence pulse detected after reset." : undefined;
  return { items, summary: resets ? `${resets} reset(s) · ${items.length} events` : "No 1-Wire reset detected", warning };
}

export function decodeAddressableLeds(bits: Uint8Array, dtS: number, order: LedColorOrder): BusDecode {
  if (!(dtS > 0) || dtS > 0.1e-6) {
    return { items: [], summary: "Insufficient LED samples", warning: "Use a shorter timebase for at least 10 MS/s." };
  }
  const items: DecodedItem[] = [];
  const emit = eventWriter(bits.length, dtS, items);
  const us = dtS * 1e6;
  let previousStart = 0;
  let previousEnd = bits[0] === 1 ? bits.indexOf(0) : 0;
  let aligned = false;
  let frames = 0;
  let pixel = 0;
  let pixelStart = 0;
  let bitCount = 0;
  let byte = 0;
  let bytes: number[] = [];
  let pixels = 0;

  for (const { start, end } of pulses(bits, 1)) {
    const lowUs = (start - previousEnd) * us;
    const gapObserved = previousEnd > 0 || bits[0] === 0;
    const periodUs = (start - previousStart) * us;
    previousStart = start;
    previousEnd = end;
    if (gapObserved && lowUs >= 50 - us) {
      // A low gap aligns the pixel stream across common WS2812/SK6812 variants.
      aligned = true;
      bitCount = 0;
      byte = 0;
      bytes = [];
      pixel = 0;
      frames++;
    } else if (periodUs < 0.75 - us || periodUs > 1.8 + us) {
      if (aligned) emit(start, end, "error", "Invalid LED bit period");
      aligned = false;
    }
    if (!aligned) continue;

    const highUs = (end - start) * us;
    if (highUs < 0.15 - us || highUs > 1 + us) {
      emit(start, end, "error", "Invalid LED pulse width");
      aligned = false;
      continue;
    }
    if (bitCount === 0) pixelStart = start;
    byte = (byte << 1) | Number(highUs >= 0.49);
    bitCount++;
    if (bitCount % 8 !== 0) continue;
    bytes.push(byte);
    byte = 0;
    if (bytes.length !== order.length) continue;
    const r = bytes[order.indexOf("R")]!;
    const g = bytes[order.indexOf("G")]!;
    const b = bytes[order.indexOf("B")]!;
    const w = bytes[order.indexOf("W")] ?? 0;
    const color = `#${hex(r)}${hex(g)}${hex(b)}`;
    const swatch = `#${[r, g, b].map((component) => hex(Math.min(255, component + w))).join("")}`;
    const label = `Pixel ${++pixel} ${color}${order.length === 4 ? ` W=${w}` : ""}`;
    emit(pixelStart, end, "data", label, label, bytes, swatch, color);
    pixels++;
    bitCount = 0;
    bytes = [];
  }

  return {
    items,
    summary: pixels ? `${pixels} pixels · ${frames} burst(s)` : "No complete LED pixels",
    warning: frames === 0 ? "Include at least 50 µs of idle low before the first pixel." : undefined,
  };
}

const MODBUS_FUNCTIONS: Readonly<Record<number, string>> = {
  1: "Read Coils", 2: "Read Discrete Inputs", 3: "Read Holding Registers", 4: "Read Input Registers",
  5: "Write Single Coil", 6: "Write Single Register", 15: "Write Multiple Coils", 16: "Write Multiple Registers",
};

function modbusDirection(bytes: number[]): DecodedItem["direction"] {
  const [unit, fn = 0, byteCount] = bytes;
  if ((fn & 0x80) !== 0) return bytes.length === 5 && unit !== 0 ? "response" : undefined;
  if (fn >= 1 && fn <= 4) {
    const request = bytes.length === 8 && unit !== 0;
    const response = unit !== 0 && byteCount !== undefined && byteCount > 0 &&
      bytes.length === byteCount + 5 && (fn <= 2 || byteCount % 2 === 0);
    if (request !== response) return request ? "request" : "response";
  }
  if (fn === 15 || fn === 16) {
    if (bytes.length >= 10 && bytes.length === bytes[6]! + 9) return "request";
    if (bytes.length === 8 && unit !== 0) return "response";
  }
  if ((fn === 5 || fn === 6) && unit === 0 && bytes.length === 8) return "request";
  // Single-write responses are byte-for-byte echoes of their requests.
  return undefined;
}

function modbusDetails(bytes: number[], direction: DecodedItem["direction"]): string {
  const fn = bytes[1]! & 0x7f;
  if (bytes[1]! & 0x80) return bytes.length === 5 ? `Exception 0x${hex(bytes[2]!)}` : "";
  const address = (bytes[2]! << 8) | bytes[3]!;
  const value = (bytes[4]! << 8) | bytes[5]!;
  if ((fn === 5 || fn === 6) && bytes.length === 8) return `Address ${address}, value 0x${hex(value, 4)}`;
  if ((fn >= 1 && fn <= 4 && direction === "request") ||
      ((fn === 15 || fn === 16) && (bytes.length === 8 || bytes.length >= 10))) {
    return `${value > 1 ? `Addresses ${address}–${address + value - 1}` : `Start ${address}`}, count ${value}`;
  }
  if (fn >= 1 && fn <= 4 && direction === "response") {
    const data = bytes.slice(3, -2);
    if (fn >= 3 && data.length % 2 === 0) {
      const registers = [];
      for (let i = 0; i < data.length; i += 2) registers.push(`0x${hex((data[i]! << 8) | data[i + 1]!, 4)}`);
      return `Registers ${registers.join(", ")}`;
    }
    return `${data.length} data byte(s)`;
  }
  return "";
}

export function decodeModbusRtu(
  uart: DecodedItem[], length: number, dtS: number, baud: number, characterBits: number,
): BusDecode {
  if (!(dtS > 0) || 1 / (dtS * baud) < 4) {
    return { items: [], summary: "Insufficient Modbus samples", warning: "Use a shorter timebase for at least 4 samples per bit." };
  }
  const frameGap = baud > 19200 ? 0.00175 : 3.5 * characterBits / baud;
  const charGap = baud > 19200 ? 0.00075 : 1.5 * characterBits / baud;
  const items: DecodedItem[] = [];
  const emit = eventWriter(length, dtS, items);
  let first = 0;
  let badGap = false;
  for (let i = 1; i <= uart.length; i++) {
    const last = uart[i - 1]!;
    const next = uart[i];
    const gap = next ? next.startTimeS - last.endTimeS : (length - 1) * dtS - last.endTimeS;
    if (next && gap < frameGap - dtS) {
      if (gap > charGap + dtS) badGap = true;
      continue;
    }

    const start = uart[first]!;
    const frame = uart.slice(first, i);
    const bytes = frame.map((item) => item.value!);
    const [unit, fn] = bytes;
    const direction = modbusDirection(bytes);
    const name = MODBUS_FUNCTIONS[(fn ?? 0) & 0x7f] ?? (fn === undefined ? "Modbus RTU" : `Function 0x${hex(fn)}`);
    const crcOk = bytes.length >= 4 && crcLsb(bytes, 0xffff, 0xa001) === 0;
    const clipped = (first === 0 && start.startTimeS < frameGap - dtS) ||
      (!next && gap < frameGap - dtS);
    const status = frame.some((item) => item.kind === "error") ? "UART error" :
      badGap ? "Inter-character gap" :
      bytes.length > 256 ? "Frame too long" :
      crcOk ? "CRC OK" : clipped ? "Partial frame / CRC error" : bytes.length < 4 ? "Incomplete frame" : "CRC error";
    const valid = status === "CRC OK";
    const exception = direction === "response" && ((fn ?? 0) & 0x80) !== 0;
    const broadcast = direction === "request" && unit === 0;
    const role = broadcast ? "Broadcast" : direction === "request" ? "Request" : exception ? "Exception response" :
      direction === "response" ? "Response" : null;
    const description = unit === undefined ? name : `Unit ${unit} · ${name}`;
    const label = [valid ? null : status, role, description].filter(Boolean).join(" · ");
    const operation = modbusDetails(bytes, direction);
    const detail = [label, operation, valid ? status : "", bytes.map((b) => hex(b)).join(" ")].filter(Boolean).join(" · ");
    const code = fn === undefined ? "RTU" : hex(fn);
    const shortLabel = !valid ? (status.endsWith("CRC error") ? "CRC!" : "Error") :
      broadcast ? `Bcast ${code}` : direction === "request" ? `Req ${code}` : exception ? `Exc ${code}` :
      direction === "response" ? `Resp ${code}` : code;
    const item = emit(
      start.startTimeS / dtS, last.endTimeS / dtS, valid ? "data" : "error", label, detail, bytes, undefined, shortLabel,
    );
    item.direction = direction;
    item.modbus = {
      unit,
      role: role ?? undefined,
      functionCode: fn === undefined ? undefined : `0x${code}`,
      functionName: name,
      summary: operation || name,
      warning: valid ? (exception ? operation || "Exception response" : undefined) : status,
    };
    if (valid && role) {
      item.intermediateLabels = [`${role} · Unit ${unit} · ${code}`, `${role} ${code}`];
    } else if (!valid) {
      item.intermediateLabels = role ? [`${status} · ${role}`, status] : [status];
    }
    first = i;
    badGap = false;
  }
  const errors = items.filter((item) => item.kind === "error").length;
  return { items, summary: `${items.length} frame(s) @ ${baud.toLocaleString()} baud${errors ? ` · ${errors} errors` : ""}` };
}
