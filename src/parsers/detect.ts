/**
 * Unified auto-detector for offline files and passive push serial buffers.
 */

import { isAsciiDump, parseAsciiCaptures, type AsciiCapture } from "./ascii-dump.ts";
import {
  isScreenshotPacket,
  parseScreenshot,
  type DeviceVariant,
  type ScreenshotPacket,
} from "./screenshot.ts";
import { deserializeZwCap, isZwCap, type ZwCapRecord } from "./zwcap.ts";
import { isZwDump, parseZwDump, type ZwDumpCapture } from "./zwdump.ts";
import { isZwEnv, parseZwEnv, type ZwEnvCapture } from "./zwenv.ts";
import { isZwFlash, parseZwFlash, type ZwFlashDump } from "./zwflsh.ts";
import { isZwShot, parseZwShot, type ZwShotImage } from "./zwshot.ts";

export const CAPTURE_FILE_ACCEPT = ".zbs,.sr,.zwcap,.bin,.txt,.zwshot,.zwdump,.zwenv,.zwflsh,.zflsh,.fls,.dat,.zwhist,.zip";

export type DetectedPayload =
  | { kind: "zwcap"; records: ZwCapRecord[] }
  | { kind: "zwshot"; image: ZwShotImage }
  | { kind: "zwdump"; dump: ZwDumpCapture }
  | { kind: "zwenv"; env: ZwEnvCapture }
  | { kind: "zwflsh"; flash: ZwFlashDump }
  | { kind: "screenshot"; packet: ScreenshotPacket }
  | { kind: "ascii"; captures: AsciiCapture[] };

export function detectAndParse(
  data: Uint8Array,
  variant: DeviceVariant = "dso3d12",
): DetectedPayload | null {
  if (isZwCap(data)) {
    return { kind: "zwcap", records: deserializeZwCap(data) };
  }
  if (isZwShot(data)) {
    return { kind: "zwshot", image: parseZwShot(data) };
  }
  if (isZwDump(data)) {
    return { kind: "zwdump", dump: parseZwDump(data) };
  }
  if (isZwEnv(data)) {
    return { kind: "zwenv", env: parseZwEnv(data) };
  }
  if (isZwFlash(data)) {
    return { kind: "zwflsh", flash: parseZwFlash(data) };
  }
  if (isScreenshotPacket(data)) {
    return { kind: "screenshot", packet: parseScreenshot(data, variant) };
  }
  if (isAsciiDump(data)) {
    return { kind: "ascii", captures: parseAsciiCaptures(data) };
  }
  return null;
}
