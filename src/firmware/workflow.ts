import { inspectPatchApplication, matchPatchRelease, type PatchApplication } from "./application.ts";
import { MAX_INPUT_BYTES, type PatchBase, type PatchRelease } from "./catalog.ts";
import { downloadFirmwarePatch } from "./download.ts";
import { verifyPatchedApplication } from "./zwp1.ts";
import { validateFlsFirmware, type FlsValidationReport } from "../parsers/fls.ts";

interface MatchedBase {
  release: PatchRelease;
  app: PatchApplication;
  base: PatchBase;
}

export interface ReadyFirmware {
  status: "ready";
  report: FlsValidationReport;
  match?: MatchedBase;
}

export type FirmwareState =
  | { status: "idle" }
  | { status: "inspecting" }
  | { status: "unsupported" }
  | { status: "error"; message: string; match?: MatchedBase; report?: FlsValidationReport }
  | { status: "matched" | "preparing"; match: MatchedBase }
  | ReadyFirmware
  | { status: "flashing"; report: FlsValidationReport; match?: MatchedBase };

export interface FirmwareConfirmation {
  selection: ReadyFirmware;
  connection: number;
  confirmedRisk: boolean;
  hardwareRevision: string;
}

export class FirmwareWorkflow {
  private operation: AbortController | null = null;
  private current: FirmwareState = { status: "idle" };

  constructor(private readonly onChange: (state: FirmwareState) => void) {}

  get state() {
    return this.current;
  }

  get isFlashing() {
    return this.current.status === "flashing";
  }

  private publish(state: FirmwareState) {
    this.current = state;
    this.onChange(state);
  }

  clear() {
    if (this.isFlashing) return;
    this.operation?.abort();
    this.operation = null;
    this.publish({ status: "idle" });
  }

  private start(state: FirmwareState) {
    this.operation?.abort();
    const operation = new AbortController();
    this.operation = operation;
    this.publish(state);
    return operation;
  }

  private finish<T extends FirmwareState>(operation: AbortController, state: T): T | undefined {
    if (this.operation !== operation) return;
    this.operation = null;
    this.publish(state);
    return state;
  }

  private fail(operation: AbortController, error: unknown, match?: MatchedBase) {
    const message = error instanceof Error ? error.message : String(error);
    return this.finish(operation, { status: "error" as const, message, match });
  }

  async inspectDirect(file: File, bytes?: Uint8Array) {
    if (this.isFlashing) return;
    const operation = this.start({ status: "inspecting" });
    try {
      const report = await validateFlsFirmware(bytes ?? new Uint8Array(await file.arrayBuffer()), file.name);
      return this.finish(operation, report.safeToFlash
        ? { status: "ready", report }
        : { status: "error", message: "Invalid or unsafe firmware file", report });
    } catch (error) {
      return this.fail(operation, error);
    }
  }

  async inspectBase(file: File, release: PatchRelease, allReleases?: readonly PatchRelease[]) {
    if (this.isFlashing) return;
    const operation = this.start({ status: "inspecting" });
    try {
      if (file.size > MAX_INPUT_BYTES) throw new Error("Select an FLS file of at most 1 MiB");
      const app = await inspectPatchApplication(new Uint8Array(await file.arrayBuffer()), file.name);
      const found = matchPatchRelease(allReleases ?? [release], app, release);
      this.finish(operation, found
        ? { status: "matched", match: { release: found.release, app, base: found.base } }
        : { status: "unsupported" });
    } catch (error) {
      this.fail(operation, error);
    }
  }

  async prepare(origin: string) {
    if (this.current.status !== "matched" && this.current.status !== "error" && this.current.status !== "ready") return;
    const match = this.current.match;
    if (!match) return;
    const operation = this.start({ status: "preparing", match });
    try {
      const patch = await downloadFirmwarePatch(origin, match.base, operation.signal);
      operation.signal.throwIfAborted();
      const { report } = await verifyPatchedApplication(match.app, patch, match.release, match.base);
      this.finish(operation, { status: "ready", report, match });
    } catch (error) {
      this.fail(operation, error, match);
    }
  }

  cancelPreparation() {
    if (this.current.status !== "preparing") return;
    const { match } = this.current;
    this.operation?.abort();
    this.operation = null;
    this.publish({ status: "matched", match });
  }

  beginFlash(confirmation: FirmwareConfirmation, connection: number, transportIdle: boolean, knownModel?: string) {
    const selection = this.current;
    if (selection.status !== "ready" || selection !== confirmation.selection || !selection.report.safeToFlash ||
        !transportIdle || confirmation.connection !== connection || !confirmation.confirmedRisk) return;
    const release = selection.match?.release;
    if (release && ((knownModel && knownModel !== release.model) ||
        !release.hardwareRevisions.includes(confirmation.hardwareRevision))) return;
    this.publish({ ...selection, status: "flashing" });
    return selection;
  }

  finishFlash(selection: ReadyFirmware, error?: string) {
    if (!this.isFlashing) return;
    this.publish(error === undefined
      ? { ...selection }
      : { status: "error", message: error, match: selection.match });
  }
}
