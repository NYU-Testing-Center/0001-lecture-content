// Service worker for the lecture pages. Its only job is input(): the Python worker
// makes a synchronous request to .../__nb2pages_stdin__?id=..., and this holds the
// request open until the page posts the student's answer for that id.
// Every other request goes straight to the network.
const pending = new Map();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("message", (e) => {
  const { id, value, cancel } = e.data || {};
  const resolve = pending.get(id);
  if (!resolve) return;
  pending.delete(id);
  resolve(cancel ? new Response("", { status: 499 }) : new Response(String(value ?? ""), {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  }));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (!url.pathname.endsWith("/__nb2pages_stdin__")) return;
  const id = url.searchParams.get("id");
  e.respondWith(new Promise((resolve) => pending.set(id, resolve)));
});
