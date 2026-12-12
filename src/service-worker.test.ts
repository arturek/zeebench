import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import worker from "../scripts/sw.js?raw";

const origin = "https://workbench.test";
const entry = "/assets/app.js";

function startWorker() {
  const listeners = new Map<string, (event: object) => void>();
  const cache = { put: vi.fn() };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    keys: async () => ["unrelated", "zeebench-shell-old", "zeebench-shell-current"],
    delete: vi.fn(),
    match: vi.fn().mockResolvedValue(new Response("cached")),
  };
  const fetch = vi.fn(async (path: string) => path === "/" || path.endsWith(".html")
    ? new Response(`<script src="${entry}"></script>`, { headers: { "content-type": "text/html" } })
    : new Response("asset"));
  runInNewContext(worker, {
    shell: { version: "current", entry, paths: ["/", entry, "/privacy.html", "/dso3d12-help.html"] },
    self: {
      location: { origin },
      clients: { claim: vi.fn() },
      addEventListener: listeners.set.bind(listeners),
    },
    caches, fetch, URL, Response,
  });
  function dispatch(type: string, request?: Request) {
    let task: Promise<unknown> | undefined;
    const handle = (promise: Promise<unknown>) => { task = promise; };
    listeners.get(type)!({ request, waitUntil: handle, respondWith: handle });
    return task;
  }
  return { dispatch, cache, caches, fetch };
}

describe("offline workbench", () => {
  it("prepares the new shell without taking over or clearing the old cache", async () => {
    const { dispatch, cache, caches } = startWorker();
    await dispatch("install");
    expect(cache.put.mock.calls.map(([path]) => path).sort()).toEqual(
      ["/", entry, "/dso3d12-help.html", "/privacy.html"],
    );
    expect(caches.delete).not.toHaveBeenCalled();
  });

  it("uses only the active build for app and Cloudflare page URLs", async () => {
    const { dispatch, caches, fetch } = startWorker();
    for (const [url, path] of [
      ["/?launch=1", "/"], ["/index.html", "/"], [entry, entry],
      ["/privacy", "/privacy.html"], ["/dso3d12-help.html", "/dso3d12-help.html"],
    ] as const) {
      await dispatch("fetch", new Request(origin + url));
      expect(caches.match).toHaveBeenLastCalledWith(path, { cacheName: "zeebench-shell-current" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("leaves other origins, downloads, analytics and writes to the browser", () => {
    const { dispatch, caches } = startWorker();
    for (const request of [
      new Request("https://external.test" + entry),
      new Request(origin + "/firmware-patches/test.zwp1"),
      new Request(origin + "/cdn-cgi/rum"),
      new Request(origin, { method: "POST" }),
    ]) {
      expect(dispatch("fetch", request)).toBeUndefined();
    }
    expect(caches.match).not.toHaveBeenCalled();
  });

  it("rejects an incomplete build when a missing script returns SPA fallback HTML", async () => {
    const { dispatch, caches, fetch } = startWorker();
    fetch.mockImplementation(async () => new Response(entry, { headers: { "content-type": "text/html" } }));
    await expect(dispatch("install")).rejects.toThrow("Invalid offline asset: " + entry);
    expect(caches.delete).toHaveBeenCalledExactlyOnceWith("zeebench-shell-current");
  });

  it("removes only obsolete ZeeBench caches on activation", async () => {
    const { dispatch, caches } = startWorker();
    await dispatch("activate");
    expect(caches.delete).toHaveBeenCalledExactlyOnceWith("zeebench-shell-old");
  });
});
