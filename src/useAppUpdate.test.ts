import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppUpdate } from "./useAppUpdate.ts";

function worker(state: ServiceWorkerState) {
  const events = new EventTarget();
  return Object.assign(events, {
    state,
    postMessage: vi.fn(),
    transition(next: ServiceWorkerState) {
      this.state = next;
      events.dispatchEvent(new Event("statechange"));
    },
  });
}

async function setup(waiting: ReturnType<typeof worker> | null = null, firstInstall = false) {
  vi.useFakeTimers();
  const channel = { close: vi.fn(), postMessage: vi.fn(), onmessage: async (_event: { data: string[] }) => {} };
  vi.stubGlobal("BroadcastChannel", vi.fn(function () { return channel; }));
  const reload = vi.fn();
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { location: { reload }, setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal("navigator", { onLine: true, locks: { query: async () => ({ held: [] }) } });
  const registration = Object.assign(new EventTarget(), {
    waiting, installing: null as ReturnType<typeof worker> | null,
    update: vi.fn().mockResolvedValue(undefined),
  });
  const workers = Object.assign(new EventTarget(), {
    controller: firstInstall ? null : worker("activated"),
    register: async () => registration,
  });
  const publish = vi.fn<Parameters<typeof createAppUpdate>[0]>();
  const app = createAppUpdate(publish);
  const stop = app.observe(workers as unknown as ServiceWorkerContainer);
  await Promise.resolve();
  function install() {
    const next = worker("installing");
    registration.installing = next;
    registration.dispatchEvent(new Event("updatefound"));
    registration.installing = null;
    registration.waiting = next;
    next.transition("installed");
    return next;
  }
  function claim(next: ReturnType<typeof worker>) {
    workers.controller = next;
    registration.waiting = null;
    next.transition("activated");
    workers.dispatchEvent(new Event("controllerchange"));
  }
  const status = () => publish.mock.calls.at(-1)?.[0]?.status;
  const offer = () => publish.mock.calls.at(-1)?.[0]?.offer;
  return { app, page, registration, reload, install, claim, status, stop, workers, channel, offer };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useAppUpdate lifecycle", () => {
  it("sends the confirmed targets only once the new worker controls this tab", async () => {
    const { app, install, claim, channel, reload } = await setup();
    const next = install();
    app.apply(undefined, ["other"]);
    expect(channel.postMessage).not.toHaveBeenCalled();
    claim(next);
    expect(channel.postMessage).toHaveBeenCalledExactlyOnceWith(["other"]);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("ignores old or unrelated offers and waits for activation on a targeted window", async () => {
    const { install, claim, channel, reload, offer } = await setup();
    install();
    const old = offer()!;
    const next = install();
    await channel.onmessage({ data: [old] });
    claim(next);
    expect(reload).not.toHaveBeenCalled();
    await channel.onmessage({ data: [offer()!] });
    expect(reload).toHaveBeenCalledOnce();
  });

  it("cancels a remote reload when a critical operation starts before activation", async () => {
    const { app, install, claim, channel, reload, offer } = await setup();
    const next = install();
    await channel.onmessage({ data: [offer()!] });
    expect(reload).not.toHaveBeenCalled();
    app.setBlocked(true);
    claim(next);
    expect(reload).not.toHaveBeenCalled();
  });

  it("unlocks the UI immediately when the worker refuses activation", async () => {
    const { app, install, workers, status, reload } = await setup();
    const source = install();
    app.apply();
    workers.dispatchEvent(Object.assign(new Event("message"), { source, data: { type: "UPDATE_BLOCKED" } }));
    expect(status()).toBe("deferred");
    vi.advanceTimersByTime(10000);
    expect(status()).toBe("deferred");
    expect(reload).not.toHaveBeenCalled();
  });

  it("ignores the first claim and offers a replacement activated by another tab", async () => {
    const { app, install, claim, reload, status } = await setup(null, true);
    claim(install());
    expect(status()).toBeUndefined();
    claim(install());
    expect(status()).toBe("ready");
    expect(reload).not.toHaveBeenCalled();
    app.apply();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads only when the requested worker takes control", async () => {
    const { app, install, claim, reload, status } = await setup();
    const next = install();
    app.apply();
    app.apply();
    expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "SKIP_WAITING" });
    expect(status()).toBe("updating");
    expect(reload).not.toHaveBeenCalled();
    claim(next);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("cancels the reload if the workbench becomes busy during activation", async () => {
    const next = worker("installed");
    const { app, claim, reload, status } = await setup(next);
    app.apply();
    app.setBlocked(true);
    expect(status()).toBe("deferred");
    claim(next);
    app.apply();
    vi.advanceTimersByTime(10000);
    expect(reload).not.toHaveBeenCalled();
    expect(status()).toBe("deferred");
    app.setBlocked(false);
    app.apply();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("prompts once after five uninterrupted idle seconds for an update received while blocked", async () => {
    const { app, install, status } = await setup();
    app.setBlocked(true);
    install();
    vi.advanceTimersByTime(6000);
    expect(status()).toBe("queued");
    app.setBlocked(false);
    vi.advanceTimersByTime(3000);
    app.setBlocked(true);
    vi.advanceTimersByTime(6000);
    expect(status()).toBe("queued");
    app.setBlocked(false);
    vi.advanceTimersByTime(4999);
    expect(status()).toBe("queued");
    vi.advanceTimersByTime(1);
    expect(status()).toBe("ready");
    app.setBlocked(true);
    app.setBlocked(false);
    vi.advanceTimersByTime(6000);
    expect(status()).toBe("deferred");
  });

  it("allows updating from More during the delay without restoring the prompt", async () => {
    const { app, install, status } = await setup();
    app.setBlocked(true);
    const next = install();
    app.setBlocked(false);
    app.apply();
    vi.advanceTimersByTime(5000);
    expect(next.postMessage).toHaveBeenCalledOnce();
    expect(status()).toBe("updating");
  });

  it("cancels a queued prompt when its worker disappears and respects Later on the next build", async () => {
    const { app, install, status } = await setup();
    app.setBlocked(true);
    const next = install();
    app.setBlocked(false);
    next.transition("redundant");
    vi.advanceTimersByTime(5000);
    expect(status()).toBeUndefined();
    install();
    expect(status()).toBe("ready");
    app.later();
    app.setBlocked(true);
    app.setBlocked(false);
    vi.advanceTimersByTime(6000);
    expect(status()).toBe("deferred");
  });

  it("discards a waiting worker even before its redundant event arrives", async () => {
    const next = worker("installed");
    const { app, status } = await setup(next);
    expect(status()).toBe("ready");
    next.state = "redundant";
    app.apply();
    expect(next.postMessage).not.toHaveBeenCalled();
    expect(status()).toBeUndefined();
  });

  it("immediately unlocks when an initially waiting worker is superseded mid-request", async () => {
    const next = worker("installed");
    const { app, install, status } = await setup(next);
    app.apply();
    next.transition("redundant");
    expect(status()).toBeUndefined();
    install();
    vi.advanceTimersByTime(10000);
    expect(status()).toBe("ready");
  });

  it("keeps timeout failures and Later specific to the offered build", async () => {
    const { app, install, status } = await setup();
    const old = install();
    app.apply();
    vi.advanceTimersByTime(10000);
    expect(status()).toBe("failed");
    install();
    old.transition("redundant");
    expect(status()).toBe("ready");
    app.later();
    expect(status()).toBe("deferred");
    install();
    expect(status()).toBe("ready");
  });

  it("checks hourly while visible and online, skipping installs and stopping on cleanup", async () => {
    const { page, registration, stop } = await setup();
    const hour = 3_600_000;
    vi.advanceTimersByTime(hour - 1);
    expect(registration.update).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(registration.update).toHaveBeenCalledOnce();
    page.hidden = true;
    vi.advanceTimersByTime(hour);
    page.hidden = false;
    vi.stubGlobal("navigator", { onLine: false });
    vi.advanceTimersByTime(hour);
    vi.stubGlobal("navigator", { onLine: true });
    registration.installing = worker("installing");
    vi.advanceTimersByTime(hour);
    expect(registration.update).toHaveBeenCalledOnce();
    registration.installing = null;
    vi.advanceTimersByTime(hour);
    expect(registration.update).toHaveBeenCalledTimes(2);
    stop();
    vi.advanceTimersByTime(hour);
    expect(registration.update).toHaveBeenCalledTimes(2);
  });

  it("checks when visible and online, skipping installs and removing listeners on cleanup", async () => {
    const { page, registration, stop } = await setup();
    const change = () => page.dispatchEvent(new Event("visibilitychange"));
    page.hidden = true;
    change();
    page.hidden = false;
    vi.stubGlobal("navigator", { onLine: false });
    change();
    vi.stubGlobal("navigator", { onLine: true });
    registration.installing = worker("installing");
    change();
    expect(registration.update).not.toHaveBeenCalled();
    registration.installing = null;
    change();
    stop();
    change();
    expect(registration.update).toHaveBeenCalledOnce();
  });
});
