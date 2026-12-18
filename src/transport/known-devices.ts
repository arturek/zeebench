import { Ch340WebUsbTransport, isWebUsbSupported } from "./ch340.ts";
import { serialDeviceFamily } from "./openosc.ts";
import type { DeviceFamily, TransportMode } from "./platform.ts";
import type { ScopeSession } from "./scope-session.ts";
import { WebSerialTransport, type NavigatorSerialLike, type SerialPortLike } from "./web-serial.ts";

export type ReconnectCandidateResult =
  | {
      kind: "serial";
      count: number;
      candidate: { port: SerialPortLike; detected: ScopeSession["identity"]["family"] } | null;
    }
  | {
      kind: "usb";
      count: number;
      candidate: USBDevice | null;
    };

export interface KnownDevicesDeps {
  getKnownPorts?: () => Promise<SerialPortLike[]>;
  getKnownDevices?: () => Promise<USBDevice[]>;
}

/** Finds a unique previously authorized device/port matching the mode and family. */
export async function findReconnectCandidate(
  mode: TransportMode,
  family: DeviceFamily,
  deps?: KnownDevicesDeps,
): Promise<ReconnectCandidateResult> {
  const effectiveMode = family === "openosc" ? "webserial" : mode;
  if (effectiveMode === "webserial") {
    const ports = await (deps?.getKnownPorts ?? WebSerialTransport.getKnownPorts)();
    const known = ports.flatMap((port) => {
      const detected = serialDeviceFamily(port.getInfo(), family);
      return detected ? [{ port, detected }] : [];
    });
    return {
      kind: "serial",
      count: known.length,
      candidate: known.length === 1 ? known[0]! : null,
    };
  }

  const devices = await (deps?.getKnownDevices ?? Ch340WebUsbTransport.getKnownDevices)();
  return {
    kind: "usb",
    count: devices.length,
    candidate: devices.length === 1 ? devices[0]! : null,
  };
}

/** Returns true when exactly one matching previously authorized device/port is available. */
export async function hasUniqueReconnectCandidate(
  mode: TransportMode,
  family: DeviceFamily,
  deps?: KnownDevicesDeps,
): Promise<boolean> {
  try {
    const result = await findReconnectCandidate(mode, family, deps);
    return result.candidate !== null;
  } catch {
    return false;
  }
}

/** Subscribes to browser connect/disconnect events for the active transport. */
export function subscribeKnownDeviceChanges(
  mode: TransportMode,
  onChange: () => void,
  nav?: {
    usb?: EventTarget;
    serial?: Pick<NavigatorSerialLike, "addEventListener" | "removeEventListener">;
  },
): () => void {
  if (mode === "webserial") {
    const serial = nav
      ? nav.serial
      : typeof navigator !== "undefined"
        ? (navigator as Navigator & { serial?: NavigatorSerialLike }).serial
        : undefined;
    if (serial?.addEventListener && serial.removeEventListener) {
      serial.addEventListener("connect", onChange);
      serial.addEventListener("disconnect", onChange);
      return () => {
        serial.removeEventListener?.("connect", onChange);
        serial.removeEventListener?.("disconnect", onChange);
      };
    }
    return () => {};
  }

  const usb = nav ? nav.usb : isWebUsbSupported() ? navigator.usb : undefined;
  if (usb) {
    usb.addEventListener("connect", onChange);
    usb.addEventListener("disconnect", onChange);
    return () => {
      usb.removeEventListener("connect", onChange);
      usb.removeEventListener("disconnect", onChange);
    };
  }
  return () => {};
}
