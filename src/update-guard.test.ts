import { afterEach, describe, expect, it, vi } from "vitest";
import { checkWindows, createWindowCheck, otherPendingWindows } from "./update-guard.ts";

afterEach(() => vi.unstubAllGlobals());

describe("cross-window update guard", () => {
  it("waits for both local lock releases before checking other windows", async () => {
    const query = vi.fn().mockResolvedValue({ held: [] });
    vi.stubGlobal("navigator", { locks: { query } });
    const publish = vi.fn();
    const check = createWindowCheck(publish);
    let disconnect!: () => void;
    let finish!: () => void;
    const initial = check.start([
      new Promise<void>((resolve) => { disconnect = resolve; }),
      new Promise<void>((resolve) => { finish = resolve; }),
    ]);
    disconnect();
    const click = check.refresh();
    await Promise.resolve();
    expect(query).not.toHaveBeenCalled();
    finish();
    expect(await click).toBe(true);
    expect(await initial).toBe(true);
    expect(publish).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("publishes a newly discovered reason on click and ignores stale background results", async () => {
    const query = vi.fn().mockResolvedValue({ held: [] });
    vi.stubGlobal("navigator", { locks: { query } });
    const publish = vi.fn();
    const check = createWindowCheck(publish);
    await check.start([]);
    let complete!: () => void;
    query.mockReturnValueOnce(new Promise((resolve) => { complete = () => resolve({ held: [] }); }));
    const background = check.refresh();
    await Promise.resolve();
    query.mockResolvedValueOnce({ held: [{ name: "zeebench-connected", mode: "shared" }] });
    expect(await check.refresh()).toBe(false);
    expect(publish).toHaveBeenLastCalledWith(expect.stringContaining("Disconnect the device"));
    complete();
    expect(await background).toBe(false);
    expect(publish).toHaveBeenCalledTimes(2);
    check.stop();
    expect(publish).toHaveBeenLastCalledWith(null);
    expect(await check.refresh()).toBe(false);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("counts only other documents advertising an outstanding update", async () => {
    const held = ["zeebench-pending-update:here", "zeebench-pending-update:other", "unrelated"]
      .map((name) => ({ name }));
    vi.stubGlobal("navigator", { locks: { query: async () => ({ held }) } });
    expect(await otherPendingWindows("here")).toEqual(["other"]);
    held.splice(1, 1);
    expect(await otherPendingWindows("here")).toEqual([]);
  });
  it("reports a device first and remains blocked until the last operation ends", async () => {
    const held = ["zeebench-operation", "zeebench-operation", "zeebench-connected"]
      .map((name) => ({ name, mode: "shared" }));
    vi.stubGlobal("navigator", { locks: { query: async () => ({ held }) } });
    expect(await checkWindows()).toContain("Disconnect the device");
    held.splice(1);
    expect(await checkWindows()).toContain("operation in the other");
    held.pop();
    expect(await checkWindows()).toBeNull();
  });

  it("includes pending activity but ignores unrelated locks and the activation lock", async () => {
    const pending = [{ name: "zeebench-operation", mode: "shared" }];
    const held = [{ name: "unrelated", mode: "shared" }, { name: "zeebench-operation", mode: "exclusive" }];
    vi.stubGlobal("navigator", { locks: { query: async () => ({ held, pending }) } });
    expect(await checkWindows()).toContain("operation in the other");
    pending.pop();
    expect(await checkWindows()).toBeNull();
  });

  it("offers the close-all fallback if the browser cannot verify other windows", async () => {
    vi.stubGlobal("navigator", {});
    expect(await checkWindows()).toContain("Close all");
  });
});
