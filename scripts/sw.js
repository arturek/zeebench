// The production build supplies shell.paths, shell.entry and shell.version.
const prefix = "zeebench-shell-";
const cacheName = prefix + shell.version;

async function installShell() {
  const cache = await caches.open(cacheName);
  try {
    await Promise.all(shell.paths.map(async (path) => {
      const response = await fetch(path, { cache: "reload", mode: "same-origin" });
      const isHtml = response.headers.get("content-type")?.includes("text/html");
      if (!response.ok || Boolean(isHtml) !== (path === "/" || path.endsWith(".html"))) {
        throw new Error(`Invalid offline asset: ${path}`);
      }
      // A deployment may have changed between fetching sw.js and the HTML.
      if (path === "/" && !(await response.clone().text()).includes(shell.entry)) {
        throw new Error("Workbench HTML and script versions differ");
      }
      // Cloudflare redirects .html to extensionless URLs. A navigation cannot
      // use a cached response that still carries the redirect history.
      await cache.put(path, response.redirected ? new Response(response.body, response) : response);
    }));
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
}

self.addEventListener("install", (event) => {
  // Wait for open workbenches to close unless a client requests activation.
  event.waitUntil(installShell());
});

async function requestActivation(source) {
  // Never queue an activation behind a running operation. Require a fresh click.
  try {
    await self.navigator.locks.request("zeebench-operation", { ifAvailable: true }, (lock) => {
      if (lock) return self.skipWaiting();
      source?.postMessage({ type: "UPDATE_BLOCKED" });
    });
  } catch {
    source?.postMessage({ type: "UPDATE_BLOCKED" });
  }
}

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    event.waitUntil(requestActivation(event.source));
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(prefix) && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  let path = url.pathname;
  if (path === "/index.html") path = "/";
  if (path === "/privacy" || path === "/dso3d12-help") path += ".html";
  else if (path === "/help" || path === "/help/") path = "/help/index.html";
  else if (path.startsWith("/help/") && !path.includes(".")) path += ".html";
  if (!shell.paths.includes(path)) return;

  event.respondWith(
    caches.match(path, { cacheName }).then((cached) => cached ?? fetch(request)),
  );
});
