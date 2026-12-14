import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_INPUT_BYTES, type PatchBase } from "./catalog.ts";
import { downloadFirmwarePatch } from "./download.ts";
import { samples, syntheticRelease } from "./patch-fixtures.ts";
import { FirmwareWorkflow, type FirmwareConfirmation, type ReadyFirmware } from "./workflow.ts";

const file = (bytes = samples.base) => new File([new Uint8Array(bytes)], "private-file.fls");
const response = (bytes: Uint8Array) => new Response(new Uint8Array(bytes));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function ready(flow: FirmwareWorkflow): ReadyFirmware {
  if (flow.state.status !== "ready") throw new Error("Expected a ready selection");
  return flow.state;
}

function confirm(flow: FirmwareWorkflow): FirmwareConfirmation {
  return { selection: ready(flow), connection: 1, confirmedRisk: true, hardwareRevision: "Fixture A" };
}

afterEach(() => vi.unstubAllGlobals());

describe("bounded patch downloads", () => {
  it("requests only the public content address with no credentials, redirects or referrer", async () => {
    const { origin, release, patch } = await syntheticRelease();
    const base = release.bases[0]!;
    const fetch = vi.fn().mockResolvedValue(response(patch));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    await expect(downloadFirmwarePatch(origin, base, signal)).resolves.toEqual(patch);
    expect(fetch).toHaveBeenCalledWith(new URL(base.patchPath, origin), {
      mode: "cors", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", signal,
    });
    await expect(downloadFirmwarePatch(origin, { ...base, patchPath: "//elsewhere.test/patch" }, signal)).rejects.toThrow("origin");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["404", () => new Response("Not found", { status: 404 }), "HTTP 404"],
    ["HTML", () => new Response("HTML", { headers: { "Content-Type": "TEXT/HTML; charset=utf-8" } }), "HTML"],
    ["short stream", () => response(Uint8Array.of(0)), "incomplete"],
    ["large content length", () => new Response("oversized", { headers: { "Content-Length": String(MAX_INPUT_BYTES + 1) } }), "size limit"],
    ["oversized stream with no content length", () => response(new Uint8Array(MAX_INPUT_BYTES + 1)), "expected download size"],
  ] as const)("rejects %s", async (_, makeResponse, message) => {
    const { origin, release } = await syntheticRelease();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(makeResponse()));
    await expect(downloadFirmwarePatch(origin, release.bases[0]!, new AbortController().signal)).rejects.toThrow(message);
  });

  it("cancels the stream if the declared asset size is exceeded", async () => {
    const { origin, release } = await syntheticRelease();
    const base: PatchBase = release.bases[0]!;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(base.patchBytes + 1)); },
      cancel,
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream)));
    await expect(downloadFirmwarePatch(origin, base, new AbortController().signal)).rejects.toThrow("expected download size");
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("authoritative firmware selection", () => {
  it("detects unsupported and damaged files locally and rejects oversized files before reading", async () => {
    const { release, origin } = await syntheticRelease();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const flow = new FirmwareWorkflow(() => undefined);
    await flow.inspectBase(file(samples.target), release);
    expect(flow.state.status).toBe("unsupported");
    await flow.prepare(origin);
    await flow.inspectBase(file(Uint8Array.of(1)), release);
    expect(flow.state).toMatchObject({ status: "error" });
    const oversized = file(new Uint8Array(MAX_INPUT_BYTES + 1));
    const read = vi.spyOn(oversized, "arrayBuffer");
    await flow.inspectBase(oversized, release);
    expect(flow.state).toMatchObject({ status: "error", message: expect.stringContaining("1 MiB") });
    expect(read).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("discards stale local reads when a new file is dropped or the modal is closed", async () => {
    const { release } = await syntheticRelease();
    const flow = new FirmwareWorkflow(() => undefined);
    const slowFile = file();
    const result = deferred<ArrayBuffer>();
    vi.spyOn(slowFile, "arrayBuffer").mockReturnValue(result.promise);
    const first = flow.inspectBase(slowFile, release);
    await flow.inspectDirect(file(samples.target));
    const selected = ready(flow);
    result.resolve(new Uint8Array(samples.base).buffer);
    await first;
    expect(flow.state).toBe(selected);
    flow.clear();
    expect(flow.state.status).toBe("idle");
    const pending = deferred<ArrayBuffer>();
    vi.spyOn(slowFile, "arrayBuffer").mockReturnValue(pending.promise);
    const second = flow.inspectBase(slowFile, release);
    flow.clear();
    pending.resolve(new Uint8Array(samples.base).buffer);
    await second;
    expect(flow.state.status).toBe("idle");
  });

  it("aborts preparation and ignores late responses on cancel, replacement or close", async () => {
    const { origin, release, patch } = await syntheticRelease();
    for (const change of ["cancel", "drop", "close"]) {
      const request = deferred<Response>();
      const fetch = vi.fn((_url: URL, _options: RequestInit) => request.promise);
      vi.stubGlobal("fetch", fetch);
      const flow = new FirmwareWorkflow(() => undefined);
      await flow.inspectBase(file(), release);
      const prepare = flow.prepare(origin);
      if (change === "cancel") flow.cancelPreparation();
      else if (change === "drop") await flow.inspectDirect(file(samples.target));
      else flow.clear();
      const current = flow.state;
      expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
      request.resolve(response(patch));
      await prepare;
      expect(flow.state).toBe(current);
    }
  });

  it("clears readiness on a failed retry and gates the exclusive transfer before touching the transport", async () => {
    const { origin, release, patch } = await syntheticRelease();
    const fetch = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(response(patch)))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(() => Promise.resolve(response(patch)));
    vi.stubGlobal("fetch", fetch);
    const flow = new FirmwareWorkflow(() => undefined);
    await flow.inspectBase(file(), release);
    await flow.prepare(origin);
    const stale = confirm(flow);
    await flow.prepare(origin);
    expect(flow.state).toMatchObject({ status: "error", message: "Failed to fetch" });
    const sendToTransport = vi.fn();
    const start = (confirmation: FirmwareConfirmation, connection = 1, idle = true, model?: string) => {
      const selection = flow.beginFlash(confirmation, connection, idle, model);
      if (selection) sendToTransport(selection.report);
      return selection;
    };
    start(stale);
    await flow.prepare(origin);
    const current = confirm(flow);
    start(stale);
    start(current, 2);
    start(current, 1, false);
    start(current, 1, true, "DSO2512G");
    start({ ...current, confirmedRisk: false });
    start({ ...current, hardwareRevision: "Unsupported" });
    expect(sendToTransport).not.toHaveBeenCalled();
    const transfer = start(current);
    expect(transfer?.report.appRecord?.stream).toEqual(samples.target);
    start(current);
    flow.clear();
    await flow.inspectDirect(file());
    expect(flow.state.status).toBe("flashing");
    expect(sendToTransport).toHaveBeenCalledTimes(1);
    flow.finishFlash(transfer!, "Transfer failed");
    start(current);
    expect(flow.state).toMatchObject({ status: "error", message: "Transfer failed" });
    expect(sendToTransport).toHaveBeenCalledTimes(1);
  });

  it("auto-detects a matching release across the catalog while preferring the selected release", async () => {
    const { release: releaseB } = await syntheticRelease();
    const otherSha = "0".repeat(64);
    const releaseA = {
      ...releaseB,
      id: "dso3d12-other",
      label: "Other release",
      bases: [{ ...releaseB.bases[0]!, baseAppSha256: otherSha }],
    };
    const flow = new FirmwareWorkflow(() => undefined);

    await flow.inspectBase(file(samples.base), releaseA, [releaseA, releaseB]);
    expect(flow.state).toMatchObject({ status: "matched", match: { release: releaseB } });

    const sharedA = { ...releaseB, id: "shared-a" };
    const sharedB = { ...releaseB, id: "shared-b" };
    await flow.inspectBase(file(samples.base), sharedA, [sharedB, sharedA]);
    expect(flow.state).toMatchObject({ status: "matched", match: { release: sharedA } });

    await flow.inspectBase(file(samples.target), releaseA, [releaseA, releaseB]);
    expect(flow.state.status).toBe("unsupported");
  });
});
