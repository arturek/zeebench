import { useEffect, useLayoutEffect, useState } from "react";
import { checkWindows, otherPendingWindows, useWindowGuard } from "./update-guard.ts";

const PROMPT_DELAY_MS = 5000;
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
type UpdateStatus = "queued" | "ready" | "deferred" | "updating" | "failed";
type Update = { worker: ServiceWorker; status: UpdateStatus; offer: string };
const reloadChannel = "zeebench-reload";

export function createAppUpdate(publish: (update: Update | null) => void) {
  let current: Update | null = null;
  let activated: ServiceWorker | null = null;
  let blocked = false;
  let operationBlocked = false;
  let timer: number | undefined;
  let targets: string[] = [];
  let reloadRequested = false;

  function set(worker: ServiceWorker | null, status: UpdateStatus = blocked ? "queued" : "ready") {
    window.clearTimeout(timer);
    targets = [];
    reloadRequested = false;
    current = worker && { worker, status, offer: current?.worker === worker ? current.offer : crypto.randomUUID() };
    publish(current);
  }

  function discard(worker: ServiceWorker) {
    if (activated === worker) activated = null;
    if (current?.worker === worker) set(activated);
  }

  function reload() {
    window.clearTimeout(timer);
    if (targets.length) {
      const channel = new BroadcastChannel(reloadChannel);
      channel.postMessage(targets);
      channel.close();
    }
    window.location.reload();
  }

  function observe(workers: ServiceWorkerContainer) {
    const listeners = new AbortController();
    const { signal } = listeners;
    let controller = workers.controller;
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(reloadChannel) : null;
    if (channel) channel.onmessage = async ({ data }) => {
      const pending = current;
      if (!pending || !Array.isArray(data) || !data.includes(pending.offer)) return;
      if (await checkWindows() || signal.aborted || operationBlocked || current?.offer !== pending.offer) return;
      // A sibling can receive controllerchange first. Never reload onto the old shell.
      if (activated === pending.worker) reload();
      else reloadRequested = true;
    };
    workers.addEventListener("message", (event) => {
      if (event.data?.type === "UPDATE_BLOCKED" && current?.status === "updating" &&
          event.source === current.worker) {
        set(current.worker, "deferred");
      }
    }, { signal });
    workers.addEventListener("controllerchange", () => {
      const previous = controller;
      controller = workers.controller;
      // The first install claims the page too.
      if (!previous || !controller) return;
      activated = controller;
      if (current?.worker !== controller) {
        set(controller);
      } else if (reloadRequested || (current.status === "updating" && !blocked)) {
        reload();
      }
    }, { signal });

    workers.register("/sw.js").then((registration) => {
      if (signal.aborted) return;
      const watch = (worker: ServiceWorker | null) => {
        if (!worker) return;
        const sync = () => {
          if (worker.state === "redundant") discard(worker);
          if (worker.state === "installed" && workers.controller && current?.worker !== worker) {
            set(worker);
          }
        };
        worker.addEventListener("statechange", sync, { signal });
        sync();
      };
      registration.addEventListener("updatefound", () => watch(registration.installing), { signal });
      watch(registration.waiting);
      watch(registration.installing);
      const checkForUpdate = () => {
        if (!document.hidden && navigator.onLine && !registration.installing) {
          void registration.update().catch(() => { /* Retry on the next check. */ });
        }
      };
      document.addEventListener("visibilitychange", checkForUpdate, { signal });
      const interval = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
      signal.addEventListener("abort", () => window.clearInterval(interval), { once: true });
    }).catch((error) => console.warn("ZeeBench offline support is unavailable.", error));
    return () => {
      listeners.abort();
      channel?.close();
      window.clearTimeout(timer);
    };
  }

  function apply(expected = current, otherWindows: string[] = []) {
    if (blocked || !current || current !== expected || current.status === "updating") return;
    const { worker } = current;
    if (worker.state === "redundant") return discard(worker);
    set(worker, "updating");
    targets = otherWindows;
    if (worker === activated) return reload();
    timer = window.setTimeout(() => set(worker, "failed"), 10000);
    try {
      worker.postMessage({ type: "SKIP_WAITING" });
    } catch {
      set(worker, "failed");
    }
  }

  return {
    observe,
    apply,
    later() {
      if (current && current.status !== "updating") set(current.worker, "deferred");
    },
    setBlocked(value: boolean, critical = value) {
      operationBlocked = critical;
      if (critical) reloadRequested = false;
      if (value === blocked) return;
      blocked = value;
      if (!current) return;
      const { worker, status } = current;
      if (status === "queued") {
        // Require an uninterrupted idle interval. The menu is usable immediately.
        window.clearTimeout(timer);
        if (!blocked) timer = window.setTimeout(() => set(worker, "ready"), PROMPT_DELAY_MS);
      } else if (blocked && status !== "deferred") {
        // A prompt already shown for this build should not return after every disconnect.
        set(worker, "deferred");
      }
    },
  };
}

export function useAppUpdate(connected: boolean, busy: boolean, hidePrompt: boolean) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [app] = useState(() => createAppUpdate(setUpdate));
  const [choice, setChoice] = useState<{ offer: string; targets: string[] } | null>(null);
  const { reason: remoteReason, refreshWindows } = useWindowGuard(connected, busy, update?.offer);
  const blockedReason = connected ? "Disconnect the device to update."
    : busy ? "Wait for the current operation to finish." : remoteReason;
  const blocked = !!blockedReason || hidePrompt;
  useLayoutEffect(() => {
    app.setBlocked(blocked, !!blockedReason);
    if (blocked) setChoice(null);
  }, [app, blocked, blockedReason]);
  const choosing = !blocked && choice !== null && choice.offer === update?.offer;
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      return app.observe(navigator.serviceWorker);
    }
  }, [app]);

  return {
    blockedReason,
    available: !!update,
    showPrompt: !blocked && !choosing && (update?.status === "ready" || update?.status === "failed"),
    updating: update?.status === "updating",
    failed: update?.status === "failed",
    later: app.later,
    windowCount: choosing ? choice.targets.length + 1 : 0,
    cancel: () => setChoice(null),
    confirm: async (all: boolean) => {
      if (!choosing || !(await refreshWindows())) return;
      setChoice(null);
      app.apply(update, all ? choice.targets : []);
    },
    apply: async () => {
      if (!update || blocked || !(await refreshWindows())) return;
      const targets = await otherPendingWindows(update.offer).catch(() => []);
      if (targets.length) setChoice({ offer: update.offer, targets });
      else app.apply(update);
    },
  };
}
