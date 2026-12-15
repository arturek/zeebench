import { inspectPatchApplication, matchPatchRelease, patchApplicationFromReport, type PatchApplication } from "./application.ts";
import { MAX_INPUT_BYTES, type PatchBase, type PatchCatalog, type PatchRelease } from "./catalog.ts";
import { downloadFirmwarePatch } from "./download.ts";
import { verifyPatchedApplication } from "./zwp1.ts";
import { validateFlsFirmware, type FlsValidationReport } from "../parsers/fls.ts";
import { openZipArchive } from "../parsers/zip.ts";

export function isFirmwareEntry(name: string) {
  return /\.fls$/i.test(name) && !/(^|[\/])(__MACOSX[\/]|\._)/i.test(name);
}

interface MatchedBase {
  release: PatchRelease;
  app: PatchApplication;
  base: PatchBase;
}

export interface ReadyFirmware {
  status: "ready";
  report: FlsValidationReport;
  // An offer leaves the original image selected for direct flashing.
  availablePatch?: MatchedBase;
  match?: MatchedBase;
}

export type FirmwareState =
  | { status: "idle" }
  | { status: "inspecting" | "choosing" }
  | { status: "unsupported" }
  | { status: "error"; message: string; match?: MatchedBase; report?: FlsValidationReport }
  | { status: "cancelled" | "preparing"; match: MatchedBase }
  | ReadyFirmware
  | { status: "flashing"; report: FlsValidationReport; match?: MatchedBase };

export interface FirmwareConfirmation {
  selection: ReadyFirmware;
  connection: number;
  confirmedRisk: boolean;
  hardwareRevision: string;
}

export class FirmwareWorkflow {
  private fileName?: string;
  private archive?: {
    entries: string[];
    selected: string;
    read: ReturnType<typeof openZipArchive>["read"];
    target?: PatchRelease;
  };

  get fileSelection() {
    if (!this.fileName) return;
    return { name: this.fileName, entries: this.archive?.entries ?? [], selected: this.archive?.selected ?? "" };
  }

  private operation: AbortController | null = null;
  private current: FirmwareState = { status: "idle" };

  constructor(
    private readonly onChange: (state: FirmwareState) => void,
    private readonly catalog: Pick<PatchCatalog, "releases" | "patchOrigin">,
  ) {}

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
    this.fileName = undefined;
    this.archive = undefined;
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

  inspectDirect(file: File, bytes?: Uint8Array) {
    return this.inspectFile(file, bytes);
  }

  inspectBase(file: File, release: PatchRelease) {
    return this.inspectFile(file, undefined, release);
  }

  private async inspectFile(file: File, bytes?: Uint8Array, target?: PatchRelease) {
    if (this.isFlashing) return;
    this.fileName = file.name;
    this.archive = undefined;
    const operation = this.start({ status: "inspecting" });
    try {
      const zipped = /\.zip$/i.test(file.name);
      if (zipped && file.size > 128 * 1024 * 1024) throw new Error("Select a ZIP of at most 128 MiB");
      if (!zipped && target && file.size > MAX_INPUT_BYTES) throw new Error("Select an FLS file of at most 1 MiB");
      const data = bytes ?? new Uint8Array(await file.arrayBuffer());
      operation.signal.throwIfAborted();
      if (!zipped) return await this.validate(operation, file.name, data, target);

      const { names, read } = openZipArchive(data);
      const entries = names.filter(isFirmwareEntry);
      if (!entries.length) throw new Error("No .fls firmware files found in this ZIP.");
      this.archive = { entries, read, selected: "", target };
      if (entries.length === 1) return this.selectEntry(entries[0]!);
      return this.finish(operation, { status: "choosing" });
    } catch (error) {
      return this.fail(operation, error);
    }
  }

  async selectEntry(name: string) {
    const archive = this.archive;
    if (this.isFlashing || !archive?.entries.includes(name)) return;
    this.archive = { ...archive, selected: name };
    const operation = this.start({ status: "inspecting" });
    try {
      const data = await archive.read(name, archive.target ? MAX_INPUT_BYTES : undefined);
      operation.signal.throwIfAborted();
      return await this.validate(operation, name, data, archive.target);
    } catch (error) {
      return this.fail(operation, error);
    }
  }

  private async validate(operation: AbortController, name: string, data: Uint8Array, target?: PatchRelease) {
    if (target) {
      const app = await inspectPatchApplication(data, name);
      operation.signal.throwIfAborted();
      const found = matchPatchRelease(this.catalog.releases, app, target);
      if (!found) return this.finish(operation, { status: "unsupported" });
      return this.prepare({ ...found, app });
    }
    const report = await validateFlsFirmware(data, name);
    if (!report.safeToFlash) {
      return this.finish(operation, { status: "error", message: "Invalid or unsafe firmware file", report });
    }
    if (this.catalog.releases.length && !operation.signal.aborted) {
      // Direct validation accepts more layouts than the patcher does.
      const app = await patchApplicationFromReport(report).catch(() => undefined);
      const found = app && matchPatchRelease(this.catalog.releases, app);
      if (app && found) {
        return this.finish(operation, { status: "ready", report, availablePatch: { ...found, app } });
      }
    }
    return this.finish(operation, { status: "ready", report });
  }

  useAvailablePatch() {
    if (this.current.status !== "ready" || !this.current.availablePatch) return false;
    const match = this.current.availablePatch;
    if (this.archive) this.archive.target = match.release;
    void this.prepare(match);
    return true;
  }

  retryPreparation() {
    if ((this.current.status === "cancelled" || this.current.status === "error") && this.current.match) {
      return this.prepare(this.current.match);
    }
  }

  private async prepare(match: MatchedBase) {
    const operation = this.start({ status: "preparing", match });
    try {
      if (!this.catalog.patchOrigin) throw new Error("Firmware patches are unavailable.");
      const patch = await downloadFirmwarePatch(this.catalog.patchOrigin, match.base, operation.signal);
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
    this.publish({ status: "cancelled", match });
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
