import { useLayoutEffect, useRef, useState } from "react";

// The waiting service worker needs exclusive access to this same lock.
const operationLock = "zeebench-operation";
const connectedLock = "zeebench-connected";
const pendingPrefix = "zeebench-pending-update:";
const unavailable = "Cannot check other windows. Close all ZeeBench windows to update.";

export async function checkWindows(): Promise<string | null> {
  try {
    const { held = [], pending = [] } = await navigator.locks.query();
    const locks = [...held, ...pending].filter((lock) => lock.mode === "shared");
    if (locks.some((lock) => lock.name === connectedLock)) {
      return "Disconnect the device in the other ZeeBench tab or app window.";
    }
    if (locks.some((lock) => lock.name === operationLock)) {
      return "Wait for the operation in the other ZeeBench tab or app window to finish.";
    }
    return null;
  } catch {
    return unavailable;
  }
}

// A notification only prompts a fresh query. The browser owns the actual state,
// including cleanup when a window crashes or closes without sending a message.
function useActivityLock(name: string, active: boolean, notify = true) {
  const released = useRef<Promise<unknown> | undefined>(undefined);
  useLayoutEffect(() => {
    if (!import.meta.env.PROD || !active || !navigator.locks) return;
    let release!: () => void;
    const lifetime = new Promise<void>((resolve) => { release = resolve; });
    const channel = notify && typeof BroadcastChannel === "function" ? new BroadcastChannel(operationLock) : null;
    const request = navigator.locks.request(name, { mode: "shared" }, async () => {
      channel?.postMessage(null);
      await lifetime;
    }).catch((error) => {
      console.warn("ZeeBench could not acquire the update guard.", error);
    }).finally(() => {
      channel?.postMessage(null);
      channel?.close();
    });
    return () => {
      // Resolving lifetime starts the release. The lock can still appear in
      // query() until the browser has settled the request itself.
      released.current = request;
      release();
    };
  }, [name, active, notify]);
  return released;
}

export async function otherPendingWindows(own: string): Promise<string[]> {
  if (typeof BroadcastChannel !== "function") return [];
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].flatMap(({ name }) => {
    if (!name?.startsWith(pendingPrefix)) return [];
    const id = name.slice(pendingPrefix.length);
    return id && id !== own ? [id] : [];
  });
}

export function createWindowCheck(publish: (reason: string | null) => void) {
  let latest: Promise<boolean> | undefined;
  let releases: Promise<unknown> | undefined;

  function refresh(): Promise<boolean> {
    if (!releases) return Promise.resolve(false);
    // If a notification supersedes a click's check, let the click use the newer
    // answer. A stale query must never clear a more recent block.
    const session = releases;
    const request: Promise<boolean> = session.then(async () => {
      if (session !== releases) return false;
      if (latest !== request) return latest ?? false;
      const reason = await checkWindows();
      if (session !== releases) return false;
      if (latest !== request) return latest ?? false;
      publish(reason);
      return reason === null;
    });
    latest = request;
    return request;
  }

  return {
    refresh,
    start(localReleases: (Promise<unknown> | undefined)[]) {
      releases = Promise.all(localReleases);
      return refresh();
    },
    stop() {
      latest = undefined;
      releases = undefined;
      publish(null);
    },
  };
}

export function useWindowGuard(connected: boolean, busy: boolean, offer?: string) {
  const updateAvailable = !!offer;
  // Each document advertises only its current pending build. Reloading, closing
  // or replacing that build retires the token captured by an open confirmation.
  useActivityLock(pendingPrefix + offer, updateAvailable, false);
  const localActivity = connected || busy;
  const operationReleased = useActivityLock(operationLock, localActivity);
  const connectionReleased = useActivityLock(connectedLock, connected);
  const [reason, setReason] = useState<string | null>(null);
  const [check] = useState(() => createWindowCheck(setReason));

  useLayoutEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    if (localActivity) return;
    const refresh = () => { void check.refresh(); };
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "UPDATE_BLOCKED") refresh();
    };
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(operationLock) : null;
    if (channel) channel.onmessage = refresh;
    document.addEventListener("visibilitychange", refresh);
    navigator.serviceWorker.addEventListener("message", onMessage);
    void check.start([operationReleased.current, connectionReleased.current]);
    return () => {
      check.stop();
      channel?.close();
      document.removeEventListener("visibilitychange", refresh);
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, [localActivity, check, operationReleased, connectionReleased]);
  useLayoutEffect(() => {
    if (!updateAvailable || localActivity) return;
    // Closing a tab releases locks but cannot reliably broadcast the release.
    void check.refresh();
    const interval = window.setInterval(check.refresh, 2000);
    return () => window.clearInterval(interval);
  }, [updateAvailable, localActivity, check]);
  return { reason, refreshWindows: check.refresh };
}
