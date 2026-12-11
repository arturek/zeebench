/**
 * Host OS detection and OS-aware default USB transport selection.
 *
 * - Android: Web Serial is unavailable in Chrome for Android; WebUSB works
 *   over USB-OTG with no drivers.
 * - Windows / macOS / Linux desktop: Web Serial works with the standard CH340
 *   VCP driver (keeping COM / tty ports usable by other tools; on Windows this
 *   requires "Disable ModemHandShake" in the CH340 driver). Falls back to
 *   WebUSB when Web Serial is unavailable.
 */

export type TransportMode = "webusb" | "webserial";
export type DeviceFamily = "auto" | "zeeweii" | "openosc";
export type HostPlatform = "windows" | "macos" | "linux" | "android" | "unknown";

export const DEVICE_FAMILY_LABELS: Record<DeviceFamily, string> = {
  auto: "Auto",
  zeeweii: "Zeeweii",
  openosc: "OpenOSC",
};

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
}

export function detectHostPlatform(
  userAgent?: string,
  platform?: string,
): HostPlatform {
  let ua = userAgent;
  let plat = platform;

  if (ua === undefined && typeof navigator !== "undefined") {
    ua = navigator.userAgent ?? "";
  }
  if (plat === undefined && typeof navigator !== "undefined") {
    const nav = navigator as NavigatorWithUAData;
    plat = nav.userAgentData?.platform ?? navigator.platform ?? "";
  }

  const uaStr = ua ?? "";
  const platStr = plat ?? "";

  // Check Android before Linux because Android userAgent includes "Linux; Android ..."
  if (/android/i.test(uaStr) || /android/i.test(platStr)) {
    return "android";
  }
  if (/win/i.test(platStr) || /windows/i.test(uaStr)) {
    return "windows";
  }
  if (/mac/i.test(platStr) || /macintosh|mac os/i.test(uaStr)) {
    return "macos";
  }
  if (/linux|x11|cros/i.test(platStr) || /linux|cros/i.test(uaStr)) {
    return "linux";
  }
  return "unknown";
}

export function getDefaultTransportMode(options: {
  platform: HostPlatform;
  webUsbAvailable: boolean;
  webSerialAvailable: boolean;
}): TransportMode {
  const { platform, webUsbAvailable, webSerialAvailable } = options;

  if (platform === "android") {
    if (webUsbAvailable) return "webusb";
    if (webSerialAvailable) return "webserial";
    return "webusb";
  }

  if (webSerialAvailable) {
    return "webserial";
  }
  if (webUsbAvailable) {
    return "webusb";
  }
  return "webserial";
}

export function normalizeTransportMode(value: unknown): TransportMode | null {
  if (value === "webusb" || value === "webserial") {
    return value;
  }
  return null;
}

export function normalizeDeviceFamily(value: unknown): DeviceFamily {
  if (value === "auto" || value === "zeeweii" || value === "openosc") {
    return value;
  }
  return "auto";
}

export function resolveEffectiveTransportMode(options: {
  family: DeviceFamily;
  preferredTransport: TransportMode | null;
  defaultTransport: TransportMode;
  webSerialAvailable: boolean;
  webUsbAvailable: boolean;
}): TransportMode {
  const {
    family,
    preferredTransport,
    defaultTransport,
    webSerialAvailable,
    webUsbAvailable,
  } = options;
  if (family === "openosc") {
    return "webserial";
  }
  if (preferredTransport === "webserial") {
    return webSerialAvailable || !webUsbAvailable ? "webserial" : "webusb";
  }
  if (preferredTransport === "webusb") {
    return webUsbAvailable || !webSerialAvailable ? "webusb" : "webserial";
  }
  return defaultTransport;
}
